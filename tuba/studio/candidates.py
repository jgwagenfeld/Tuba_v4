"""Live candidate-session collaborator for ProjectStudioServer."""

from __future__ import annotations

import mimetypes
from collections.abc import Mapping
from pathlib import Path, PurePosixPath
from typing import Any

from tuba.search.contracts import safe_id
from tuba.search.decision_report import (
    build_decision_film_payload,
    render_decision_film_html,
)
from tuba.search.diagnosis import diagnose_recorded_candidate
from tuba.search.session import (
    add_steering_note,
    compare_design_candidates,
    inspect_design_session,
    promote_design_candidate,
    read_active_session_pointer,
)


def active_session_dir(server: Any) -> Path | None:
    return read_active_session_pointer(server.project.root)


def session_signature(server: Any) -> tuple[str, int, int] | None:
    session_dir = active_session_dir(server)
    if session_dir is None:
        return None
    hist = session_dir / "history.sqlite3"
    try:
        st = hist.stat()
    except OSError:
        return None
    return (str(hist), st.st_mtime_ns, st.st_size)


def broadcast_candidates_update(server: Any) -> None:
    session_dir = active_session_dir(server)
    if session_dir is None:
        server.broker.broadcast({"type": "candidates_updated", "available": False, "candidate_count": 0})
        return
    try:
        summary = inspect_design_session(session_dir)
        server.broker.broadcast(
            {
                "type": "candidates_updated",
                "available": True,
                "session_id": summary["session_id"],
                "candidate_count": len(summary["candidates"]),
                "feasible_count": len(summary["feasible_candidate_ids"]),
                "promoted_candidate_id": summary["promoted_candidate_id"],
            }
        )
    except Exception:
        return


def poll_candidates(server: Any) -> None:
    current = session_signature(server)
    if current == getattr(server, "_candidates_signature", None):
        return
    server._candidates_signature = current
    broadcast_candidates_update(server)


def handle_candidates_get(server: Any, subpath: str, query: Mapping[str, list[str]]) -> tuple[int, Any]:
    session_dir = active_session_dir(server)
    if session_dir is None:
        if not subpath:
            return 200, {"ok": True, "available": False, "candidates": [], "steering_notes": []}
        return 404, {"ok": False, "error": "No active design session for this project."}

    try:
        if not subpath:
            payload = inspect_design_session(session_dir)
            return 200, {"ok": True, **payload}

        if subpath == "compare":
            cand_a = (query.get("a") or [""])[0].strip()
            cand_b = (query.get("b") or [""])[0].strip()
            if not cand_a or not cand_b:
                return 400, {"ok": False, "error": "Compare requires query parameters a and b."}
            result = compare_design_candidates(session_dir, cand_a, cand_b, include_geometry=True)
            return 200, {"ok": True, **result}

        if subpath == "diagnose":
            cand_id = (query.get("candidate") or [""])[0].strip()
            if not cand_id:
                return 400, {"ok": False, "error": "Diagnose requires query parameter candidate."}
            result = diagnose_recorded_candidate(session_dir, cand_id)
            return 200, {"ok": True, **result}

        if subpath == "report":
            payload = build_decision_film_payload(session_dir)
            html_bytes = render_decision_film_html(payload).encode("utf-8")
            return 200, (html_bytes, "text/html; charset=utf-8")

        if subpath.startswith("bundle/"):
            rel_str = subpath.removeprefix("bundle/")
            parts = PurePosixPath(rel_str).parts
            if len(parts) < 2 or any(part in {".", "..", ""} for part in parts):
                return 400, {"ok": False, "error": "Invalid candidate bundle path."}
            cand_id = safe_id(parts[0])
            reviews_root = (session_dir / "reviews" / cand_id).resolve()
            target = (reviews_root.joinpath(*parts[1:])).resolve()
            if not target.is_relative_to(reviews_root) or not target.is_file():
                return 404, {"ok": False, "error": "Candidate bundle file not found."}
            content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            return 200, (target.read_bytes(), content_type)

        return 404, {"ok": False, "error": f"Unknown candidates route: {subpath}"}
    except (FileNotFoundError, ValueError) as exc:
        return 400, {"ok": False, "error": str(exc)}
    except Exception as exc:
        return 500, {"ok": False, "error": str(exc)}


def handle_candidates_post(server: Any, subpath: str, payload: Any) -> tuple[int, dict[str, Any]]:
    session_dir = active_session_dir(server)
    if session_dir is None:
        return 404, {"ok": False, "error": "No active design session for this project."}
    if not isinstance(payload, dict):
        return 400, {"ok": False, "error": "Expected a JSON object body."}

    try:
        if subpath == "note":
            message = payload.get("message")
            if not isinstance(message, str) or not message.strip():
                return 400, {"ok": False, "error": 'A steering note requires a nonempty string "message".'}
            result = add_steering_note(
                session_dir,
                message=message,
                author=str(payload.get("author") or "engineer"),
                entity_ref=payload.get("entity_ref"),
                constraint_id=payload.get("constraint_id"),
                candidate_id=payload.get("candidate_id"),
            )
            server._candidates_signature = session_signature(server)
            broadcast_candidates_update(server)
            return 200, {"ok": True, **result}

        if subpath == "promote":
            cand_id = payload.get("candidate_id")
            if not isinstance(cand_id, str) or not cand_id.strip():
                return 400, {"ok": False, "error": 'Promote requires a string "candidate_id".'}
            force = payload.get("force", False)
            if not isinstance(force, bool):
                return 400, {"ok": False, "error": '"force" must be a boolean.'}
            with server._script_lock:
                result = promote_design_candidate(
                    session_dir,
                    cand_id.strip(),
                    target_model_path=server.script_path,
                    force=force,
                )
                with server._fingerprint_lock:
                    server._last_fingerprint = server.watch_fingerprint()
            server._candidates_signature = session_signature(server)
            server.run_once()
            broadcast_candidates_update(server)
            return 200, {"ok": True, **result}

        return 404, {"ok": False, "error": f"Unknown candidates action: {subpath}"}
    except (FileNotFoundError, ValueError) as exc:
        return 400, {"ok": False, "error": str(exc)}
    except Exception as exc:
        return 500, {"ok": False, "error": str(exc)}
