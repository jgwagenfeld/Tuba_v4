# Modeling

A Tuba model is a typed engineering graph. Materials and cross-sections define elements; nodes and elements define geometry; supports and operations define boundary conditions and loads. Validation checks that graph before a Code_Aster study is written.

## Author in Python

Keep the engineering definition in a readable, procedural `model.py`: named
dimensions, `with model.pipe(...) as pipe:`, functions and loops. Studio, CLI
and MCP load that same source. Authored scripts are executed as-is and are
preserved by generated-script tools. Serialized node/element records describe
compiled model state; they are not the preferred authoring format.

Reusable project structures belong in construction functions in the leading
definitions of `model.py`, or in `units/<name>.py`. Apply separate functions
for a rack, pipe and load configuration rather than copying their bodies.
Make `model` the first parameter, document dimensions and assumptions, and
pass varying sections, materials, sizes and counts as JSON-serializable
parameters. Validate inputs with explicit errors.

Use `assemble(model, "units.frame:build", ...)` to retain a unit's parameters
and created groups. Prefer existing assemblies such as `tuba.assemblies.RackRow`
for reusable geometry. Project-specific construction stays in project units;
MCP's `save_unit` validates them and `apply_unit` applies recorded calls.
After a clash, inspect the groups and unit calls, revise their parameters or
unit code, then verify again before solving.

## Verify before solving

`model.verify()` combines structural validation, join-aware cold-model clashes
and rules into one report. `model.validate()` is the structural subset:

```python
verification = model.verify()
if not verification.passed:
    raise RuntimeError("\n".join(verification.errors))
```

Read `verification.warnings` for advisories. The Studio, CLI and MCP project
solve paths apply the same verification gate and report script-style findings.
Cold verification has no operating displacement; operating-state checks need
imported Code_Aster results. See the [workflow](workflow.md).

## Cross-sections

![Dimensioned pipe, bar, cable, rectangular, and I-beam sections.](assets/figures/sections.svg)

Cross-sections are named definitions referenced by elements. In a pipe section, `OD` is outside diameter and `WT` is wall thickness. Both are meters.

```python
model.add_pipe_section(
    "DN100",
    OD=0.1143,
    WT=0.00602,
    corrosion_allowance=0.001,
)

model.add_rectangular_section(
    "RackTube",
    height_y=0.10,
    height_z=0.08,
    thickness_y=0.006,
    thickness_z=0.006,
)
```

| Type | Required values | Main validation |
| --- | --- | --- |
| `PipeSection` | `OD`, `WT`, optional corrosion allowance | `OD > 0`, `WT > 0`, `2 * WT < OD` |
| `BarSection` | `OD`, `WT` | `OD > 0` |
| `CableSection` | `radius`, optional pretension | `radius > 0` |
| `RectangularSection` | `height_y`, `height_z`, optional wall thicknesses | Positive outside dimensions |
| `IBeamSection` | `profile_name` | Non-empty catalog profile |

During export, pipe and bar sections become circular Code_Aster section data, rectangular sections become rectangular beam data, I-beams use catalog properties, and cables emit area and initial pretension. Wrong section geometry changes stiffness, weight, stress, clearance, and visualization radius.

## Global and Local coordinate systems

All node coordinates use one right-handed global X/Y/Z frame. Every element also has a local triad: local X runs along the member, local Z is the member up direction, and local Y completes the right-handed basis.

![Straight pipe with its local element triad.](assets/figures/element_triad.png)

Section orientation, bend planes, and local axial, shear, bending, and torsion results use this element frame.

## Placement frames

![World frame and a rotated placement frame.](assets/figures/placement_frame.png)

A placement frame retains reusable local geometry, IFC placement, and editing provenance. `axis` is local Z, `ref_direction` is projected to local X, and local Y is computed from Z cross X. Local points map through `origin + basis * point`.

```python
from tuba import Model
from tuba.placements import PlacementFrame

model = Model("Frames")
model.add_placement_frame(
    PlacementFrame(
        id="rack_A",
        origin=(10.0, 0.0, 0.0),
        axis=(0.0, 0.0, 1.0),
        ref_direction=(1.0, 0.0, 0.0),
    )
)

point = model.to_global_point(
    (0.5, 0.0, 0.0),
    frame="placement_frame:rack_A",
)
```

Node coordinates remain model-global even when placement metadata exists. `CoordinateSystem` rejects zero, non-orthogonal, and left-handed axes. `PlacementFrame` rejects colinear `axis` and `ref_direction` values.

### Imported-component model review

The model-review bundle shows a programmatic pipe connected to an imported component, including world and local frames. It contains geometry and model provenance only—**it has no solver results**.

<iframe class="viewer-frame" title="Imported component model review" src="https://jgwagenfeld.github.io/Tuba_v4/viewer/?bundle=imported_component_mixed_demo&amp;embed=1"></iframe>

[Open the imported-component model review](https://jgwagenfeld.github.io/Tuba_v4/viewer/?bundle=imported_component_mixed_demo).

## Pipe builder orientation

The pipe builder is a moving frame. `run` advances along the current direction; bend commands rotate that direction and retain explicit bend geometry.

![A builder route through in-plane and out-of-plane bends.](assets/figures/builder_route.png)

![The straight finite-element chord against the stored circular bend arc.](assets/figures/bend_detail.svg)

| Command | Effect | Common error |
| --- | --- | --- |
| `start(point, support=None)` | Places or reuses the start node | Routing before a start point exists |
| `set_direction(vector)` | Sets the next run direction | Passing a zero vector |
| `run(length)` | Adds a straight pipe element | Using an unintended sign or direction |
| `bend(radius, angle, plane)` | Adds an angle-driven circular bend | Selecting a heading-dependent plane |
| `bend_by_orientation(radius, angle, axis)` | Adds a bend about an explicit global rotation axis | Using a zero or heading-parallel axis |
| `bend_in_plane(radius, angle, normal)` | Adds a bend in a plane with explicit normal | Passing a non-perpendicular normal |
| `bend_to(point, radius, plane_normal)` | Fits a bend to a target point | Impossible target/radius or ambiguous plane |
| `beam(length, twist_angle=0.0)` / `bar(length)` / `cable(length)` | Adds non-pipe structural members along the cursor | Joining frame members with fresh cursor nodes instead of shared `get_or_create_node` joints |
| `end(point=None, support=None)` | Optionally places final point/support and finishes the run | Omitting endpoint coordinate verification |

A bend stores its center, normal, radius, angle, and tangent metadata. The finite-element nodes lie on the tangent-intersection chord while renderers can use the stored true arc.

For `bend(radius, angle, plane="XZ")`, the rotation axis is computed from the **current heading** (`cross(direction, up)`, falling back to `+Y` along `±Z`). A `+90` vertical turn from `+X` turns backwards if called again from `+Z`. For vertical risers and expansion loops, prefer `bend_by_orientation(radius, angle, axis=[...])` so the rotation axis is explicit and unaffected by earlier turns.

## Supports

![Anchor, guide, rest, and spring support glyphs.](assets/figures/supports.png)

Supports are boundary-condition records placed on real nodes. Their geometry is a review aid; the support record drives the solver constraint.

| Support type | Default restraint behavior | Key options |
| --- | --- | --- |
| `anchor` | Fixes all 6 DOFs (`DX, DY, DZ, DRX, DRY, DRZ`) | `imposed_displacement`, `attached_to`, `attachment_mode` |
| `guide` | Restrains translation transverse to the pipe (or explicit `blocked_dof`) | `direction`, `blocked_dof`, `attached_to`, `attachment_mode` |
| `rest` | One-way contact shoe: carries compression, slides with friction, and lifts off | `direction` (outward shoe normal, default `+Z`), `friction_coefficient`, `gap`, `normal_stiffness`, `tangential_stiffness`, `attached_to` |
| `spring` | Elastic restraint on grounded or attached node | `stiffness` or 6-DOF `stiffness_matrix`, `direction`, `attached_to` |
| `hanger` | Vertical / directional suspension restraint | `direction`, `stiffness`, `attached_to` |
| `custom` | Explicit per-DOF restraint mask | `blocked_dof` (`[dx, dy, dz, rx, ry, rz]`), `imposed_displacement`, `mass`, `attached_to`, `attachment_mode` |

A support is fixed in space (**grounded**) unless it names the node it is attached to, such as the rack beam node under a pipe shoe:

```python
model.add_support(pipe_node, "rest", attached_to=rack_node, friction_coefficient=0.3)
```

For an attached support, `attachment_mode` controls how the offset between the two nodes behaves:

- `"rigid_offset"` *(default)* ties the pipe node to the supporting node with the rigid rotation lever arm (`u_pipe = u_support + θ_support × offset`).
- `"dof_equality"` equates the selected global DOFs directly via Code_Aster `LIAISON_DDL` with no lever arm (for bilateral supports without contact, springs, mass, or imposed displacement).

<figure markdown>
  ![Comparison of attachment_mode="rigid_offset" with beam-rotation lever arm versus attachment_mode="dof_equality" direct DOF equality.](assets/figures/attached_support_modes.svg)
  <figcaption>Offset coupling on a rotating rack beam: <code>rigid_offset</code> (default) carries the lever arm <code>θ × r</code>, while <code>dof_equality</code> matches global DOFs directly.</figcaption>
</figure>

Every `rest` compiles to a one-way contact shoe (`DIS_CHOC`): it carries compression, slides with its friction coefficient, and lifts off. Give the pipe its own node rather than routing through the structure node, because sharing a node welds the pipe to the steel.

## Pipe insulation

<figure markdown>
  ![Live viewer scene showing a 50 mm mineral-wool insulated pipe run, a welding tee, a bare branch with guide support, and an equipment obstacle.](assets/figures/insulation_and_obstacles.png)
  <figcaption>Insulated main run (50 mm mineral-wool jacket), explicit <code>welding_tee</code>, bare branch, and <code>pump_skid</code> obstacle rendered in the Tuba viewer.</figcaption>
</figure>

Assign non-structural pipe insulation with `add_insulation_spec` and `assign_insulation`:

```python
model.add_insulation_spec(
    "mineral_wool",
    material="mineral wool",
    thickness_m=0.05,
    density_kg_m3=100.0,
)
for element in model.elements:
    model.assign_insulation(f"element:{element.id}", "mineral_wool")
```

- Positive `thickness_m` requires positive `density_kg_m3` when solving gravity loads.
- The 1D static compiler adds insulation weight through an equivalent material density `(steel mass/m + insulation mass/m) / steel area`, leaving steel stiffness, wall dimensions, and thermal expansion unchanged.
- Beam wind loading uses the insulated outside diameter; clash checks use the insulated outer radius plus any requested clearance.
- `TUYAU_3M` wind loading and insulated 3D-volume studies are explicitly refused rather than silently dropping loads.
- In the viewer, assigned insulation renders as a separate **Insulation** shell layer and appears in `quantity_takeoff(model)`.

## Tees and obstacles

Mark explicit branch junctions with `define_tee` and physical space reservations with `add_obstacle`:

```python
model.define_tee(junction_node, type="welding_tee")  # or "unreinforced_tee", "reinforced_tee" (+ pad_thickness)
model.add_obstacle(
    id="pump_skid",
    type="cuboid",
    min_point=[4.0, -1.0, 0.0],
    max_point=[6.0, 1.0, 2.2],
)
```

`define_tee` records branch-junction metadata used by clash join-awareness, isometry annotations (`T`), and 3D solid volume tee studies (`VOLUME_EXPORT`). `add_obstacle` accepts axis-aligned `cuboid` bounds (or `mesh` reference bounds) checked by `model.verify()`, `ClashEngine`, and autorouting.

## Applied loads and load paths

Use `define_operation(...)` (the preferred alias for defining real-world operating states; `define_load_case(...)` creates the underlying `LoadCase` directly) to declare uniform pressure, temperature, reference temperature, gravity, and optional linear `buckling`:

```python
op = model.define_operation(
    "Operating",
    gravity=True,
    pressure=1.5e6,
    temperature=150.0,
    ref_temperature=20.0,
)
op.add_nodal_force(tip_node, force=[0.0, -500.0, 0.0], moment=[0.0, 0.0, 250.0])
op.add_field("line_load", 400.0, route_id="P-100", direction=[0.0, -1.0, 0.0])
```

- **Nodal loads**: `op.add_nodal_force(node, force=[Fx, Fy, Fz], moment=[Mx, My, Mz])` applies global forces (N) and moments (N·m).
- **Imposed displacement**: pass `imposed_displacement=[dx, dy, dz, rx, ry, rz]` on a grounded support (`add_support`).
- **Line loads vs. wind**: `line_load` (N/m along a fixed global `direction`) applies in full regardless of member orientation; `wind` (Pa along `direction`) projects onto the member's exposed (insulated) diameter scaled by `sin(angle)` to the axis. On beam models, `gravity=True` and a `line_load` field cannot share the same operation (Code_Aster allows one distributed load per beam model; use separate operations).
- **Multi-stage load paths**: pass `load_path=["Cold", "Hot", "Cold", "Lift", "Reseat"]` (and optional `load_step`) in `SOLVER_OPTIONS` or `CodeAsterSolver(...)` with `pipe_modelization="POU_D_T"` to trace nonlinear friction/lift-off histories across existing absolute operations. See the [native friction example](examples/native-friction.md).

## Fluid contents by operation

Pipes are empty by default. A `fluid_density` field describes a completely filled
bore in kg/m3 for one operation; zero density keeps it empty. For an existing
route named `P-100`:

```python
from tuba.quantities import quantity_takeoff

model.define_operation("Empty", gravity=True)
operating = model.define_operation("Operating", gravity=True, pressure=1.0e6)
operating.add_field("fluid_density", 800.0, route_id="P-100")
hydrotest = model.define_operation("Hydrotest", gravity=True, pressure=1.5e6)
hydrotest.add_field("fluid_density", 1000.0, route_id="P-100")

masses = quantity_takeoff(model, operation="Operating").totals
run = model.solve(operation="Operating")  # Requires a working Code_Aster runtime.
```

Use no selector for all pipe elements, or select one `group`, `route_id`, or
`element_ids` list. Route station limits must cover whole elements. Density must
be finite and nonnegative; node selections, directional fields and partial
element coverage are rejected. Equal overlapping densities count once;
conflicting densities are rejected.

Contents mass is density times bore area times length, using arc length for
bends. Gravity includes metal, insulation and contents without changing elastic
stiffness. With gravity disabled, contents still appear in mass quantities but
add no gravity load. Pressure is authored independently: density does not create
hydrostatic pressure, pressure head or fluid transients.

Contents are qualified for linear 1D straight and bent `PipeSection` elements
using `TUYAU_3M` or `POU_D_T`, and for straight `PipeSection` lines in native
STEP/shell mixed studies. Use `TUYAU_3M` when applying pressure; `POU_D_T`
pressure and tee/branch flexibility are unsupported. Fluid fields are rejected
for native contact/history studies, solid-volume tee studies (`VOLUME_EXPORT`),
and the legacy `mixed_study` exporter, including explicit zero-density fields.
Partial filling and free surfaces are not modeled.

`quantity_takeoff(model)` reports dry metal and insulation. Pass `operation=`
to include that case's contents. The report's **Operation quantities (calculated
inputs)** table separates metal, insulation, contents and total mass; these
are calculated inputs, while reactions and displacements come from Code_Aster.
See the [runnable fluid-contents example](examples.md#fluid-contents).

## Operation temperatures and sampled fields

An operation sets one temperature for the whole model, and operation fields change it locally. An element field gives whole elements one value. It selects them by `element_ids`, by a route with an optional station range, by a group, or all pipe elements:

```python
hot = model.define_operation("Hot", temperature=20.0, ref_temperature=20.0)
hot.add_field("temperature", 180.0, route_id="P-100", station_start=0.0, station_end=12.0)
```

Each element then holds a single temperature, so a profile along a route becomes a staircase. A node temperature gives a model node its own value instead:

```python
profile = model.define_operation("Profile", temperature=20.0, ref_temperature=20.0)
profile.add_field("temperature", 180.0, node_ids=["N3", "N4"])
```

Every element that touches a node temperature varies linearly between its two end values:

- Code_Aster receives a value at each of that element's solver nodes. These include bend, subdivision and `TUYAU_3M` midside nodes that the model does not have.
- An end without a node temperature keeps what the rest of the operation gives it.
- A node cannot have a node temperature and also belong to an element that an element temperature field covers. Validation names such nodes.

`tuba.sampling` turns a source into these fields once, so the saved model holds only the numbers the solver receives:

| Helper | Source |
| --- | --- |
| `field_from_cloud(model, operation, quantity, points, values)` | A CFD point cloud, averaged within a capture radius |
| `field_from_function(model, operation, quantity, function)` | A Python callable `function(x, y, z)` |
| `field_from_route_table(model, operation, quantity, route_id, table)` | `(station, value)` rows along one route |

What the helpers write depends on the quantity:

- For `temperature` they write node temperatures.
- For `pressure`, `wind` and `line_load` they write one field per element, evaluated at its midpoint. Wind and line loads also need `direction=`.
- `field_from_cloud` and `field_from_function` take one of `group=`, `route_id=` or `element_ids=`, which select targets as they do for `add_field`, and `station_start=` and `station_end=` narrow a `route_id=`. Conflicting or unused scope keywords are refused. `field_from_route_table` takes `station_start=` and `station_end=` to narrow its route.

```python
import numpy as np
from tuba.sampling import field_from_cloud

measured = model.define_operation("Measured", temperature=20.0, ref_temperature=20.0)
cloud = np.loadtxt("wall_temperature.csv", delimiter=",", skiprows=1)  # x, y, z in metres, then T in degrees C
field_from_cloud(model, measured, "temperature", cloud[:, :3], cloud[:, 3])
model.validate()
```

A cloud value is the mean of the points within the capture radius:

- The default radius is 1.25 times the pipe's bare outer radius, so wall points around a centreline node give its circumferential mean.
- A node or element with no point inside is refused, and the error lists the nearest distances. Check the cloud's units, coordinate frame and coverage, or pass `capture_radius=`.
- A refused call writes nothing.

## Schemas and serialized models

`model.to_dict()` produces a JSON-compatible structure checked by `MODEL_SCHEMA_V4`. Schema validation checks record shape; `model.validate()` checks relationships and engineering semantics.

```python
from tuba import Model
from tuba.schema import validate_model_dict

data = model.to_dict()
validate_model_dict(data)

round_tripped = Model.from_dict(data)
round_tripped.validate()
```

```json
{
  "meta": {"project_name": "Demo", "standard": "", "version": "tuba.model.v4"},
  "materials": {"Steel": {"E": 210000000000.0, "nu": 0.3}},
  "sections": {"DN100": {"type": "pipe", "OD": 0.1143, "WT": 0.00602}},
  "nodes": {"N0": [0.0, 0.0, 0.0], "N1": [2.0, 0.0, 0.0]},
  "elements": [
    {"id": "pipe_0", "type": "pipe_straight", "n1": "N0", "n2": "N1", "section": "DN100", "material": "Steel"}
  ],
  "supports": [{"id": "support_0", "node": "N0", "type": "anchor"}],
  "load_cases": {
    "Operating": {
      "gravity": true,
      "internal_pressure": 1200000.0,
      "temperature": 180.0,
      "ref_temperature": 20.0
    }
  }
}
```

| Boundary | API | Example failure |
| --- | --- | --- |
| Schema shape | `validate_model_dict(data)` | Missing block or unsupported record type |
| Model semantics | `model.validate()` | Missing reference, zero-length element, invalid operation field |
| Cold verification | `model.verify()` | Hard clash or blocking engineering rule |
| Solver runtime | `solve_exported_study(...)` | Code_Aster missing or execution failed |
| Artifact import | `parse_result_artifacts(...)` | Missing or empty required result table |

## How errors work

Tuba fails at four ordered boundaries:

1. Authoring methods reject impossible local input, such as a zero bend axis.
2. `SchemaValidationError` reports data that does not match `MODEL_SCHEMA_V4`.
3. `ModelValidationError` collects semantic model failures so they can be fixed together.
4. Solver and artifact failures remain explicit Code_Aster setup, execution, or import failures.

```python
from tuba.validation import ModelValidationError

try:
    model.validate()
except ModelValidationError as exc:
    print(str(exc))
```

Common messages include `Pipe section ... WT is too large for OD`, missing section/material/node references, invalid placement frames, zero-length elements, unsupported operation quantities, and wind or line-load fields without a finite non-zero direction.

Debug in that same order. Import the result artifacts before plotting, reviewing, or reporting stress, displacement, reaction, compliance, or operating-state results. Never replace a blocked solver or missing table with fabricated values.

### A quantity the solver never computed stays undefined

The same rule applies one level down, to individual components of a result. A
node where only bars or cables meet carries no rotational stiffness, so
Code_Aster reports no rotation there. Tuba leaves those components undefined
rather than filling them with `0.0`.

The distinction is not cosmetic. A zero reads as "the solver computed this and
it did not move"; undefined reads as "this degree of freedom does not exist
here". Writing a zero would turn a node with no rotational stiffness into one
that appears rotationally restrained, which is the opposite of what the model
says. Read a missing rotation as an absent degree of freedom, and check the
elements meeting at that node before treating it as a result.

## Section catalogue

I-beam profile data is loaded through `SectionCatalog` from `tuba.sections`.
Active profile data lives under `tuba/sections/data`. The runtime package no
longer carries the old vendored Euclid geometry code or the Salome
section-generation scripts.

## Reusable fragments and model edits

Reusable local-coordinate assemblies are represented as `ModelFragment` objects
and placed into parent models with `CoordinateSystem`. This supports templates,
repeated subassemblies and transactional model changes. Construction units
retain project-level recipes; fragments retain reusable model records.

Generated edits can be validated as `ModelPatch` payloads and applied through
`ModelTransaction`, so a rejected edit rolls back rather than half-applying.
See [`agent_model_workflow.md`](https://github.com/jgwagenfeld/Tuba_v4/blob/main/docs/agent_model_workflow.md).

## Structural frames

The same `beam`, `bar` and `cable` elements also model a pure structural frame —
a portal frame, a roof truss, a braced rack — with no pipe elements anywhere. Two
behaviours differ from a piping model:

- A model with no pipe elements gets **no von Mises stress**. Tuba requests
  Code_Aster's `SIEQ` field only for pipe models, so `max_von_mises` is `None` on
  every member. Displacements and reactions are unaffected.
- `bar` elements are pin-jointed truss members with no rotational stiffness.
  Mixing them into a truss web alongside beam chords can leave the stiffness
  matrix singular, and Code_Aster names a translational degree of freedom that
  actually has stiffness.

See [Structural frames](structural-frames.md) for the element semantics, the
bracing a real frame needs, cross-section orientation, the linear buckling
analysis a load case can request with `buckling=`, and how to diagnose a failing
structural solve.

## IFC and external interop

Tuba exports pipe runs as IFC pipe systems while keeping `TubaModel` as the
source of truth. Pipe flow elements are emitted as `IfcPipeSegment` and
`IfcPipeFitting` products grouped by an `IfcDistributionSystem`. Tuba property
sets carry section, material, bend, support, stress, and operating-state
metadata for round-trip and coordination review.

Install the exchange surface with the `ifc` extra.

The optional `Model(..., standard="...")` label is user-supplied metadata. New
models default to an empty label; setting it does not select or enforce a code.
Existing models retain user-supplied labels when imported; these labels do not
affect the solver-input fingerprint.
