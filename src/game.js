// The game: which mode we are in, what the pointer is doing, and what the desk says about it.
import { createAudio } from "./audio.js";
import { DAILY } from "./daily.js";
import { createCity } from "./engine/city.js";
import { explainChance } from "./engine/coach.js";
import { bestSplice, forecast, forecastSplice } from "./engine/moves.js";
import { NIGHTS, SHIFT, createNight, phaseAt, upgradesOffered } from "./engine/night.js";
import { TICK, decodeRun, encodeRun, replay, toTick } from "./engine/replay.js";
import { bestEdit, earningSteps, explain, minutesDelayed, minutesSpent } from "./engine/report.js";
import { hashString } from "./engine/rng.js";
import { ABOARD, DELIVERED, MIN_STOPS, Shift, WAITING, earnings, spliced } from "./engine/shift.js";
import { greedyLoop, suggestedLoop } from "./engine/solver.js";
import { dailySeed, emptyWeek, oldBest, readWeeks, recordNight, saveWeek } from "./progress.js";
import { createBoard } from "./ui/board.js";
import { clock, describeSplice, errand, explainPoint, minutes, money, nameOf, radioCall, the } from "./ui/words.js";
import { createScene } from "./view/scene.js";

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const app = $("app");
const stage = $("stage");
const pinLayer = $("pins");
const desk = $("desk");
const report = $("report");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
let storage = null;
try { storage = window.localStorage; } catch { /* The game works without it. */ }

const scene = createScene(/** @type {HTMLCanvasElement} */ ($("city")), { reduced });
const board = createBoard($("chart"));
const audio = createAudio();

/** City minutes per real second. */
const PACE = 2;
/** @typedef {import("./engine/shift.js").Splice} Splice */
/** @typedef {import("./engine/replay.js").Move} Move */
/** @typedef {{opening: number[], moves: Move[], shift: Shift, by: "base" | "you" | "friend"}} Run */

/** @type {"opening" | "plan" | "ride" | "report"} */
let mode = "opening";
let seed = dailySeed();
/** @type {import("./progress.js").Week} */
let week = emptyWeek(seed);
/** @type {import("./engine/night.js").Night} */
let night;
/** @type {{stops: number[], earned: number, done: boolean, run: Shift, ceiling: number} | null} */
let solver = null;
/** The finished run on show, in the opening and the report. @type {Run | null} */
let shown = null;
/** @type {{minutes: any[], point: import("./engine/coach.js").TurningPoint | null, tried: number, done: boolean}} */
let study = { minutes: [], point: null, tried: 0, done: false };
let loop = /** @type {number[]} */ ([]);
let history = /** @type {number[][]} */ ([]);
/** @type {Shift | null} */
let shift = null;
let moves = /** @type {Move[]} */ ([]);
let opening = /** @type {number[]} */ ([]);
/** Set when riding on from a turning point rather than from 20:00. */
let takenOver = -1;
let paused = false;
let fast = false;
let picked = -1;
/** A splice being weighed up, by drag or by tap. @type {{splice: Splice, gain: number, run: Shift, held: boolean} | null} */
let proposal = null;
let radio = "";
let seenEvents = 0;
let heard = 0;
let scrub = -1;
let playhead = 0;
let soundWanted = true;
/** In the report: both loops together instead of the turning point. */
let overlay = false;

// Workers. Each new job replaces the last one.
let jobs = 0;
const workers = new Map();
function ask(job, detail, receive) {
  if (!workers.has(job)) workers.set(job, new Worker(new URL("./worker.js", import.meta.url), { type: "module" }));
  const worker = workers.get(job);
  jobs += 1;
  const id = jobs;
  worker.onmessage = ({ data }) => { if (data.id === id) receive(data); };
  worker.postMessage({ id, job, seed, index: night.index, kit: night.kitCode, ...detail });
}

const say = (text) => { $("live").textContent = text; };
const setHtml = (element, html) => { if (element.dataset.html !== html) { element.dataset.html = html; element.innerHTML = html; } };
const button = (id, label, kind = "plain", extra = "") => `<button type="button" class="${kind}" data-do="${id}" ${extra}>${label}</button>`;

// ---- Night setup ---------------------------------------------------------------------------

/** @param {string} nextSeed @param {number} [index] @param {{friend?: {opening: number[], moves: Move[]} | null, kit?: string | null}} [from] */
function openCity(nextSeed, index = -1, { friend = null, kit = null } = {}) {
  seed = nextSeed;
  week = readWeeks(storage).find((entry) => entry.seed === seed) ?? emptyWeek(seed);
  const next = week.nights.findIndex((entry) => !entry);
  openNight(index >= 0 ? index : next < 0 ? 0 : next, { friend, kit });
}

/** The kit you had won by a given night. */
const kitFor = (index) => week.kit.slice(0, index);

/** @param {number} index @param {{friend?: {opening: number[], moves: Move[]} | null, kit?: string | null}} [from] */
function openNight(index, { friend = null, kit = null } = {}) {
  const city = night?.city.seed === seed ? night.city : createCity(seed);
  night = createNight(city, index, kit ?? kitFor(index));
  scene.setNight(night);
  buildPins();
  solver = null;
  loop = [];
  history = [];
  shift = null;
  takenOver = -1;
  const url = new URL(location.href);
  url.search = "";
  if (seed !== dailySeed()) url.searchParams.set("seed", seed);
  if (index > 0) url.searchParams.set("night", String(index + 1));
  window.history.replaceState(null, "", url);
  const known = index === 0 && !friend ? readDaily() : null;
  adoptSolver(known?.solver ?? greedyLoop(night).stops, Boolean(known));
  ask("solve", {}, (data) => {
    if (data.stops) adoptSolver(data.stops, data.done);
    if (data.ceiling && solver) { solver.ceiling = data.ceiling; if (mode === "report") renderReport(); }
  });
  if (friend) return showRun("opening", finished(friend.opening, friend.moves, "friend"));
  return showRun("opening", finished(suggestedLoop(night), [], "base"), known);
}

/** The precomputed entry for a daily city, replayed here before anything is shown from it. */
function readDaily() {
  const line = DAILY[seed];
  if (!line) return null;
  const [code, opened, gain, seemed, tried, solverCode] = line.split(" ");
  const places = night.city.places.length;
  const run = decodeRun(code, places);
  const best = decodeRun(solverCode, places);
  if (!run || !best || !run.moves.length) return null;
  const [{ time, splice }] = run.moves;
  const was = replay(night, run.opening, []);
  const would = replay(night, run.opening, run.moves);
  if (!was || !would || would.earned - was.earned !== Number(gain) || run.opening.join() !== suggestedLoop(night).join()) return null;
  return { time: Math.round(time), splice, opened: Number(opened), gain: Number(gain), seemed: Number(seemed), tried: Number(tried), earned: would.earned, solver: best.opening };
}

function adoptSolver(stops, done) {
  const run = new Shift(night, stops, { log: true }).finish();
  solver = { stops, earned: run.earned, done, run, ceiling: solver?.ceiling ?? 0 };
  refresh();
}

/** @returns {Run} */
function finished(stops, made, by) {
  return { opening: stops, moves: made, shift: /** @type {Shift} */ (replay(night, stops, made)), by };
}

// ---- Showing a finished run: the opening screen and the report ------------------------------

/** @param {"opening" | "report"} where @param {Run} run @param {ReturnType<typeof readDaily>} [known] */
function showRun(where, run, known = null) {
  shown = run;
  shift = null;
  proposal = null;
  picked = -1;
  scrub = -1;
  study = { minutes: [], point: null, tried: 0, done: false };
  if (known) {
    const chance = { minute: known.time, splice: known.splice, earned: known.earned, gain: known.gain, seemed: known.seemed };
    study = { ...study, tried: known.tried, point: { ...chance, opened: known.opened, reason: explainChance(night, run.opening, run.moves, chance) } };
  }
  setMode(where);
  playhead = reduced && study.point ? study.point.minute : 0;
  scene.moveRider("mine", spotAt(run, playhead), 1, 0, true);
  ask("coach", { opening: run.opening, moves: run.moves }, (data) => {
    study.minutes.push(...data.minutes);
    study.tried = Math.max(study.tried, study.minutes[study.minutes.length - 1]?.tried ?? 0);
    if (data.done) { study.point = data.point; study.done = true; }
    refresh();
  });
}

const spotAt = (run, minute) => /** @type {Shift} */ (replay(night, run.opening, run.moves, minute)).position();

/** The minute on show: the scrub if there is one, else where the replay has got to. */
const viewMinute = () => (scrub >= 0 ? scrub : playhead);

// ---- Planning --------------------------------------------------------------------------------

/** @param {number[] | null} [stops] */
function startPlan(stops = null) {
  shift = null;
  shown = null;
  takenOver = -1;
  proposal = null;
  scene.moveRider("mine", null, 0, 0, true);
  history = [];
  loop = stops ?? [];
  setMode("plan");
}

function setLoop(next, unroll = false) {
  history.push(loop);
  loop = next;
  refresh();
  layTape(unroll);
}

const plannedRun = () => (loop.length >= MIN_STOPS ? new Shift(night, loop, { log: true, heardBy: 0 }).finish() : null);

/** Best position for a stop on the orders heard so far, shortest lap on ties. */
function bestInsert(stops, stop, worth) {
  let best = null;
  for (const after of stops) {
    /** @type {Splice} */
    const splice = { kind: "insert", stop, after };
    const next = spliced(stops, splice);
    const lap = next.reduce((sum, place, index) => sum + night.base[place][next[(index + 1) % next.length]], 0);
    const value = worth(splice, next) - lap * 0.001;
    if (!best || value > best.value) best = { value, splice, next };
  }
  return best;
}

// ---- Riding ----------------------------------------------------------------------------------

function dispatch() {
  if (loop.length < MIN_STOPS) return;
  opening = loop.slice();
  moves = [];
  takenOver = -1;
  shift = new Shift(night, opening, { log: true });
  beginRide(0);
  scene.fly(2.2);
  audio.bell();
}

/** Ride on from a minute of a finished run, with the tape that was left. @param {Run} run */
function takeOver(run, minute) {
  opening = run.opening.slice();
  moves = run.moves.filter((move) => move.time <= minute);
  takenOver = minute;
  shift = /** @type {Shift} */ (replay(night, opening, moves, minute));
  beginRide(minute);
  if (study.point && study.point.minute === minute) propose(study.point.splice, false);
  paused = true;
  refresh();
}

function beginRide(minute) {
  shown = null;
  proposal = null;
  picked = -1;
  paused = false;
  seenEvents = shift?.events.length ?? 0;
  heard = minute;
  radio = minute ? `You have the handlebars. It is ${clock(minute)}.` : `${night.orders.filter((order) => order.call === 0).length} orders on the board. More will come over the radio.`;
  if (soundWanted) setSound(true);
  audio.weather(night.rain);
  setMode("ride");
  scene.moveRider("mine", /** @type {Shift} */ (shift).position(), 1, 0, true);
}

const tapeLeft = () => night.kit.tape - moves.length;

function propose(splice, held) {
  if (!shift) return;
  const now = forecast(shift);
  const run = forecastSplice(shift, splice);
  const fresh = !proposal || JSON.stringify(proposal.splice) !== JSON.stringify(splice);
  proposal = { splice, gain: run.earned - now.earned, run, held };
  if (fresh) { layTape(); refresh(); }
}

function dropProposal() {
  if (!proposal && picked < 0) return;
  proposal = null;
  picked = -1;
  layTape();
  refresh();
}

function commit() {
  if (!proposal || !shift || tapeLeft() <= 0) return;
  const time = toTick(shift.time) * TICK;
  const { splice } = proposal;
  shift.advance(time);
  const before = shift.upcoming();
  // The courier may have reached the next door inside that last fraction of a minute.
  try { shift.splice(splice); } catch { proposal = null; layTape(); return; }
  moves.push({ time, splice });
  radio = `${describeSplice(night, splice, before)}. Done.`;
  proposal = null;
  picked = -1;
  paused = false;
  audio.tape();
  scene.spark();
  layTape();
  refresh();
}

function rideTo(minute) {
  if (!shift) return;
  shift.advance(minute);
  for (; seenEvents < shift.events.length; seenEvents += 1) {
    const event = shift.events[seenEvents];
    if (event.order < 0) continue;
    const order = night.orders[event.order];
    if (event.type === "deliver") {
      radio = `${errand(night, order)}, delivered with ${minutes(order.due - event.time)} to spare.`;
      cashUp(event.place, order.fee);
      scene.hop();
      audio.bell();
    } else if (event.type === "pickup") {
      radio = `${night.city.places[order.from].type.cargo} aboard, for ${the(night, order.to)} by ${clock(order.due)}.`;
      audio.pickup();
    } else if (order.call <= event.time) {
      radio = `${errand(night, order)} ran out of time.`;
      audio.late();
    }
    audio.streak(shift.streak);
  }
  for (const order of night.orders) {
    if (order.call <= heard || order.call > minute) continue;
    radio = radioCall(night, order);
    say(radio);
    audio.radio();
    pins[order.from]?.classList.remove("called");
    void pins[order.from]?.offsetWidth;
    pins[order.from]?.classList.add("called");
  }
  heard = Math.max(heard, minute);
  if (shift.time >= SHIFT) endShift();
}

function endShift() {
  if (!shift) return;
  const run = finished(opening, moves, "you");
  audio.streak(0);
  const earned = run.shift.earned;
  // A ride picked up part-way is practice: it shows in the report but does not set the night's result.
  if (takenOver < 0) {
    const saved = recordNight(week, night.index, { earned, solver: solver?.earned ?? 0, run: encodeRun(opening, moves), kit: night.kitCode });
    week = saved.week;
    saveWeek(storage, week);
  }
  loop = opening.slice();
  scene.follow = false;
  showRun("report", run);
  say(`Shift over. You made ${money(earned)}. The solver made ${money(solver?.earned ?? 0)}.`);
}

// ---- Drawing the tape for whatever is going on -------------------------------------------------

function layTape(unroll = false) {
  const minute = shift ? shift.time : shown ? viewMinute() : 0;
  if (mode === "plan") {
    if (drag?.kind === "draw") return scene.setTape({ open: drag.stops, reach: drag.closed ? null : drag.spot, loop: drag.closed ? drag.stops : null });
    return scene.setTape(proposal ? { loop, next: spliced(loop, proposal.splice) } : { loop: loop.length >= MIN_STOPS ? loop : null, open: loop, unroll });
  }
  if (mode === "ride" && shift) {
    const stops = shift.upcoming();
    return scene.setTape({ loop: stops, next: proposal ? spliced(stops, proposal.splice) : null, minute, unroll });
  }
  if (!shown) return undefined;
  const at = /** @type {Shift} */ (replay(night, shown.opening, shown.moves, minute));
  const chance = overlay ? null : chanceAt(minute);
  const stops = at.upcoming();
  return scene.setTape({
    loop: stops, minute, unroll, quiet: mode === "report",
    next: chance && spliceFits(stops, chance.splice) ? spliced(stops, chance.splice) : null,
    rival: mode === "report" && !chance ? solver?.stops : null,
  });
}
const spliceFits = (stops, splice) => { try { spliced(stops, splice); return true; } catch { return false; } };

/** The splice to show at a minute: the turning point at its own minute, or the best one under the scrub. */
function chanceAt(minute) {
  if (scrub >= 0) {
    const entry = study.minutes[Math.round(minute) - 1];
    return entry?.best?.gain > 0 ? entry.best : null;
  }
  return study.point && playhead >= study.point.minute ? study.point : null;
}

// ---- Desk ------------------------------------------------------------------------------------

function setMode(next) {
  mode = next;
  overlay = false;
  app.removeAttribute("data-sheet");
  app.dataset.mode = next;
  app.toggleAttribute("data-scrub", next === "opening" || next === "report");
  report.hidden = next !== "report";
  scene.lights = next === "report" ? 0.3 : 1;
  if (next !== "ride") { audio.weather(0); scene.moveRider("rival", null, 0, 0, true); }
  delete report.dataset.html;
  if (next === "report") renderReport();
  refresh();
  measure();
  layTape(next !== "report");
}

function solverLine() {
  if (!solver) return "";
  return solver.done ? `The solver makes ${money(solver.earned)}.` : `The solver has found ${money(solver.earned)} so far.`;
}

let fitted = "";
function refresh() {
  if (!night) return;
  const daily = seed === dailySeed();
  $("cityName").textContent = daily ? "Tonight’s city" : `City ${seed}`;
  const nightButtons = (full) => NIGHTS.map((spec, index) => {
    const result = week.nights[index];
    const here = index === night.index;
    return `<button type="button" data-night="${index}" ${here ? 'aria-current="true"' : ""} title="${spec.title}">${spec.day}${full || here ? `<span>, ${spec.title.toLowerCase()}</span>` : ""}${result ? ` <b>${money(result.earned)}</b>` : ""}</button>`;
  }).join("");
  setHtml($("week"), nightButtons(false));
  setHtml($("nights"), nightButtons(true));
  if (mode === "opening") renderOpening();
  else if (mode === "plan") renderPlan();
  else if (mode === "ride") renderRide();
  else renderReportDesk();
  updatePins();
  const size = `${desk.offsetHeight}`;
  if (size !== fitted) { fitted = size; measure(); }
}

function words(headline, detail, actions) {
  setHtml($("headline"), headline);
  setHtml($("detail"), detail);
  setHtml($("actions"), actions);
}
const paragraphs = (lines) => lines.map((line) => `<p>${line}</p>`).join("");

function renderOpening() {
  if (!shown) return;
  const { point, tried } = study;
  const who = shown.by === "friend" ? "A friend rode this night" : "Base sent the courier round the board, always to the closest door next,";
  const made = money(shown.shift.earned);
  const count = tried.toLocaleString("en-GB");
  if (scrub >= 0) return renderScrub();
  const lead = shown.by === "friend" ? `${who} and made ${made}.` : `${who} and made ${made}.`;
  words(
    point ? `At ${clock(point.minute)}, one splice was worth ${money(point.gain)}`
      : study.done ? `No single splice would have beaten ${made}` : `Riding every splice this night could have had`,
    paragraphs([
      point ? `${lead} Then all ${count} splices open that night were ridden to midnight, one at a time. This one paid most: ${lower(describeSplice(night, point.splice, point.reason.stops))}.` : `${lead} ${count} splices tried so far.`,
      `${point ? (point.seemed > 0 ? `On the orders called by then it already looked ${money(point.seemed)} better. ` : "Nothing on the radio by then gave it away. ") : ""}${solverLine()}`,
    ]),
    (point ? button("take", `Take over at ${clock(point.minute)}`, "key") : "") + button("plan", "Plan your own loop", point ? "plain" : "key"),
  );
  board.rows({ night, heardBy: SHIFT, run: shown.shift, minute: SHIFT, changed: point && playhead >= point.minute ? changes(point) : null });
  board.chances(study.minutes);
  board.turn(point ? point.minute : -1);
  return undefined;
}
const lower = (text) => text[0].toLowerCase() + text.slice(1);
const changes = (point) => ({ gained: point.reason.gained.map((entry) => entry.id), lost: point.reason.lost.map((entry) => entry.id) });

/** Dragging along the chart: the best splice still open at that minute. */
function renderScrub() {
  if (!shown) return;
  const entry = study.minutes[Math.round(scrub) - 1];
  const best = entry?.best;
  const stops = /** @type {Shift} */ (replay(night, shown.opening, shown.moves, Math.round(scrub))).upcoming();
  words(
    clock(scrub),
    paragraphs(best?.gain > 0
      ? [`Best splice still open: ${lower(describeSplice(night, best.splice, stops))}, worth ${money(best.gain)}.`,
        best.seemed > 0 ? `On the orders called by then it looked ${money(best.seemed)} better.` : "On the orders called by then it did not look worth making."]
      : [entry ? "No splice left at this minute would have earned more." : "Still riding this one out."]),
    best?.gain > 0 ? button("takeScrub", `Take over at ${clock(scrub)}`, "key") : button("plan", "Plan your own loop"),
  );
}

function renderPlan() {
  const run = proposal ? new Shift(night, spliced(loop, proposal.splice), { log: true, heardBy: 0 }).finish() : plannedRun();
  const known = night.orders.filter((order) => order.call === 0).length;
  words(
    run ? `This loop makes ${money(run.earned)}` : `${NIGHTS[night.index].day}: draw a loop`,
    paragraphs(run
      ? [`${run.delivered} of the ${known} orders on the board. ${night.orders.length - known} more will be called over the radio.`, `${solverLine()} It knows every order already, but it never splices.`]
      : [NIGHTS[night.index].brief, "Drag from door to door on the city. Finish where you started, or just let go."]),
    button("dispatch", "Dispatch", "key", loop.length < MIN_STOPS ? "disabled" : "")
      + (loop.length ? button("undo", "Undo") + button("clear", "Clear") : button("base", "Use Base’s loop")),
  );
  board.rows({ night, heardBy: 0, run });
  board.race({ mine: run ? earningSteps(run) : [], solver: solver ? earningSteps(solver.run) : [], top: raceTop(run?.earned) });
  board.now(-1);
  board.turn(-1);
}
const raceTop = (mine = 0) => Math.max(1, solver?.earned ?? 0, mine);

let ahead = /** @type {Shift | null} */ (null);
function renderRide() {
  if (!shift) return;
  const minute = shift.time;
  ahead = proposal ? proposal.run : forecast(shift);
  setHtml($("tape"), Array.from({ length: night.kit.tape }, (_, index) => `<i class="${index < tapeLeft() ? "" : "spent"}"></i>`).join("") + `<span class="unseen">${tapeLeft()} splices left</span>`);
  const lead = shift.earned - (solver ? [...earningSteps(solver.run)].filter((step) => step.time <= minute).pop()?.total ?? 0 : 0);
  $("target").textContent = lead === 0 ? "level with the solver" : `${money(Math.abs(lead))} ${lead > 0 ? "ahead of" : "behind"} the solver`;
  if (proposal) {
    const { gain } = proposal;
    words(
      describeSplice(night, proposal.splice, shift.upcoming()),
      paragraphs([tapeLeft() <= 0 ? "No tape left to splice with." : `${gain === 0 ? "Worth nothing yet" : gain > 0 ? `Worth ${money(gain)} more` : `Costs ${money(-gain)}`} on the orders you have heard.`]),
      proposal.held ? "" : button("commit", "Splice", "key", tapeLeft() <= 0 ? "disabled" : "") + button("cancel", "Leave it"),
    );
  } else if (picked >= 0) {
    const on = shift.onLoop[picked];
    words(nameOf(night, picked), paragraphs([on ? "Pick another door on the loop to flip the run between them." : ""]),
      (shift.stops.length > MIN_STOPS ? button("drop", "Skip this stop") : "") + button("cancel", "Leave it"));
  } else {
    words(radio, "", button("pause", paused ? "Ride" : "Pause", paused ? "key" : "plain") + button("fast", fast ? "Normal speed" : "Double speed") + button("end", "End shift"));
  }
  board.rows({ night, heardBy: minute, run: ahead, minute });
  board.race({ mine: earningSteps(shift), solver: solver ? earningSteps(solver.run) : [], top: raceTop(ahead.earned), until: minute });
  board.turn(-1);
}

function renderReportDesk() {
  if (!shown) return;
  const { point } = study;
  if (scrub >= 0) { renderScrub(); return; }
  words(
    point ? `Your night turned at ${clock(point.minute)}` : study.done ? "No single splice would have done better" : "Riding every splice you could have made",
    point
      ? paragraphs([`${describeSplice(night, point.splice, point.reason.stops)}: worth ${money(point.gain)} more. ${point.opened < point.minute ? `It was open from ${clock(point.opened)}.` : ""}`, ...explainPoint(night, point)])
      : paragraphs([`${study.tried.toLocaleString("en-GB")} tried${study.done ? ", from the first minute to the last." : " so far."}`]),
    (point ? button("take", `Take over at ${clock(point.minute)}`, "key") : "") + button("again", "Ride it again") + button("sheet", "Full report", "plain narrow"),
  );
  board.rows({ night, heardBy: SHIFT, run: shown.shift, rival: solver?.run, minute: SHIFT, changed: point && playhead >= point.minute ? changes(point) : null });
  board.chances(study.minutes);
  board.turn(point ? point.minute : -1);
}

// ---- Report ----------------------------------------------------------------------------------

function renderReport() {
  if (!shown || !solver) return;
  const { shift: run } = shown;
  const best = solver.run;
  const [mine, theirs] = [minutesSpent(run), minutesSpent(best)];
  const beat = run.earned > best.earned;
  const level = run.earned === best.earned;
  const row = (label, key) => `<tr><th scope="row">${label}</th><td>${Math.round(mine[key])}</td><td>${Math.round(theirs[key])}</td></tr>`;
  const lost = night.orders.filter((order) => run.status[order.id] !== DELIVERED);
  const both = `${money(run.earned)} to the solver’s ${money(best.earned)}`;
  const edit = bestEdit(night, shown.opening);
  const nightsDone = week.nights.filter(Boolean).length;
  const last = night.index === NIGHTS.length - 1;
  const chosen = week.kit.length > night.index;
  const counted = Boolean(week.nights[night.index]);
  const html = `
    <button type="button" class="plain close-sheet" data-do="sheet">Back to the city</button>
    <h2>${beat ? `You beat the solver, ${both}` : level ? `Level with the solver at ${money(run.earned)}` : `The solver won, ${money(best.earned)} to ${money(run.earned)}`}</h2>
    <p>${takenOver >= 0 ? `This was a practice ride from ${clock(takenOver)}, so it doesn’t count for the week. ` : ""}The solver rode one loop with every order known in advance.${solver.ceiling ? ` The proven ceiling is ${money(solver.ceiling)}, for a courier who knew every order and wasn’t tied to a loop.` : ""}</p>
    <div class="actions">${button("overlay", overlay ? "Hide the solver’s loop" : "Lay the solver’s loop over yours")}</div>
    <h3>Where the ${SHIFT} minutes went</h3>
    <table class="sums"><thead><tr><th scope="col">Minutes</th><th scope="col">You</th><th scope="col">Solver</th></tr></thead><tbody>
      ${row("Riding with a paying parcel", "paid")}${row("Riding empty", "empty")}${row("Riding with a parcel that went late", "late")}${row("At a door", "door")}
      <tr><th scope="row">Of which lost to the night’s conditions</th><td>${Math.round(minutesDelayed(run))}</td><td>${Math.round(minutesDelayed(best))}</td></tr>
    </tbody></table>
    ${lost.length ? `<h3>The ${lost.length === 1 ? "order" : `${lost.length} orders`} that got away</h3><ul class="why">${lost.map((order) => `<li><b>${errand(night, order)}, ${money(order.fee)}.</b> ${explain(run, order.id)}${best.status[order.id] === DELIVERED ? ` The solver was there at ${clock(best.doneAt[order.id])}.` : " The solver missed it too."}</li>`).join("")}</ul>` : ""}
    ${edit.splice ? `<h3>Your opening loop</h3><p>${edit.stay === run.earned ? "Without a splice it would have made the same." : `Without your splices it would have made ${money(edit.stay)}.`} One change before dispatch, ${lower(describeSplice(night, edit.splice, shown.opening))}, would have made that ${money(edit.earned)}.</p>` : ""}
    ${!counted ? `<h3>Now from 20:00</h3><p>Ride the whole night to put a result on the week.</p><div class="actions">${button("plan", "Plan your own loop", "key")}</div>`
    : last ? `<h3>The week</h3><p>${weekLine(nightsDone)}</p><div class="actions">${button("share", "Share this ride", "key")}${button("newCity", "Ride another city")}</div>`
    : `<h3>Before ${NIGHTS[night.index + 1].day}</h3>${chosen ? `<div class="actions">${button("nextNight", `Go to ${NIGHTS[night.index + 1].day}`, "key")}${button("share", "Share this ride")}</div>`
      : `<p>Add one thing to your kit.</p><div class="offers">${upgradesOffered(seed, night.index).map((offer) => `<button type="button" data-do="kit" data-kit="${offer.id}"><b>${offer.name}</b>${offer.detail}</button>`).join("")}</div><div class="actions">${button("share", "Share this ride")}</div>`}`}`;
  setHtml(report, html);
}

function weekLine(done) {
  const nights = /** @type {import("./progress.js").NightResult[]} */ (week.nights.filter(Boolean));
  const mine = nights.reduce((sum, entry) => sum + entry.earned, 0);
  const theirs = nights.reduce((sum, entry) => sum + entry.solver, 0);
  const won = nights.filter((entry) => entry.earned > entry.solver).length;
  return `${done} of 5 nights ridden. You made ${money(mine)}, the solver ${money(theirs)}. You beat it on ${won} ${won === 1 ? "night" : "nights"}.`;
}

async function share(target) {
  if (!shown) return;
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("seed", seed);
  url.searchParams.set("night", String(night.index + 1));
  if (night.kitCode) url.searchParams.set("kit", night.kitCode);
  url.searchParams.set("run", encodeRun(shown.opening, shown.moves));
  const text = `Loop Courier, ${NIGHTS[night.index].day}: I made ${money(shown.shift.earned)}, the solver made ${money(solver?.earned ?? 0)}.${study.point ? ` My night turned at ${clock(study.point.minute)}.` : ""}`;
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text, url: url.href });
    else { await navigator.clipboard.writeText(`${text} ${url.href}`); target.textContent = "Copied"; }
  } catch (error) { if (/** @type {Error} */ (error).name !== "AbortError") target.textContent = "Could not copy"; }
}

// ---- Pins ------------------------------------------------------------------------------------

/** @type {HTMLButtonElement[]} */
let pins = [];
function buildPins() {
  pinLayer.replaceChildren();
  pins = night.city.places.map((place) => {
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "pin";
    pin.dataset.place = String(place.id);
    pin.innerHTML = `<i class="stem"></i><span class="name"></span>`;
    return pin;
  });
  // Tab order runs west to east, as the city reads.
  [...pins].sort((a, b) => night.city.places[Number(a.dataset.place)].x - night.city.places[Number(b.dataset.place)].x).forEach((pin) => pinLayer.append(pin));
}

function updatePins() {
  if (pins.length === 0) return;
  const run = mode === "ride" ? shift : shown ? replay(night, shown.opening, shown.moves, viewMinute()) : null;
  const minute = run ? run.time : 0;
  const stops = mode === "plan" ? (drag?.kind === "draw" ? drag.stops : proposal ? spliced(loop, proposal.splice) : loop) : run ? run.stops : [];
  pins.forEach((pin, place) => {
    const waiting = night.orders.filter((order) => order.from === place && order.call <= minute && (run ? run.status[order.id] === WAITING : true) && order.due > minute);
    const coming = run ? night.orders.filter((order) => order.to === place && run.status[order.id] === ABOARD) : [];
    const label = nameOf(night, place);
    const due = coming.length ? Math.max(0, Math.round(Math.min(...coming.map((order) => order.due)) - minute)) : -1;
    const html = `${label}${due >= 0 ? ` <span class="due">${due}</span>` : ""}${waiting.length ? `<span class="wait">${waiting.map((order) => {
      const left = Math.max(12, Math.min(100, Math.round(((order.due - Math.max(minute, order.ready)) / (order.due - order.ready)) * 100 / 8) * 8));
      return `<i style="--left:${left}%" ${order.ready > minute ? "data-soon" : ""}></i>`;
    }).join("")}</span>` : ""}`;
    if (pin.lastElementChild instanceof HTMLElement && pin.lastElementChild.dataset.html !== html) { setHtml(pin.lastElementChild, html); sides = ""; }
    pin.toggleAttribute("data-loop", stops.includes(place));
    pin.toggleAttribute("data-drop", coming.length > 0);
    pin.toggleAttribute("data-picked", picked === place);
    const name = `${label}${stops.includes(place) ? ", on the loop" : ""}${waiting.length ? `, ${waiting.length} waiting` : ""}${due >= 0 ? `, parcel due in ${due} minutes` : ""}`;
    if (pin.getAttribute("aria-label") !== name) pin.setAttribute("aria-label", name);
  });
}

let sides = "";
/** Labels sit above their door unless another label is already there. */
function placePins() {
  if (scene.settled && sides) return;
  const { innerWidth: wide } = window;
  pinLayer.classList.toggle("away", scene.closeness > 0.3 && !scene.follow);
  const spots = night.city.places.map((place) => scene.toScreen(place.x, place.y, 0));
  const taken = [];
  const order = spots.map((_, index) => index).sort((a, b) => spots[a].y - spots[b].y);
  const small = wide <= 760;
  const lift = small ? 13 : 20;
  for (const index of order) {
    const spot = spots[index];
    const pin = pins[index];
    pin.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
    pin.style.visibility = spot.w > 0 ? "" : "hidden";
    if (!scene.settled) continue;
    const width = /** @type {HTMLElement} */ (pin.lastElementChild).offsetWidth + 4;
    const height = small ? 20 : 25;
    const slide = Math.max(4 - (spot.x - width / 2), 0) - Math.max(spot.x + width / 2 - wide + 4, 0);
    const box = (side) => ({ left: spot.x - width / 2 + slide, right: spot.x + width / 2 + slide, top: side === "above" ? spot.y - lift - height : spot.y + lift, bottom: side === "above" ? spot.y - lift : spot.y + lift + height });
    const clash = (area) => taken.reduce((sum, other) => sum + Math.max(0, Math.min(area.right, other.right) - Math.max(area.left, other.left)) * Math.max(0, Math.min(area.bottom, other.bottom) - Math.max(area.top, other.top)), 0);
    const side = clash(box("above")) <= clash(box("below")) ? "above" : "below";
    pin.dataset.side = side;
    /** @type {HTMLElement} */ (pin.lastElementChild).style.marginLeft = `${slide}px`;
    taken.push(box(side));
  }
  if (scene.settled) sides = "set";
}

function cashUp(place, fee) {
  if (reduced) return;
  const { x, y } = night.city.places[place];
  const spot = scene.toScreen(x, y);
  const note = document.createElement("span");
  note.className = "cash-up";
  note.textContent = money(fee);
  note.style.left = `${spot.x}px`;
  note.style.top = `${spot.y}px`;
  note.addEventListener("animationend", () => note.remove());
  pinLayer.append(note);
}

// ---- Pointer ---------------------------------------------------------------------------------

/** @type {null | {kind: "press" | "draw" | "tape", id: number, x: number, y: number, place: number, leg: number, stops: number[], closed: boolean, spot: {x: number, y: number}}} */
let drag = null;

function placeAt(x, y, reach) {
  let best = -1;
  let near = reach;
  night.city.places.forEach((place, index) => {
    const spot = scene.toScreen(place.x, place.y);
    const above = pins[index].dataset.side === "below" ? 1 : -1;
    const far = Math.min(Math.hypot(spot.x - x, spot.y - y), Math.hypot(spot.x - x, spot.y + above * 26 - y) + 4);
    if (far < near) { near = far; best = index; }
  });
  return best;
}
const currentStops = () => (mode === "ride" && shift ? shift.upcoming() : loop);

stage.addEventListener("pointerdown", (event) => {
  if (drag || event.button > 0 || (mode !== "plan" && mode !== "ride")) return;
  const reach = event.pointerType === "touch" ? 34 : 24;
  const place = placeAt(event.clientX, event.clientY, reach);
  const stops = currentStops();
  const leg = place < 0 && stops.length >= MIN_STOPS ? scene.legAt(stops, event.clientX, event.clientY, reach, shift?.time ?? 0) : -1;
  if (place < 0 && leg < 0) { dropProposal(); return; }
  stage.setPointerCapture(event.pointerId);
  drag = { kind: leg >= 0 ? "tape" : "press", id: event.pointerId, x: event.clientX, y: event.clientY, place, leg, stops: [], closed: false, spot: { x: 0, y: 0 } };
  if (leg >= 0 && mode === "ride" && tapeLeft() <= 0) radio = "No tape left to splice with.";
});

stage.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.id) return;
  const { clientX: x, clientY: y } = event;
  if (drag.kind === "press" && Math.hypot(x - drag.x, y - drag.y) > 9) {
    if (mode === "plan") { drag = { ...drag, kind: "draw", stops: [drag.place] }; audio.snap(0); }
    else {
      // Pulling a door while riding pulls the tape that leaves it.
      const at = currentStops().indexOf(drag.place);
      if (at >= 0) drag = { ...drag, kind: "tape", leg: at };
    }
  }
  if (drag.kind === "draw") {
    drag.spot = scene.toGround(x, y);
    const place = placeAt(x, y, 24);
    if (place >= 0 && !drag.closed) {
      if (place === drag.stops[0] && drag.stops.length >= MIN_STOPS + 1) drag.closed = true;
      else if (!drag.stops.includes(place)) { drag.stops.push(place); audio.snap(drag.stops.length); refresh(); }
    } else if (drag.closed && place !== drag.stops[0]) drag.closed = false;
    layTape();
    updatePins();
  }
  if (drag.kind === "tape") pullTape(x, y);
});

/** Work out what letting go here would do. */
function pullTape(x, y) {
  if (!drag) return;
  const stops = currentStops();
  const { leg } = drag;
  const place = placeAt(x, y, 30);
  /** @type {Splice | null} */
  let splice = null;
  if (place >= 0 && !stops.includes(place)) splice = { kind: "insert", stop: place, after: stops[leg] };
  else {
    const other = Math.hypot(x - drag.x, y - drag.y) > 14 ? scene.legAt(stops, x, y, 20, shift?.time ?? 0) : -1;
    if (other >= 0 && other !== leg) {
      const [low, high] = leg < other ? [leg, other] : [other, leg];
      const from = low + 1;
      // Crossing the leg being ridden turns the rest of the loop round instead.
      if (high - low >= 2) splice = { kind: "flip", from: stops[from], to: stops[high] };
    }
  }
  if (splice) preview(splice, true);
  else if (proposal) { proposal = null; layTape(); refresh(); }
}

function preview(splice, held) {
  if (mode === "ride") { propose(splice, held); return; }
  if (proposal && JSON.stringify(proposal.splice) === JSON.stringify(splice)) return;
  proposal = { splice, gain: 0, run: /** @type {Shift} */ (plannedRun()), held };
  layTape();
  refresh();
}

function endDrag(event, dropped) {
  if (!drag || event.pointerId !== drag.id) return;
  const was = drag;
  drag = null;
  if (dropped) proposal = null;
  else if (was.kind === "press") { tap(was.place); return; }
  else if (was.kind === "draw") {
    if (was.stops.length >= MIN_STOPS) { setLoop(was.stops); audio.tape(); return; }
  } else if (proposal) {
    if (mode === "ride") { if (tapeLeft() > 0) commit(); else dropProposal(); return; }
    const next = spliced(loop, proposal.splice);
    proposal = null;
    audio.tape();
    setLoop(next);
    return;
  }
  layTape();
  refresh();
}
stage.addEventListener("pointerup", (event) => endDrag(event, false));
stage.addEventListener("pointercancel", (event) => endDrag(event, true));
// Enter and Space on a focused pin arrive as clicks with no pointer behind them.
pinLayer.addEventListener("click", (event) => {
  const pin = /** @type {HTMLElement} */ (event.target).closest(".pin");
  if (pin && event.detail === 0) tap(Number(/** @type {HTMLElement} */ (pin).dataset.place));
});

/** Tap or key press on a door. */
function tap(place) {
  if (mode === "plan") {
    if (loop.includes(place)) setLoop(loop.filter((stop) => stop !== place));
    else if (loop.length < MIN_STOPS) setLoop([...loop, place]);
    else {
      const best = bestInsert(loop, place, (_, next) => earnings(night, next, 0));
      if (best) setLoop(best.next);
    }
    audio.snap(loop.length);
    return;
  }
  if (mode !== "ride" || !shift) return;
  const stops = shift.upcoming();
  if (!stops.includes(place)) {
    if (picked >= 0) propose({ kind: "insert", stop: place, after: picked }, false);
    else {
      const best = bestInsert(stops, place, (splice) => forecastSplice(/** @type {Shift} */ (shift), splice).earned);
      if (best) propose(best.splice, false);
    }
  } else if (picked >= 0 && picked !== place) {
    const [a, b] = [stops.indexOf(picked), stops.indexOf(place)].sort((left, right) => left - right);
    propose({ kind: "flip", from: stops[a], to: stops[b] }, false);
  } else { picked = picked === place ? -1 : place; proposal = null; layTape(); refresh(); }
}

// ---- Buttons and keys ------------------------------------------------------------------------

/** @type {Record<string, (target: HTMLElement) => void>} */
const actions = {
  sheet: () => { app.toggleAttribute("data-sheet"); report.scrollTop = 0; },
  overlay: () => { overlay = !overlay; app.removeAttribute("data-sheet"); renderReport(); layTape(); refresh(); },
  plan: () => { startPlan(); },
  take: () => { if (shown && study.point) takeOver(shown, study.point.minute); },
  takeScrub: () => {
    if (!shown || scrub < 0) return;
    const minute = Math.max(1, Math.round(scrub));
    const best = study.minutes[minute - 1]?.best;
    takeOver(shown, minute);
    if (best) propose(best.splice, false);
  },
  again: () => startPlan(shown?.opening.slice() ?? null),
  dispatch, commit, cancel: dropProposal,
  drop: () => { const stop = picked; picked = -1; propose({ kind: "drop", stop }, false); },
  undo: () => { loop = history.pop() ?? []; layTape(); refresh(); },
  clear: () => setLoop([]),
  base: () => setLoop(suggestedLoop(night), true),
  pause: () => { paused = !paused; refresh(); },
  fast: () => { fast = !fast; refresh(); },
  end: () => { if (shift) { proposal = null; rideTo(SHIFT); } },
  share: (target) => { share(target); },
  kit: (target) => { week = { ...week, kit: week.kit.slice(0, night.index) + target.dataset.kit }; saveWeek(storage, week); actions.nextNight(target); },
  nextNight: () => { openNight(night.index + 1); startPlan(); scene.fly(1.8); },
  newCity: () => openCity(randomSeed()),
};
document.addEventListener("click", (event) => {
  const target = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (event.target).closest("[data-do], [data-night], [data-close]"));
  if (!target) return;
  if (target.dataset.night) { cityDialog.close(); openNight(Number(target.dataset.night)); return; }
  if ("close" in target.dataset) { target.closest("dialog")?.close(); return; }
  actions[target.dataset.do ?? ""]?.(target);
});

addEventListener("keydown", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]")) return;
  const onControl = target.closest("button, input, a");
  if (event.key === "Escape") dropProposal();
  else if (event.key === " " && !onControl && mode === "ride") { event.preventDefault(); actions.pause(target); }
  else if (event.key === "Enter" && !onControl) { if (mode === "plan") dispatch(); else if (proposal) commit(); }
  else if (event.key === "v") toggleFollow();
  else if (event.key === "m") toggleSound();
  else if (event.key === "z" && mode === "plan" && history.length) actions.undo(target);
  else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && shown && !target.closest("input")) {
    scrub = Math.max(1, Math.min(SHIFT - 5, Math.round(viewMinute()) + (event.key === "ArrowLeft" ? -1 : 1)));
    layTape();
    refresh();
  }
});

function toggleFollow() { scene.follow = !scene.follow; $("rideAlong").setAttribute("aria-pressed", String(scene.follow)); sides = ""; }
function setSound(on) {
  audio.set(on);
  $("sound").setAttribute("aria-pressed", String(on));
  $("sound").textContent = on ? "Sound on" : "Sound off";
}
function toggleSound() { soundWanted = !audio.on; setSound(soundWanted); if (mode === "ride") audio.weather(night.rain); }
$("rideAlong").addEventListener("click", toggleFollow);
$("sound").addEventListener("click", toggleSound);

const helpDialog = /** @type {HTMLDialogElement} */ ($("help"));
const cityDialog = /** @type {HTMLDialogElement} */ ($("cityDialog"));
const seedInput = /** @type {HTMLInputElement} */ ($("seed"));
$("helpButton").addEventListener("click", () => helpDialog.showModal());
$("cityButton").addEventListener("click", () => {
  seedInput.value = seed;
  const old = oldBest(storage, seed);
  $("oldBest").textContent = old === null ? "" : `Your best here in the first version of the game was ${old} points. Those points do not compare with dollars.`;
  cityDialog.showModal();
});
for (const dialog of [helpDialog, cityDialog]) dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
const randomSeed = () => hashString(`${Date.now()}${Math.random()}`).toString(36).toUpperCase();
$("cityForm").addEventListener("submit", () => { const next = seedInput.value.trim(); if (next && next !== seed) openCity(next); });
$("dailyCity").addEventListener("click", () => { cityDialog.close(); openCity(dailySeed()); });
$("randomCity").addEventListener("click", () => { cityDialog.close(); openCity(randomSeed()); });
$("copyCity").addEventListener("click", async (event) => {
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("seed", seed);
  const target = /** @type {HTMLElement} */ (event.currentTarget);
  try { await navigator.clipboard.writeText(url.href); target.textContent = "Copied"; } catch { target.textContent = url.href; }
  setTimeout(() => { target.textContent = "Copy a link"; }, 1600);
});

// Scrubbing the chart, and lighting up both doors of the order under the pointer.
const chart = $("chart");
let scrubbing = false;
const scrubTo = (event) => {
  const next = Math.max(1, Math.min(SHIFT - 5, Math.round(board.minuteAt(event.clientX))));
  if (next === scrub) return;
  scrub = next;
  layTape();
  refresh();
};
chart.addEventListener("pointerdown", (event) => { if (!shown) return; scrubbing = true; chart.setPointerCapture(event.pointerId); scrubTo(event); });
chart.addEventListener("pointermove", (event) => {
  if (scrubbing) { scrubTo(event); return; }
  const row = /** @type {HTMLElement} */ (event.target).closest("li");
  const pair = row?.dataset.from ? [Number(row.dataset.from), Number(row.dataset.to)] : null;
  pins.forEach((pin, place) => pin.classList.toggle("quiet", Boolean(pair) && !pair?.includes(place)));
});
chart.addEventListener("pointerleave", () => pins.forEach((pin) => pin.classList.remove("quiet")));
for (const type of ["pointerup", "pointercancel"]) chart.addEventListener(type, () => { scrubbing = false; });

// ---- Frame loop ------------------------------------------------------------------------------

function measure() {
  const { innerWidth: width, innerHeight: height } = window;
  const narrow = width <= 760;
  const top = /** @type {HTMLElement} */ (document.querySelector(".top")).offsetHeight + (narrow ? 26 : 30);
  const bottom = desk.offsetHeight + (narrow ? 8 : 12);
  report.style.maxHeight = narrow ? "" : `${height - desk.offsetHeight - 76}px`;
  scene.resize(width, height, { top, bottom, left: narrow ? 4 : 24, right: narrow ? 4 : mode === "report" ? 440 : 24 });
  sides = "";
}
addEventListener("resize", measure);

let last = 0;
let lastRefresh = 0;
let lastTape = -1;
let moved = 0;
const work = [];
let paces = [];
function frame(now) {
  requestAnimationFrame(frame);
  const seconds = Math.min(0.05, (now - last) / 1000 || 0.016);
  paces.push(now - last);
  last = now;
  const began = performance.now();
  const weighing = Boolean(proposal) || picked >= 0 || drag?.kind === "tape";
  if (mode === "ride" && shift) {
    const dialog = document.querySelector("dialog[open]");
    // Time all but stops while you weigh up a splice.
    const rate = paused || dialog ? 0 : PACE * (fast ? 2 : 1) * (weighing ? 0.06 : 1);
    scene.slowdown = rate === 0 ? 1 : weighing ? 0.9 : 0;
    if (rate) {
      const before = shift.next;
      rideTo(shift.time + seconds * rate);
      if (mode === "ride" && shift.next !== before && proposal && !proposal.held && !spliceFits(shift.upcoming(), proposal.splice)) dropProposal();
    }
    if (mode === "ride" && shift) {
      scene.moveRider("mine", shift.position(), seconds, shift.aboard, false);
      board.now(shift.time);
      $("time").textContent = clock(Math.floor(shift.time));
      $("cash").textContent = money(shift.earned);
      if (now - lastRefresh > 240) { lastRefresh = now; refresh(); }
      const phase = phaseAt(night, shift.time);
      if (phase !== lastTape) { lastTape = phase; layTape(); }
    }
  } else if (shown) {
    scene.slowdown = 0;
    const stop = study.point ? study.point.minute : SHIFT;
    const before = playhead;
    if (scrub < 0 && playhead < stop) playhead = Math.min(stop, playhead + seconds * (mode === "opening" ? 26 : 34));
    else if (playhead > stop) playhead = stop;
    const minute = viewMinute();
    if (minute !== moved) {
      const jump = Math.abs(minute - moved) > 4;
      const run = /** @type {Shift} */ (replay(night, shown.opening, shown.moves, minute));
      scene.moveRider("mine", run.position(), jump ? 1 : seconds, run.aboard, jump);
      if (mode === "report" && solver) scene.moveRider("rival", /** @type {Shift} */ (replay(night, solver.stops, [], minute)).position(), jump ? 1 : seconds, 1, jump);
      board.now(minute);
      moved = minute;
      if (now - lastRefresh > 120) { lastRefresh = now; updatePins(); }
      if (before < stop && playhead === stop && study.point) { layTape(); refresh(); }
    } else {
      const spot = shown.shift && minute === moved ? spotCache(minute) : null;
      if (spot) scene.moveRider("mine", spot, seconds, 1, false);
    }
  }
  const phase = shift ? phaseAt(night, shift.time) : 0;
  const clockNow = shift ? shift.time : shown ? viewMinute() : 0;
  scene.frame(seconds, {
    density: night.index === 1 && night.phases[phase].label === "Rush hour" ? 1 : 0.5 - clockNow * 0.0008,
    shut: night.index === 4 && clockNow >= 90 ? 1 : 0,
    wet: 0.35 + night.rain * 0.65, rain: night.rain,
    awake: 1.1 - clockNow * 0.0022, paused: mode === "ride" && paused,
  });
  placePins();
  work.push(performance.now() - began);
  if (work.length > 240) work.shift();
  pace();
}
let cached = { minute: -1, run: /** @type {Run | null} */ (null), spot: /** @type {any} */ (null) };
function spotCache(minute) {
  if (cached.minute !== minute || cached.run !== shown) cached = { minute, run: shown, spot: shown ? spotAt(shown, minute) : null };
  return cached.spot;
}

/** Lower the resolution when this machine cannot hold a steady rate, and give up the 3D when it crawls. */
let crawls = 0;
function pace() {
  if (paces.length !== 10 && paces.length < 90) return;
  const median = paces.toSorted((a, b) => a - b)[paces.length >> 1];
  const early = median > 140;
  if (paces.length === 10 && !early) return;
  paces = [];
  if (!scene.three) return;
  crawls = early ? crawls + 1 : 0;
  if (crawls >= 2) scene.flatten();
  else if (early) scene.setScale(0.5);
  else if (median > 26 && scene.scale > 0.55) scene.setScale(scene.scale * 0.8);
  else return;
  measure();
}

document.addEventListener("visibilitychange", () => {
  paces = [];
  if (document.hidden && mode === "ride") { paused = true; refresh(); }
  audio.pause(document.hidden);
});

// test-hooks:start
/** Used by the browser tests and the screenshot script. */
Object.assign(window, {
  loopCourier: {
    get state() {
      return {
        mode, seed, night: night.index, loop, upcoming: shift?.upcoming() ?? null, minute: shift?.time ?? viewMinute(), earned: shift?.earned ?? shown?.shift.earned ?? 0,
        moves: moves.length, tapeLeft: tapeLeft(), solver: solver && { stops: solver.stops, earned: solver.earned, done: solver.done, ceiling: solver.ceiling },
        study: { point: study.point, tried: study.tried, done: study.done, minutes: study.minutes.length }, run: shown && encodeRun(shown.opening, shown.moves), paused, proposal: proposal && { splice: proposal.splice, gain: proposal.gain }, three: scene.three,
      };
    },
    get settled() { return scene.settled; },
    place: (index) => { const { x, y } = night.city.places[index]; return scene.toScreen(x, y); },
    leg: (from, to) => { const stops = currentStops(); return { stops, from, to }; },
    names: () => night.city.places.map((place) => place.type.name),
    skip: (minutesAhead) => { if (shift) { const end = Math.min(SHIFT, shift.time + minutesAhead); while (shift && mode === "ride" && shift.time < end) rideTo(Math.min(end, shift.time + 0.5)); refresh(); } },
    bestSplice: () => shift && bestSplice(shift),
    setLoop: (stops) => setLoop(stops),
    commit: (splice) => { propose(splice, false); commit(); },
    work: () => { const sorted = [...work].sort((a, b) => a - b); return { median: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.floor(sorted.length * 0.95)] }; },
  },
});
// test-hooks:end

const query = new URLSearchParams(location.search);
const startSeed = query.get("seed")?.trim().slice(0, 40) || dailySeed();
const startNight = Number(query.get("night")) - 1;
const index = Number.isInteger(startNight) && startNight >= 0 && startNight < NIGHTS.length ? startNight : -1;
const friend = query.has("run") ? decodeRun(query.get("run") ?? "", 12) : null;
const kit = /^[gbte]{0,4}$/.test(query.get("kit") ?? "") ? query.get("kit") : null;
measure();
openCity(startSeed, friend && index < 0 ? 0 : index, { friend, kit: friend ? kit ?? "" : null });
measure();
scene.fly(reduced ? 0 : 2);
requestAnimationFrame(frame);
