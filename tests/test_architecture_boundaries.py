"""Architectural guardrails: prevent dependency cycles, UTF-8 BOMs, and layer regressions.

The known cycle set below is a *ratchet*: existing cycles tracked in
``docs/architecture/architecture-refactoring-roadmap.md`` may be removed as
refactoring phases land, and any newly introduced cycle fails immediately.
"""

from __future__ import annotations

import ast
import collections
import functools
import re
from pathlib import Path

import pytest

from tuba._io import atomic_json, atomic_write_text

REPO_ROOT = Path(__file__).resolve().parents[1]
TUBA_ROOT = REPO_ROOT / "tuba"

# Ratcheted baseline of bidirectional subpackage/root-module cycles.
# Shrink this set as refactoring phases break each cycle; never add to it.
KNOWN_BIDIRECTIONAL_CYCLES: frozenset[tuple[str, str]] = frozenset(
    {
        ("analysis", "solver"),
        ("analysis", "tuba.model"),
        ("geometry", "tuba.model"),
        ("meshing", "tuba.model"),
        ("solver", "tuba.model"),
        ("tuba.builder", "tuba.model"),
        ("tuba.fragments", "tuba.model"),
        ("tuba.model", "tuba.validation"),
        ("tuba.model", "tuba.verify"),
    }
)


@functools.lru_cache(maxsize=1)
def _subpackage_import_graph() -> dict[str, set[str]]:
    modules: dict[str, Path] = {}
    for path in TUBA_ROOT.rglob("*.py"):
        if "__pycache__" in path.parts:
            continue
        rel = path.relative_to(REPO_ROOT).with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts.pop()
        modules[".".join(parts)] = path

    subpkgs = {
        entry.name
        for entry in TUBA_ROOT.iterdir()
        if entry.is_dir() and entry.name != "__pycache__"
    }

    def bucket(module_name: str) -> str:
        parts = module_name.split(".")
        if len(parts) == 1:
            return "tuba"
        return parts[1] if parts[1] in subpkgs else f"tuba.{parts[1]}"

    adj: dict[str, set[str]] = collections.defaultdict(set)
    for mod, path in modules.items():
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        source_bucket = bucket(mod)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith("tuba"):
                        target_bucket = bucket(alias.name)
                        if source_bucket != target_bucket:
                            adj[source_bucket].add(target_bucket)
            elif isinstance(node, ast.ImportFrom):
                target: str | None = None
                if node.level > 0:
                    base = mod.split(".") if path.name != "__init__.py" else [*mod.split("."), "_"]
                    prefix = base[: -node.level]
                    target = ".".join(prefix + ([node.module] if node.module else []))
                elif node.module and node.module.startswith("tuba"):
                    target = node.module
                if target and target.startswith("tuba"):
                    target_bucket = bucket(target)
                    if source_bucket != target_bucket:
                        adj[source_bucket].add(target_bucket)
    return adj


def test_no_utf8_bom_in_python_sources():
    bom_files = [
        str(path.relative_to(REPO_ROOT))
        for path in TUBA_ROOT.rglob("*.py")
        if "__pycache__" not in path.parts and path.read_bytes().startswith(b"\xef\xbb\xbf")
    ]
    assert bom_files == [], f"UTF-8 BOM found in Python source files: {bom_files}"


def test_leaf_utility_modules_have_zero_internal_dependencies():
    adj = _subpackage_import_graph()
    for leaf in ("tuba._io", "tuba._gmsh", "tuba._worker", "tuba.script_lint", "tuba.canonical"):
        assert adj.get(leaf, set()) == set(), f"{leaf} unexpectedly imports {sorted(adj.get(leaf, set()))}"


def test_geometry_meshing_solver_and_verify_respect_downward_boundaries():
    adj = _subpackage_import_graph()
    assert not ({"external", "meshing", "solver", "tuba.physical"} & adj.get("geometry", set()))
    assert "geometry" not in adj.get("tuba.mixed", set())
    assert "tuba.model" not in adj.get("tuba.model_io", set())
    assert "solver" not in adj.get("meshing", set())
    assert "project" not in adj.get("solver", set())
    assert "project" not in adj.get("tuba.verify", set())
    assert "tuba" not in adj.get("analysis", set())


def test_visualization_layer_does_not_import_higher_or_peer_application_layers():
    adj = _subpackage_import_graph()
    forbidden = {"project", "process", "external", "search", "studio"}
    leaked = forbidden & adj.get("visualization", set())
    assert leaked == set(), f"tuba.visualization imported higher/peer layers: {sorted(leaked)}"


def test_analysis_and_project_do_not_import_studio_or_preview():
    adj = _subpackage_import_graph()
    assert "visualization" not in adj.get("analysis", set())
    assert "studio" not in adj.get("analysis", set())
    assert not ({"reporting", "visualization", "studio", "search", "process"} & adj.get("project", set()))
    assert not ({"search", "studio", "project"} & adj.get("process", set()))
    assert not ({"plotting", "project"} & adj.get("solver", set()))


def test_core_analysis_domain_modules_do_not_import_solver():
    allowed_orchestrators = {"code_aster_artifacts.py", "code_aster_notebook.py", "mesh_convergence.py"}
    leaks: list[str] = []
    for path in sorted((TUBA_ROOT / "analysis").glob("*.py")):
        if path.name in allowed_orchestrators:
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("tuba.solver"):
                leaks.append(f"{path.name}:{node.lineno} -> {node.module}")
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith("tuba.solver"):
                        leaks.append(f"{path.name}:{node.lineno} -> {alias.name}")
    assert leaks == [], f"Core analysis modules imported tuba.solver: {leaks}"


def test_no_new_bidirectional_subpackage_cycles():
    adj = _subpackage_import_graph()
    observed = {
        tuple(sorted((left, right)))
        for left, targets in adj.items()
        for right in targets
        if left in adj.get(right, set())
    }
    new_cycles = sorted(observed - KNOWN_BIDIRECTIONAL_CYCLES)
    assert new_cycles == [], f"New bidirectional subpackage cycles introduced: {new_cycles}"


def _module_import_graph(package_dir: Path) -> dict[str, set[str]]:
    modules: dict[str, Path] = {}
    for path in sorted(package_dir.glob("*.py")):
        rel = path.relative_to(REPO_ROOT).with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts.pop()
        modules[".".join(parts)] = path

    known = set(modules)
    graph: dict[str, set[str]] = {mod: set() for mod in known}
    for mod, path in modules.items():
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        pkg_parts = mod.split(".") if path.name != "__init__.py" else [*mod.split("."), "_"]
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name in known and alias.name != mod:
                        graph[mod].add(alias.name)
            elif isinstance(node, ast.ImportFrom):
                target: str | None = None
                if node.level > 0:
                    prefix = pkg_parts[: -node.level]
                    target = ".".join(prefix + ([node.module] if node.module else []))
                elif node.module:
                    target = node.module
                if target in known and target != mod:
                    graph[mod].add(target)
                if target:
                    for alias in node.names:
                        sub = f"{target}.{alias.name}"
                        if sub in known and sub != mod:
                            graph[mod].add(sub)
    return graph


def test_process_backends_studio_and_viz_builders_avoid_cycles():
    process_graph = _module_import_graph(TUBA_ROOT / "process")
    assert "tuba.process.modelica" not in process_graph["tuba.process.pandapipes"]
    assert not ({"tuba.process.modelica", "tuba.process.pandapipes"} & process_graph["tuba.process.hydraulics"])

    studio_graph = _module_import_graph(TUBA_ROOT / "studio")
    assert "tuba.studio" not in studio_graph["tuba.studio.server"]

    builders_graph = _module_import_graph(TUBA_ROOT / "visualization" / "builders")
    builders_cycle = _find_directed_cycle(builders_graph)
    assert builders_cycle is None, f"Cycle detected in tuba/visualization/builders/: {builders_cycle}"


def test_atomic_io_primitives(tmp_path):
    target = tmp_path / "nested" / "record.json"
    atomic_json(target, {"b": 2, "a": 1}, replace=False, compact=True, sort_keys=True, trailing_newline=True)
    assert target.read_text(encoding="utf-8") == '{"a":1,"b":2}\n'

    with pytest.raises(FileExistsError):
        atomic_json(target, {"a": 9}, replace=False)

    mtime_before = target.stat().st_mtime_ns
    atomic_write_text(target, '{"a":1,"b":2}\n', skip_if_unchanged=True)
    assert target.stat().st_mtime_ns == mtime_before

    with pytest.raises(ValueError):
        atomic_json(target, {"x": float("nan")}, allow_nan=False)


_JS_IMPORT_RE = re.compile(r'from\s+["\'](\.[^"\']+)["\']')


def _js_import_graph(root: Path) -> dict[str, set[str]]:
    graph: dict[str, set[str]] = {}
    for path in sorted(root.glob("*.js")):
        targets: set[str] = set()
        for rel in _JS_IMPORT_RE.findall(path.read_text(encoding="utf-8")):
            resolved = (path.parent / rel).resolve()
            targets.add(str(resolved))
        graph[str(path.resolve())] = targets
    return graph


def _find_directed_cycle(graph: dict[str, set[str]]) -> list[str] | None:
    color: dict[str, int] = {}
    stack: list[str] = []

    def dfs(node: str) -> list[str] | None:
        color[node] = 1
        stack.append(node)
        for neighbor in sorted(graph.get(node, set())):
            if neighbor not in graph:
                continue
            state = color.get(neighbor, 0)
            if state == 1:
                idx = stack.index(neighbor)
                return stack[idx:] + [neighbor]
            if state == 0:
                found = dfs(neighbor)
                if found is not None:
                    return found
        stack.pop()
        color[node] = 2
        return None

    for node in sorted(graph):
        if color.get(node, 0) == 0:
            found = dfs(node)
            if found is not None:
                return found
    return None


def test_viewer_modular_subpackages_stay_acyclic_and_layered():
    viewer_src = REPO_ROOT / "viewer" / "src"
    renderer_dir = viewer_src / "renderer"
    app_dir = viewer_src / "app"
    app_entry = (viewer_src / "app.js").resolve()

    renderer_graph = _js_import_graph(renderer_dir)
    assert renderer_graph, "Expected modular files under viewer/src/renderer/"
    renderer_cycle = _find_directed_cycle(renderer_graph)
    assert renderer_cycle is None, f"Cycle detected in viewer/src/renderer/: {renderer_cycle}"
    for source, targets in renderer_graph.items():
        for target in targets:
            target_path = Path(target)
            assert target_path != app_entry and app_dir.resolve() not in target_path.parents, (
                f"Renderer module {Path(source).name} must not depend on app controller {target}"
            )

    app_graph = _js_import_graph(app_dir)
    assert app_graph, "Expected modular controllers under viewer/src/app/"
    app_cycle = _find_directed_cycle(app_graph)
    assert app_cycle is None, f"Cycle detected in viewer/src/app/: {app_cycle}"

    entry_css_lines = len((viewer_src / "styles.css").read_text(encoding="utf-8").splitlines())
    assert entry_css_lines <= 800, f"Landing viewer/src/styles.css regrew to {entry_css_lines} lines"
