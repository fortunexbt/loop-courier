# How well the advice holds up

After a shift the coach names a turning point, the splice that would have earned you the most and the last minute it was still worth that much. This page says exactly what that means and what happened when it was measured.

## Definition

Take the shift as you rode it. At each whole minute from 20:01 to 23:56, list the legal splices: add any address after any stop, drop any stop, reverse any run. For each one, keep everything you had done by then, make the splice, and ride to midnight without touching anything else. Nothing is offered once your tape is used up.

The gain is what that ride earns, minus what you earned. The turning point is the largest gain. If several minutes tie, it's the last of them.

Each splice is also scored on only the orders the radio had called by that minute. If it already looked better on those, the report says you could have known.

## Method

`npm run measure 40` builds 40 cities with all five nights each, 200 nights in total, and rides them with three simple couriers. No cities were dropped. Run on 23 December 2026.

| | Closest door next | Best loop for the orders on the board | The same, splicing on good forecasts |
| --- | --- | --- | --- |
| Average earned | $65 | $200 | $236 |
| Beat the solver | 0% | 1% | 22% |
| Shifts with a turning point | 100% | 77% | 22% |
| Median worth, where there was one | $98 | $34 | $11 |
| Of those, could have known | 94% | 89% | 47% |
| Beat the solver after taking it | 1% | 14% | 23% |
| Gap to the solver it closed, median | 51% | 65% | 28% |
| Tempting splice that loses money | 6% | 4% | 21% |
| Splices ridden per shift, average | 15,760 | 14,416 | 14,164 |

The solver averaged $258 on these nights and the proven ceiling $347.

## What that says

The coach is useful to someone who planned badly and nearly useless to someone who already splices well. For the third courier, four shifts in five had no single splice left that would have helped, and where there was one it was worth $11.

It also doesn't turn a bad plan into a win. One splice closes about half the gap to the solver for the closest-door rider, who then still loses 99 nights in 100.

The last row but one measures the in-game forecast. At each minute, take the splice that looks best on the orders heard so far and check it against the whole night. For the rider who splices well it would have lost money 21% of the time.

## What it misses

- **Pairs.** Only one splice is tried at a time. Two that pay only together aren't found.
- **Seconds.** Splices are tried on whole minutes. On 60 of these shifts the sweep was repeated every 15 seconds, and one of them had a better splice between minutes, worth $28 more.
- **Your next move.** The ride after the splice is hands off. A real courier would keep splicing, so the number is the worth of that splice alone.

## Checks

`tests/coach.test.js` compares the sweep with a separate version that replays each ride from 20:00, rides the promised splice through live play and expects the promised dollars, and deletes uncalled orders outright to confirm that "you could have known" never looks ahead.

The solver finds the best possible loop on at least nine of ten small nights where all loops can be listed. On 60 full nights it averaged $264.80, and $267.60 with ten times the search.
