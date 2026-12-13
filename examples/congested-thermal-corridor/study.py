"""Solve or import the attested Operating case for the congested thermal corridor."""

from pathlib import Path

from examples.code_aster_artifact_review import run_example, solve_or_import
from tuba.visualization import SceneBuildOptions

LOAD_CASES = ("Operating",)
SOLVER_OPTIONS: dict = {}
ARTIFACT_DIR = Path(__file__).resolve().parent / "evidence" / LOAD_CASES[0]
VOLUME_EXPORT = None
CLEARANCE_M = 0.10


def build_review(namespace, output, *, artifact_dir=None, force=False):
    model = namespace["model"]
    run = None if artifact_dir is not None else solve_or_import(
        model, LOAD_CASES[0], Path(output) / "solver", solver_options=SOLVER_OPTIONS,
    )
    summary = run_example(
        output,
        artifact_dir=artifact_dir,
        run=run,
        model=model,
        scene_id="scene:congested_thermal_corridor",
        title="Congested thermal corridor expansion loop",
        clash_clearance_m=CLEARANCE_M,
        scene_options=SceneBuildOptions(
            include_physical_envelopes=True,
            clearance_m=CLEARANCE_M,
        ),
        source=namespace["__file__"],
    )
    return Path(summary["bundle_root"])
