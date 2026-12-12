"""Generate real Tuba-native and technical diagram SVGs for the documentation.

Run:  uv run python scripts/docs/generate_diagrams.py

Outputs committed SVGs under docs/content/assets/figures/:
- isometry_sheet.svg            Real A3 SVG sheet from tuba.reporting.isometry
- process_pid.svg               Real P&ID SVG from viewer/src/processSchematic.js
- profile_displacement_profile.svg / profile_tip_response.svg
                                Committed Code_Aster vs analytical comparison SVGs
- attached_support_modes.svg    rigid_offset lever arm vs dof_equality drafting plate
- project_package_anatomy.svg   Source-only vs --include-results vs review bundle
- search_loop.svg               Retained search pipeline (propose -> verify -> solve -> replay/film)
- architecture_layers.svg       Layered backend + viewer architecture DAG

No solver runs here; no synthetic solver results are invented.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import (
    Arc,
    Circle,
    FancyArrowPatch,
    FancyBboxPatch,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

FIG_DIR = REPO_ROOT / "docs" / "content" / "assets" / "figures"

plt.rcParams["svg.fonttype"] = "none"
plt.rcParams["svg.hashsalt"] = "tuba-docs-diagrams"
plt.rcParams["font.family"] = "DejaVu Sans"

# Shared Tuba palette (aligned with site.css, sections.svg, provenance.svg)
NAVY = "#16324f"
TEAL = "#0b7684"
STEEL = "#2f6374"
INK = "#1b2026"
MUTED = "#5b636d"
LIGHT_BORDER = "#9aa3ad"
SOFT_BG = "#f4f6f7"
TEAL_BG = "#eaf4f6"
GREEN = "#2f7d55"
GREEN_BG = "#e7f0ea"
AMBER = "#c07a1e"
AMBER_BG = "#fdf4e7"
RED = "#9b3f2b"
RED_BG = "#f6ece7"
WHITE = "#ffffff"


def _box(ax, x, y, w, h, title, lines=(), *, fc=SOFT_BG, ec=STEEL, lw=1.5, title_color=NAVY,
         title_size=11.0, body_size=9.0, mono_body=False, radius=0.015):
    patch = FancyBboxPatch(
        (x, y), w, h,
        boxstyle=f"round,pad=0,rounding_size={radius}",
        facecolor=fc, edgecolor=ec, linewidth=lw, zorder=3,
    )
    ax.add_patch(patch)
    cx = x + w / 2
    if not lines:
        ax.text(cx, y + h / 2, title, ha="center", va="center",
                fontsize=title_size, fontweight="bold", color=title_color, zorder=4)
        return
    top_y = y + h * 0.72 if len(lines) == 1 else y + h * 0.78
    ax.text(cx, top_y, title, ha="center", va="center",
            fontsize=title_size, fontweight="bold", color=title_color, zorder=4)
    body_text = "\n".join(lines)
    body_y = y + h * 0.34 if len(lines) <= 2 else y + h * 0.36
    ax.text(
        cx, body_y, body_text, ha="center", va="center",
        fontsize=body_size, color=MUTED if not mono_body else INK,
        family="DejaVu Sans Mono" if mono_body else "DejaVu Sans",
        linespacing=1.35, zorder=4,
    )


def _arrow(ax, p1, p2, *, color=STEEL, lw=1.6, ls="-", rad=0.0, label=None, label_offset=(0, 0),
           label_color=None):
    arrow = FancyArrowPatch(
        p1, p2,
        arrowstyle="-|>,head_length=7,head_width=4.2",
        connectionstyle=f"arc3,rad={rad}",
        color=color, linewidth=lw, linestyle=ls, zorder=5,
        shrinkA=2, shrinkB=2,
    )
    ax.add_patch(arrow)
    if label:
        mx = (p1[0] + p2[0]) / 2 + label_offset[0]
        my = (p1[1] + p2[1]) / 2 + label_offset[1]
        ax.text(mx, my, label, ha="center", va="center", fontsize=8.5,
                style="italic", color=label_color or color, zorder=6)


def generate_isometry_sheet() -> Path:
    """Export a real A3 SVG sheet from examples/code-aster-review/model.py."""
    from tuba.project import load_project
    from tuba.reporting.isometry import write_isometry

    project = load_project(REPO_ROOT / "examples" / "code-aster-review")
    model = project.run_model()["model"]
    with tempfile.TemporaryDirectory() as tmp:
        manifest_path = write_isometry(
            model,
            Path(tmp) / "iso",
            units="mm",
            precision=1,
            elements_per_sheet=8,
            orientation=0,
            revision="DOC",
        )
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        detail = next(
            (s for s in manifest["sheets"] if s.get("kind") != "overview"),
            manifest["sheets"][0],
        )
        svg_path = manifest_path.parent / f"{detail['id']}.svg"
        out = FIG_DIR / "isometry_sheet.svg"
        shutil.copyfile(svg_path, out)
        return out


def generate_process_pid() -> Path:
    """Render the real P&ID SVG from examples/process_network via viewer/src/processSchematic.js."""
    from tuba.process.review import attach_process_declaration
    from tuba.project import load_project
    from tuba.visualization import SceneRequest, build_visualization_scene

    project = load_project(REPO_ROOT / "examples" / "process_network")
    ns = project.run_model()
    scene = build_visualization_scene(SceneRequest(ns["model"]))
    attach_process_declaration(scene, ns["process"])
    payload = json.dumps({"process": scene.extra["process"]})

    node = shutil.which("node") or "node"
    script = (
        "import fs from 'node:fs';"
        "import { processSchematicModel, processSchematicSvg } from './src/processSchematic.js';"
        "const scene = JSON.parse(fs.readFileSync(0, 'utf8'));"
        "const model = processSchematicModel(scene);"
        "process.stdout.write(processSchematicSvg(model));"
    )
    proc = subprocess.run(
        [node, "--input-type=module", "-e", script],
        input=payload,
        text=True,
        capture_output=True,
        cwd=REPO_ROOT / "viewer",
        check=True,
    )
    out = FIG_DIR / "process_pid.svg"
    out.write_text(proc.stdout, encoding="utf-8", newline="\n")
    return out


def copy_profile_reference_svgs() -> list[Path]:
    """Copy the committed analytical-vs-FE comparison SVGs into docs figures."""
    src_dir = REPO_ROOT / "examples" / "profile-orientation-review" / "reference" / "global"
    pairs = (
        ("reference_displacement_profile.svg", "profile_displacement_profile.svg"),
        ("reference_tip_response.svg", "profile_tip_response.svg"),
    )
    outputs = []
    for src_name, dst_name in pairs:
        src = src_dir / src_name
        dst = FIG_DIR / dst_name
        shutil.copyfile(src, dst)
        outputs.append(dst)
    return outputs


def generate_attached_support_modes() -> Path:
    """Drafting plate comparing rigid_offset (default) vs dof_equality attached supports."""
    import math

    fig, axes = plt.subplots(1, 2, figsize=(11.2, 4.1), dpi=120)
    fig.patch.set_facecolor(WHITE)
    fig.suptitle(
        "ATTACHED SUPPORT MODES — HOW OFFSET NODES COUPLE TO A RACK BEAM",
        fontsize=11.8, fontweight="bold", color=NAVY, y=0.96,
    )

    for idx, ax in enumerate(axes):
        ax.set_xlim(0, 10)
        ax.set_ylim(0, 6.2)
        ax.set_aspect("equal")
        ax.axis("off")

        frame = FancyBboxPatch(
            (0.2, 0.2), 9.6, 5.75,
            boxstyle="round,pad=0,rounding_size=0.18",
            facecolor="#fafcfc" if idx == 0 else SOFT_BG,
            edgecolor=TEAL if idx == 0 else LIGHT_BORDER,
            linewidth=1.5, zorder=1,
        )
        ax.add_patch(frame)

        bx0, bx1, by = 1.6, 8.4, 2.05
        ax.plot([bx0, bx1], [by, by], color=LIGHT_BORDER, lw=1.4, ls="--", zorder=2)

        cx, cy = 5.0, by
        theta = math.radians(17.0)
        dx_b = 3.1
        rx0, ry0 = cx - dx_b * math.cos(theta), cy - dx_b * math.sin(theta)
        rx1, ry1 = cx + dx_b * math.cos(theta), cy + dx_b * math.sin(theta)
        ax.plot([rx0, rx1], [ry0, ry1], color=NAVY, lw=4.0, solid_capstyle="butt", zorder=3)
        ax.scatter([cx], [cy], s=48, color=NAVY, zorder=6)
        ax.text(cx + 0.25, cy - 0.52, "rack_node (attached_to)\nrotates by θ", fontsize=8.2, color=NAVY, ha="left")

        arc = Arc((cx, cy), 2.3, 2.3, angle=0, theta1=0, theta2=17, color=AMBER, lw=1.7, zorder=5)
        ax.add_patch(arc)
        ax.text(cx + 1.45, cy + 0.17, "θ", fontsize=10, fontweight="bold", color=AMBER)

        r_len = 1.9
        px0, py0 = cx, cy + r_len
        ax.add_patch(Circle((px0, py0), 0.34, facecolor="none", edgecolor=LIGHT_BORDER, lw=1.4, ls="--", zorder=3))

        if idx == 0:
            px = cx - r_len * math.sin(theta)
            py = cy + r_len * math.cos(theta)
            ax.plot([cx, px], [cy, py], color=TEAL, lw=2.4, zorder=4)
            ax.add_patch(Circle((px, py), 0.36, facecolor=TEAL_BG, edgecolor=TEAL, lw=2.2, zorder=5))
            ax.scatter([px], [py], s=32, color=TEAL, zorder=6)
            _arrow(ax, (px0, py0 + 0.62), (px, py0 + 0.62), color=AMBER, lw=1.8)
            ax.text((px0 + px) / 2, py0 + 0.96, "θ × r (lever arm)", ha="center", fontsize=8.8,
                    fontweight="bold", color=AMBER)
            ax.annotate("", xy=(px0 + 0.95, py0), xytext=(px0 + 0.95, cy),
                        arrowprops=dict(arrowstyle="<|-|>", color=STEEL, lw=1.1))
            ax.text(px0 + 1.12, (py0 + cy) / 2, "offset r", va="center", fontsize=8.5, color=STEEL)
            ax.text(5.0, 5.55, 'attachment_mode="rigid_offset"  (default)',
                    ha="center", va="center", fontsize=10.3, fontweight="bold", color=TEAL)
            ax.text(5.0, 0.88, "u_pipe = u_rack + θ_rack × r",
                    ha="center", va="center", fontsize=8.7, family="DejaVu Sans Mono", color=INK)
            ax.text(5.0, 0.50, "includes beam-rotation lever arm (default for all attached supports)",
                    ha="center", va="center", fontsize=8.1, color=MUTED)
        else:
            px, py = px0, py0
            ax.plot([cx, px], [cy, py], color=MUTED, lw=1.4, ls=":", zorder=4)
            ax.add_patch(Circle((px, py), 0.36, facecolor=SOFT_BG, edgecolor=STEEL, lw=2.2, zorder=5))
            ax.scatter([px], [py], s=32, color=STEEL, zorder=6)
            ax.text(px, py + 0.72, "no lateral shift from θ", ha="center", fontsize=8.8,
                    style="italic", color=MUTED)
            ax.annotate("", xy=(px0 + 0.95, py0), xytext=(px0 + 0.95, cy),
                        arrowprops=dict(arrowstyle="<|-|>", color=LIGHT_BORDER, lw=1.1))
            ax.text(px0 + 1.12, (py0 + cy) / 2, "offset ignored", va="center", fontsize=8.3, color=MUTED)
            ax.text(5.0, 5.55, 'attachment_mode="dof_equality"  (bilateral opt-in)',
                    ha="center", va="center", fontsize=10.3, fontweight="bold", color=NAVY)
            ax.text(5.0, 0.88, "u_pipe = u_rack   (Code_Aster LIAISON_DDL)",
                    ha="center", va="center", fontsize=8.7, family="DejaVu Sans Mono", color=INK)
            ax.text(5.0, 0.50, "direct global DOF equality; bilateral only (no contact, springs, or mass)",
                    ha="center", va="center", fontsize=8.1, color=MUTED)

    plt.subplots_adjust(left=0.02, right=0.98, top=0.88, bottom=0.03, wspace=0.04)
    out = FIG_DIR / "attached_support_modes.svg"
    fig.savefig(out, format="svg")
    plt.close(fig)
    return out


def generate_project_package_anatomy() -> Path:
    """Visual comparison of source-only package, --include-results package, and review bundle."""
    fig, ax = plt.subplots(figsize=(11.4, 4.4), dpi=120)
    fig.patch.set_facecolor(WHITE)
    ax.set_xlim(0, 11.4)
    ax.set_ylim(0, 4.4)
    ax.axis("off")

    ax.text(5.7, 4.12, "PROJECT HANDOFF FORMATS — CHOOSE WHAT THE RECIPIENT NEEDS",
            ha="center", va="center", fontsize=12.0, fontweight="bold", color=NAVY)

    cols = [
        {
            "x": 0.25, "title": "1. Source-only package", "sub": ".tubaproject (ZIP) or .tgz",
            "fc": TEAL_BG, "ec": TEAL, "badge": "Default export", "badge_c": TEAL,
            "files": [
                "manifest.json  (SHA-256 inventory)",
                "project/model.py",
                "project/study.py",
                "project/units/  geometry/  data/",
                "(no evidence/ — smallest file)",
            ],
            "footer": "Recipient edits & re-solves with Code_Aster",
        },
        {
            "x": 3.95, "title": "2. Project + results", "sub": "export --include-results",
            "fc": GREEN_BG, "ec": GREEN, "badge": "Requires verified evidence", "badge_c": GREEN,
            "files": [
                "manifest.json  (SHA-256 inventory)",
                "project/model.py  +  study.py",
                "project/units/  geometry/  data/",
                "project/evidence/<operation>/",
                "  study_execution.json + CSV/RMED",
            ],
            "footer": "Opens saved results in Studio without solving",
        },
        {
            "x": 7.65, "title": "3. Completed review bundle", "sub": "tuba.project --output <dir>",
            "fc": SOFT_BG, "ec": NAVY, "badge": "Read-only deliverable", "badge_c": NAVY,
            "files": [
                "review_scene/scene.json",
                "review_scene/review.json  +  report/",
                "review_scene/artifacts/<operation>/",
                "review_scene/source.py  (snapshot)",
                "(open via tuba-viewer or static host)",
            ],
            "footer": "Browser-only inspection; not an editable project",
        },
    ]

    w = 3.48
    for c in cols:
        x = c["x"]
        card = FancyBboxPatch(
            (x, 0.35), w, 3.4,
            boxstyle="round,pad=0,rounding_size=0.14",
            facecolor=WHITE, edgecolor=c["ec"], linewidth=1.6, zorder=2,
        )
        ax.add_patch(card)
        header = FancyBboxPatch(
            (x, 3.0), w, 0.75,
            boxstyle="round,pad=0,rounding_size=0.14",
            facecolor=c["fc"], edgecolor=c["ec"], linewidth=1.3, zorder=3,
        )
        ax.add_patch(header)
        ax.text(x + w / 2, 3.48, c["title"], ha="center", va="center",
                fontsize=10.3, fontweight="bold", color=NAVY, zorder=4)
        ax.text(x + w / 2, 3.18, c["sub"], ha="center", va="center",
                fontsize=8.3, family="DejaVu Sans Mono", color=MUTED, zorder=4)

        # File listing
        for i, line in enumerate(c["files"]):
            ax.text(x + 0.16, 2.66 - i * 0.34, line, ha="left", va="center",
                    fontsize=8.0, family="DejaVu Sans Mono",
                    color=MUTED if line.startswith("(") else INK, zorder=4)

        # Divider + footer
        ax.plot([x + 0.15, x + w - 0.15], [0.92, 0.92], color="#dde3e7", lw=1.0, zorder=3)
        ax.text(x + w / 2, 0.63, c["footer"], ha="center", va="center",
                fontsize=8.2, fontweight="bold", color=c["badge_c"], zorder=4)

    plt.tight_layout(pad=0.2)
    out = FIG_DIR / "project_package_anatomy.svg"
    fig.savefig(out, format="svg")
    plt.close(fig)
    return out


def generate_search_loop() -> Path:
    """Retained piping search pipeline: propose -> verify -> solve -> evaluate -> replay/film."""
    fig, ax = plt.subplots(figsize=(11.4, 3.9), dpi=120)
    fig.patch.set_facecolor(WHITE)
    ax.set_xlim(0, 11.4)
    ax.set_ylim(0, 3.9)
    ax.axis("off")

    ax.text(5.7, 3.62, "RETAINED PIPING SEARCH — EVERY PROPOSAL, REJECTION AND ATTEMPT IS ARCHIVED",
            ha="center", va="center", fontsize=11.5, fontweight="bold", color=NAVY)

    # Top main lane (generous gaps so arrow labels breathe cleanly)
    _box(ax, 0.25, 2.05, 1.72, 1.15, "1. Propose",
         ["search.py grid", "build_model(params)"], fc=TEAL_BG, ec=TEAL, radius=0.12)
    _box(ax, 2.47, 2.05, 1.75, 1.15, "2. Cold verify",
         ["model.verify()", "clashes & rules"], fc=SOFT_BG, ec=STEEL, radius=0.12)
    _box(ax, 4.78, 2.05, 1.88, 1.15, "3. Code_Aster",
         ["real external solve", "attested evidence"], fc=TEAL_BG, ec=NAVY, lw=1.8, radius=0.12)
    _box(ax, 7.30, 2.05, 1.75, 1.15, "4. Checks",
         ["SEARCH_CHECKS", "compare feasible"], fc=GREEN_BG, ec=GREEN, radius=0.12)
    _box(ax, 9.55, 2.05, 1.60, 1.15, "5. Deliver",
         ["review bundle", "replay & film"], fc=GREEN_BG, ec=TEAL, lw=1.7, radius=0.12)

    _arrow(ax, (1.97, 2.62), (2.47, 2.62))
    _arrow(ax, (4.22, 2.62), (4.78, 2.62), label="pass", label_offset=(0, 0.20), label_color=GREEN)
    _arrow(ax, (6.66, 2.62), (7.30, 2.62), label="verified", label_offset=(0, 0.20), label_color=GREEN)
    _arrow(ax, (9.05, 2.62), (9.55, 2.62))

    # Bottom append-only archive bar
    _box(ax, 0.25, 0.35, 10.9, 0.95,
         "Append-only SQLite history + frozen source + permanent attempt folders",
         ["Retains build failures, cold rejections (no solve), runtime blockers (exit 4), infeasible solves, and selected/alternative layouts"],
         fc=SOFT_BG, ec=NAVY, lw=1.4, title_size=10.0, body_size=8.3, radius=0.12)

    # Vertical retention arrows
    _arrow(ax, (1.11, 2.05), (1.11, 1.30), color=MUTED, lw=1.2, ls="--",
           label="build error", label_offset=(0.48, 0.0), label_color=RED)
    _arrow(ax, (3.35, 2.05), (3.35, 1.30), color=RED, lw=1.3, ls="--",
           label="cold reject", label_offset=(0.50, 0.0), label_color=RED)
    _arrow(ax, (5.72, 2.05), (5.72, 1.30), color=AMBER, lw=1.3, ls="--",
           label="runtime fail", label_offset=(0.54, 0.0), label_color=AMBER)
    _arrow(ax, (8.18, 2.05), (8.18, 1.30), color=STEEL, lw=1.3, ls="--",
           label="fail / feasible", label_offset=(0.56, 0.0), label_color=STEEL)
    _arrow(ax, (10.35, 1.30), (10.35, 2.05), color=TEAL, lw=1.4,
           label="read-only", label_offset=(-0.48, 0.0), label_color=TEAL)

    plt.tight_layout(pad=0.2)
    out = FIG_DIR / "search_loop.svg"
    fig.savefig(out, format="svg")
    plt.close(fig)
    return out


def generate_architecture_layers() -> Path:
    """Layered backend + modular viewer architecture diagram (post Phases 1-5)."""
    fig, ax = plt.subplots(figsize=(11.4, 5.8), dpi=120)
    fig.patch.set_facecolor(WHITE)
    ax.set_xlim(0, 11.4)
    ax.set_ylim(0, 5.8)
    ax.axis("off")

    ax.text(5.7, 5.52, "TUBA v4 LAYERED ARCHITECTURE — DEPENDENCIES FLOW DOWNWARD",
            ha="center", va="center", fontsize=11.8, fontweight="bold", color=NAVY)

    # Row 1 (top): Application surfaces — Viewer aligned directly above Web Scene (zero crossings)
    _box(ax, 0.3, 4.30, 4.15, 0.90, "Modular Three.js Viewer (viewer/src/)",
         ["app/ (9 controllers) · renderer/ (10 acyclic)", "binaryBuffers.js · styles/ (6) · Pyodide preview"],
         fc=TEAL_BG, ec=NAVY, lw=1.7, body_size=8.4, radius=0.10)
    _box(ax, 4.75, 4.30, 3.15, 0.90, "Local Studio",
         ["tuba.studio (server, ifc_exchange,", "process_runner, review_pipeline, mesh_jobs)"],
         fc=TEAL_BG, ec=TEAL, body_size=8.1, radius=0.10)
    _box(ax, 8.20, 4.30, 2.90, 0.90, "MCP & CLI",
         ["tuba.mcp (22 stdio tools)", "tuba.skills · tuba.project CLI"],
         fc=TEAL_BG, ec=TEAL, body_size=8.4, radius=0.10)

    # Row 2: Outputs & Workflows
    _box(ax, 0.3, 3.00, 2.55, 0.88, "Web Scene & Schema",
         ["tuba.visualization (schema.py,", "buffers.py -> buffers.bin)"],
         fc=SOFT_BG, ec=STEEL, body_size=8.3, radius=0.10)
    _box(ax, 3.05, 3.00, 2.50, 0.88, "Reporting & Quick-look",
         ["tuba.reporting (isometry, tables)", "tuba.plotting (PyVista, routes)"],
         fc=SOFT_BG, ec=STEEL, body_size=8.3, radius=0.10)
    _box(ax, 5.75, 3.00, 2.55, 0.88, "Process & P&ID",
         ["tuba.process (pandapipes,", "DEXPI 2.0.1, P&ID graph)"],
         fc=SOFT_BG, ec=STEEL, body_size=8.4, radius=0.10)
    _box(ax, 8.50, 3.00, 2.60, 0.88, "Search & Autorouting",
         ["tuba.search (replay, film)", "tuba.routing (A*, U-loops)"],
         fc=SOFT_BG, ec=STEEL, body_size=8.4, radius=0.10)

    # Row 3: Project lifecycle + Solver boundary
    _box(ax, 0.3, 1.66, 5.15, 0.92, "Project Lifecycle & Verification Gates",
         ["tuba.project (source, study, claim, freshness, evidence, package, mesh)",
          "tuba.study_review · tuba.verify · tuba.script_lint"],
         fc=GREEN_BG, ec=GREEN, body_size=8.3, radius=0.10)
    _box(ax, 5.95, 1.66, 5.15, 0.92, "Code_Aster Solver & Meshing Boundary",
         ["tuba.solver (aster, comm, mesh, contact, volume, runtime)",
          "tuba.meshing (Gmsh / STEP) · tuba.external (IFC / BOM)"],
         fc=AMBER_BG, ec=AMBER, body_size=8.3, radius=0.10)

    # Row 4 (bottom): Core domain
    _box(ax, 0.3, 0.32, 5.15, 0.92, "Model & Geometry Core",
         ["tuba.model · tuba.model_io · tuba.builder · tuba.assemblies · tuba.sampling",
          "tuba.geometry · tuba.sections · tuba.clash · tuba.schema"],
         fc="#eef3f8", ec=NAVY, lw=1.6, body_size=8.2, radius=0.10)
    _box(ax, 5.95, 0.32, 5.15, 0.92, "Analysis Domain & Derived Evaluators",
         ["tuba.analysis (study, mesh, result_state, attestation, provenance)",
          "tuba.analysis.derived · tuba.analysis.rmed · tuba.analysis.tuyau"],
         fc="#eef3f8", ec=NAVY, lw=1.6, body_size=8.3, radius=0.10)

    # Clean orthogonal downward arrows (zero crossings)
    _arrow(ax, (1.58, 4.30), (1.58, 3.88), color=NAVY, lw=1.4, ls="--",
           label="SCENE_SCHEMA_V1 + buffers.bin", label_offset=(1.38, 0.0), label_color=NAVY)
    _arrow(ax, (6.32, 4.30), (6.32, 3.88), color=TEAL)
    _arrow(ax, (9.65, 4.30), (9.65, 3.88), color=TEAL)

    _arrow(ax, (1.58, 3.00), (1.58, 2.58), color=STEEL)
    _arrow(ax, (4.30, 3.00), (4.30, 2.58), color=STEEL)
    _arrow(ax, (7.02, 3.00), (7.02, 2.58), color=STEEL)
    _arrow(ax, (9.80, 3.00), (9.80, 2.58), color=STEEL)

    _arrow(ax, (2.88, 1.66), (2.88, 1.24), color=NAVY)
    _arrow(ax, (8.52, 1.66), (8.52, 1.24), color=NAVY)
    _arrow(ax, (5.45, 2.12), (5.95, 2.12), color=STEEL)
    _arrow(ax, (5.95, 0.78), (5.45, 0.78), color=NAVY)

    plt.tight_layout(pad=0.2)
    out = FIG_DIR / "architecture_layers.svg"
    fig.savefig(out, format="svg")
    plt.close(fig)
    return out


def main() -> None:
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    generated = [
        generate_isometry_sheet(),
        generate_process_pid(),
        *copy_profile_reference_svgs(),
        generate_attached_support_modes(),
        generate_project_package_anatomy(),
        generate_search_loop(),
        generate_architecture_layers(),
    ]
    for path in generated:
        print(f"OK  {path.name} ({path.stat().st_size:,} B)")


if __name__ == "__main__":
    main()
