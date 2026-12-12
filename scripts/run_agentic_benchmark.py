"""Run or inspect frozen multi-constraint agentic piping benchmarks with real Code_Aster."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from time import monotonic

from tuba.search.benchmarks import BENCHMARK_IDS, get_benchmark, materialize_benchmark
from tuba.search.decision_report import export_decision_report
from tuba.search.session import (
    compare_design_candidates,
    evaluate_design_candidate,
    inspect_design_session,
    promote_design_candidate,
    start_design_session,
)


def run_reference_campaign(benchmark_id: str, work_dir: Path, *, max_solver_calls: int = 10, solver=None) -> dict:
    """Materialize a benchmark, evaluate its failing baseline and feasible reference, and report metrics."""
    spec = get_benchmark(benchmark_id)
    work_dir = Path(work_dir).resolve()
    project_dir = work_dir / "project"
    session_dir = work_dir / "session"
    materialize_benchmark(benchmark_id, project_dir)

    t0 = monotonic()
    session = start_design_session(
        project_dir,
        session_dir=session_dir,
        requirements=spec.requirements,
        max_solver_calls=max_solver_calls,
        title=spec.title,
    )
    baseline = evaluate_design_candidate(
        session_dir,
        candidate_id="baseline",
        intent="Evaluate initial starter layout.",
        model_code=None,
        solver=solver,
    )
    revised = evaluate_design_candidate(
        session_dir,
        candidate_id="ref_feasible",
        parent_id="baseline",
        intent="Introduce obstacle-clearing expansion loop guided by physics diagnosis.",
        model_code=spec.reference_feasible_model_py,
        solver=solver,
    )
    comparison = compare_design_candidates(session_dir, "baseline", "ref_feasible", include_geometry=False)
    promoted = None
    if revised["outcome"] in {"feasible_retained", "selected", "feasible_not_selected"}:
        promoted = promote_design_candidate(session_dir, "ref_feasible")
    summary = inspect_design_session(session_dir)
    report_info = export_decision_report(session_dir, work_dir / "decision_report.html")
    return {
        "benchmark_id": benchmark_id,
        "elapsed_s": round(monotonic() - t0, 3),
        "session_id": session["session_id"],
        "session_dir": str(session_dir),
        "project_dir": str(project_dir),
        "decision_report_html": report_info["path"],
        "baseline_outcome": baseline["outcome"],
        "baseline_diagnosis_hypotheses": baseline["diagnosis"].get("hypotheses_to_test", []),
        "revised_outcome": revised["outcome"],
        "fixed_checks": comparison["fixed_count"],
        "regressed_checks": comparison["regressed_count"],
        "metric_deltas": comparison["metric_deltas"],
        "objective_deltas": comparison["objective_deltas"],
        "promoted": promoted is not None,
        "solver_calls_used": summary["solver_calls_used"],
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--benchmark", choices=BENCHMARK_IDS, default=BENCHMARK_IDS[0])
    parser.add_argument("--work-dir", type=Path, required=True, help="Empty workspace directory outside the repo")
    parser.add_argument("--max-solver-calls", type=int, default=10)
    args = parser.parse_args(argv)
    report = run_reference_campaign(args.benchmark, args.work_dir, max_solver_calls=args.max_solver_calls)
    print(json.dumps(report, indent=2))
    return 0 if report["revised_outcome"] in {"feasible_retained", "selected", "feasible_not_selected"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
