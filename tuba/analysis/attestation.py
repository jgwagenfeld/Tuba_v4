"""Code_Aster execution attestation schema, inventory rules, and trust verdicts."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping, Sequence
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from tuba.analysis.provenance import (
    CODE_ASTER_COMPILER_ID,
    MIXED_CODE_ASTER_COMPILER_ID,
    VOLUME_CODE_ASTER_COMPILER_ID,
    SolverInputIdentity,
    require_matching_solver_input_identities,
)

ATTESTED_CODE_ASTER_FILES = (
    "study.comm", "study.mail", "study.export", "study_manifest.json",
    "study_tuba_fem.json", "study.mess", "study.rmed", "study_depl.csv",
    "study_effo.csv", "study_reac.csv", "study_sieq.csv",
)
#: Extra artifacts a load case compiled with ``buckling=`` also produces. Keyed
#: off ``compiler_inputs`` exactly as ``contact_law`` is, so a buckling study keeps
#: the ordinary beam compiler id and still gets its own artifact inventory.
BUCKLING_ATTESTED_CODE_ASTER_FILES = (
    "study_buckling.json", "study_buckling_modes.csv",
)
VOLUME_ATTESTED_CODE_ASTER_FILES = (
    "study.comm", "study.med", "study.export", "study_manifest.json",
    "study_tuba_fem.json", "study.mess", "study.rmed", "study_depl.csv",
    "study_reac.csv", "study_sieq.csv",
)
_EXECUTION_ATTESTATION_SCHEMA = "tuba.code_aster_execution.v1"
_SOLVER_VERSION_PATTERN = re.compile(r"\bVersion\s+(\d+(?:\.\d+)+)\b")
_EXECUTION_ATTESTATION_FIELDS = frozenset(
    {
        "schema_version", "solver_name", "solver_version", "execution_method",
        "solved_at", "solver_input_identity", "artifacts",
    }
)
_SOLVER_INPUT_IDENTITY_FIELDS = frozenset({"fingerprint", "load_case", "schema_id", "compiler_id"})
_ARTIFACT_INTEGRITY_FIELDS = frozenset({"size_bytes", "sha256"})


def _file_integrity(path: Path) -> dict[str, int | str]:
    if not path.is_file():
        raise ValueError(f"Cannot attest Code_Aster execution: missing required artifact {path.name}.")
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return {"size_bytes": path.stat().st_size, "sha256": digest.hexdigest()}


def _attestation_identity(value: Any, source: str | Path) -> SolverInputIdentity:
    if not isinstance(value, Mapping):
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: solver_input_identity is required.")
    _require_exact_fields(value, _SOLVER_INPUT_IDENTITY_FIELDS, "solver_input_identity", source)
    if any(not isinstance(value[key], str) or not value[key] for key in _SOLVER_INPUT_IDENTITY_FIELDS):
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: solver_input_identity is required.")
    return SolverInputIdentity.from_dict(dict(value))


def _validate_solved_at(value: Any, source: str | Path) -> None:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: solved_at must be a UTC timestamp.")
    try:
        datetime.fromisoformat(f"{value[:-1]}+00:00")
    except ValueError as exc:
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: solved_at is invalid.") from exc


def _require_exact_fields(
    value: Mapping[str, Any],
    fields: frozenset[str],
    label: str,
    source: str | Path,
) -> None:
    unknown = sorted(set(value) - fields)
    missing = sorted(fields - set(value))
    if unknown or missing:
        details = []
        if unknown:
            details.append(f"unknown fields: {', '.join(unknown)}")
        if missing:
            details.append(f"missing fields: {', '.join(missing)}")
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: {label} has {'; '.join(details)}.")


def expected_code_aster_artifact_files(
    study_metadata: Mapping[str, Any],
    *,
    compiler_id: str,
) -> tuple[str, ...]:
    """Return the exact inventory selected by a consistent compiler/metadata pair."""
    mixed_analysis = bool(study_metadata.get("mixed_analysis"))
    volume_analysis = bool(study_metadata.get("volume_analysis"))
    if compiler_id not in {
        CODE_ASTER_COMPILER_ID,
        MIXED_CODE_ASTER_COMPILER_ID,
        VOLUME_CODE_ASTER_COMPILER_ID,
    }:
        raise ValueError(f"Unknown Code_Aster compiler identity {compiler_id!r}.")
    contradictory = (
        compiler_id == CODE_ASTER_COMPILER_ID and (mixed_analysis or volume_analysis)
        or compiler_id == MIXED_CODE_ASTER_COMPILER_ID and not mixed_analysis
        or compiler_id == VOLUME_CODE_ASTER_COMPILER_ID and (mixed_analysis or not volume_analysis)
    )
    if contradictory:
        raise ValueError(
            f"Code_Aster compiler identity {compiler_id!r} contradicts study analysis metadata."
        )
    compiler_inputs = study_metadata.get("compiler_inputs", {})
    if not isinstance(compiler_inputs, Mapping):
        raise ValueError("Code_Aster compiler_inputs metadata must be an object.")
    if "line_force_exported" in study_metadata and not isinstance(study_metadata["line_force_exported"], bool):
        raise ValueError("Code_Aster line_force_exported metadata must be a boolean.")
    contact_files: tuple[str, ...] = ()
    if "contact_law" in compiler_inputs:
        contact_law = compiler_inputs["contact_law"]
        if not isinstance(contact_law, str) or not contact_law.strip():
            raise ValueError("Code_Aster contact_law metadata must be a nonempty string.")
        contact_files = ("study_contact.json",)
    if not volume_analysis:
        files = ATTESTED_CODE_ASTER_FILES
        if study_metadata.get("pipe_stress_exported") is False:
            files = tuple(name for name in files if name != "study_sieq.csv")
    else:
        line_files = ("study_effo.csv",) if study_metadata.get("line_force_exported", mixed_analysis) else ()
        files = VOLUME_ATTESTED_CODE_ASTER_FILES + line_files + (
            ("study_sigm.csv",) if study_metadata.get("tensor_stress_exported", True) else ()
        )
    if "buckling" in compiler_inputs:
        if volume_analysis:
            raise ValueError(
                "Buckling analysis is a 1D beam-study capability; a volume study declares no "
                "buckling compiler input, and accepting one would attest artifacts that no "
                "export produces."
            )
        buckling = compiler_inputs["buckling"]
        if not isinstance(buckling, Mapping) or not buckling:
            raise ValueError("Code_Aster buckling compiler_inputs metadata must be a nonempty object.")
        if not buckling.get("mode_shapes", True):
            files = files + ("study_buckling.json",)
        else:
            files = files + BUCKLING_ATTESTED_CODE_ASTER_FILES
    if "beam_stress" in compiler_inputs:
        # Frame members' SIPO_ELNO table (parse_sipo_table), in 1D and mixed runs alike.
        files = files + ("study_sipo.csv",)
    return files + contact_files


def attested_code_aster_files(work_dir: str | Path) -> tuple[str, ...]:
    """Return the artifact inventory for the study compiler recorded in its manifest."""
    manifest_path = Path(work_dir) / "study_manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"Invalid Code_Aster study manifest {manifest_path}: {exc}") from exc
    if not isinstance(manifest, Mapping):
        raise ValueError(f"Invalid Code_Aster study manifest {manifest_path}: expected an object.")
    study = manifest.get("study")
    if not isinstance(study, Mapping):
        raise ValueError(f"Invalid Code_Aster study manifest {manifest_path}: study is required.")
    metadata = study.get("metadata")
    if not isinstance(metadata, Mapping):
        raise ValueError(f"Invalid Code_Aster study manifest {manifest_path}: metadata is required.")
    identity = _attestation_identity(study.get("solver_input_identity"), manifest_path)
    return expected_code_aster_artifact_files(metadata, compiler_id=identity.compiler_id)


def validate_code_aster_execution_attestation_payload(
    payload: Any,
    *,
    expected_artifacts: Sequence[str],
    source: str | Path = "payload",
) -> SolverInputIdentity:
    """Validate a portable Code_Aster attestation payload without reading files."""
    if not isinstance(payload, Mapping):
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: expected an object.")
    _require_exact_fields(payload, _EXECUTION_ATTESTATION_FIELDS, "attestation", source)
    if payload.get("schema_version") != _EXECUTION_ATTESTATION_SCHEMA:
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: unsupported schema_version.")
    if payload.get("solver_name") != "Code_Aster":
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: solver_name must be Code_Aster.")
    if not isinstance(payload.get("solver_version"), str) or not _SOLVER_VERSION_PATTERN.fullmatch(
        f"Version {payload.get('solver_version', '')}"
    ):
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: solver_version is required.")
    if not isinstance(payload.get("execution_method"), str) or not payload["execution_method"]:
        raise ValueError(f"Invalid Code_Aster execution attestation {source}: execution_method is required.")
    _validate_solved_at(payload.get("solved_at"), source)
    identity = _attestation_identity(payload.get("solver_input_identity"), source)
    artifact_names = tuple(expected_artifacts)
    artifacts = payload.get("artifacts")
    if not artifact_names or not isinstance(artifacts, Mapping) or set(artifacts) != set(artifact_names):
        raise ValueError(
            f"Invalid Code_Aster execution attestation {source}: required artifact inventory does not match."
        )
    for filename in artifact_names:
        expected = artifacts[filename]
        if not isinstance(expected, Mapping):
            raise ValueError(
                f"Invalid Code_Aster execution attestation {source}: {filename} integrity record is invalid."
            )
        _require_exact_fields(expected, _ARTIFACT_INTEGRITY_FIELDS, f"{filename} integrity record", source)
        if (
            isinstance(expected["size_bytes"], bool)
            or not isinstance(expected["size_bytes"], int)
            or expected["size_bytes"] < 0
        ):
            raise ValueError(
                f"Invalid Code_Aster execution attestation {source}: {filename} size_bytes is invalid."
            )
        if not isinstance(expected["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", expected["sha256"]):
            raise ValueError(f"Invalid Code_Aster execution attestation {source}: {filename} sha256 is invalid.")
    return identity


def load_code_aster_execution_attestation(work_dir: str | Path) -> dict[str, Any] | None:
    """Load and integrity-check a solve attestation, if this artifact directory has one."""
    root = Path(work_dir)
    path = root / "study_execution.json"
    if not path.exists():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"Invalid Code_Aster execution attestation {path}: {exc}") from exc
    artifact_names = attested_code_aster_files(root)
    validate_code_aster_execution_attestation_payload(
        payload,
        expected_artifacts=artifact_names,
        source=path,
    )
    artifacts = payload["artifacts"]
    for filename in artifact_names:
        expected = artifacts[filename]
        actual = _file_integrity(root / filename)
        if expected.get("size_bytes") != actual["size_bytes"]:
            raise ValueError(f"Code_Aster execution attestation {path}: {filename} size does not match.")
        if expected.get("sha256") != actual["sha256"]:
            raise ValueError(f"Code_Aster execution attestation {path}: {filename} hash does not match.")
    return payload


def validate_code_aster_execution_attestation(
    work_dir: str | Path,
    *,
    study_identity: SolverInputIdentity | None,
    mesh_identity: SolverInputIdentity | None,
    sidecar_identity: SolverInputIdentity | None,
) -> dict[str, Any] | None:
    """Require an attested solve, when present, to bind to every artifact identity."""
    payload = load_code_aster_execution_attestation(work_dir)
    if payload is None:
        return None
    attestation_identity = SolverInputIdentity.from_dict(payload["solver_input_identity"])
    for context, identity in (
        ("Code_Aster study", study_identity),
        ("Code_Aster analysis mesh", mesh_identity),
        ("Code_Aster sidecar", sidecar_identity),
    ):
        if identity is None:
            raise ValueError(f"Attested Code_Aster execution requires a non-null solver input identity on the {context}.")
        require_matching_solver_input_identities(
            attestation_identity,
            identity,
            context=f"Code_Aster execution attestation and {context}",
        )
    return payload


def execution_trust(attestation: Mapping[str, Any] | None) -> Literal["verified", "unverified"]:
    """The one trust judgement (spec decision 17): ``"verified"`` or ``"unverified"``.

    A run is verified when it has a validated attestation, whose artifact inventory is then
    complete for its profile, and Code_Aster did not run through Docker.
    """
    if attestation is None or attestation.get("execution_method") == "docker":
        return "unverified"
    return "verified"
