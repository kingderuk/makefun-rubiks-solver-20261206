// cube.ts — the cubie model of the 3x3x3 cube, written for this entry.
//
// A cube state is four small arrays: cp/co hold the corner permutation and
// corner orientation (8 corners), ep/eo the edge permutation and edge
// orientation (12 edges). Corners are numbered URF, UFL, ULB, UBR, DFR,
// DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR —
// the numbering of the facelet net the task defines (faces U, R, F, D, L,
// B, nine facelets each, row by row). A move is a number 0..17: face
// (m / 3 | 0) in U R F D L B order, power m % 3 (0 quarter clockwise,
// 1 half, 2 quarter counter-clockwise), the half-turn metric.
//
// The six quarter turns below are the cube's physics: which cubie goes
// where when a face turns. Everything else in this entry (coordinates,
// tables, search) is built on top of them.

// The six clockwise quarter turns as cubie permutations + orientation
// deltas, in face order U, R, F, D, L, B.
const QUARTER: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export interface Cubie {
  cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array;
}

export function solvedCubie(): Cubie {
  const c: Cubie = {
    cp: new Uint8Array(8), co: new Uint8Array(8),
    ep: new Uint8Array(12), eo: new Uint8Array(12),
  };
  for (let i = 0; i < 8; i++) c.cp[i] = i;
  for (let i = 0; i < 12; i++) c.ep[i] = i;
  return c;
}

export function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// The 18 moves as cubie tables: MOVE_CP[m][to] is the source position
// whose cubie lands at `to` when move m is applied (the composition
// convention of the task's cube: state' [to] = state[MOVE[to]] with the
// orientation delta added). Built once by composing the quarter turns.
export const MOVE_CP: Uint8Array[] = [];
export const MOVE_CO: Uint8Array[] = [];
export const MOVE_EP: Uint8Array[] = [];
export const MOVE_EO: Uint8Array[] = [];

function composeOnto(dst: Cubie, src: Cubie): void {
  // dst := dst followed by src (apply dst's arrangement, then src's turn).
  const cp = new Uint8Array(8), co = new Uint8Array(8);
  const ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) {
    const from = src.cp[to];
    cp[to] = dst.cp[from];
    co[to] = (dst.co[from] + src.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = src.ep[to];
    ep[to] = dst.ep[from];
    eo[to] = (dst.eo[from] + src.eo[to]) % 2;
  }
  dst.cp = cp; dst.co = co; dst.ep = ep; dst.eo = eo;
}

{
  for (let face = 0; face < 6; face++) {
    const q = QUARTER[face];
    const qc: Cubie = {
      cp: Uint8Array.from(q.cp), co: Uint8Array.from(q.co),
      ep: Uint8Array.from(q.ep), eo: Uint8Array.from(q.eo),
    };
    const acc = solvedCubie();
    for (let power = 0; power < 3; power++) {
      composeOnto(acc, qc);
      MOVE_CP.push(acc.cp.slice()); MOVE_CO.push(acc.co.slice());
      MOVE_EP.push(acc.ep.slice()); MOVE_EO.push(acc.eo.slice());
    }
  }
}

/** Apply move m to state c in place. */
export function applyMove(c: Cubie, m: number): void {
  const mcp = MOVE_CP[m], mco = MOVE_CO[m], mep = MOVE_EP[m], meo = MOVE_EO[m];
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const ncp = new Uint8Array(8), nco = new Uint8Array(8);
  const nep = new Uint8Array(12), neo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) {
    const from = mcp[to];
    ncp[to] = cp[from];
    nco[to] = (co[from] + mco[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mep[to];
    nep[to] = ep[from];
    neo[to] = (eo[from] + meo[to]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

export function applyMoves(c: Cubie, moves: number[]): void {
  for (const m of moves) applyMove(c, m);
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** The inverse arrangement: the cube that undoes c. */
export function invertCubie(c: Cubie): Cubie {
  const inv = solvedCubie();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

/** The inverse of a move sequence: reversed, each move inverted. */
export function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    const power = m % 3;
    out[i] = m - power + (power === 1 ? 1 : 2 - power);
  }
  return out;
}

const FACE_LETTERS = 'URFDLB';
const POWER_SUFFIX = ['', '2', "'"];

export function moveName(m: number): string {
  return FACE_LETTERS[(m / 3) | 0] + POWER_SUFFIX[m % 3];
}

export function movesToString(moves: number[]): string {
  return moves.map(moveName).join(' ');
}

/**
 * Merge adjacent turns of the same face (quarter + quarter = half, and
 * so on, modulo 4 quarter turns), repeatedly, until no neighbours share
 * a face. Same-face turns commute with themselves, so the cube effect is
 * unchanged and the sequence never grows. Returns a new array.
 */
export function simplifyMoves(moves: number[]): number[] {
  // Work in quarter turns per face on a stack.
  const stack: number[] = []; // move numbers
  const quarters = (m: number) => (m % 3) + 1; // 1, 2, 3 quarter turns
  for (const m of moves) {
    let face = (m / 3) | 0;
    let q = quarters(m);
    // Merge with the stack top while it has the same face.
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (((top / 3) | 0) !== face) break;
      q = (q + quarters(top)) % 4;
      stack.pop();
      if (q === 0) break;
    }
    if (q !== 0) stack.push(face * 3 + (q - 1));
  }
  return stack;
}

// ---- facelet parsing -------------------------------------------------
// The net of the task: facelet index of face F's n-th facelet (1-based).
const f9 = (face: string, n: number) => 9 * FACE_LETTERS.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EDGE_FACELET = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Parse a 54-letter facelet string into a cubie state, or null. */
export function parseFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const c = solvedCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0) return null;
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0) return null;
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

/** The facelet string of a cubie state (for tests and verification). */
export function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACE_LETTERS[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}
