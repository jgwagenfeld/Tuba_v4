# Study card: Operating

Source folder: `evidence/Operating`

## What was solved

| Field | Value |
| --- | --- |
| Study | analysis_study:Operating |
| Load case | Operating |
| Project | CongestedThermalCorridor |
| Model revision | 0 |
| Analysis mesh | analysis_mesh:Operating |
| Mesh size | 139 nodes, 69 elements |
| Solver | Code_Aster 18.0.12 |
| Execution | wsl |
| Solved at | 2026-12-13T11:58:04.686148Z |
| Evidence | **verified** — the attestation is intact and the run was verified. |

## Code_Aster commands in the generated .comm

| Command | Calls |
| --- | --- |
| `AFFE_CARA_ELEM` | 1 |
| `AFFE_CHAR_MECA` | 4 |
| `AFFE_MATERIAU` | 2 |
| `AFFE_MODELE` | 1 |
| `CALC_CHAMP` | 1 |
| `CREA_CHAMP` | 1 |
| `CREA_TABLE` | 4 |
| `DEBUT` | 1 |
| `DEFI_MATERIAU` | 1 |
| `FIN` | 1 |
| `IMPR_RESU` | 1 |
| `IMPR_TABLE` | 4 |
| `LIRE_MAILLAGE` | 1 |
| `MECA_STATIQUE` | 1 |

## Unit map in the generated .export

| Logical | File | Dir | Unit | Carries |
| --- | --- | --- | --- | --- |
| comm | `study.comm` | D | 1 | command file |
| mail | `study.mail` | D | 20 | mesh |
| mess | `study.mess` | R | 6 | message log |
| resu | `study.resu` | R | 8 | result database |
| rmed | `study.rmed` | R | 80 | result MED |
| effo | `study_effo.csv` | R | 38 | element end forces (EFGE_ELNO) |
| depl | `study_depl.csv` | R | 39 | displacements (DEPL) |
| reac | `study_reac.csv` | R | 40 | node reactions (REAC_NODA) |
| sieq | `study_sieq.csv` | R | 41 | stress invariants (SIEQ_ELNO) |
| libr | `study_contact.json` | R | 42 | contact history |

A unit the command file writes but the export omits is silently lost with the run directory; the two lists above are the check on that.

## Attested artifacts

| File | Size | SHA-256 |
| --- | --- | --- |
| `study.comm` | 5.0 kB | `57155d88e4ef8642…` |
| `study.export` | 377 B | `49d368425faa339a…` |
| `study.mail` | 15.4 kB | `3f55f29db670c70b…` |
| `study.mess` | 40.0 kB | `a0509cf17dcf8685…` |
| `study.rmed` | 4.29 MB | `f915775d81715295…` |
| `study_depl.csv` | 44.9 kB | `d07d5adfbe898fff…` |
| `study_effo.csv` | 73.8 kB | `0e386f9f067a1636…` |
| `study_manifest.json` | 150.9 kB | `0f53aa36e8b02fec…` |
| `study_reac.csv` | 44.9 kB | `beaabed7b8c0a0c6…` |
| `study_sieq.csv` | 10.67 MB | `9938b43389e479a9…` |
| `study_tuba_fem.json` | 10.4 kB | `ae768782fc9bce07…` |

These hashes are what the solve attested. The evidence verdict above is taken by re-checking them against the files on disk.

## What this card is not

Every value above is read from solver artifacts and describes what Code_Aster was given and returned. No number here is a code check, a utilization or an acceptance verdict: Tuba performs no standards evaluation, and the stresses in this study are finite-element output.
