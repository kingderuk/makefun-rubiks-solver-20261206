# makefun-rubiks-solver-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/kingderuk/makefun-rubiks-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/kingderuk/makefun-rubiks-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

An original Kociemba two-phase Rubik's Cube solver, written from scratch for this bounty. main.ts reads each scrambled cube under /input/<id>/cube.txt and writes a half-turn-metric solution to /output/<id>/solution.txt. The solver builds its own move and pruning tables at startup (twist/flip × slice for phase 1, a full in-subgroup edge table for phase 2), searches with IDA* under deterministic per-cube node budgets — never the wall clock — tries the inverse cube when the forward answer is long, and replays every candidate solution on its own cube model before writing it, so an answer is never written unsolved. On the kit's practice set it scores 702,992 against the house two-phase baseline's 585,405, and across 30 freshly drawn sets it solved all 300 cubes with a worst set time of 12.5 seconds locally.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=6hw7pzx3&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
