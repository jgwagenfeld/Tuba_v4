# Piping review isometry export

Generate dimensioned A3 SVG sheets, a printable HTML set, and CSV/JSON schedules
from an authored Tuba piping model:

<figure markdown>
  ![Real A3 monochrome piping review isometry sheet generated directly from examples/code-aster-review/model.py.](assets/figures/isometry_sheet.svg)
  <figcaption>A3 vector SVG sheet emitted directly by <code>write_isometry()</code> on <code>examples/code-aster-review/model.py</code>: centerline dimensions, true bend arcs, supports, title block, and segment schedule.</figcaption>
</figure>

!!! note "Unsolved geometry review"
    Isometry sheets are generated from the authored model alone without running Code_Aster. They carry no stress, displacement, reaction, fabrication, or standards-compliance claim.

```bash
python -m tuba.reporting.isometry path/to/project --output .build/isometry-review
```

The project must contain `model.py`. It executes through Tuba's existing project
loader. The exporter does not modify the model, create `study.py`, launch MCP or
run Code_Aster. No additional drawing dependencies are required.

```python
from tuba.reporting.isometry import write_isometry

manifest = write_isometry(
    model,
    "drawings",
    units="mm",
    precision=1,
    elements_per_sheet=8,
    orientation=0,
    revision="A",
)
```

Open `index.html` locally or through an HTTP server. The HTML embeds the vector
sheets, links to individual SVGs and schedules, and supports browser printing at
A3 landscape. Native PDF/DXF generation is not implemented.

## CLI options

| Flag | Default | Purpose |
| --- | --- | --- |
| `--output DIR` | *(required)* | New or empty output directory for SVG, HTML, CSV, and `manifest.json` |
| `--route NAME` | all routes | Repeatable; select authored routes (`unrouted` selects unassigned elements). Connections to omitted elements remain explicit |
| `--units` | `mm` | Displayed dimensions and coordinates: `mm`, `m`, or `in` (machine-readable manifest/CSV values retain explicit SI units) |
| `--precision` | `1` | Decimal precision (`0..6`) for displayed dimensions and coordinates |
| `--elements-per-sheet` | `8` | Detail-sheet density (`1..8`), grouped by route and native element order; reduce when labels crowd |
| `--orientation DEGREES` | `0` | Rotation about global Z before isometric projection to avoid an end-on view; model geometry is never moved |
| `--revision TEXT` | `unissued` | User-supplied revision label; approval stays unissued |

Output must be a new or empty directory. Geometry validation and SVG layout run
before files are written. Repeated exports of an unchanged model and
configuration produce identical bytes. Output filenames are generated sheet IDs,
never arbitrary model text.

## Content and interpretation

Each sheet uses monochrome linework, a large drawing field, a compact right-hand
segment schedule and a bottom-right title block. Long straight runs use parallel
offset dimension lines with extension lines and arrows. Short or congested runs
use leader callouts; bends show radius/angle and tabulate true arc length.

Sheets include a coordinate reference, point/native-node mapping, true
centerline dimensions, pipe OD/wall, bend radius/angle, elevation changes,
support/tee references, sheet continuations and a model fingerprint:

- `P1`, `P2`, ... are local drawing points; the schedule maps them to native node IDs.
- Reference coordinates for the first and last authored endpoints are printed on the sheet; all node coordinates appear in each HTML sheet's expandable table and `manifest.json`.
- HTML route links jump to the first sheet of each route.
- Dots identify native nodes; a crossing without a dot is not a connection.
- `S` marks a native restraint, `A` a source support annotation, and `T` an explicit tee (`define_tee`). An asterisk marks an element carrying a geometry caveat or placeholder note.

`manifest.json` carries full topology, 3D points, attributes, sections,
materials, native support settings and all node-level `drawing_support`
assignments, even multiple callouts at one node. CSVs export segment properties,
native restraints and source support annotations separately. Spreadsheet
formula-like source strings are prefixed with an apostrophe in CSV; JSON
preserves exact strings.

Support states are ordered `X / Y / Z / RX / RY / RZ`. Counts do not verify
source-to-restraint reconciliation. Defaults in a native support are exported as
model values; the exporter cannot establish whether a source drawing specified
them.

## Scope and limitations

This output is an **UNSOLVED REVIEW**, with no standards-compliance or
fabrication claim:

- Only native straight pipes and canonical pipe bends are supported; other selected element types fail explicitly.
- Tee records are annotated at nodes; they do not establish manufacturer fitting envelopes.
- Diameter changes preserve each segment's section and are not promoted into explicit reducer components.
- The segment schedule is not a manufacturing BOM: it does not count mesh segments as stock parts or derive cut lengths, welds, fitting takeouts or support hardware.
- Straight lengths are node-to-node distances; bend lengths are true arc lengths, not chords. Page scaling does not change dimensions.
- Dense sheets may require fewer elements per sheet or another `--orientation`; long side notes indicate overflow and refer to `manifest.json`. Sheet splitting is deterministic, not spool optimization.
- Automatic spool boundaries, schematic shortening and project-specific fitting/support symbols are not implemented.

Rendering checks do not resolve source revision conflicts, open ties, clashes or
incomplete engineering inputs. Engineering evaluation still requires the
[Tuba → Code_Aster → review workflow](workflow.md). See also
[Modeling](modeling.md) and the [Public API](reference/public-api.md#isometry-export).

Run the focused checks with `python -m pytest tests/test_isometry_export.py -q`.
