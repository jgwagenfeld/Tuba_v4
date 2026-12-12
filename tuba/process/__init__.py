"""Typed process circuits beside Tuba's structural model."""

from tuba.process.dexpi import DexpiImport, import_dexpi_segment
from tuba.process.hydraulics import HydraulicResults, HydraulicSegmentResult
from tuba.process.modelica import OpenModelicaBackend
from tuba.process.network import (
    BoundFlowSegment,
    BoundProcessNetwork,
    Connection,
    FixedLossComponent,
    HydraulicRequirements,
    MassFlowSource,
    OperatingScenario,
    PipeComponent,
    PressureSink,
    ProcessNetwork,
)
from tuba.process.pandapipes import PandapipesBackend
from tuba.process.pid import (
    EquipmentDefinition,
    Instrument,
    PidDefinition,
    SignalConnection,
)
from tuba.process.structural import (
    WALL_TEMPERATURE_MODEL,
    StructuralLoadMapping,
    apply_fluid_loads,
)

__all__ = [
    "BoundFlowSegment", "BoundProcessNetwork", "Connection", "FixedLossComponent",
    "HydraulicRequirements", "MassFlowSource", "OperatingScenario", "PipeComponent",
    "PressureSink", "ProcessNetwork", "EquipmentDefinition", "Instrument", "PidDefinition", "SignalConnection",
    "HydraulicResults", "HydraulicSegmentResult", "OpenModelicaBackend", "PandapipesBackend",
    "StructuralLoadMapping", "WALL_TEMPERATURE_MODEL", "apply_fluid_loads",
    "DexpiImport", "import_dexpi_segment",
]
