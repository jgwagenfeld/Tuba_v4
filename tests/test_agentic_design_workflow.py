"""Unit tests for deterministic physics diagnosis, candidate sessions, MCP tools, Studio APIs, and benchmarks."""

from __future__ import annotations

import json
import shutil
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

from tests.project_replay import ReplaySolver
from tuba.analysis.results import ResultState
from tuba.mcp import candidates as mcp_candidates
from tuba.mcp import server as mcp_server
from tuba.model import TubaModel
from tuba.project import load_project
from tuba.search.benchmarks import BENCHMARK_IDS, get_benchmark, materialize_benchmark
from tuba.search.contracts import CheckResult
from tuba.search.decision_report import export_decision_report
from tuba.search.diagnosis import diagnose_candidate_run
from tuba.search.session import (
    add_steering_note,
    compare_design_candidates,
    evaluate_design_candidate,
    inspect_design_session,
    promote_design_candidate,
    start_design_session,
)
from tuba.studio.server import ProjectStudioServer

REPO = Path(__file__).resolve().parents[1]
RACK_EXAMPLE = REPO / "examples" / "support-rack-review"


def _copy_rack_project(tmp_path: Path) -> Path:
    root = tmp_path / "rack_project"
    root.mkdir()
    for name in ("model.py", "study.py"):
        shutil.copyfile(RACK_EXAMPLE / name, root / name)
    return root


def test_diagnosis_attributes_thermal_reaction_and_corridor_headroom():
    model = TubaModel("ThermalDiag")
    model.add_material("Steel", E=2.1e11, nu=0.3, rho=7850.0, alpha=1.2e-5)
    model.add_pipe_section("DN100", OD=0.1143, WT=0.00602)
    model.define_operation("Hot", gravity=False, pressure=0.0, temperature=220.0, ref_temperature=20.0)
    model.add_obstacle(id="pump_skid", type="cuboid", min_point=[2.0, -2.0, -0.5], max_point=[8.0, -0.3, 0.5])

    with model.pipe(section="DN100", material="Steel") as pipe:
        pipe.start([0.0, 0.0, 0.0], support="anchor")
        pipe.run(10.0)
        pipe.end(support="anchor")
    model.elements[0].source_line = 18
    model.supports[0].source_line = 17

    state = ResultState(
        id="state:hot",
        study_id="study:hot",
        model_revision=0,
        solver_name="code_aster",
        load_case="Hot",
        mesh_id="mesh:1",
        node_displacements={"N0": (0.0, 0.0, 0.0, 0.0, 0.0, 0.0), "N1": (0.004, 0.001, 0.0, 0.0, 0.0, 0.0)},
        node_reactions={"N0": (-14200.0, 1100.0, 200.0, 0.0, 500.0, 2100.0)},
        element_results={model.elements[0].id: {"max_von_mises": 185e6, "forces_n1": [14200.0, 0.0, 0.0, 100.0, 500.0, 2100.0]}},
    )
    run = SimpleNamespace(result_state=state, result_states=(state,))
    checks = (
        CheckResult(
            "reaction.force.N0",
            "fail",
            True,
            "code_aster",
            "limit_exceeded",
            "N0 force exceeded",
            entity_refs=("node:N0",),
            evidence_refs=("study_reac.csv",),
            operation="Hot",
            result_state_id="state:hot",
            measured_value=14244.0,
            limit=5000.0,
            unit="N",
            comparator="max",
            details={"quantity": "reaction_force"},
        ),
    )

    diag = diagnose_candidate_run(
        model,
        checks,
        runs={"Hot": run},
        centerline_bounds_m=[[-0.5, -2.5, -0.5], [10.5, 3.0, 0.5]],
    )
    assert diag["status"] == "constraint_violation"
    assert diag["summary"]["worst_constraint_id"] == "reaction.force.N0"
    assert diag["summary"]["worst_exceedance_ratio"] > 2.8
    assert diag["governing_failures"][0]["source_lines"]["node:N0"] == 17

    attr = diag["reaction_attribution"][0]
    assert attr["node_id"] == "N0"
    assert attr["dominant_force_axis"] == "-X"
    assert attr["thermal_force_alignment_cos"] > 0.98
    assert diag["corridor_headroom"]["directions"]["+Y"]["available_m"] == pytest.approx(3.0, abs=1e-3)
    assert diag["corridor_headroom"]["directions"]["-Y"]["nearest_obstacle_id"] == "pump_skid"
    assert any("perpendicular to -X" in h and "+Y" in h for h in diag["hypotheses_to_test"])


def test_design_session_lifecycle_compare_steering_and_promote(tmp_path):
    project_root = _copy_rack_project(tmp_path)
    session_dir = tmp_path / "design_session"
    replay_solver = ReplaySolver(RACK_EXAMPLE / "evidence")

    # Set a strict max_elements requirement that baseline fails (rack has >5 elements) or
    # use real replayed Operating evidence with an achievable displacement limit vs tighter cold check.
    started = start_design_session(
        project_root,
        session_dir=session_dir,
        requirements={
            "operations": ["Operating"],
            "max_displacement_m": {"*": 1.0},
            "max_pipe_length_m": 200.0,
        },
        max_solver_calls=5,
        title="Rack Replay Session",
    )
    assert started["status"] == "initialized"

    # Candidate 1: inject an artificial obstacle clash so it fails cold clearance without wasting solver calls.
    starter_code = (project_root / "model.py").read_text(encoding="utf-8")
    clashing_code = starter_code + '\nmodel.add_obstacle(id="blocker", type="cuboid", min_point=[-10,-10,-10], max_point=[20,20,20])\n'
    c1 = evaluate_design_candidate(
        session_dir,
        candidate_id="c1_clash",
        intent="Baseline with blocking obstacle",
        model_code=clashing_code,
        solver=replay_solver,
    )
    assert c1["outcome"] == "rejected_constraint"
    assert c1["solver_calls_used"] == 0
    assert c1["diagnosis"]["status"] == "cold_rejected"

    # Record human steering note before next candidate.
    note = add_steering_note(
        session_dir,
        message="Remove the temporary blocker volume before solving.",
        entity_ref="obstacle:blocker",
        candidate_id="c1_clash",
    )
    assert note["status"] == "recorded"

    # Refuse promoting infeasible candidate unless force=True.
    with pytest.raises(ValueError, match="Refusing to promote"):
        promote_design_candidate(session_dir, "c1_clash")

    # Candidate 2: clean starter model replays verified Code_Aster evidence and passes!
    c2 = evaluate_design_candidate(
        session_dir,
        candidate_id="c2_clean",
        parent_id="c1_clash",
        intent="Remove blocking obstacle per engineer steering note",
        model_code=starter_code,
        solver=replay_solver,
    )
    assert c2["outcome"] == "feasible_retained"
    assert c2["solver_calls_used"] == 1
    assert c2["review_bundle"] == "reviews/c2_clean"
    assert (session_dir / "reviews" / "c2_clean" / "scene.json").is_file()
    assert len(c2["steering_notes"]) == 1

    # Candidate 3: identical model reuses exact-identity Code_Aster evidence (0 extra solver calls!).
    c3 = evaluate_design_candidate(
        session_dir,
        candidate_id="c3_cached",
        parent_id="c2_clean",
        intent="Verify exact-identity evidence cache reuse",
        model_code=starter_code + "\n# comment-only change\n",
        solver=replay_solver,
    )
    assert c3["outcome"] == "feasible_retained"
    assert c3["solver_calls_used"] == 1, "exact-identity evidence should be reused without consuming budget"

    # Compare c1_clash -> c2_clean.
    comp = compare_design_candidates(session_dir, "c1_clash", "c2_clean", include_geometry=True)
    assert comp["fixed_count"] >= 1
    assert comp["regressed_count"] == 0
    assert "-model.add_obstacle" in comp["source_diff"]
    assert comp["geometry_a"]["candidate_id"] == "c1_clash"
    assert len(comp["geometry_a"]["segments"]) > 0

    # Promote winning candidate back into workspace model.py.
    promo = promote_design_candidate(session_dir, "c3_cached")
    assert promo["status"] == "promoted"
    assert "# comment-only change" in (project_root / "model.py").read_text(encoding="utf-8")

    matrix = inspect_design_session(session_dir)
    assert matrix["promoted_candidate_id"] == "c3_cached"
    assert set(matrix["feasible_candidate_ids"]) == {"c2_clean", "c3_cached"}


def test_mcp_candidate_tools_roundtrip(tmp_path):
    project_root = _copy_rack_project(tmp_path)
    session_dir = tmp_path / "mcp_session"
    replay_solver = ReplaySolver(RACK_EXAMPLE / "evidence")

    init = mcp_server.init_session(file_path=str(project_root / "model.py"), load_existing=True)
    assert init["status"] == "loaded"

    started = mcp_candidates.start_design_task_action(
        active_path=project_root / "model.py",
        requirements={"operations": ["Operating"], "max_displacement_m": {"*": 1.0}},
        session_dir=str(session_dir),
        evaluate_baseline=True,
        studio_hint_fn=lambda: {"running": False},
        solver=replay_solver,
    )
    assert started["baseline"]["outcome"] == "feasible_retained"

    listed = mcp_server.list_candidates(session_dir=str(session_dir))
    assert listed["feasible_candidate_ids"] == ["baseline"]

    diag = mcp_server.diagnose_candidate(candidate_id="baseline", session_dir=str(session_dir))
    assert diag["candidate_id"] == "baseline"
    assert diag["status"] == "feasible"

    noted = mcp_server.add_steering_note(
        message="Keep support count <= 10",
        entity_ref="node:N0",
        session_dir=str(session_dir),
    )
    assert noted["status"] == "recorded"

    promoted = mcp_server.promote_candidate(candidate_id="baseline", session_dir=str(session_dir))
    assert promoted["status"] == "promoted"


def test_studio_candidate_http_routes(tmp_path):
    project_root = _copy_rack_project(tmp_path)
    session_dir = tmp_path / "studio_session"
    replay_solver = ReplaySolver(RACK_EXAMPLE / "evidence")

    start_design_session(
        project_root,
        session_dir=session_dir,
        requirements={"operations": ["Operating"], "max_displacement_m": {"*": 1.0}},
        set_active_pointer=True,
    )
    starter_code = (project_root / "model.py").read_text(encoding="utf-8")
    evaluate_design_candidate(session_dir, candidate_id="c1", intent="First", model_code=starter_code, solver=replay_solver)
    evaluate_design_candidate(
        session_dir,
        candidate_id="c2",
        parent_id="c1",
        intent="Second",
        model_code=starter_code + "\n# v2\n",
        solver=replay_solver,
    )

    server = ProjectStudioServer(project_root, tmp_path / "studio_out", port=0, solver=replay_solver)
    server.start()
    try:
        headers = {
            "Authorization": f"Bearer {server.access_token}",
            "Origin": server.base_url.rstrip("/"),
        }

        def get_json(path: str) -> dict:
            req = urllib.request.Request(f"{server.base_url.rstrip('/')}{path}", headers=headers)
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200
                return json.loads(resp.read().decode("utf-8"))

        def post_json(path: str, body: dict) -> dict:
            data = json.dumps(body).encode("utf-8")
            req = urllib.request.Request(
                f"{server.base_url.rstrip('/')}{path}",
                data=data,
                headers={**headers, "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                assert resp.status == 200
                return json.loads(resp.read().decode("utf-8"))

        project_info = get_json("/api/project")
        assert project_info["has_candidates"] is True

        matrix = get_json("/api/candidates")
        assert matrix["available"] is True
        assert [c["id"] for c in matrix["candidates"]] == ["c1", "c2"]

        comp = get_json("/api/candidates/compare?a=c1&b=c2")
        assert comp["ok"] is True
        assert "# v2" in comp["source_diff"]
        assert comp["geometry_a"]["candidate_id"] == "c1"

        diag = get_json("/api/candidates/diagnose?candidate=c2")
        assert diag["ok"] is True
        assert diag["candidate_id"] == "c2"

        bundle_scene = get_json("/api/candidates/bundle/c2/scene.json")
        assert bundle_scene["schema_version"]

        note = post_json("/api/candidates/note", {"message": "Looks good, keep clearance.", "entity_ref": "node:N0"})
        assert note["ok"] is True

        promo = post_json("/api/candidates/promote", {"candidate_id": "c2"})
        assert promo["ok"] is True
        assert "# v2" in (project_root / "model.py").read_text(encoding="utf-8")

        report_req = urllib.request.Request(f"{server.base_url.rstrip('/')}/api/candidates/report", headers=headers)
        with urllib.request.urlopen(report_req, timeout=10) as resp:
            assert resp.status == 200
            assert "text/html" in (resp.headers.get("Content-Type") or "")
            html_body = resp.read().decode("utf-8")
            assert "tuba.search.decision_film.v1" in html_body
            assert "c1" in html_body and "c2" in html_body
    finally:
        server.stop()


def test_hydraulic_bottleneck_diagnosis_and_user_stress_ratio(tmp_path):
    model = TubaModel("HydraulicStressDiag")
    model.add_material(
        "Steel",
        E=2.1e11,
        nu=0.3,
        rho=7850.0,
        alpha=1.2e-5,
        allowable_stress={20.0: 150e6, 100.0: 140e6},
    )
    model.add_pipe_section("DN50", OD=0.0603, WT=0.00391)
    model.define_operation("HotFlow", gravity=True, pressure=0.0, temperature=60.0, ref_temperature=20.0)
    with model.pipe(section="DN50", material="Steel") as pipe:
        pipe.start([0.0, 0.0, 0.0], support="anchor")
        pipe.run(5.0)
        pipe.end(support="anchor")

    eid = model.elements[0].id
    checks = [
        CheckResult(
            constraint_id="flow.velocity.0",
            verdict="fail",
            required=True,
            basis="pandapipes",
            reason_code="flow.velocity_limit_exceeded",
            message="Velocity exceeded",
            entity_refs=(f"element:{eid}",),
            measured_value=4.64,
            limit=3.0,
            unit="m/s",
            comparator="max",
        )
    ]
    process_review = {
        "basis": "pandapipes",
        "segments": [
            {
                "segment_id": f"L-101.{eid}",
                "element_id": eid,
                "velocity_m_s": 4.64,
                "inlet_pressure_pa": 620000.0,
                "outlet_pressure_pa": 590000.0,
                "mass_flow_kg_s": 10.0,
            }
        ],
    }
    state = ResultState(
        id="result_state:HotFlow",
        study_id="study:diag",
        model_revision=1,
        solver_name="code_aster",
        load_case="HotFlow",
        mesh_id="mesh:diag",
        node_displacements={},
        node_reactions={},
        element_results={eid: {"max_von_mises": 116e6}},
    )
    packet = diagnose_candidate_run(
        model,
        checks,
        runs={"HotFlow": SimpleNamespace(result_state=state)},
        process_review=process_review,
    )
    hb = packet["hydraulic_bottlenecks"]
    assert hb["basis"] == "pandapipes"
    assert hb["top_segments"][0]["required_min_id_m"] > 0.064
    assert any("continuity requires ID >=" in h for h in packet["hypotheses_to_test"])
    top_el = packet["stress_and_flexibility"]["top_stressed_elements"][0]
    assert top_el["user_allowable_stress_pa"] == pytest.approx(145e6, rel=1e-4)
    assert top_el["user_stress_ratio"] == pytest.approx(116e6 / 145e6, rel=1e-3)


def test_decision_report_export_and_mcp_tool(tmp_path):
    project_root = _copy_rack_project(tmp_path)
    session_dir = tmp_path / "film_session"
    replay_solver = ReplaySolver(RACK_EXAMPLE / "evidence")
    mcp_server.init_session(file_path=str(project_root / "model.py"), load_existing=True)
    start_design_session(
        project_root,
        session_dir=session_dir,
        requirements={"operations": ["Operating"], "max_displacement_m": {"*": 1.0}},
    )
    starter = (project_root / "model.py").read_text(encoding="utf-8")
    evaluate_design_candidate(session_dir, candidate_id="c1", intent="Base", model_code=starter, solver=replay_solver)
    evaluate_design_candidate(session_dir, candidate_id="c2", parent_id="c1", intent="Rev", model_code=starter + "\n# rev\n", solver=replay_solver)

    out_html = tmp_path / "handoff_film.html"
    exported = export_decision_report(session_dir, out_html)
    assert exported["status"] == "exported"
    assert out_html.is_file()
    content = out_html.read_text(encoding="utf-8")
    assert "tuba.search.decision_film.v1" in content
    assert "not constitute piping-code compliance certification" in content
    assert "https://" not in content and "http://" not in content

    mcp_out = tmp_path / "mcp_film.html"
    res = mcp_server.export_decision_report(output_path=str(mcp_out), session_dir=str(session_dir))
    assert res["status"] == "exported"
    assert mcp_out.is_file()


@pytest.mark.parametrize("benchmark_id", BENCHMARK_IDS)
def test_agentic_benchmarks_materialize_and_validate_cold(tmp_path, benchmark_id):
    spec = get_benchmark(benchmark_id)
    proj = tmp_path / benchmark_id
    info = materialize_benchmark(benchmark_id, proj)
    assert info["benchmark_id"] == benchmark_id

    # Starter model must execute cleanly and pass structural validation.
    ns_starter = load_project(proj).run_model()
    assert ns_starter["model"].verify().passed

    # Reference feasible model must execute cleanly and pass cold verification (including clearance).
    (proj / "model.py").write_text(spec.reference_feasible_model_py, encoding="utf-8")
    ns_ref = load_project(proj).run_model()
    clearance = float(spec.requirements.get("cold_clearance_m", 0.0))
    report = ns_ref["model"].verify(clearance_m=clearance)
    assert report.passed, report.to_dict()
    assert not report.clashes, [c.to_dict() for c in report.clashes]
