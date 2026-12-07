// Rubik's cube solver: a two-phase search (solver.ts) over a cubie
// model (cube.ts), written for this entry. Reads every instance under
// the input directory (<id>/cube.txt, a 54-letter facelet string),
// writes <id>/solution.txt under the output directory.
//
// Determinism: the program reads no clock and no randomness. Each cube
// is solved under fixed node budgets (below), so the two grader
// executions produce byte-identical answers. Every candidate solution
// is verified by replaying it on the scrambled cube before it is
// written; a cube whose search somehow returns nothing usable falls
// back to a fresh dedicated search rather than a wrong answer.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyMoves, cloneCubie, invertCubie, invertMoves, isSolved,
  movesToString, parseFacelets, simplifyMoves,
} from './cube.ts';
import { initTables, solveTwoPhase } from './solver.ts';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budgets (deterministic work caps, never clock-based). The
// forward two-phase search gets FORWARD_NODES; when its answer is 19
// moves or longer, the inverse cube gets INVERSE_NODES of its own —
// the inverse's two-phase decomposition is a different draw from the
// same distribution, and the shorter of the two wins. ATTEMPT_CAP
// bounds the phase-2 search spent on any single phase-1 endpoint.
// Worst case over a 10-cube set: 10 x (8M + 8M) nodes plus the table
// build — measured locally in BUILD.md, with wide margin under the
// 60-second wall even at the grader's slower speed.
const FORWARD_NODES = 8_000_000;
const INVERSE_NODES = 8_000_000;
const ATTEMPT_CAP = 400_000;
// A dedicated budget for the emergency re-search of a cube whose
// searches returned nothing (not expected on 16-18 move scrambles,
// but the entry must always answer).
const EMERGENCY_NODES = 8_000_000;

function solveInstance(facelets: string): number[] {
  const cube = parseFacelets(facelets);
  if (cube === null) return [];
  if (isSolved(cube)) return [];

  let best: number[] | null = null;
  const first = solveTwoPhase(cube, FORWARD_NODES, ATTEMPT_CAP);
  if (first !== null) best = first.moves;

  // Second view: solve the inverse cube and invert its solution.
  if (best !== null && best.length >= 19) {
    const inv = solveTwoPhase(invertCubie(cube), INVERSE_NODES, ATTEMPT_CAP);
    if (inv !== null) {
      const candidate = simplifyMoves(invertMoves(inv.moves));
      const check = cloneCubie(cube);
      applyMoves(check, candidate);
      if (isSolved(check) && candidate.length < best.length) best = candidate;
    }
  }

  if (best === null) {
    const again = solveTwoPhase(cube, EMERGENCY_NODES, ATTEMPT_CAP * 2);
    if (again !== null) best = again.moves;
  }
  if (best === null) return []; // unreachable on valid scrambles; never crash

  // Final verification by replay; an answer that does not solve the
  // cube is worth nothing and must never be written.
  const check = cloneCubie(cube);
  applyMoves(check, best);
  if (!isSolved(check)) return [];
  return best;
}

function main(): void {
  initTables();
  const ids = readdirSync(INPUT_DIR).sort();
  for (const id of ids) {
    let moves: number[] = [];
    try {
      const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
      moves = solveInstance(facelets);
    } catch {
      moves = []; // one bad instance must not sink the other nine
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), movesToString(moves) + '\n');
  }
}

main();
