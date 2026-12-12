# Retained piping search qualification record

This page retains the measured M1–M3 qualification runs for `tuba.search` against
`examples/piping-search`. For usage instructions and workflow contracts, see
[Retained piping search](../piping-search.md).

## M1: Code_Aster grid search qualification

On 2026-10-10, the fixed `examples/piping-search` benchmark ran through
Code_Aster **18.0.12** using the Python-managed external bridge. The Tuba host
used Python 3.12.3 on WSL Ubuntu; the solver environment used Python 3.14.6.
Portable validation on Windows passed **175 tests, 1 skipped** (Windows symlink
permission) across search and adjacent native checks. The real integration test
passed, including native attestations, complete Sustained/Hot results,
selected-candidate review and inspection/export with solver access disabled.

Final review added regressions for per-state evaluator target coverage,
unsupported cold obstacle coverage, and two restart gaps between geometry,
evaluation and decision publication. The corrected acceptance adapters rechecked
all 12 retained benchmark candidates using their verified native artifacts; every
outcome matched with zero new solver calls.

| Recorded outcome | Candidates |
| --- | --- |
| Cold-clearance rejection, no solve | C0001–C0004 |
| Hot operating-clearance rejection, both operations solved | C0005–C0006 |
| Hot nozzle-force rejection, both operations solved | C0007–C0008 |
| Selected, every required demonstration check passed | C0009 |
| Feasible alternatives retained after comparison | C0010–C0012 |

There were **12 proposals and 16 fresh operation calls**. C0009 uses a 1.6 m
wide, 1.8 m deep loop and end guides, with pipe length `11.170796326794896 m`,
four bends and four supports. C0010 ties on every declared objective and is
retained as an alternative; proposal order resolves the tie (force margin is not
a declared selection objective).

Two earlier diagnostic runs informed the benchmark setup: native validation
caught overlapping restraints in run 01, and a direct support-state test caught
a held-axis mask error in run 02. Both boundary assumptions were corrected in a
fresh run without changing clearance, force or displacement limits. Run 03 was
interrupted to repair repeated unrelated cache verification and resumed against
its unchanged frozen source/configuration; the interruption and both logs were
retained. Every completed operation used real Code_Aster evidence.

## M2: Interactive viewer replay qualification

Final M2 validation passed **726 viewer unit checks**, **86 Python checks** (one
Windows symlink-permission skip), and **10 real-archive browser scenarios with
zero page errors**. Those scenarios covered all 12 candidates, Hot clearance and
nozzle-force rejections with native downloads/highlights, C0009 selection, its
interrupted retry, cold geometry, parameter comparison, event causality, a
pre-selection report, cold-after-hot finding scope and delayed/rapid switching.

Python regressions also covered malformed inventories, missing authored-source
records, native crash recovery followed by retry, and missing/malformed
transferred scenes. One controlled 1200 ms response delay exercised UI ordering
without altering solver artifacts. All real Code_Aster 18.0.12 evidence came
from M1's qualification; M2 performed no new physics solve.

Proposal `intent` remains inspectable in the retained archive; displaying it
directly in the replay panel is deferred presentation polish. Every recorded
rejection, check and decision explanation is available.

## M3: Recorded search film qualification

M3 qualification captured the M1 Code_Aster evidence through `python -m tuba.search film`,
verified native hashes, exercised Hot/cold scope, the interrupted retry,
unavailable geometry and fixed presentation, and decoded representative WebM/VP8
frames. M3 performed zero new physics solves. The recorded benchmark is a
deterministic grid search; the film does not claim autonomous agent search or
hidden agent reasoning.

## Scope

These records qualify the declared `examples/piping-search` benchmark and the
M1/M2/M3 pipeline. Broader routing, support/contact physics, piping-standard
evaluators and adaptive search strategies remain separate roadmap work.
