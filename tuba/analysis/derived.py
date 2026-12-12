"""Shared derived engineering quantities consumed by both visualization and reporting.

Keeping these derivations in ``tuba.analysis`` ensures that the 3D review viewer
and the engineering report compute identical numbers from the same Code_Aster
``ResultState`` and ``AnalysisMesh`` records.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import numpy as np

from tuba.analysis.mesh import AnalysisMesh
from tuba.analysis.results import ResultState
from tuba.model import TubaModel


def volume_terminal_reactions(
    model: TubaModel,
    result_state: ResultState,
    analysis_mesh: AnalysisMesh | None,
) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Integrate Code_Aster nodal ``FORC_NODA`` over each anchored 3D pipe terminal plane.

    Returns ``{support_node_id: (force_n_xyz, moment_nm_xyz)}`` in SI units for
    each anchored model node connected to an element in the volume study's
    ``compiler_inputs['element_ids']``.
    """
    if analysis_mesh is None or not result_state.node_reactions:
        return {}
    selected = set(result_state.metadata.get("compiler_inputs", {}).get("element_ids", ()))
    if not selected:
        return {}
    planes: dict[str, tuple[np.ndarray, np.ndarray, float]] = {}
    for support in model.supports:
        if support.type != "anchor" or support.node in planes:
            continue
        for element_id in selected:
            element = model.get_element(element_id)
            if element is None:
                continue
            other_id = (
                element.n2
                if element.n1 == support.node
                else element.n1
                if element.n2 == support.node
                else None
            )
            if other_id is None:
                continue
            origin = np.asarray(model.nodes[support.node].coords, dtype=float)
            inward = np.asarray(model.nodes[other_id].coords, dtype=float) - origin
            length = float(np.linalg.norm(inward))
            if length <= 0.0:
                continue
            planes[support.node] = (origin, inward / length, max(length * 1.0e-7, 1.0e-9))
            break

    resultants: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for support_node, (origin, normal, tolerance) in planes.items():
        force = np.zeros(3)
        moment = np.zeros(3)
        for node_id, reaction in result_state.node_reactions.items():
            if node_id not in analysis_mesh.nodes or any(value is None for value in reaction[:3]):
                continue
            point = np.asarray(analysis_mesh.nodes[node_id], dtype=float)
            if abs(float(np.dot(point - origin, normal))) > tolerance:
                continue
            nodal_force = np.asarray(reaction[:3], dtype=float)
            if not np.isfinite(nodal_force).all():
                continue
            force += nodal_force
            moment += np.cross(point - origin, nodal_force)
        resultants[support_node] = (force, moment)
    return resultants


def is_temperature_field(field: Any) -> bool:
    """Whether an authored operation field varies metal temperature spatially."""
    if not isinstance(field, Mapping):
        return False
    for key in ("quantity", "field", "kind"):
        if "temperature" in str(field.get(key, "")).lower():
            return True
    return False


def format_celsius(value: float) -> str:
    return f"{float(value):.6g} C"


def interpolate_allowable_stress(
    model: TubaModel,
    material_name: str,
    temperature_c: float,
) -> float | None:
    """Linearly interpolate a user-supplied allowable stress schedule within its span.

    Refuses extrapolation outside the declared temperature bounds (ADR 0007).
    """
    material = model.materials.get(material_name)
    if material is None or not material.allowable_stress:
        return None
    schedule = sorted(
        (float(temperature), float(stress))
        for temperature, stress in material.allowable_stress.items()
    )
    if not schedule:
        return None
    if len(schedule) == 1:
        return schedule[0][1] if abs(temperature_c - schedule[0][0]) <= 1e-9 else None
    low, high = schedule[0][0], schedule[-1][0]
    if temperature_c < low - 1e-9 or temperature_c > high + 1e-9:
        return None
    for (left_t, left_s), (right_t, right_s) in zip(schedule, schedule[1:]):
        if left_t - 1e-9 <= temperature_c <= right_t + 1e-9:
            if abs(right_t - left_t) <= 1e-12:
                return min(left_s, right_s)
            ratio = (temperature_c - left_t) / (right_t - left_t)
            return left_s + (right_s - left_s) * ratio
    return None


def allowable_unavailable_reason(
    model: TubaModel,
    material_name: str,
    temperature_c: float,
) -> str:
    material = model.materials.get(material_name)
    if material is None:
        return f"element has no material ({material_name!r})"
    if not material.allowable_stress:
        return f"material {material_name!r} declares no allowable stress schedule"
    span = sorted(float(temperature) for temperature in material.allowable_stress)
    return (
        f"case temperature {format_celsius(temperature_c)} is outside the "
        f"{format_celsius(span[0])} to {format_celsius(span[-1])} schedule for {material_name!r}"
    )


def compact_result_state_metadata(state: ResultState) -> dict[str, Any]:
    """Strip dense sample arrays from result-state metadata while keeping counts and file refs."""
    metadata = dict(state.metadata)
    subpoints = metadata.pop("tuyau_subpoints", None)
    if isinstance(subpoints, list):
        metadata["tuyau_subpoint_count"] = len(subpoints)
        source_file = state.files.get("tuyau_subpoints") or state.files.get("sieq")
        if source_file:
            metadata["tuyau_subpoints_file"] = source_file
    volume_values = metadata.pop("volume_von_mises", None)
    if isinstance(volume_values, dict):
        metadata["volume_von_mises_count"] = len(volume_values)
        source_file = state.files.get("sieq")
        if source_file:
            metadata["volume_von_mises_file"] = source_file
    shell_samples = metadata.pop("shell_stress_samples", None)
    if isinstance(shell_samples, list):
        metadata["shell_stress_sample_count"] = len(shell_samples)
        if source_file := state.files.get("sieq"):
            metadata["shell_stress_samples_file"] = source_file
    return metadata


def compact_result_state_payload(state: ResultState) -> dict[str, Any]:
    """Compact a serialized ``ResultState`` for scene overlays without dense volume tables."""
    payload = state.to_dict()
    metadata = compact_result_state_metadata(state)
    if metadata.get("volume_analysis"):
        metadata["volume_displacement_count"] = len(payload.get("node_displacements", {}))
        metadata["volume_reaction_node_count"] = len(payload.get("node_reactions", {}))
        payload["node_displacements"] = {}
        payload["node_reactions"] = {}
    payload["metadata"] = metadata
    return payload
