"""Solve dispatch for a model: argument routing to the Code_Aster solver adapter.

Owns how a ``solve()`` call turns into solver construction and study selection
(modelization choice, load-path handling, volume-study guards). ``TubaModel.solve``
keeps the documented interface and delegates here in one line.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from tuba.solver.compiler_contract import has_mixed_regions
from tuba.solver.modelisation import PipeModelization


def solve_model(
    model,
    load_case: str | None = None,
    operation: str | None = None,
    pipe_modelization: PipeModelization | str | None = None,
    load_path: Sequence[str] | None = None,
    load_step: float = 0.1,
    volume_element_ids: Sequence[str] | None = None,
    max_element_size: float | None = None,
    force: bool = False,
    **kwargs: Any,
):
    """See :meth:`tuba.model.TubaModel.solve` for the interface contract."""
    if load_case is not None and operation is not None:
        raise ValueError("Pass either load_case or operation, not both.")

    from tuba.solver.aster import CodeAsterSolver

    lc_name = operation or load_case
    if load_path is not None:
        if load_case is not None or operation is not None or not load_path:
            raise ValueError('load_path must be nonempty and cannot be combined with load_case or operation.')
        lc_name = load_path[-1]
    selected_modelization = PipeModelization(pipe_modelization or PipeModelization.TUYAU_3M)
    if pipe_modelization is not None:
        kwargs['pipe_modelization'] = selected_modelization
    if load_path is not None:
        kwargs['load_path'] = load_path
    if load_path is not None or load_step != 0.1:
        kwargs['load_step'] = load_step
    solver = CodeAsterSolver(**kwargs)
    if has_mixed_regions(model):
        if volume_element_ids is not None or pipe_modelization is not None or load_path is not None:
            raise ValueError("Mixed solid/shell studies choose their own modelizations; do not combine them with native volume selections or load paths.")
        if load_step != 0.1:
            raise ValueError("Mixed solid/shell studies do not support contact load steps.")
        return solver.solve_mixed_study(
            model, lc_name, max_element_size=max_element_size, force=force,
        )
    if selected_modelization is PipeModelization.SOLID_3D:
        if load_path is not None or any(s.friction_coefficient for s in model.supports):
            raise ValueError('Friction, gap, contact stiffness and load-path histories require a 1D study (TUYAU_3M or POU_D_T).')
        if not volume_element_ids:
            raise ValueError("SOLID_3D requires volume_element_ids.")
        return solver.solve_volume_study(
            model,
            lc_name,
            element_ids=volume_element_ids,
            max_element_size=max_element_size,
            force=force,
        )
    if volume_element_ids is not None or max_element_size is not None:
        raise ValueError("Volume mesh arguments require pipe_modelization=PipeModelization.SOLID_3D.")
    return solver.solve(model, lc_name, force=force)
