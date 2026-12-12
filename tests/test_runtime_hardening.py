"""Phase 1B runtime hardening tests: claim handoff, WS caps, gzip, swap pruning, MCP gates."""

from __future__ import annotations

import base64
import gzip
import json
import socket
import struct
import threading
import time
from pathlib import Path
from urllib.request import Request, urlopen

import pytest

from tuba.project import load_project
from tuba.project.claim import SolveBusy, claim_held_by, claim_solve
from tuba.project.solve import solve_project
from tuba.visualization.preview.server import ProjectStudioServer
from tuba.visualization.preview.transport import _MAX_WS_CLIENT_FRAME_BYTES, _maybe_gzip
from tuba.visualization.viewer import create_server


def test_claim_held_by_and_solve_project_rejects_bogus_token(tmp_path):
    script = tmp_path / "model.py"
    script.write_text(
        "from tuba import Model\n"
        "model = Model('ClaimTest')\n"
        "model.add_material('Steel', E=2.1e11, nu=0.3)\n"
        "model.add_pipe_section('DN100', OD=0.1143, WT=0.006)\n"
        "n0 = model.add_node([0.0, 0.0, 0.0])\n"
        "n1 = model.add_node([2.0, 0.0, 0.0])\n"
        "model.add_element(id='p0', type='pipe_straight', n1=n0, n2=n1, section='DN100', material='Steel')\n"
        "model.add_support(n0, type='anchor')\n"
        "model.define_operation('Operating', pressure=1e6, temperature=100.0)\n",
        encoding="utf-8",
    )
    (tmp_path / "study.py").write_text("LOAD_CASES = ('Operating',)\n", encoding="utf-8")
    project = load_project(tmp_path)
    namespace = project.run_model()

    with claim_solve(tmp_path) as token:
        assert claim_held_by(tmp_path, token) is True
        assert claim_held_by(tmp_path, "wrong-token") is False
        with pytest.raises(SolveBusy, match="no longer held"):
            solve_project(project, namespace, claim_token="wrong-token")


def test_swap_bundle_fallback_prunes_stale_files(tmp_path, monkeypatch):
    project_dir = tmp_path / "proj"
    project_dir.mkdir()
    (project_dir / "model.py").write_text("from tuba import Model\nmodel = Model('Swap')\n", encoding="utf-8")
    out_dir = tmp_path / "out"
    target = out_dir / "review"
    (target / "old_sub").mkdir(parents=True)
    (target / "stale.json").write_text("stale", encoding="utf-8")
    (target / "old_sub" / "ghost.json").write_text("ghost", encoding="utf-8")

    source = out_dir / ".review-work"
    source.mkdir(parents=True)
    (source / "scene.json").write_text('{"ok": true}', encoding="utf-8")

    server = ProjectStudioServer(project_dir, out_dir=out_dir)
    monkeypatch.setattr(Path, "rename", lambda self, dst: (_ for _ in ()).throw(OSError("locked")))
    monkeypatch.setattr(time, "sleep", lambda _s: None)

    server._swap_bundle("review", source)

    assert (target / "scene.json").read_text(encoding="utf-8") == '{"ok": true}'
    assert not (target / "stale.json").exists()
    assert not (target / "old_sub").exists()


def test_maybe_gzip_and_viewer_gzip_response(tmp_path):
    small = b'{"a":1}'
    assert _maybe_gzip(small, "application/json", "gzip") == (small, False)

    large = (b'{"key":"value","pad":"' + b"x" * 2048 + b'"}')
    compressed, encoded = _maybe_gzip(large, "application/json", "gzip, deflate")
    assert encoded is True
    assert gzip.decompress(compressed) == large
    assert _maybe_gzip(large, "application/octet-stream", "gzip") == (large, False)

    bundle = tmp_path / "review"
    bundle.mkdir()
    scene_payload = {
        "schema_version": "visualization.scene.v1",
        "scene_id": "scene:gzip-test",
        "model_id": "model:gzip-test",
        "objects": [{"id": f"obj:{i}", "kind": "pipe"} for i in range(60)],
        "geometry_assets": [],
        "overlays": [],
    }
    (bundle / "scene.json").write_text(json.dumps(scene_payload), encoding="utf-8")

    server, url = create_server(bundle, port=0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        scene_url = f"http://127.0.0.1:{server.server_port}/bundle/scene.json"
        req = Request(scene_url, headers={"Accept-Encoding": "gzip"})
        with urlopen(req, timeout=5) as resp:
            assert resp.headers.get("Content-Encoding") == "gzip"
            assert "Accept-Encoding" in (resp.headers.get("Vary") or "")
            assert "sandbox" in resp.headers["Content-Security-Policy"]
            decoded = json.loads(gzip.decompress(resp.read()).decode("utf-8"))
            assert decoded["scene_id"] == "scene:gzip-test"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_studio_websocket_rejects_oversized_client_frame(tmp_path):
    project_dir = tmp_path / "ws_proj"
    project_dir.mkdir()
    (project_dir / "model.py").write_text("from tuba import Model\nmodel = Model('WS')\n", encoding="utf-8")
    server = ProjectStudioServer(project_dir, out_dir=tmp_path / "ws_out", port=0)
    server.start()
    try:
        key = base64.b64encode(b"0123456789abcdef").decode("ascii")
        sock = socket.create_connection(("127.0.0.1", server.port), timeout=5)
        try:
            handshake = (
                "GET /preview/ws HTTP/1.1\r\n"
                f"Host: 127.0.0.1:{server.port}\r\n"
                f"Origin: http://127.0.0.1:{server.port}\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                f"Sec-WebSocket-Protocol: tuba-preview, tuba-auth.{server.access_token}\r\n"
                f"Sec-WebSocket-Key: {key}\r\n"
                "Sec-WebSocket-Version: 13\r\n\r\n"
            ).encode("ascii")
            sock.sendall(handshake)
            response = sock.recv(4096)
            assert b"101 Switching Protocols" in response

            # Send a masked 64-bit header claiming an oversized frame without sending payload bytes.
            oversized_len = _MAX_WS_CLIENT_FRAME_BYTES + 1024
            header = bytes([0x81, 0x80 | 127]) + struct.pack("!Q", oversized_len)
            sock.sendall(header)
            close_frame = sock.recv(64)
            assert len(close_frame) >= 4
            assert (close_frame[0] & 0x0F) == 0x8
            close_code = struct.unpack("!H", close_frame[2:4])[0]
            assert close_code == 1009
        finally:
            sock.close()
    finally:
        server.stop()


def test_mcp_verify_reports_script_style_gate_and_solve_blocks_unmapped_process(tmp_path):
    from tuba.mcp import server as mcp_server

    # 1. Verify reports solve_ready=False when raw node/element dump triggers script style lint.
    lines = ["from tuba import Model", "model = Model('RawDump')"]
    for i in range(15):
        lines.append(f"model.add_node([{float(i)}, 0.0, 0.0])")
    dump_script = tmp_path / "raw_dump" / "model.py"
    dump_script.parent.mkdir()
    dump_script.write_text("\n".join(lines) + "\n", encoding="utf-8")
    mcp_server.init_session(file_path=str(dump_script), load_existing=True)
    report = mcp_server.verify_model()
    assert report["script_findings"]
    assert report["script_style_blocks_solve"] is True
    assert report["solve_ready"] is False

    # 2. Process-coupled project cannot bypass hydraulics via MCP solve_model.
    example = Path(__file__).resolve().parents[1] / "examples" / "process_network"
    proc_dir = tmp_path / "proc_proj"
    proc_dir.mkdir()
    for name in ("model.py", "study.py"):
        (proc_dir / name).write_text((example / name).read_text(encoding="utf-8"), encoding="utf-8")
    mcp_server.init_session(file_path=str(proc_dir / "model.py"), load_existing=True)
    result = mcp_server.solve_model()
    assert result["status"] == "error"
    assert "mapped hydraulic loads" in result["message"]
