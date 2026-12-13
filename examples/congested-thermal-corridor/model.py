"""Congested 3D thermal corridor: DN100 hot U-loop clearing equipment and cable tray."""

from tuba import Model

LOOP_DEPTH_Y_M = 2.4
LOOP_WIDTH_X_M = 4.0
BEND_R_M = 0.3

model = Model("CongestedThermalCorridor")
model.add_material(
    "P265GH",
    E=2.1e11,
    nu=0.3,
    rho=7850.0,
    alpha=1.2e-5,
    allowable_stress={20.0: 170e6, 150.0: 155e6, 250.0: 140e6},
)
model.add_pipe_section("DN100", OD=0.1143, WT=0.00602)
model.define_operation(
    "Operating",
    gravity=True,
    pressure=1.6e6,
    temperature=220.0,
    ref_temperature=20.0,
)

# Equipment skid on -Y and overhead cable tray on +Z leave the +Y corridor clear.
model.add_obstacle(id="pump_skid", type="cuboid", min_point=[3.0, -2.0, -1.0], max_point=[7.0, -0.35, 1.5])
model.add_obstacle(id="overhead_tray", type="cuboid", min_point=[2.5, -0.5, 0.85], max_point=[7.5, 2.5, 1.35])

with model.pipe(section="DN100", material="P265GH", route="HOT-101") as pipe:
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
