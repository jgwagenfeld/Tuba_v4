"""Multi-constraint frozen piping benchmarks (L3-L5) for agentic design campaigns.

Each benchmark provides a realistic procedural starter ``model.py``, a matching
``study.py``, frozen engineering ``requirements``, and a reference feasible
revision so campaigns can measure feasibility rate, Code_Aster solve count,
wall-clock time, and objective quality with and without physics diagnosis.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .contracts import json_copy


@dataclass(frozen=True)
class AgenticBenchmark:
    id: str
    title: str
    description: str
    starter_model_py: str
    study_py: str
    requirements: dict[str, Any]
    reference_feasible_model_py: str


_CONGESTED_STARTER = '''"""Congested 3D thermal corridor starter (infeasible baseline: straight hot run)."""
from tuba import Model

CLEARANCE_HEIGHT_M = 0.0
SPAN_X_M = 10.0

model = Model("CongestedThermalCorridor")
model.add_material("P265GH", E=2.1e11, nu=0.3, rho=7850.0, alpha=1.2e-5)
model.add_pipe_section("DN100", OD=0.1143, WT=0.00602)
model.define_operation("Operating", gravity=True, pressure=0.0, temperature=220.0, ref_temperature=20.0)

# Equipment box sitting on the -Y side; +Y corridor is open up to Y = 3.2 m.
model.add_obstacle(id="pump_skid", type="cuboid", min_point=[3.0, -2.0, -1.0], max_point=[7.0, -0.35, 1.5])
model.add_obstacle(id="overhead_tray", type="cuboid", min_point=[2.5, -0.5, 0.85], max_point=[7.5, 2.5, 1.35])

with model.pipe(section="DN100", material="P265GH") as pipe:
    pipe.start([0.0, 0.0, 0.0], support="anchor")
    pipe.run(SPAN_X_M)
    pipe.end(support="anchor")
'''

_CONGESTED_REFERENCE = '''"""Congested 3D thermal corridor feasible revision: +Y expansion U-loop clearing obstacles."""
from tuba import Model

LOOP_DEPTH_Y_M = 2.4
LOOP_WIDTH_X_M = 4.0
BEND_R_M = 0.3

model = Model("CongestedThermalCorridor")
model.add_material("P265GH", E=2.1e11, nu=0.3, rho=7850.0, alpha=1.2e-5)
model.add_pipe_section("DN100", OD=0.1143, WT=0.00602)
model.define_operation("Operating", gravity=True, pressure=0.0, temperature=220.0, ref_temperature=20.0)

model.add_obstacle(id="pump_skid", type="cuboid", min_point=[3.0, -2.0, -1.0], max_point=[7.0, -0.35, 1.5])
model.add_obstacle(id="overhead_tray", type="cuboid", min_point=[2.5, -0.5, 0.85], max_point=[7.5, 2.5, 1.35])

with model.pipe(section="DN100", material="P265GH") as pipe:
    pipe.start([0.0, 0.0, 0.0], support="anchor")
    pipe.run(3.0 - BEND_R_M)
    pipe.bend(radius=BEND_R_M, angle=90.0, plane="XY")
    pipe.run(LOOP_DEPTH_Y_M - 2.0 * BEND_R_M)
    pipe.bend(radius=BEND_R_M, angle=-90.0, plane="XY")
    pipe.run(LOOP_WIDTH_X_M - 2.0 * BEND_R_M)
    pipe.bend(radius=BEND_R_M, angle=-90.0, plane="XY")
    pipe.run(LOOP_DEPTH_Y_M - 2.0 * BEND_R_M)
    pipe.bend(radius=BEND_R_M, angle=90.0, plane="XY")
    pipe.run(3.0 - BEND_R_M)
    pipe.end(support="anchor")
'''

_CONGESTED_STUDY = '''"""Frozen Code_Aster study for CongestedThermalCorridor."""
LOAD_CASES = ("Operating",)
SOLVER_OPTIONS = {"pipe_modelization": "POU_D_T", "timeout_seconds": 300}
'''

_RACK_STARTER = '''"""Elevated hot pipe with sliding rests starter (stiff Z-offset baseline)."""
from tuba import Model

model = Model("ElevatedHotOffset")
model.add_material(
    "A106B",
    E=2.03e11,
    nu=0.3,
    rho=7850.0,
    alpha=1.25e-5,
    allowable_stress={20.0: 138e6, 200.0: 138e6, 300.0: 129e6},
)
model.add_pipe_section("DN150", OD=0.1683, WT=0.00711)
model.define_operation("Operating", gravity=True, pressure=0.0, temperature=260.0, ref_temperature=20.0)

model.add_obstacle(id="pipe_bridge_column", type="cuboid", min_point=[4.5, 0.4, -0.5], max_point=[5.5, 1.2, 4.0])

with model.pipe(section="DN150", material="A106B") as pipe:
    pipe.start([0.0, 0.0, 3.0], support="anchor")
    pipe.run(4.0)
    pipe.add_support("rest")
    pipe.run(4.0)
    pipe.add_support("rest")
    pipe.run(4.0)
    pipe.end(support="anchor")
'''

_RACK_REFERENCE = '''"""Elevated hot pipe feasible revision: wide -Y offset loop with sliding rests."""
from tuba import Model

R = 0.45
DEPTH = 3.2

model = Model("ElevatedHotOffset")
model.add_material(
    "A106B",
    E=2.03e11,
    nu=0.3,
    rho=7850.0,
    alpha=1.25e-5,
    allowable_stress={20.0: 138e6, 200.0: 138e6, 300.0: 129e6},
)
model.add_pipe_section("DN150", OD=0.1683, WT=0.00711)
model.define_operation("Operating", gravity=True, pressure=0.0, temperature=260.0, ref_temperature=20.0)

model.add_obstacle(id="pipe_bridge_column", type="cuboid", min_point=[4.5, 0.4, -0.5], max_point=[5.5, 1.2, 4.0])

with model.pipe(section="DN150", material="A106B") as pipe:
    pipe.start([0.0, 0.0, 3.0], support="anchor")
    pipe.run(3.0 - R)
    pipe.bend(radius=R, angle=-90.0, plane="XY")
    pipe.run(DEPTH - 2.0 * R)
    pipe.bend(radius=R, angle=90.0, plane="XY")
    pipe.run(3.0 - R)
    pipe.add_support("rest")
    pipe.run(3.0 - R)
    pipe.bend(radius=R, angle=90.0, plane="XY")
    pipe.run(DEPTH - 2.0 * R)
    pipe.bend(radius=R, angle=-90.0, plane="XY")
    pipe.run(3.0 - R)
    pipe.end(support="anchor")
'''

_RACK_STUDY = '''"""Frozen Code_Aster study for ElevatedHotOffset."""
LOAD_CASES = ("Operating",)
SOLVER_OPTIONS = {"pipe_modelization": "POU_D_T", "timeout_seconds": 300}
'''

_COUPLED_STARTER = '''"""Coupled pandapipes + Code_Aster starter (undersized DN50 bore fails velocity & dP)."""
from tuba import Model
from tuba.process import BoundProcessNetwork
from tuba.process.network import (
    Connection,
    FixedLossComponent,
    HydraulicRequirements,
    MassFlowSource,
    OperatingScenario,
    PipeComponent,
    PressureSink,
    ProcessNetwork,
)

OD_M, WT_M = 0.0603, 0.00391  # DN50 starter: fails 3.0 m/s velocity & 600 kPa source pressure
OFFSET_Y_M = 0.8
BEND_R_M = 0.25

model = Model("CoupledHydraulicThermal")
model.add_material(
    "P235GH",
    E=2.1e11,
    nu=0.3,
    rho=7850.0,
    alpha=1.2e-5,
    allowable_stress={20.0: 150e6, 100.0: 142e6, 200.0: 128e6},
)
model.add_pipe_section("WaterPipe", OD=OD_M, WT=WT_M)

with model.pipe("WaterPipe", "P235GH", route="L-101") as pipe:
    pipe.start([0.0, 0.0, 0.0], support="anchor")
    pipe.run(2.5)
    pipe.bend(radius=BEND_R_M, angle=90.0, plane="XY")
    pipe.run(OFFSET_Y_M)
    pipe.bend(radius=BEND_R_M, angle=-90.0, plane="XY")
    pipe.run(1.25)
    pipe.add_support("guide", direction=[0, 0, 1])
    pipe.run(1.25)
    pipe.bend(radius=BEND_R_M, angle=-90.0, plane="XY")
    pipe.run(OFFSET_Y_M)
    pipe.bend(radius=BEND_R_M, angle=90.0, plane="XY")
    pipe.run(2.5)
    pipe.end(support="anchor")

network = ProcessNetwork(
    "CoupledWaterCircuit",
    components=(
        MassFlowSource("SRC-101", "SRC-101.out"),
        PipeComponent(
            "L-101",
            "L-101.in",
            "L-101.out",
            "L-101",
            roughness_m=4.6e-5,
            bend_loss_coefficient=0.2,
            bend_loss_source="Benchmark assumption: excess zeta per bend",
        ),
        FixedLossComponent(
            "V-101",
            "V-101.in",
            "V-101.out",
            bore_m=model.sections["WaterPipe"].ID,
            loss_coefficient=5.0,
            loss_source="Benchmark downstream valve loss",
            mechanical_domain="external",
        ),
        PressureSink("SNK-101", "SNK-101.in"),
    ),
    connections=(
        Connection("SRC-101.out", "L-101.in"),
        Connection("L-101.out", "V-101.in"),
        Connection("V-101.out", "SNK-101.in"),
    ),
)
scenario = OperatingScenario(
    "WaterOperating",
    mass_flow_kg_s=10.0,
    source_temperature_k=353.15,  # 80 C hot water
    sink_pressure_pa=300_000.0,
    external_pressure_pa=101_325.0,
    mechanical_reference_temperature_k=293.15,
)
requirements = HydraulicRequirements(
    "WaterRequirements",
    max_velocity_m_s=3.0,
    min_delivered_mass_flow_kg_s=10.0,
    max_source_pressure_pa=600_000.0,
    min_sink_pressure_pa=300_000.0,
)
process: BoundProcessNetwork = network.bind(model, scenario, requirements)
'''

_COUPLED_REFERENCE = '''"""Coupled pandapipes + Code_Aster feasible revision: DN80 bore + 2.0 m expansion offset."""
from tuba import Model
from tuba.process import BoundProcessNetwork
from tuba.process.network import (
    Connection,
    FixedLossComponent,
    HydraulicRequirements,
    MassFlowSource,
    OperatingScenario,
    PipeComponent,
    PressureSink,
    ProcessNetwork,
)

OD_M, WT_M = 0.0889, 0.00549  # DN80: satisfies continuity ID >= 65 mm (< 3.0 m/s)
OFFSET_Y_M = 2.2
BEND_R_M = 0.45

model = Model("CoupledHydraulicThermal")
model.add_material(
    "P235GH",
    E=2.1e11,
    nu=0.3,
    rho=7850.0,
    alpha=1.2e-5,
    allowable_stress={20.0: 150e6, 100.0: 142e6, 200.0: 128e6},
)
model.add_pipe_section("WaterPipe", OD=OD_M, WT=WT_M)

with model.pipe("WaterPipe", "P235GH", route="L-101") as pipe:
    pipe.start([0.0, 0.0, 0.0], support="anchor")
    pipe.run(2.5)
    pipe.bend(radius=BEND_R_M, angle=90.0, plane="XY")
    pipe.run(OFFSET_Y_M)
    pipe.bend(radius=BEND_R_M, angle=-90.0, plane="XY")
    pipe.run(1.25)
    pipe.add_support("guide", direction=[0, 0, 1])
    pipe.run(1.25)
    pipe.bend(radius=BEND_R_M, angle=-90.0, plane="XY")
    pipe.run(OFFSET_Y_M)
    pipe.bend(radius=BEND_R_M, angle=90.0, plane="XY")
    pipe.run(2.5)
    pipe.end(support="anchor")

network = ProcessNetwork(
    "CoupledWaterCircuit",
    components=(
        MassFlowSource("SRC-101", "SRC-101.out"),
        PipeComponent(
            "L-101",
            "L-101.in",
            "L-101.out",
            "L-101",
            roughness_m=4.6e-5,
            bend_loss_coefficient=0.2,
            bend_loss_source="Benchmark assumption: excess zeta per bend",
        ),
        FixedLossComponent(
            "V-101",
            "V-101.in",
            "V-101.out",
            bore_m=model.sections["WaterPipe"].ID,
            loss_coefficient=5.0,
            loss_source="Benchmark downstream valve loss",
            mechanical_domain="external",
        ),
        PressureSink("SNK-101", "SNK-101.in"),
    ),
    connections=(
        Connection("SRC-101.out", "L-101.in"),
        Connection("L-101.out", "V-101.in"),
        Connection("V-101.out", "SNK-101.in"),
    ),
)
scenario = OperatingScenario(
    "WaterOperating",
    mass_flow_kg_s=10.0,
    source_temperature_k=353.15,  # 80 C hot water
    sink_pressure_pa=300_000.0,
    external_pressure_pa=101_325.0,
    mechanical_reference_temperature_k=293.15,
)
requirements = HydraulicRequirements(
    "WaterRequirements",
    max_velocity_m_s=3.0,
    min_delivered_mass_flow_kg_s=10.0,
    max_source_pressure_pa=600_000.0,
    min_sink_pressure_pa=300_000.0,
)
process: BoundProcessNetwork = network.bind(model, scenario, requirements)
'''

_COUPLED_STUDY = '''"""Frozen coupled pandapipes + Code_Aster TUYAU_3M study for CoupledHydraulicThermal."""
LOAD_CASES = ("WaterOperating",)
SOLVER_OPTIONS = {"pipe_modelization": "TUYAU_3M", "timeout_seconds": 300}
WALL_TEMPERATURE_MODEL = "bulk-fluid-equals-wall-steady"
'''

BENCHMARKS: dict[str, AgenticBenchmark] = {
    "congested-thermal-corridor-v1": AgenticBenchmark(
        id="congested-thermal-corridor-v1",
        title="Congested 3D Thermal Corridor",
        description=(
            "DN100 hot line (220 C, gravity, POU_D_T) between fixed anchors across an obstacle-bounded "
            "corridor; requires cold & operating clearance, nozzle force/moment limits, and bounded displacement."
        ),
        starter_model_py=_CONGESTED_STARTER,
        study_py=_CONGESTED_STUDY,
        requirements={
            "operations": ["Operating"],
            "cold_clearance_m": 0.15,
            "operating_clearance_m": 0.10,
            "operating_envelope": "bare",
            "reaction_force_limits_n": {"*": 12000.0},
            "reaction_moment_limits_nm": {"*": 12000.0},
            "max_displacement_m": {"*": 0.08},
            "centerline_bounds_m": [[-0.5, -2.5, -0.5], [10.5, 3.2, 0.75]],
            "fixed_endpoints": {"N0": [0.0, 0.0, 0.0]},
            "max_elements": 40,
        },
        reference_feasible_model_py=_CONGESTED_REFERENCE,
    ),
    "elevated-hot-offset-v1": AgenticBenchmark(
        id="elevated-hot-offset-v1",
        title="Elevated Hot Pipe Offset With Sliding Rests",
        description=(
            "DN150 elevated hot line (260 C, gravity, POU_D_T) with interior rest supports clearing a "
            "bridge column obstacle on +Y; requires nozzle reaction and vertical sag limits."
        ),
        starter_model_py=_RACK_STARTER,
        study_py=_RACK_STUDY,
        requirements={
            "operations": ["Operating"],
            "cold_clearance_m": 0.10,
            "operating_clearance_m": 0.05,
            "operating_envelope": "bare",
            "reaction_force_limits_n": {"*": 25000.0},
            "reaction_moment_limits_nm": {"*": 25000.0},
            "max_displacement_m": {"*": 0.10},
            "centerline_bounds_m": [[-0.5, -4.0, 2.0], [12.5, 1.5, 4.0]],
            "max_elements": 40,
        },
        reference_feasible_model_py=_RACK_REFERENCE,
    ),
    "coupled-hydraulic-thermal-v1": AgenticBenchmark(
        id="coupled-hydraulic-thermal-v1",
        title="Coupled Pandapipes + Code_Aster Loop",
        description=(
            "Steady hot-water circuit (10 kg/s, 80 C, 300 kPa sink) coupled through pandapipes hydraulics "
            "and Code_Aster TUYAU_3M mechanics: balances bore velocity/dP limits against anchor loads and "
            "user-supplied allowable stress screening."
        ),
        starter_model_py=_COUPLED_STARTER,
        study_py=_COUPLED_STUDY,
        requirements={
            "operations": ["WaterOperating"],
            "wall_temperature_model": "bulk-fluid-equals-wall-steady",
            "cold_clearance_m": 0.0,
            "reaction_force_limits_n": {"*": 10000.0},
            "reaction_moment_limits_nm": {"*": 10000.0},
            "max_displacement_m": {"*": 0.05},
            "max_user_stress_ratio": 1.0,
            "centerline_bounds_m": [[-0.5, -0.5, -0.5], [10.0, 3.8, 0.5]],
            "max_pipe_length_m": 16.0,
            "max_elements": 35,
        },
        reference_feasible_model_py=_COUPLED_REFERENCE,
    ),
}

BENCHMARK_IDS: tuple[str, ...] = tuple(BENCHMARKS)


def get_benchmark(benchmark_id: str) -> AgenticBenchmark:
    if benchmark_id not in BENCHMARKS:
        raise ValueError(f"Unknown benchmark_id {benchmark_id!r}; expected one of {BENCHMARK_IDS}")
    return BENCHMARKS[benchmark_id]


def materialize_benchmark(benchmark_id: str, project_dir: str | Path) -> dict[str, Any]:
    """Write a benchmark's starter model.py and frozen study.py into a fresh project directory."""
    spec = get_benchmark(benchmark_id)
    root = Path(project_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    (root / "model.py").write_text(spec.starter_model_py, encoding="utf-8")
    (root / "study.py").write_text(spec.study_py, encoding="utf-8")
    return json_copy(
        {
            "benchmark_id": spec.id,
            "title": spec.title,
            "description": spec.description,
            "project_root": str(root),
            "requirements": spec.requirements,
        }
    )
