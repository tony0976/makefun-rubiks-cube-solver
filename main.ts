// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261129.
//
// My own implementation of Herbert Kociemba's two-phase algorithm, written from
// scratch for this entry: a cubie model, the standard two-phase coordinates
// (corner twist, edge flip, slice-edge positions, corner/edge partial
// permutations, corner parity), move and pruning tables generated at run time,
// and an iterative-deepening search in both phases. On top of the plain
// algorithm it searches six views of every cube -- the cube as given and its
// inverse, each under three whole-cube rotations that put a different face pair
// on the up/down axis -- and keeps the shortest solution found.
//
// Determinism: every search is cut off by a count of search nodes, never by
// the clock. No Date, no Math.random, no environment value influences the
// search. The same input therefore always produces the same bytes.
//
// One run answers a whole set of 10 cubes: it reads
//   <input>/<id>/cube.txt  (54 letters, Kociemba order U, R, F, D, L, B)
// and writes <output>/<id>/solution.txt for each, a blank-separated move
// string in the half-turn metric (U, U2, U' each count one move).
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR stand in for /input and /output
// when set, as in the kit's starter.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ the cube
// Faces U R F D L B are 0..5. A move is face * 3 + power: power 0 a clockwise
// quarter turn as seen looking at the face, 1 a half turn, 2 a counter-clockwise
// quarter turn.
const FACES = 'URFDLB';
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);
}

// The six quarter turns. For face f, applying it sends the cubie now at slot
// `to` to the cubie that was at slot QCP[f][to], twisting it by QCO[f][to]
// (corners) or flipping it by QEO[f][to] (edges). Corners are numbered
// URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const QCP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const QCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const QEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const QEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// A cube: cp/co the 8 corners (permutation, twist 0..2), ep/eo the 12 edges.
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function quarter(c, f) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[QCP[f][to]];
    co[to] = (c.co[QCP[f][to]] + QCO[f][to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[QEP[f][to]];
    eo[to] = (c.eo[QEP[f][to]] + QEO[f][to]) % 2;
  }
  c.cp = cp;
  c.co = co;
  c.ep = ep;
  c.eo = eo;
  return c;
}

// Applies move m (face * 3 + power) to cube c, in place.
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) quarter(c, f);
  return c;
}

function applyMoves(c, moves) {
  for (const m of moves) applyMove(c, m);
  return c;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// The inverse cube: undoing it is the same as undoing the original.
function inverseCube(c) {
  const r = solvedCube();
  for (let i = 0; i < 8; i++) {
    r.cp[c.cp[i]] = i;
    r.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    r.ep[c.ep[i]] = i;
    r.eo[c.ep[i]] = c.eo[i];
  }
  return r;
}

// The inverse of one move: same face, quarter turns swap direction, half stays.
function inverseMove(m) {
  const f = (m / 3) | 0;
  const p = m % 3;
  return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
}

// ------------------------------------------------------------- facelet input
// The 54 facelets, Kociemba order: faces U R F D L B, nine facelets each read
// row by row as the face is seen from outside. Corner and edge facelet
// positions (0-based indices into the string), in slot order.
const CORNER_FACELET = [
  [8, 9, 20],
  [6, 18, 38],
  [0, 36, 47],
  [2, 45, 11],
  [29, 26, 15],
  [27, 44, 24],
  [33, 53, 42],
  [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10],
  [7, 19],
  [3, 37],
  [1, 46],
  [32, 16],
  [28, 25],
  [30, 43],
  [34, 52],
  [23, 12],
  [21, 41],
  [50, 39],
  [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a facelet string names, or null when it names no cube.
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// --------------------------------------------------------------- combinatorics
// Binomial coefficients up to C(12, 12), by Pascal's rule.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const cnk = (n, k) => (n < 0 || k < 0 || k > n ? 0 : CNK[n][k]);
const FACT = [1, 1, 2, 6, 24, 120, 720];

// Colex rank of k ascending positions p[0] < ... < p[k-1]: sum C(p[i], i + 1).
// The lowest slots rank 0.
function combRank(pos) {
  let r = 0;
  for (let i = 0; i < pos.length; i++) r += cnk(pos[i], i + 1);
  return r;
}

// Inverse of combRank: the k ascending positions of the given rank.
function combUnrank(rank, k) {
  const pos = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= rank) p++;
    pos[i] = p;
    rank -= cnk(p, i + 1);
  }
  return pos;
}

// Colex rank counted from the far end of n slots (positions mirrored), so the
// highest slots rank 0. Used for the slice edges, which sit in the top slots
// when solved.
function combRankFromEnd(pos, n) {
  const q = new Array(pos.length);
  for (let i = 0; i < pos.length; i++) q[i] = n - 1 - pos[pos.length - 1 - i];
  return combRank(q);
}

function combUnrankFromEnd(rank, k, n) {
  const q = combUnrank(rank, k);
  const pos = new Array(k);
  for (let i = 0; i < k; i++) pos[i] = n - 1 - q[k - 1 - i];
  return pos;
}

// Lehmer code of a sequence of distinct values: sum over positions of
// (smaller values still to the right) * (remaining - 1)!. Identity ranks 0.
function lehmerRank(seq) {
  let r = 0;
  for (let i = 0; i < seq.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < seq.length; j++) if (seq[j] < seq[i]) smaller++;
    r += smaller * FACT[seq.length - 1 - i];
  }
  return r;
}

// Inverse of lehmerRank: the ordering of `values` (ascending) of the rank.
function lehmerUnrank(rank, values) {
  const rest = values.slice();
  const seq = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const f = FACT[values.length - 1 - i];
    const d = (rank / f) | 0;
    rank -= d * f;
    seq[i] = rest.splice(d, 1)[0];
  }
  return seq;
}

// Slots holding the given cubie values, ascending, and the values in slot order.
function slotsOf(perm, lo, hi) {
  const slots = [];
  const vals = [];
  for (let i = 0; i < perm.length; i++) {
    if (perm[i] >= lo && perm[i] <= hi) {
      slots.push(i);
      vals.push(perm[i]);
    }
  }
  return { slots, vals };
}

// ---------------------------------------------------------------- coordinates
// twist: base-3 number of co[0..6] (2187 values). flip: base-2 of eo[0..10]
// (2048). slice: where the four middle-layer edges FR FL BL BR sit, and in
// what order (495 * 24 = 11880). corner6: where corners URF..DLF sit and in
// what order (28 * 720 = 20160). edge6: where edges UR..DF sit and in what
// order (20160, meaningful inside the phase-1 subgroup, where the slice edges
// stay put). edge3a / edge3b: the same for edges UR..UL and UB..DF (1320 each).
// Every get/set pair below is an exact inverse; the solved cube is index 0.

function twistGet(c) {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
}

function twistSet(c, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    sum += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

function flipGet(c) {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
}

function flipSet(c, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    sum += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (sum % 2)) % 2;
  return c;
}

function sliceGet(c) {
  return combRankFromEnd(slotsOf(c.ep, 8, 11).slots, 12);
}

function slicePermGet(c) {
  return lehmerRank(slotsOf(c.ep, 8, 11).vals.map((v) => v - 8));
}

function sliceEdgesGet(c) {
  return sliceGet(c) * 24 + slicePermGet(c);
}

function sliceEdgesSet(c, idx) {
  const slots = combUnrankFromEnd((idx / 24) | 0, 4, 12);
  const order = lehmerUnrank(idx % 24, [8, 9, 10, 11]);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let r = 0;
  for (let s = 0; s < 12; s++) {
    const k = slots.indexOf(s);
    c.ep[s] = k >= 0 ? order[k] : rest[r++];
  }
  return c;
}

function corner6Get(c) {
  const { slots, vals } = slotsOf(c.cp, 0, 5);
  return combRank(slots) * 720 + lehmerRank(vals);
}

function corner6Set(c, idx) {
  const slots = combUnrank((idx / 720) | 0, 6);
  const order = lehmerUnrank(idx % 720, [0, 1, 2, 3, 4, 5]);
  const rest = [6, 7];
  let r = 0;
  for (let s = 0; s < 8; s++) {
    const k = slots.indexOf(s);
    c.cp[s] = k >= 0 ? order[k] : rest[r++];
  }
  return c;
}

function edge6Get(c) {
  const { slots, vals } = slotsOf(c.ep, 0, 5);
  return combRank(slots) * 720 + lehmerRank(vals);
}

function edge6Set(c, idx) {
  const slots = combUnrank((idx / 720) | 0, 6);
  const order = lehmerUnrank(idx % 720, [0, 1, 2, 3, 4, 5]);
  const rest = [6, 7, 8, 9, 10, 11];
  let r = 0;
  for (let s = 0; s < 12; s++) {
    const k = slots.indexOf(s);
    c.ep[s] = k >= 0 ? order[k] : rest[r++];
  }
  return c;
}

function edge3Get(c, lo) {
  const { slots, vals } = slotsOf(c.ep, lo, lo + 2);
  return combRank(slots) * 6 + lehmerRank(vals.map((v) => v - lo));
}

function edge3Set(c, idx, lo) {
  const slots = combUnrank((idx / 6) | 0, 3);
  const order = lehmerUnrank(idx % 6, [lo, lo + 1, lo + 2]);
  const rest = [];
  for (let v = 0; v < 12; v++) if (v < lo || v > lo + 2) rest.push(v);
  let r = 0;
  for (let s = 0; s < 12; s++) {
    const k = slots.indexOf(s);
    c.ep[s] = k >= 0 ? order[k] : rest[r++];
  }
  return c;
}

// Parity of the corner permutation (0 even, 1 odd). A quarter turn of any face
// cycles four corners, an odd permutation, so it flips; a half turn does not.
function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// --------------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE_EDGES = 11880;
const N_SLICE = 495;
const N_CORNER6 = 20160;
const N_EDGE6 = 20160;
const N_EDGE3 = 1320;

// Phase 2 moves only: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// After a move of face `last`, the faces allowed next: never the same face
// twice running, and opposite faces only in the order U D, R L, F B (faces are
// ordered U R F D L B, so the opposite of f is f + 3 mod 6; `last - 3` catches
// the second member of each pair). `last` 6 means "no previous move".
function allowedAfter(last, moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const ALL_MOVES = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last <= 6; last++) {
  NEXT1.push(allowedAfter(last, ALL_MOVES));
  NEXT2.push(allowedAfter(last, MOVES2));
}

// A move table: for every coordinate value and every one of the 18 moves, the
// coordinate after the move. Built by realising each value as a whole cube,
// turning it, and reading the coordinate back.
function buildMoveTable(size, setFn, getFn) {
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const cube = solvedCube();
    setFn(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        quarter(cube, f);
        table[i * 18 + f * 3 + p] = getFn(cube);
      }
      quarter(cube, f);
    }
  }
  return table;
}

// A pruning table by breadth-first search from 0: the least moves to reach
// each combined index. `next(i, m)` gives the index after move m.
function buildPruning(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur];
    for (const m of moves) {
      const nx = next(cur, m);
      if (table[nx] === 255) {
        table[nx] = d + 1;
        queue[tail++] = nx;
      }
    }
  }
  return table;
}

const T = {};
function initTables() {
  if (T.ready) return;
  T.twist = buildMoveTable(N_TWIST, twistSet, twistGet);
  T.flip = buildMoveTable(N_FLIP, flipSet, flipGet);
  T.sliceEdges = buildMoveTable(N_SLICE_EDGES, sliceEdgesSet, sliceEdgesGet);
  T.corner6 = buildMoveTable(N_CORNER6, corner6Set, corner6Get);
  T.edge6 = buildMoveTable(N_EDGE6, edge6Set, edge6Get);
  T.edge3a = buildMoveTable(N_EDGE3, (c, i) => edge3Set(c, i, 0), (c) => edge3Get(c, 0));
  T.edge3b = buildMoveTable(N_EDGE3, (c, i) => edge3Set(c, i, 3), (c) => edge3Get(c, 3));
  // The slice after a move depends only on the slice before it, so the
  // perm-0 row of the slice-edges table gives the slice move table.
  const sliceAfter = (slice, m) => (T.sliceEdges[slice * 24 * 18 + m] / 24) | 0;
  T.sliceTwist = buildPruning(N_SLICE * N_TWIST, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + sliceAfter(slice, m);
  });
  T.sliceFlip = buildPruning(N_SLICE * N_FLIP, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + sliceAfter(slice, m);
  });
  // Inside the subgroup the slice edges never leave their slots, so a
  // slice-edges index there is just its permutation (0..23), and rows 0..23
  // of the slice-edges table act as that permutation's move table.
  const slicePermAfter = (perm, m) => T.sliceEdges[perm * 18 + m];
  const parityAfter = (parity, m) => (m % 3 === 1 ? parity : parity ^ 1);
  T.cornerPrune = buildPruning(N_CORNER6 * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const perm = ((i / 2) | 0) % 24;
    const coord = ((i / 2 / 24) | 0);
    return (T.corner6[coord * 18 + m] * 24 + slicePermAfter(perm, m)) * 2 + parityAfter(parity, m);
  });
  T.edgePrune = buildPruning(N_EDGE6 * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const perm = ((i / 2) | 0) % 24;
    const coord = ((i / 2 / 24) | 0);
    return (T.edge6[coord * 18 + m] * 24 + slicePermAfter(perm, m)) * 2 + parityAfter(parity, m);
  });
  // Merging the two edge triples (edges 0..2 and 3..5) gives the six-edge
  // coordinate. Inside the subgroup both triples live in slots 0..7, so their
  // indices are below 56 * 6 = 336.
  T.merge = new Int32Array(336 * 336);
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      const a = solvedCube();
      const b = solvedCube();
      edge3Set(a, x, 0);
      edge3Set(b, y, 3);
      const merged = solvedCube();
      const rest = [6, 7, 8, 9, 10, 11];
      let r = 0;
      let bad = false;
      for (let s = 0; s < 12; s++) {
        const inA = a.ep[s] < 3;
        const inB = b.ep[s] >= 3 && b.ep[s] < 6;
        if (inA && inB) {
          bad = true;
          break;
        }
        if (inA) merged.ep[s] = a.ep[s];
        else if (inB) merged.ep[s] = b.ep[s];
        else merged.ep[s] = rest[r++];
      }
      T.merge[x * 336 + y] = bad ? -1 : edge6Get(merged);
    }
  }
  T.ready = true;
}

// -------------------------------------------------------------------- search
// The two-phase search on one cube. Phase 1 (iterative deepening, pruned by
// the slice/twist and slice/flip tables) reaches the subgroup where corners
// and edges are oriented and the slice edges sit in their slots; phase 2
// (iterative deepening inside U D R2 F2 L2 B2, pruned by the two
// coordinate/parity tables) finishes it. The search keeps the shortest
// solution it finds until `nodeBudget` search nodes are spent, then stops.
// Nodes, not time, are the budget, so the result is deterministic.
const MAX_LENGTH = 22;
const NODES_PER_RUN = 6000000;

function solveView(cube, nodeBudget) {
  initTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const sliceEdges0 = sliceEdgesGet(cube);
  const slice0 = (sliceEdges0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const corner60 = corner6Get(cube);
  const edge3a0 = edge3Get(cube, 0);
  const edge3b0 = edge3Get(cube, 3);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = MAX_LENGTH + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[flip * N_SLICE + slice], T.sliceTwist[twist * N_SLICE + slice]);
  const dist2 = (edge6, corner6, perm, parity) =>
    Math.max(
      T.edgePrune[(edge6 * 24 + perm) * 2 + parity],
      T.cornerPrune[(corner6 * 24 + perm) * 2 + parity],
    );

  function phase2(depth, togo, edge6, corner6, sliceEdges, parity, last) {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(edge6, corner6, sliceEdges, parity) === 0;
    if (dist2(edge6, corner6, sliceEdges, parity) > togo) return false;
    for (const m of NEXT2[last]) {
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.edge6[edge6 * 18 + m],
          T.corner6[corner6 * 18 + m],
          T.sliceEdges[sliceEdges * 18 + m],
          m % 3 === 1 ? parity : parity ^ 1,
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let corner6 = corner60;
    let sliceEdges = sliceEdges0;
    let parity = parity0;
    let edge3a = edge3a0;
    let edge3b = edge3b0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      corner6 = T.corner6[corner6 * 18 + m];
      sliceEdges = T.sliceEdges[sliceEdges * 18 + m];
      parity = m % 3 === 1 ? parity : parity ^ 1;
      edge3a = T.edge3a[edge3a * 18 + m];
      edge3b = T.edge3b[edge3b * 18 + m];
    }
    const edge6 = T.merge[edge3a * 336 + edge3b];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    // Inside the subgroup the slice-edges index is just its permutation.
    const d2min = dist2(edge6, corner6, sliceEdges, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, edge6, corner6, sliceEdges, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        startPhase2(depth);
      }
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    for (const m of NEXT1[last]) {
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        T.flip[flip * 18 + m],
        T.twist[twist * 18 + m],
        (T.sliceEdges[slice * 24 * 18 + m] / 24) | 0,
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ----------------------------------------------------------------- rotations
// A whole-cube rotation, as a 3x3 matrix over cube coordinates (x right, y up,
// z front), turns the cube without changing which moves solve it: solve the
// rotated cube, then map every move's face back through the inverse rotation.
// Facelet positions come from the net geometry: each facelet has a 3D position
// and an outward normal; rotating both gives the facelet it moves to.
function faceletGeometry(face, r, c) {
  if (face === 'U') return { pos: [c - 1, 1, r - 1], nor: [0, 1, 0] };
  if (face === 'D') return { pos: [c - 1, -1, 1 - r], nor: [0, -1, 0] };
  if (face === 'F') return { pos: [c - 1, 1 - r, 1], nor: [0, 0, 1] };
  if (face === 'B') return { pos: [1 - c, 1 - r, -1], nor: [0, 0, -1] };
  if (face === 'R') return { pos: [1, 1 - r, 1 - c], nor: [1, 0, 0] };
  return { pos: [-1, 1 - r, c - 1], nor: [-1, 0, 0] };
}

const FACELET_INFO = [];
const FACELET_BY_KEY = new Map();
for (let f = 0; f < 6; f++) {
  for (let n = 0; n < 9; n++) {
    const g = faceletGeometry(FACES[f], (n / 3) | 0, n % 3);
    FACELET_INFO.push(g);
    FACELET_BY_KEY.set(g.pos.join(',') + '|' + g.nor.join(','), f * 9 + n);
  }
}

function matVec(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}

function faceOfNormal(n) {
  if (n[0] === 1) return 'R';
  if (n[0] === -1) return 'L';
  if (n[1] === 1) return 'U';
  if (n[1] === -1) return 'D';
  if (n[2] === 1) return 'F';
  return 'B';
}

// A rotation: perm[i] is where facelet i moves to; rho maps a face to the face
// its stickers move to (also the colour relabel); rhoInv maps a move's face
// on the rotated cube back to the original cube's face.
function makeRotation(M) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const p2 = matVec(M, FACELET_INFO[i].pos);
    const n2 = matVec(M, FACELET_INFO[i].nor);
    perm[i] = FACELET_BY_KEY.get(p2.join(',') + '|' + n2.join(','));
  }
  const rho = {};
  for (const f of FACES) {
    rho[f] = faceOfNormal(matVec(M, faceletGeometry(f, 1, 1).nor));
  }
  const rhoInv = {};
  for (const f of FACES) rhoInv[rho[f]] = f;
  return { perm, rho, rhoInv };
}

function rotateFacelets(s, R) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[R.perm[i]] = R.rho[s[i]];
  return out.join('');
}

// Three rotations: identity (U/D axis), a quarter turn about the R axis
// (F/B axis becomes up/down), a quarter turn about the F axis (L/R axis
// becomes up/down). Each puts a different face pair on the two-phase axis.
const ROTATIONS = [
  makeRotation([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]),
  makeRotation([
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ]),
  makeRotation([
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ]),
];

// ------------------------------------------------------------- solving a cube
// Searches the cube and its inverse under each rotation, each with the same
// node budget, and keeps the shortest solution that is verified to solve the
// original cube. A candidate that fails verification is never used.
function solveCube(facelets) {
  const original = parseFacelets(facelets);
  if (original === null) return [];
  let best = null;
  const consider = (moves) => {
    if (moves === null) return;
    if (best !== null && moves.length >= best.length) return;
    const check = parseFacelets(facelets);
    applyMoves(check, moves);
    if (isSolved(check)) best = moves;
  };
  for (const R of ROTATIONS) {
    const rotated = parseFacelets(rotateFacelets(facelets, R));
    if (rotated === null) continue;
    for (const inv of [false, true]) {
      const target = inv ? inverseCube(rotated) : rotated;
      const found = solveView(target, NODES_PER_RUN).moves;
      if (found === null) continue;
      let moves = found.slice();
      if (inv) moves = moves.map(inverseMove).reverse();
      moves = moves.map((m) => {
        const f = (m / 3) | 0;
        return FACES.indexOf(R.rhoInv[FACES[f]]) * 3 + (m % 3);
      });
      consider(moves);
    }
  }
  // Last resort, far beyond the budget any first solution needs: a long
  // single-view search, so a cube is only left unanswered if truly unsolved.
  if (best === null) {
    const found = solveView(original, NODES_PER_RUN * 4).moves;
    consider(found);
  }
  return best === null ? [] : best;
}

// --------------------------------------------------------------------- driver
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  if (!/^i[0-9]+$/.test(id)) continue;
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
}
