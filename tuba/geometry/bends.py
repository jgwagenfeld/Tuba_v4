"""Pure 3D bend-arc kinematics shared by geometry, meshing, solver, and external exporters."""

from __future__ import annotations

from typing import Any, Tuple

import numpy as np


def rotate_about_axis(vector: np.ndarray, unit_axis: np.ndarray, angle: float) -> np.ndarray:
    """Rodrigues rotation of ``vector`` about a unit axis through the origin."""
    cos_angle = np.cos(angle)
    return (
        vector * cos_angle
        + np.cross(unit_axis, vector) * np.sin(angle)
        + unit_axis * float(np.dot(unit_axis, vector)) * (1.0 - cos_angle)
    )


def resolve_bend_arc(model: Any, elem: Any) -> Tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """Return ``(center, unit_axis, radial_start, sweep_angle_rad)`` for a pipe bend element."""
    if elem.bend_geometry is not None:
        geometry = elem.bend_geometry
        center = np.asarray(geometry.center, dtype=float)
        normal = np.asarray(geometry.normal, dtype=float)
        if np.linalg.norm(normal) > 1e-12:
            normal = normal / np.linalg.norm(normal)
        p1 = model.nodes[elem.n1].coords
        r1 = p1 - center
        theta = np.radians(float(geometry.angle))
        return center, normal, r1, theta

    p1 = model.nodes[elem.n1].coords
    p2 = model.nodes[elem.n2].coords
    radius = elem.bend_radius
    angle_deg = elem.bend_angle

    d_in = None
    for e in model.elements:
        if e.id == elem.id:
            continue
        if e.n2 == elem.n1:
            v = model.nodes[e.n2].coords - model.nodes[e.n1].coords
            if np.linalg.norm(v) > 1e-9:
                d_in = v / np.linalg.norm(v)
                break
        elif e.n1 == elem.n1:
            v = model.nodes[e.n1].coords - model.nodes[e.n2].coords
            if np.linalg.norm(v) > 1e-9:
                d_in = v / np.linalg.norm(v)
                break

    d_out = None
    for e in model.elements:
        if e.id == elem.id:
            continue
        if e.n1 == elem.n2:
            v = model.nodes[e.n2].coords - model.nodes[e.n1].coords
            if np.linalg.norm(v) > 1e-9:
                d_out = v / np.linalg.norm(v)
                break
        elif e.n2 == elem.n2:
            v = model.nodes[e.n1].coords - model.nodes[e.n2].coords
            if np.linalg.norm(v) > 1e-9:
                d_out = v / np.linalg.norm(v)
                break

    if d_in is None and d_out is not None:
        d_in = d_out.copy()
    elif d_out is None and d_in is not None:
        d_out = d_in.copy()
    elif d_in is None and d_out is None:
        v = p2 - p1
        d_in = v / np.linalg.norm(v)
        d_out = d_in.copy()

    theta = np.radians(angle_deg)
    T = radius * np.tan(theta / 2.0)
    V = p1 + d_in * T

    v_bisect = d_out - d_in
    norm_bisect = np.linalg.norm(v_bisect)
    if norm_bisect > 1e-9:
        v_bisect_u = v_bisect / norm_bisect
    else:
        v_bisect_u = np.array([-d_in[1], d_in[0], 0.0])
        if np.linalg.norm(v_bisect_u) < 1e-9:
            v_bisect_u = np.array([0.0, -d_in[2], d_in[1]])
        v_bisect_u /= np.linalg.norm(v_bisect_u)

    L = radius / np.cos(theta / 2.0)
    C = V + v_bisect_u * L

    r1 = p1 - C
    r2 = p2 - C

    axis = np.cross(r1, r2)
    norm_axis = np.linalg.norm(axis)
    if norm_axis > 1e-9:
        axis /= norm_axis
    else:
        axis = np.array([0.0, 0.0, 1.0])

    return C, axis, r1, theta
