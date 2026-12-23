// The chart under the city. One time axis, 20:00 to midnight: orders as windows, rides as bars,
// earnings as two climbing lines, and after a shift the worth of the best splice at every minute.
import { SHIFT } from "../engine/night.js";
import { DELIVERED } from "../engine/shift.js";
import { clock, errand, money } from "./words.js";

const x = (minute) => (minute / SHIFT) * 100;
const span = (from, to) => `left:${x(from).toFixed(2)}%;width:${Math.max(0.5, x(to - from)).toFixed(2)}%`;

/** @param {HTMLElement} root */
export function createBoard(root) {
  root.innerHTML = `<div class="curve"><p class="curve-name"></p><div class="lane"><svg viewBox="0 0 240 100" preserveAspectRatio="none" aria-hidden="true"></svg></div></div>
    <ol class="rows"></ol>
    <div class="axis" aria-hidden="true"><div class="lane">${[0, 60, 120, 180, 240].map((minute) => `<span style="left:${x(minute)}%">${clock(minute)}</span>`).join("")}</div></div>
    <div class="over" aria-hidden="true"><i class="now"></i><i class="turn"><b></b></i></div>`;
  const find = (selector) => /** @type {HTMLElement} */ (root.querySelector(selector));
  const [svg, rows, now, turn, turnName, curveName] = [root.querySelector("svg"), find(".rows"), find(".now"), find(".turn"), find(".turn b"), find(".curve-name")];
  let shownRows = "";
  let shownCurve = "";

  return {
    root,
    /**
     * @param {{night: import("../engine/night.js").Night, heardBy: number, run?: import("../engine/shift.js").Shift | null, rival?: import("../engine/shift.js").Shift | null, minute?: number, changed?: {gained: number[], lost: number[]} | null}} model
     */
    rows({ night, heardBy, run = null, rival = null, minute = -1, changed = null }) {
      const html = night.orders.map((order) => {
        if (order.call > heardBy) return `<li class="unheard"><p>Not called yet</p><div class="lane"></div></li>`;
        const status = run?.status[order.id];
        const picked = run ? run.pickedAt[order.id] : -1;
        const done = run ? run.doneAt[order.id] : -1;
        const paid = status === DELIVERED;
        const past = minute >= 0 && done >= 0 && done <= minute;
        const state = !run ? "" : paid ? (past || minute < 0 ? "paid" : "will-pay") : done >= 0 ? "missed" : "open";
        const mark = changed?.gained.includes(order.id) ? " gained" : changed?.lost.includes(order.id) ? " lost" : "";
        const ride = picked >= 0 ? `<i class="ride" style="${span(picked, done >= 0 ? done : SHIFT)}"></i>` : "";
        const solver = rival && rival.status[order.id] === DELIVERED ? `<i class="solver" style="${span(rival.pickedAt[order.id], rival.doneAt[order.id])}"></i>` : "";
        return `<li class="${state}${mark}" data-from="${order.from}" data-to="${order.to}"><p><span>${errand(night, order)}</span> <b>${money(order.fee)}</b></p>
          <div class="lane"><i class="window" style="${span(order.ready, order.due)}"></i>${solver}${ride}</div></li>`;
      }).join("");
      if (html !== shownRows) { rows.innerHTML = html; shownRows = html; }
    },
    /** Two earnings lines on one scale. */
    race({ mine, solver, top, until = SHIFT }) {
      const path = (steps, end) => {
        let line = "M0 100";
        for (const { time, total } of steps) if (time <= end) line += `H${time.toFixed(1)}V${(100 - (total / top) * 92).toFixed(1)}`;
        return `${line}H${end}`;
      };
      this.draw("Earned", `<path class="solver-line" d="${path(solver, SHIFT)}"/><path class="mine-line" d="${path(mine, until)}"/>`);
    },
    /** @param {{minute: number, best: import("../engine/coach.js").Chance | null}[]} minutes */
    chances(minutes) {
      const top = Math.max(1, ...minutes.map((entry) => entry.best?.gain ?? 0));
      const bars = (keep) => minutes.map((entry) => {
        const gain = entry.best && keep(entry.best) ? Math.max(0, entry.best.gain) : 0;
        return gain ? `M${entry.minute - 0.5} 100V${(100 - (gain / top) * 94).toFixed(1)}h1V100Z` : "";
      }).join("");
      this.draw("Best splice left", `<path class="known" d="${bars((best) => best.seemed > 0)}"/><path class="unknown" d="${bars((best) => best.seemed <= 0)}"/>`);
    },
    draw(name, html) {
      if (html === shownCurve || !svg) return;
      shownCurve = html;
      svg.innerHTML = html;
      curveName.textContent = name;
    },
    /** @param {number} minute negative hides the line */
    now(minute) { now.hidden = minute < 0; now.style.left = `${x(Math.max(0, minute))}%`; },
    turn(minute) { turn.hidden = minute < 0; turn.style.left = `${x(Math.max(0, minute))}%`; turnName.textContent = clock(Math.max(0, minute)); turn.classList.toggle("flip", minute > 200); },
    /** Minute under a pointer. */
    minuteAt(clientX) {
      const box = find(".axis .lane").getBoundingClientRect();
      return Math.max(0, Math.min(SHIFT, ((clientX - box.left) / box.width) * SHIFT));
    },
  };
}
