"""Consistency tests for shared derived evaluators in ``tuba.analysis.derived``."""

from __future__ import annotations

import numpy as np
import pytest

from tuba.analysis.derived import (
    compact_result_state_metadata,
    interpolate_allowable_stress,
    volume_terminal_reactions,
)
from tuba.analysis.mesh import AnalysisMesh
from tuba.analysis.results import ResultState
from tuba.analysis.study import AnalysisStudy
from tuba.model import TubaModel
from tuba.reporting.tables import build_reactions_table, build_result_summary_table
from tuba.visualization.builders._results import _result_state_volume_reaction_overlays


def _volume_pipe_fixture():
    model = TubaModel("VolumeReactionParity")
    model.add_material("Steel", E=2.1e11, nu=0.3, allowable_stress={20.0: 140e6, 200.0: 120e6})
    model.add_pipe_section("DN100", OD=0.1143, WT=0.006)
    n0 = model.add_node([0.0, 0.0, 0.0])
    n1 = model.add_node([2.0, 0.0, 0.0])
    model.add_element(id="pipe_0", type="pipe_straight", n1=n0, n2=n1, section="DN100", material="Steel")
    model.add_support(n0, type="anchor")
    model.define_operation("Operating", pressure=1.0e6, temperature=110.0)

    # Four solid-mesh nodes lying on the anchored x=0 plane around (0, 0, 0),
    # plus one interior node at x=0.5 that must NOT be included in the terminal sum.
    mesh = AnalysisMesh(
        id="mesh:vol",
        model_revision=0,
        solver_name="Code_Aster",
        nodes={
            "VN1": (0.0, 0.05, 0.0),
            "VN2": (0.0, -0.05, 0.0),
            "VN3": (0.0, 0.0, 0.05),
            "VN4": (0.0, 0.0, -0.05),
            "VN5": (0.5, 0.0, 0.0),
        },
        elements={},
        groups={},
        node_sources={},
        element_sources={},
    )
    study = AnalysisStudy(
        id="study:vol",
        model_revision=0,
        solver_name="Code_Aster",
        load_case="Operating",
        mesh_id="mesh:vol",
        work_dir=".",
        input_files={},
        metadata={"volume_analysis": True, "compiler_inputs": {"element_ids": ["pipe_0"]}},
    )
    state = ResultState(
        id="result:vol",
        study_id="study:vol",
        model_revision=0,
        solver_name="Code_Aster",
        load_case="Operating",
        mesh_id="mesh:vol",
        node_displacements={},
        node_reactions={
            "VN1": (100.0, 20.0, 0.0, None, None, None),
            "VN2": (-40.0, 20.0, 0.0, None, None, None),
            "VN3": (50.0, 0.0, 10.0, None, None, None),
            "VN4": (50.0, 0.0, 10.0, None, None, None),
            "VN5": (999.0, 999.0, 999.0, None, None, None),
        },
        element_results={},
        metadata={
            "volume_analysis": True,
            "compiler_inputs": {"element_ids": ["pipe_0"]},
            "shell_stress_samples": [{"node": "VN1", "vmis": 1.0}],
            "volume_von_mises": {"VN1": 1.0},
            "tuyau_subpoints": [{"element_id": "pipe_0", "value": 1.0}],
        },
        files={"sieq": "study_sieq.csv"},
    )
    return model, study, mesh, state


def test_volume_terminal_reactions_match_between_visualization_and_reporting():
    model, study, mesh, state = _volume_pipe_fixture()

    direct = volume_terminal_reactions(model, state, mesh)
    assert set(direct) == {"N0"}
    expected_force, expected_moment = direct["N0"]
    # Sum on x=0 plane: Fx = 100 - 40 + 50 + 50 = 160, Fy = 40, Fz = 20; VN5 excluded.
    assert np.allclose(expected_force, [160.0, 40.0, 20.0])
    # Moment about origin: (0,0.05,0)x(100,20,0) = (0,0,-5), (0,-0.05,0)x(-40,20,0) = (0,0,-2) => Mz = -7.
    assert np.allclose(expected_moment, [0.0, 0.0, -7.0])

    overlays = _result_state_volume_reaction_overlays(model, state, mesh)
    by_type = {ov.data["result_type"]: ov for ov in overlays}
    assert np.allclose(by_type["reaction_force"].data["values"]["N0"], expected_force)
    assert np.allclose(by_type["reaction_moment"].data["values"]["N0"], expected_moment)

    table = build_reactions_table(
        model,
        {study.id: study},
        (state,),
        analysis_meshes_by_id={mesh.id: mesh},
    )
    assert len(table.rows) == 1
    row = table.rows[0]
    assert row["node_id"] == "N0"
    assert np.allclose([row["fx"], row["fy"], row["fz"]], expected_force)
    assert np.allclose([row["mx"], row["my"], row["mz"]], expected_moment)

    summary = build_result_summary_table(
        model,
        {study.id: study},
        (state,),
        analysis_meshes_by_id={mesh.id: mesh},
    )
    rx_row = next(r for r in summary.rows if r["result_type"] == "reaction_force_magnitude")
    assert rx_row["maximum_value"] == pytest.approx(float(np.linalg.norm(expected_force)))
    assert rx_row["governing_entity_ref"] == "node:N0"


def test_allowable_stress_interpolation_and_metadata_compaction():
    model, _, _, state = _volume_pipe_fixture()
    assert interpolate_allowable_stress(model, "Steel", 110.0) == pytest.approx(130e6)
    assert interpolate_allowable_stress(model, "Steel", 19.0) is None
    assert interpolate_allowable_stress(model, "Steel", 201.0) is None

    compact = compact_result_state_metadata(state)
    assert "tuyau_subpoints" not in compact and compact["tuyau_subpoint_count"] == 1
    assert "volume_von_mises" not in compact and compact["volume_von_mises_count"] == 1
    assert "shell_stress_samples" not in compact and compact["shell_stress_sample_count"] == 1


def test_resolve_study_kind_unifies_dispatch():
    from types import SimpleNamespace
    from tuba.solver.compiler_contract import has_mixed_regions, resolve_study_kind
    from tuba.solver.modelisation import PipeModelization

    model, _, _, _ = _volume_pipe_fixture()
    assert not has_mixed_regions(model)
    assert resolve_study_kind(model) == "beam"
    assert resolve_study_kind(model, volume_export={"element_ids": ("pipe_0",)}) == "volume"
    assert resolve_study_kind(model, pipe_modelization=PipeModelization.SOLID_3D) == "volume"

    for role in ("solid_3d", "shell_2d", "reference"):
        model.analysis_regions["r1"] = SimpleNamespace(role=role)
        assert has_mixed_regions(model)
        assert resolve_study_kind(model) == "mixed"
        with pytest.raises(ValueError, match="cannot be combined"):
            resolve_study_kind(model, volume_export={"element_ids": ("pipe_0",)})
