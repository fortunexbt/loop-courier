// Off the main thread: the solver with its ceiling, and the coach's sweep. One module, two workers.
import { ceiling } from "./engine/ceiling.js";
import { createCity } from "./engine/city.js";
import { sweep, turningPoint } from "./engine/coach.js";
import { createNight } from "./engine/night.js";
import { createSolver } from "./engine/solver.js";
import { Shift } from "./engine/shift.js";

let latest = 0;
const breathe = () => new Promise((resolve) => { setTimeout(resolve); });

const jobs = {
  async solve(night, _data, send, stale) {
    const solver = createSolver(night);
    let shown = -1;
    const show = (done) => {
      const { stops } = solver.best;
      const { earned } = new Shift(night, stops).finish();
      if (earned !== shown || done) send({ stops, earned, done });
      shown = earned;
    };
    show(false);
    while (!solver.done) {
      solver.step(4000);
      show(false);
      await breathe();
      if (stale()) return;
    }
    show(true);
    send({ ceiling: ceiling(night).earned });
  },
  async coach(night, { opening, moves }, send, stale) {
    const minutes = [];
    let batch = [];
    for (const entry of sweep(night, opening, moves)) {
      minutes.push(entry);
      batch.push(entry);
      if (batch.length < 12) continue;
      send({ minutes: batch });
      batch = [];
      await breathe();
      if (stale()) return;
    }
    send({ minutes: batch, point: turningPoint(night, opening, moves, minutes), done: true });
  },
};

addEventListener("message", ({ data }) => {
  const { id, job, seed, index, kit } = data;
  latest = id;
  const night = createNight(createCity(seed), index, kit);
  jobs[job](night, data, (result) => postMessage({ id, ...result }), () => latest !== id);
});
