# Study card: Combined

Source folder: `evidence/Combined`

## What was solved

| Field | Value |
| --- | --- |
| Study | step_analysis_study:Combined |
| Load case | Combined |
| Project | Imported geometry Studio reference |
| Model revision | 0 |
| Analysis mesh | step-solid-e6938ca425b1418db0436bea6d5261e8 |
| Mesh size | 8203 nodes, 6808 elements |
| Solver | Code_Aster not attested |
| Execution | not attested |
| Solved at | not attested |
| Evidence | **damaged** — Unknown Code_Aster compiler identity 'tuba.code_aster.mixed.v2'. |

## Code_Aster commands in the generated .comm

| Command | Calls |
| --- | --- |
| `AFFE_CARA_ELEM` | 1 |
| `AFFE_CHAR_MECA` | 2 |
| `AFFE_MATERIAU` | 2 |
| `AFFE_MODELE` | 1 |
| `CALC_CHAMP` | 1 |
| `CREA_CHAMP` | 1 |
| `CREA_TABLE` | 4 |
| `DEBUT` | 1 |
| `DEFI_MATERIAU` | 6 |
| `FIN` | 1 |
| `IMPR_RESU` | 1 |
| `IMPR_TABLE` | 4 |
| `LIRE_MAILLAGE` | 1 |
| `MECA_STATIQUE` | 1 |
| `MODI_MAILLAGE` | 1 |

## Unit map in the generated .export

| Logical | File | Dir | Unit | Carries |
| --- | --- | --- | --- | --- |
| comm | `study.comm` | D | 1 | command file |
| mmed | `study.med` | D | 20 | mesh |
| mess | `study.mess` | R | 6 | message log |
| rmed | `study.rmed` | R | 80 | result MED |
| depl | `study_depl.csv` | R | 39 | displacements (DEPL) |
| reac | `study_reac.csv` | R | 40 | node reactions (REAC_NODA) |
| sieq | `study_sieq.csv` | R | 41 | stress invariants (SIEQ_ELNO) |
| effo | `study_effo.csv` | R | 38 | element end forces (EFGE_ELNO) |

A unit the command file writes but the export omits is silently lost with the run directory; the two lists above are the check on that.

## Attested artifacts

No attested artifacts: the folder holds no intact solve attestation.

## What this card is not

Every value above is read from solver artifacts and describes what Code_Aster was given and returned. No number here is a code check, a utilization or an acceptance verdict: Tuba performs no standards evaluation, and the stresses in this study are finite-element output.
