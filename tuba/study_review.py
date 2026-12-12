"""Study review bundle assembly: compose solved/imported project runs into a review bundle."""

from __future__ import annotations

from pathlib import Path

from tuba.analysis import (
    create_operating_geometry_state,
    create_visual_deformed_geometry_state,
)
from tuba.analysis.staged_run import stage_runs
from tuba.project import load_project
from tuba.project.solve import solve_project, verify_project
from tuba.project.study import import_study_evidence
from tuba.reporting import build_engineering_review
from tuba.visualization import (
    SceneRequest,
    build_visualization_scene,
    write_engineering_review_with_scene,
)


def build_study_review(namespace, output, *, scene_id, title, artifact_dir=None, force=False) -> Path:
    """Review every operation of a managed study using installed Tuba code and attested evidence."""
    project = load_project(Path(namespace["__file__"]).parent)
    settings = project.load_settings()
    operations = settings.operations
    if not operations:
        raise ValueError("study.py defines no LOAD_CASES: add the load case to solve.")
    model = namespace["model"]
    verify_project(project, namespace)
    runs = (
        solve_project(project, namespace, force=force).runs
        if artifact_dir is None else import_study_evidence(namespace, settings, artifact_dir)
    )
    for run in runs.values():
        run.validate_for_publication(model)
    root = Path(output).resolve() / "review_scene"
    runs = stage_runs(runs, root)
    records = list(runs.values())
    states = [state for run in records for state in (
        create_operating_geometry_state(model=model, result_state=run.result_state),
        create_visual_deformed_geometry_state(model=model, result_state=run.result_state, visual_scale=40.0),
    )]
    solved_at = records[0].result_state.metadata["solve_attestation"]["solved_at"]
    scene = build_visualization_scene(SceneRequest(
        model, analysis_runs=records, geometry_states=states, scene_id=scene_id, created_at=solved_at,
    ))
    review = build_engineering_review(model, analysis_runs=records, package_id=f"review:{project.name}", created_at=solved_at)
    write_engineering_review_with_scene(review, root, scene=scene, title=title, source=namespace["__file__"])
    return root
