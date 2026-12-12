"""Shared native mesh worker launch, input hashing, and receipt verification."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from uuid import uuid4


from tuba._io import atomic_json as _atomic_json


def atomic_json(path, record):
    _atomic_json(path, record, allow_nan=False)


def digest(path):
    with Path(path).open("rb") as stream:
        result = hashlib.file_digest(stream, "sha256").hexdigest()
    return result


def launch_mesh_worker(project_root, directory):
    """Launch the shared native worker in this process's filesystem environment."""
    environment = os.environ.copy()
    package_root = str(Path(__file__).resolve().parents[2])
    environment["PYTHONPATH"] = os.pathsep.join(filter(None, (package_root, environment.get("PYTHONPATH"))))
    with (Path(directory) / "worker.log").open("wb") as log:
        return subprocess.Popen([sys.executable, "-m", "tuba.studio.mesh_worker",
                                 str(project_root), str(directory)],
                                cwd=os.getcwd(), env=environment,
                                stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def mesh_inputs(model, volume_export=None):
    """Pure geometry/policy identity, shared by the host and child."""
    from tuba.meshing.policy import resolve_mesh_policy
    from tuba.geometry.volume import build_volume_geometry

    geometry = build_volume_geometry(model, volume_export["element_ids"]) if volume_export else None
    policy = resolve_mesh_policy(model, max_element_size=(volume_export or {}).get("max_element_size"),
                                 volume_geometry=geometry)
    payload = {"mesher": "native-gmsh-fields-v1", "model": model.to_dict(),
               "volume_export": volume_export, "policy": policy.to_dict()}
    return hashlib.sha256(json.dumps(payload, sort_keys=True, allow_nan=False).encode()).hexdigest()


from tuba.analysis.mesh import read_native_line_mail

def validate_artifact(directory, identity, *, cache=None):
    """Verify every receipt and artifact; optionally reuse identical hydrated data."""
    import meshio
    import numpy as np
    from tuba.analysis.mesh import AnalysisMesh

    directory = Path(directory)
    manifest_bytes = (directory / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    if (manifest.get("schema") != "tuba.mesh-job.v1" or manifest.get("identity") != identity
            or manifest.get("result_status") != "mesh_only"):
        raise ValueError("Mesh cache manifest does not match the current mesh identity.")
    artifact = manifest.get("artifact")
    if artifact not in {"mesh.med", "mesh.mail"}:
        raise ValueError("Unsupported mesh artifact in cache manifest.")
    hashes = {filename: digest(directory / filename) for filename in (artifact, "analysis_mesh.json")}
    for filename, observed in hashes.items():
        if observed != manifest["sha256"][filename]:
            raise ValueError(f"Mesh cache {filename} bytes do not match their manifest; regenerate.")
    key = (str(directory.resolve()), identity, manifest_bytes, tuple(hashes.items()))
    if cache is not None and cache.get("key") == key:
        return cache["mesh"]
    mesh = AnalysisMesh.from_dict(json.loads((directory / "analysis_mesh.json").read_text(encoding="utf-8")))
    review = mesh.mesh_review or {}
    if mesh.solver_input_identity is not None or review.get("schema") != "tuba.mesh-review.v1":
        raise ValueError("Diagnostic mesh has missing review metadata or claims solved provenance.")
    if not mesh.nodes or not mesh.elements or review.get("quality", {}).get("invalid_count") != 0:
        raise ValueError("Empty or invalid mesh cannot be published; inspect its quality report.")
    if not np.isfinite(list(mesh.nodes.values())).all():
        raise ValueError("Mesh coordinates must be finite.")
    if artifact == "mesh.med":
        try:
            med = meshio.read(directory / artifact)
        except SystemExit as exc:
            # meshio's public reader exits on unsupported MED layouts. Convert
            # that parser failure into a retired receipt, not a dead HTTP thread.
            raise ValueError("MED mesh could not be read; regenerate.") from exc
        if not len(med.points) or not med.cells or not np.isfinite(med.points).all():
            raise ValueError("MED mesh is empty or invalid; regenerate.")
        for cells in med.cells:
            if not np.issubdtype(cells.data.dtype, np.integer):
                raise ValueError("MED connectivity must contain integer node indices.")
            if cells.data.size and (cells.data.min() < 0 or cells.data.max() >= len(med.points)):
                raise ValueError("MED connectivity references missing nodes.")
        _validate_med_record(directory / artifact, med, mesh)
    else:
        nodes, elements = read_native_line_mail(directory / artifact)
        if set(nodes) != set(mesh.nodes) or set(elements) != set(mesh.elements):
            raise ValueError("ASTER nodes/cells do not match the analysis mesh record.")
        for label, coordinates in nodes.items():
            if not np.isfinite(coordinates).all() or not np.allclose(coordinates, mesh.nodes[label], rtol=1e-10, atol=1e-12):
                raise ValueError("ASTER coordinates do not match the analysis mesh record.")
        for label, connectivity in elements.items():
            # Historical policy-free line records store endpoints while MAIL also
            # carries the quadratic midpoint. Preserve that existing record contract.
            expected = mesh.elements[label]
            if any(node not in nodes for node in connectivity) or connectivity[:len(expected)] != expected:
                raise ValueError("ASTER connectivity does not match the analysis mesh record.")
    if ((directory / "manifest.json").read_bytes() != manifest_bytes
            or any(digest(directory / filename) != expected for filename, expected in hashes.items())):
        raise ValueError("Mesh artifact bytes changed during verified import; regenerate.")
    if cache is not None:
        cache.clear()
        cache.update(key=key, mesh=mesh)
    return mesh


def _validate_med_record(path, native, record):
    """Match native labels, families and ordered connectivity, including midsides.

    Gmsh volume exports retain sparse tags; mixed STEP exports normalize them.
    MED NUM/NOM is the identity map in both contracts. Insertion order or equal
    coordinates cannot identify coincident nodes or attest connectivity.
    """
    import h5py
    import numpy as np

    med_types = {"hexahedron20": "H20", "tetra10": "T10", "quad8": "QU8",
                 "triangle6": "TR6", "triangle": "TR3", "line3": "SE3", "line": "SE2", "vertex": "PO1"}
    families = {("volume_cell", 20): "hexahedron20", ("volume_cell", 10): "tetra10",
                ("volume_skin", 8): "quad8", ("volume_skin", 6): "triangle6",
                ("volume_skin", 3): "triangle", ("shell_cell", 3): "triangle",
                ("native_element", 3): "line3", ("native_element", 2): "line",
                ("reference_carrier", 1): "vertex"}
    # Native MED ordering relative to Gmsh's retained analysis record. These
    # preserve corner/midside roles; an unordered node-set comparison would not.
    permutations = {"hexahedron20": (0, 3, 2, 1, 4, 7, 6, 5, 9, 13, 11, 8, 17, 19, 18, 16, 10, 15, 14, 12),
                    "tetra10": (0, 2, 1, 3, 6, 5, 4, 7, 8, 9)}

    def tags(group, count):
        numbers = None
        if "NUM" in group:
            raw = group["NUM"][:]
            if raw.shape != (count,) or not np.issubdtype(raw.dtype, np.integer):
                raise ValueError("MED numeric identities have invalid lengths or types.")
            numbers = [int(value) for value in raw]
        if "NOM" in group:
            names = [row.tobytes().decode("ascii").strip(" \x00") for row in group["NOM"][:]]
            if len(names) != count or any(not name.isdigit() for name in names):
                raise ValueError("MED labels must be explicit numeric identities.")
            named = [int(name) for name in names]
            if numbers is not None and named != numbers:
                raise ValueError("MED NUM and NOM identities disagree.")
            numbers = named
        if numbers is None or len(set(numbers)) != count or any(tag <= 0 for tag in numbers):
            raise ValueError("MED identities are missing or duplicated; regenerate the diagnostic mesh.")
        return numbers

    expected = {}
    for label, nodes in record.elements.items():
        source = record.element_sources.get(label)
        family = families.get((source.role if source else None, len(nodes)))
        if family is None or not label[2:].isdigit():
            raise ValueError("Analysis mesh has unsupported MED family or element identity.")
        tag = int(label[2:])
        if source.metadata.get("solver_element_tag", tag) != tag or (family, tag) in expected:
            raise ValueError("Analysis mesh MED element identities are inconsistent or duplicated.")
        expected[family, tag] = nodes

    with h5py.File(path, "r") as file:
        root = file["ENS_MAA"]
        if len(root) != 1:
            raise ValueError("MED readback requires exactly one named mesh.")
        geometry = next(iter(root.values()))
        if "NOE" not in geometry:
            frames = [group for group in geometry.values() if isinstance(group, h5py.Group) and "NOE" in group]
            if len(frames) != 1:
                raise ValueError("MED readback requires exactly one geometry frame.")
            geometry = frames[0]
        node_ids = [f"VN{tag}" for tag in tags(geometry["NOE"], len(native.points))]
        if set(node_ids) != set(record.nodes):
            raise ValueError("MED nodes do not match the analysis mesh record.")
        if not np.allclose(native.points, [record.nodes[label] for label in node_ids], rtol=1e-10, atol=1e-12):
            raise ValueError("MED coordinates do not match the analysis mesh record.")
        seen = set()
        for cells in native.cells:
            med_type = med_types.get(cells.type)
            if med_type is None:
                raise ValueError("MED has an unsupported cell family.")
            cell_tags = tags(geometry["MAI"][med_type], len(cells.data))
            for tag, indices in zip(cell_tags, cells.data):
                key = cells.type, tag
                if key not in expected or key in seen:
                    raise ValueError("MED cell identities/families do not match the analysis mesh record.")
                seen.add(key)
                nodes = expected[key]
                order = permutations.get(cells.type, range(len(nodes)))
                if tuple(node_ids[int(index)] for index in indices) != tuple(nodes[index] for index in order):
                    raise ValueError("MED connectivity does not match the analysis mesh record.")
        if seen != set(expected):
            raise ValueError("MED cell inventory does not match the analysis mesh record.")

