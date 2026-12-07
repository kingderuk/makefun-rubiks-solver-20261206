// solver.ts — a two-phase solver written for this entry.
//
// The idea (the classic two-phase decomposition): phase 1 turns the cube
// into the subgroup G1 — every edge oriented, every corner oriented, and
// the four middle-slice edges (FR, FL, BL, BR) inside the middle slice —
// using any of the 18 moves. Phase 2 then solves the cube inside G1,
// where only U, D, R2, L2, F2, B2 are needed. Both phases are iterative-
// deepening A* searches over small coordinates with pruning tables:
//
//   phase 1 coordinates: corner twist (3^7 = 2187), edge flip
//     (2^11 = 2048), slice position (C(12,4) = 495). Pruning tables pair
//     twist with slice, flip with slice, and twist with flip.
//   phase 2 coordinates: corner permutation (8! = 40320), the U/D edge
//     permutation (8! = 40320), the slice permutation (4! = 24). Pruning
//     tables pair each permutation with the slice permutation, plus one
//     over the full G1 edge state (U/D permutation x slice permutation).
//
// All tables are generated at startup by breadth-first search from the
// solved coordinate; nothing is stored. The search is budgeted purely by
// node counts — no clock, no randomness — so two runs answer identically.

import {
  type Cubie, MOVE_CP, MOVE_CO, MOVE_EP, MOVE_EO,
  applyMoves, cloneCubie, isSolved, simplifyMoves,
} from './cube.ts';

// ------------------------------------------------------------------ //
// combinatorics helpers

const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array<number>(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const cnk = (n: number, k: number) => (k < 0 || k > n ? 0 : CNK[n][k]);
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// ------------------------------------------------------------------ //
// coordinates of a cubie state

/** Corner orientation coordinate: co[0..6] read as base-3 digits. */
export function twistOf(co: Uint8Array): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}

/** Edge orientation coordinate: eo[0..10] read as base-2 digits. */
export function flipOf(eo: Uint8Array): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}

/**
 * Slice coordinate: the combinatorial rank of the set of positions that
 * hold a slice edge (cubies 8..11). Positions p1<p2<p3<p4 rank as
 * C(p1,1)+C(p2,2)+C(p3,3)+C(p4,4), a bijection onto 0..494; the solved
 * cube (slice edges home) ranks 494.
 */
export function sliceOf(ep: Uint8Array): number {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      k++;
      rank += cnk(i, k);
    }
  }
  return rank;
}
export const SLICE_SOLVED = 494;

/** The four positions of a slice coordinate, ascending. */
function slicePositions(rank: number): number[] {
  const pos = [0, 0, 0, 0];
  let r = rank;
  for (let k = 4; k >= 1; k--) {
    let p = 11;
    while (cnk(p, k) > r) p--;
    pos[k - 1] = p;
    r -= cnk(p, k);
  }
  return pos;
}

/** Lehmer rank of the permutation of 0..n-1 in a[off..off+n-1]. */
function permRank(a: ArrayLike<number>, off: number, n: number): number {
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (a[off + j] < a[off + i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}

/** Write the permutation of 0..n-1 with the given Lehmer rank into a. */
function permUnrank(rank: number, a: Uint8Array, off: number, n: number): void {
  const used = new Array<boolean>(n).fill(false);
  let r = rank;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let digit = (r / f) | 0;
    r -= digit * f;
    let v = -1;
    while (digit >= 0) {
      v++;
      if (!used[v]) digit--;
    }
    used[v] = true;
    a[off + i] = v;
  }
}

/** Corner permutation coordinate (phase 2). */
export function cornerPermOf(cp: Uint8Array): number {
  return permRank(cp, 0, 8);
}

/** U/D edge permutation coordinate (phase 2): the rank of ep[0..7]. */
export function udEdgePermOf(ep: Uint8Array): number {
  return permRank(ep, 0, 8);
}

/** Slice permutation coordinate (phase 2): rank of the slice order. */
export function slicePermOf(ep: Uint8Array): number {
  const t = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  return permRank(t, 0, 4);
}

// ------------------------------------------------------------------ //
// move tables over coordinates, built from representative cubies

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495;
const N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24;

// The phase-2 moves, as move numbers: U, U2, U', D, D2, D', R2, L2, F2, B2.
export const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = P2_MOVES.map((m) => (m / 3) | 0);

let twistMove: Uint16Array;   // [twist * 18 + move]
let flipMove: Uint16Array;    // [flip * 18 + move]
let sliceMove: Uint16Array;   // [slice * 18 + move]
let cpermMove: Uint16Array;   // [cornerPerm * 10 + phase2 move index]
let epermMove: Uint16Array;   // [udEdgePerm * 10 + phase2 move index]
let spermMove: Uint8Array;    // [slicePerm * 10 + phase2 move index]

let pruneTwistSlice: Uint8Array;  // [twist * 495 + slice]
let pruneFlipSlice: Uint8Array;   // [flip * 495 + slice]
let pruneTwistFlip: Uint8Array;   // [twist * 2048 + flip]
let pruneCpermSlice: Uint8Array;  // [cornerPerm * 24 + slicePerm]
let pruneEpermSlice: Uint8Array;  // [udEdgePerm * 24 + slicePerm]
let pruneEdgeFull: Uint8Array;    // [(udEdgePerm * 24 + slicePerm) state, BFS over the pair]

let tablesReady = false;

/** Build every move table and pruning table. Call once at startup. */
export function initTables(): void {
  if (tablesReady) return;
  tablesReady = true;

  // --- orientation and slice move tables, from representative cubies.
  // A scratch state whose permutation parts stay the identity; each
  // coordinate's transition is read off after applying the move.
  const co = new Uint8Array(8), eo = new Uint8Array(12);
  const ep = new Uint8Array(12);
  const nco = new Uint8Array(8), neo = new Uint8Array(12), nep = new Uint8Array(12);

  twistMove = new Uint16Array(N_TWIST * 18);
  for (let t = 0; t < N_TWIST; t++) {
    let v = t, sum = 0;
    for (let i = 6; i >= 0; i--) {
      co[i] = v % 3;
      sum += co[i];
      v = (v / 3) | 0;
    }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mcp = MOVE_CP[m], mco = MOVE_CO[m];
      for (let to = 0; to < 8; to++) nco[to] = (co[mcp[to]] + mco[to]) % 3;
      twistMove[t * 18 + m] = twistOf(nco);
    }
  }
  flipMove = new Uint16Array(N_FLIP * 18);
  for (let t = 0; t < N_FLIP; t++) {
    let sum = 0;
    for (let i = 0; i < 11; i++) {
      eo[i] = (t >> (10 - i)) & 1;
      sum += eo[i];
    }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const mep = MOVE_EP[m], meo = MOVE_EO[m];
      for (let to = 0; to < 12; to++) neo[to] = (eo[mep[to]] + meo[to]) % 2;
      flipMove[t * 18 + m] = flipOf(neo);
    }
  }
  sliceMove = new Uint16Array(N_SLICE * 18);
  for (let t = 0; t < N_SLICE; t++) {
    const pos = slicePositions(t);
    const inSlice = new Array<boolean>(12).fill(false);
    for (const p of pos) inSlice[p] = true;
    let sc = 8, oc = 0;
    for (let i = 0; i < 12; i++) ep[i] = inSlice[i] ? sc++ : oc++;
    for (let m = 0; m < 18; m++) {
      const mep = MOVE_EP[m];
      for (let to = 0; to < 12; to++) nep[to] = ep[mep[to]];
      sliceMove[t * 18 + m] = sliceOf(nep);
    }
  }

  // --- phase-2 permutation move tables, by direct composition of the
  // representative permutation with the move's cubie permutation.
  const perm = new Uint8Array(12), nperm = new Uint8Array(12);
  cpermMove = new Uint16Array(N_CPERM * 10);
  for (let t = 0; t < N_CPERM; t++) {
    permUnrank(t, perm, 0, 8);
    for (let mi = 0; mi < 10; mi++) {
      const mcp = MOVE_CP[P2_MOVES[mi]];
      for (let to = 0; to < 8; to++) nperm[to] = perm[mcp[to]];
      cpermMove[t * 10 + mi] = permRank(nperm, 0, 8);
    }
  }
  epermMove = new Uint16Array(N_EPERM * 10);
  for (let t = 0; t < N_EPERM; t++) {
    permUnrank(t, perm, 0, 8);
    for (let i = 0; i < 8; i++) nperm[i] = perm[i];
    for (let mi = 0; mi < 10; mi++) {
      const mep = MOVE_EP[P2_MOVES[mi]];
      for (let to = 0; to < 8; to++) nperm[to] = perm[mep[to]];
      epermMove[t * 10 + mi] = permRank(nperm, 0, 8);
    }
  }
  spermMove = new Uint8Array(N_SPERM * 10);
  {
    const sp4 = new Uint8Array(4), nsp4 = new Uint8Array(4);
    const full = new Uint8Array(12), nfull = new Uint8Array(12);
    for (let i = 0; i < 8; i++) full[i] = i;
    for (let t = 0; t < N_SPERM; t++) {
      permUnrank(t, sp4, 0, 4);
      for (let i = 0; i < 4; i++) full[8 + i] = sp4[i] + 8;
      for (let mi = 0; mi < 10; mi++) {
        const mep = MOVE_EP[P2_MOVES[mi]];
        for (let to = 0; to < 12; to++) nfull[to] = full[mep[to]];
        for (let i = 0; i < 4; i++) nsp4[i] = nfull[8 + i] - 8;
        spermMove[t * 10 + mi] = permRank(nsp4, 0, 4);
      }
    }
  }

  // --- pruning tables by breadth-first search.
  pruneTwistSlice = bfsPair(N_TWIST, N_SLICE, SLICE_SOLVED, twistMove, sliceMove, 18);
  pruneFlipSlice = bfsPair(N_FLIP, N_SLICE, SLICE_SOLVED, flipMove, sliceMove, 18);
  pruneTwistFlip = bfsPair(N_TWIST, N_FLIP, 0, twistMove, flipMove, 18);
  pruneCpermSlice = bfsPair(N_CPERM, N_SPERM, 0, cpermMove, spermMove, 10);
  pruneEpermSlice = bfsPair(N_EPERM, N_SPERM, 0, epermMove, spermMove, 10);
  // The full G1 edge state (udEdgePerm x slicePerm): its transitions
  // factor through the two move tables, so the BFS steps both at once.
  pruneEdgeFull = bfsEdgeFull();
}

/**
 * BFS over a paired coordinate (a, b) whose transitions factor through
 * two move tables. The start state is (0, startB); depths are exact.
 */
function bfsPair(
  nA: number, nB: number, startB: number,
  moveA: Uint16Array | Uint8Array, moveB: Uint16Array | Uint8Array,
  nMoves: number,
): Uint8Array {
  const size = nA * nB;
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  const start = startB;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const depth = table[cur] + 1;
    const a = (cur / nB) | 0;
    const b = cur - a * nB;
    const aRow = a * nMoves, bRow = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nidx = moveA[aRow + m] * nB + moveB[bRow + m];
      if (table[nidx] === 255) {
        table[nidx] = depth;
        queue[tail++] = nidx;
      }
    }
  }
  return table;
}

/** BFS over the combined G1 edge coordinate (udEdgePerm, slicePerm). */
function bfsEdgeFull(): Uint8Array {
  const size = N_EPERM * N_SPERM;
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const depth = table[cur] + 1;
    const ep = (cur / N_SPERM) | 0;
    const sp = cur - ep * N_SPERM;
    const eRow = ep * 10, sRow = sp * 10;
    for (let mi = 0; mi < 10; mi++) {
      const nidx = epermMove[eRow + mi] * N_SPERM + spermMove[sRow + mi];
      if (table[nidx] === 255) {
        table[nidx] = depth;
        queue[tail++] = nidx;
      }
    }
  }
  return table;
}

// ------------------------------------------------------------------ //
// the search

class BudgetOut extends Error {}

/** Shared mutable search state for one cube solve. */
interface Search {
  nodes: number;
  budget: number;
}

const opposite = (face: number) => (face < 3 ? face + 3 : face - 3);

/**
 * Phase 2: IDA* inside G1 for one endpoint. Returns the move list of a
 * solution of length at most maxDepth, or null. Node spending is charged
 * to `search`; throws BudgetOut when the per-attempt cap is spent.
 */
function phase2(
  startCp: number, startEp: number, startSp: number,
  maxDepth: number,
  attemptCap: number, search: Search,
): number[] | null {
  const path = new Int32Array(32);
  let pathLen = 0;
  let attemptNodes = 0;

  const lb = Math.max(
    pruneCpermSlice[startCp * 24 + startSp],
    pruneEpermSlice[startEp * 24 + startSp],
    pruneEdgeFull[startEp * 24 + startSp]);

  function dfs(cp: number, ep: number, sp: number, depth: number, lastFace: number): boolean {
    if (++attemptNodes > attemptCap) throw new BudgetOut();
    search.nodes++;
    if (search.nodes > search.budget) throw new BudgetOut();
    if (depth === 0) return cp === 0 && ep === 0 && sp === 0;
    const h = Math.max(
      pruneCpermSlice[cp * 24 + sp],
      pruneEpermSlice[ep * 24 + sp],
      pruneEdgeFull[ep * 24 + sp]);
    if (h > depth) return false;
    for (let mi = 0; mi < 10; mi++) {
      const face = P2_FACE[mi];
      if (face === lastFace) continue;
      if (lastFace >= 0 && face === opposite(lastFace) && face < lastFace) continue;
      path[pathLen] = P2_MOVES[mi];
      pathLen++;
      if (dfs(cpermMove[cp * 10 + mi], epermMove[ep * 10 + mi], spermMove[sp * 10 + mi], depth - 1, face)) return true;
      pathLen--;
    }
    return false;
  }

  for (let d = lb; d <= maxDepth; d++) {
    pathLen = 0;
    if (dfs(startCp, startEp, startSp, d, -1)) {
      return Array.from(path.slice(0, d));
    }
  }
  return null;
}

/**
 * Solve one cubie state with the two-phase search. `budget` caps the
 * total search nodes spent on this cube (both phases, all attempts);
 * the search is deterministic, so the answer depends only on the cube
 * and the budget. Returns the best move list found, or null if the
 * budget ran out before any complete solution was seen (the caller
 * keeps a guaranteed fallback path for that case).
 */
export function solveTwoPhase(
  cube: Cubie,
  budget: number,
  attemptCap: number,
): { moves: number[]; nodes: number } | null {
  initTables();
  const search: Search = { nodes: 0, budget };
  let best: number[] | null = null;
  let bestLen = 30; // only solutions strictly shorter than this count

  const startTwist = twistOf(cube.co);
  const startFlip = flipOf(cube.eo);
  const startSlice = sliceOf(cube.ep);
  const h1 = Math.max(
    pruneTwistSlice[startTwist * N_SLICE + startSlice],
    pruneFlipSlice[startFlip * N_SLICE + startSlice],
    pruneTwistFlip[startTwist * N_FLIP + startFlip]);

  // Phase-1 endpoints (full G1 states) already given a phase-2 attempt,
  // keyed by their phase-2 coordinate triple.
  const seenEndpoints = new Set<number>();
  const p1Path = new Int32Array(16);

  // Handle one phase-1 endpoint: the move sequence p1Path[0..len-1]
  // brings `cube` into G1. Try to complete it inside the budget.
  const completeEndpoint = (len: number): void => {
    const state = cloneCubie(cube);
    applyMoves(state, Array.from(p1Path.slice(0, len)));
    const cp = cornerPermOf(state.cp);
    const ep = udEdgePermOf(state.ep);
    const sp = slicePermOf(state.ep);
    const key = (cp * N_EPERM + ep) * N_SPERM + sp;
    if (seenEndpoints.has(key)) return;
    seenEndpoints.add(key);
    const lb2 = Math.max(
      pruneCpermSlice[cp * 24 + sp],
      pruneEpermSlice[ep * 24 + sp],
      pruneEdgeFull[ep * 24 + sp]);
    if (len + lb2 >= bestLen) return;
    let tail: number[] | null = null;
    try {
      // The first phase-2 move is unrestricted, so a same-face
      // continuation of the phase-1 tail can still merge when
      // simplifyMoves joins the two halves.
      tail = phase2(cp, ep, sp, bestLen - len - 1, attemptCap, search);
    } catch (e) {
      if (!(e instanceof BudgetOut)) throw e;
      // Attempt cap spent (or the cube budget): abandon this endpoint.
      if (search.nodes > search.budget) throw e;
      return;
    }
    if (tail !== null) {
      const whole = simplifyMoves([...Array.from(p1Path.slice(0, len)), ...tail]);
      if (whole.length < bestLen) {
        // Verify before trusting: replay on the scrambled cube.
        const check = cloneCubie(cube);
        applyMoves(check, whole);
        if (isSolved(check)) {
          best = whole;
          bestLen = whole.length;
        }
      }
    }
  };

  // Phase-1 IDA*: enumerate every move sequence of length exactly
  // `target` that lands in G1, completing each endpoint as it appears.
  const enumerate = (target: number): void => {
    const dfs = (tw: number, fl: number, sl: number, depth: number, lastFace: number): void => {
      search.nodes++;
      if (search.nodes > search.budget) throw new BudgetOut();
      if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
        completeEndpoint(target - depth);
        return;
      }
      if (depth === 0) return;
      const h = Math.max(
        pruneTwistSlice[tw * N_SLICE + sl],
        pruneFlipSlice[fl * N_SLICE + sl],
        pruneTwistFlip[tw * N_FLIP + fl]);
      if (h > depth) return;
      for (let m = 0; m < 18; m++) {
        const face = (m / 3) | 0;
        if (face === lastFace) continue;
        if (lastFace >= 0 && face === opposite(lastFace) && face < lastFace) continue;
        p1Path[target - depth] = m;
        dfs(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth - 1, face);
      }
    };
    dfs(startTwist, startFlip, startSlice, target, -1);
  };

  try {
    for (let p1 = h1; p1 <= 13; p1++) {
      if (best !== null && p1 >= bestLen) break;
      enumerate(p1);
      if (search.nodes > search.budget) break;
    }
  } catch (e) {
    if (!(e instanceof BudgetOut)) throw e;
  }

  if (best === null) return null;
  return { moves: best, nodes: search.nodes };
}
