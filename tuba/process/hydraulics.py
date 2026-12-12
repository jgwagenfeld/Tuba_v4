"""Backend-neutral hydraulic result records, verification, and subset guards."""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .network import BoundProcessNetwork

MODELICA_VERSION = "4.1.0"
MEDIUM = "Modelica.Media.Water.ConstantPropertyLiquidWater"
LIMITATIONS = (
    "Forward, fully filled, single-phase constant-property liquid water only",
    "273.15 <= temperature <= 353.15 K and 100000 <= absolute pressure <= 10000000 Pa",
    "Steady serial circuit; no storage, transients, reverse flow, pumps or branches",
    "Measured bend arc contributes distributed friction; declared bend excess loss is applied once",
    "Fixed-loss data remain declared correlations, not calibrated equipment characteristics",
    "Hydraulic evaluation alone provides no Code_Aster or piping-code acceptance",
)

_RawVerifier = Callable[["HydraulicResults", "BoundProcessNetwork"], tuple]
_RAW_VERIFIERS: dict[str, _RawVerifier] = {}


def register_hydraulic_verifier(solver: str, verifier: _RawVerifier) -> None:
    """Register a raw-output verifier for a named hydraulic backend."""
    _RAW_VERIFIERS[solver.lower()] = verifier


@dataclass(frozen=True)
class HydraulicSegmentResult:
    segment_id: str
    component_id: str
    element_id: str | None
    pressure_in_pa: float
    pressure_out_pa: float
    mass_flow_kg_s: float
    temperature_k: float
    density_kg_m3: float
    dynamic_viscosity_pa_s: float
    velocity_m_s: float


@dataclass(frozen=True)
class _ExecutionReceipt:
    result_sha256: str
    manifest_sha256: str


@dataclass(frozen=True)
class HydraulicResults:
    """Serializable measurements; only solve-issued, matching evidence verifies.

    Constructing this record does not qualify a simulation. The mechanical
    mapper must call ``verify_for(bound)`` before consuming any measurement.
    """

    scenario_id: str
    bound_fingerprint: str
    geometry_fingerprint: str
    segments: tuple[HydraulicSegmentResult, ...]
    port_pressures_pa: dict[str, float]
    source_pressure_pa: float
    sink_pressure_pa: float
    mass_flow_kg_s: float
    artifacts: dict[str, dict[str, str]]
    provenance: dict
    manifest_path: str
    limitations: tuple[str, ...] = LIMITATIONS
    _receipt: _ExecutionReceipt | None = field(default=None, init=False, repr=False, compare=False)

    def to_dict(self) -> dict:
        result = asdict(self)
        result.pop("_receipt")
        result["schema"] = "tuba.process.hydraulic-results.v1"
        return result

    def verify_for(self, bound: BoundProcessNetwork) -> None:
        """Reject constructed, changed, stale, missing or altered evidence."""
        if self._receipt is None or _json_sha(self.to_dict()) != self._receipt.result_sha256:
            raise ValueError("Hydraulic results are not unchanged solve-issued evidence")
        if (
            self.bound_fingerprint != bound.fingerprint
            or self.geometry_fingerprint != bound.geometry_fingerprint
            or self.scenario_id != bound.scenario.id
        ):
            raise ValueError("Hydraulic results are stale for this network/scenario")
        manifest_path = Path(self.manifest_path)
        if not manifest_path.is_file() or _sha(manifest_path) != self._receipt.manifest_sha256:
            raise ValueError("Hydraulic execution manifest is missing or modified")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest.get("status") != "succeeded" or manifest.get("results") != _json_value(self.to_dict()):
            raise ValueError("Hydraulic execution manifest does not establish successful evaluation")
        for name, artifact in self.artifacts.items():
            path = Path(artifact["path"])
            if not path.is_file() or _sha(path) != artifact["sha256"]:
                raise ValueError(f"Hydraulic {name} artifact is missing or modified")
        network_path = Path(self.artifacts["network"]["path"])
        if json.loads(network_path.read_text(encoding="utf-8")) != _json_value(bound.to_dict()):
            raise ValueError("Hydraulic network artifact does not match this bound network")
        solver = self.provenance.get("solver", "OpenModelica").lower()
        verifier = _RAW_VERIFIERS.get(solver)
        if verifier is None:
            raise ValueError(f"Unsupported hydraulic solver provenance: {solver}")
        parsed = verifier(self, bound)
        if parsed != (
            self.segments,
            self.port_pressures_pa,
            self.source_pressure_pa,
            self.sink_pressure_pa,
            self.mass_flow_kg_s,
        ):
            raise ValueError("Hydraulic measurements do not match their raw solver outputs")


def _json_value(value):
    return json.loads(json.dumps(value, sort_keys=True, allow_nan=False))


def _json_sha(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, allow_nan=False).encode()).hexdigest()


def _sha(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _validate_subset(bound: BoundProcessNetwork) -> None:
    scenario = bound.scenario
    if scenario.medium != MEDIUM:
        raise ValueError(f"Supported medium is exactly {MEDIUM}")
    if not 273.15 <= scenario.source_temperature_k <= 353.15:
        raise ValueError("Supported single-phase temperature is 273.15..353.15 K")
    if not 100_000 <= scenario.sink_pressure_pa <= 10_000_000:
        raise ValueError("Supported absolute sink pressure is 100000..10000000 Pa")
    if not math.isfinite(scenario.mass_flow_kg_s) or scenario.mass_flow_kg_s <= 0:
        raise ValueError("Only finite positive forward mass flow is supported")
    if not bound.segments:
        raise ValueError("A bound circuit requires pipe segments")
    for segment in bound.segments:
        for name in ("length_m", "bore_m", "height_change_m", "roughness_m", "local_loss_coefficient"):
            if not math.isfinite(getattr(segment, name)):
                raise ValueError(f"{segment.segment_id}: {name} must be finite")
        if segment.bore_m <= 0 or segment.roughness_m < 0 or segment.local_loss_coefficient < 0:
            raise ValueError(f"{segment.segment_id}: positive bore and nonnegative roughness/loss required")
        if segment.element_id is not None and segment.length_m <= 0:
            raise ValueError(f"{segment.segment_id}: measured pipe length must be positive")
        if segment.element_id is None and (segment.length_m != 0 or segment.local_loss_coefficient <= 0):
            raise ValueError(f"{segment.segment_id}: fixed loss requires zero length and positive coefficient")
        if segment.local_loss_coefficient and not segment.loss_source:
            raise ValueError(f"{segment.segment_id}: local loss requires correlation/source information")
