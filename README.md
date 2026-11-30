[![bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/tony0976/makefun-rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/tony0976/makefun-rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# makefun-rubiks-cube-solver

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261129`
bounty (owner: tony0976). One program, `main.ts`, answers a whole set of 10
scrambled 3x3x3 cubes in a single run, writing a short move string per cube
in the half-turn metric.

## How it works

My own implementation of Herbert Kociemba's two-phase algorithm, written from
scratch for this entry:

- A cubie model (corner/edge permutation and orientation) with the six face
  turns, and a parser for the 54-letter Kociemba facelet strings.
- The standard two-phase coordinates: corner twist, edge flip, slice-edge
  positions and order, partial corner/edge permutations, and corner parity.
  Move tables and pruning tables are generated at run time from those
  coordinates; the search is iterative deepening in both phases.
- On top of the plain algorithm, every cube is searched six ways -- the cube
  as given and its inverse, each under three whole-cube rotations that put a
  different face pair on the up/down axis -- and the shortest solution found
  is kept. Every candidate is verified against the original cube before it
  is used.

## Determinism and budget

Each search is cut off by a count of search nodes (6,000,000 per view, six
views per cube), never by the clock. There is no `Date`, no `Math.random`,
and no environment value that influences the search, so two runs on the same
input write byte-identical outputs. The whole set runs in about 19 seconds
on this machine, well inside the 60-second wall budget.

## Practice set

On the kit's practice set the solver scores **715,552** (lengths
16, 19, 18, 20, 17, 19, 20, 19, 20, 17), against the house baseline's
**564,967** (lengths 21, 22, 22, 22, 22, 22, 22, 22, 22, 21).

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22+, no dependencies, no network. `main.ts` uses only Node built-ins.
