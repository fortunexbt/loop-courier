// Plays the real page in a real browser, with a mouse, a finger and a keyboard.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createCity } from "../src/engine/city.js";
import { createNight } from "../src/engine/night.js";
import { encodeRun } from "../src/engine/replay.js";
import { solve } from "../src/engine/solver.js";
import { launchBrowser } from "./browser-engine.mjs";

const origin = process.env.LOOP_COURIER_URL || "http://127.0.0.1:4189";
const engine = process.env.LOOP_COURIER_BROWSER || "chromium";
await mkdir("output", { recursive: true });
const browser = await launchBrowser();
const problems = [];
let three = false;

async function visit(path, { phone = false, reduced = true, flat = false, crawl = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    isMobile: phone, hasTouch: phone, deviceScaleFactor: 1, reducedMotion: reduced ? "reduce" : "no-preference",
  });
  if (flat) await context.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === "webgl2" ? null : real.call(this, kind, ...rest); };
  });
  if (crawl) await context.addInitScript(() => {
    window.requestAnimationFrame = (run) => setTimeout(() => run(performance.now()), 600);
  });
  // CI draws the 3D model on the CPU, where one page load can take over half a minute.
  context.setDefaultTimeout(120000);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${path}: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") problems.push(`${path}: ${message.text()}`); });
  await page.goto(`${origin}/${path}`);
  await page.waitForFunction(() => window.loopCourier, null, { timeout: 60000 });
  return page;
}
const state = (page) => page.evaluate(() => window.loopCourier.state);
const studied = (page) => page.waitForFunction(() => window.loopCourier.state.study.done, null, { timeout: 120000 });
/** Where a door is on screen, once the camera has stopped moving. */
async function door(page, index) {
  await page.waitForFunction(() => window.loopCourier.settled);
  return page.evaluate((place) => window.loopCourier.place(place), index);
}
const step = async (name, run) => { await run(); console.log(`ok ${name}`); };

/** Draw through these doors in one stroke. */
async function draw(page, doors) {
  const first = await door(page, doors[0]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const index of [...doors.slice(1), doors[0]]) {
    const spot = await door(page, index);
    await page.mouse.move(spot.x, spot.y, { steps: 6 });
  }
  await page.mouse.up();
}

const fingerprint = (city, night, solved) => JSON.stringify([
  city.nodes, city.edges, night.orders, night.minutes.map((table) => table.map((row) => [...row])), solved,
]);

try {
  await step("browser and Node draw the same city and find the same loop", async () => {
    const page = await visit("?seed=METRO-7");
    const there = await page.evaluate(async () => {
      const load = (name) => import(new URL(`src/engine/${name}.js`, location.href).href);
      const [{ createCity: draws }, { createNight: plans }, { solve: solves }] = await Promise.all(["city", "night", "solver"].map(load));
      const city = draws("METRO-7");
      const night = plans(city, 4);
      return JSON.stringify([city.nodes, city.edges, night.orders, night.minutes.map((table) => table.map((row) => [...row])), solves(night, 20000)]);
    });
    const city = createCity("METRO-7");
    const night = createNight(city, 4);
    assert.equal(there, fingerprint(city, night, solve(night, 20000)));
    await page.context().close();
  });

  await step("the opening names a turning point and taking it pays exactly that", async () => {
    const page = await visit("?seed=METRO-7");
    await studied(page);
    const before = await state(page);
    assert.ok(before.study.point.gain > 0);
    assert.match(await page.locator("#headline").innerText(), new RegExp(`one splice was worth \\$${before.study.point.gain}`));
    await page.locator('[data-do="take"]').click();
    assert.equal((await state(page)).proposal.gain, before.study.point.seemed);
    await page.locator('[data-do="commit"]').click();
    await page.evaluate(() => window.loopCourier.skip(240));
    const after = await state(page);
    assert.equal(after.mode, "report");
    assert.equal(after.earned, before.earned + before.study.point.gain);
    assert.match(await page.locator("#report").innerText(), /practice ride/);
    assert.equal(await page.evaluate(() => localStorage.getItem("loopCourierWeeks.v2")), null);
    await page.context().close();
  });

  await step("scrubbing the chart shows the best splice left at that minute", async () => {
    const page = await visit("?seed=METRO-7");
    await studied(page);
    const lane = await page.locator(".axis .lane").boundingBox();
    await page.mouse.click(lane.x + lane.width * 0.5, lane.y - 40);
    assert.equal(await page.locator("#headline").innerText(), "22:00");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#headline").innerText(), "22:01");
    await page.context().close();
  });

  await step("draw, dispatch, pull the tape onto a door, finish, and it is remembered", async () => {
    const page = await visit("?seed=METRO-7");
    await page.locator('[data-do="plan"]').click();
    await draw(page, [0, 3, 6, 9, 1]);
    const { loop } = await state(page);
    assert.ok([0, 3, 6, 9, 1].every((place) => loop.includes(place)), `drew ${loop}`);
    await page.locator('[data-do="dispatch"]').click();
    assert.equal((await state(page)).mode, "ride");
    await page.evaluate(() => window.loopCourier.skip(30));
    const { upcoming, tapeLeft } = await state(page);
    const spare = Array.from({ length: 12 }, (_, index) => index).find((index) => !upcoming.includes(index));
    const from = await door(page, upcoming[1]);
    const to = await door(page, spare);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
    await page.mouse.move(to.x, to.y, { steps: 5 });
    assert.equal((await state(page)).proposal.splice.kind, "insert");
    await page.screenshot({ path: `output/splice-${engine}.png`, timeout: 120000 });
    await page.mouse.up();
    const spliced = await state(page);
    assert.equal(spliced.tapeLeft, tapeLeft - 1);
    assert.ok(spliced.upcoming.includes(spare));
    await page.evaluate(() => window.loopCourier.skip(240));
    const { earned, mode } = await state(page);
    assert.equal(mode, "report");
    await studied(page);
    await page.screenshot({ path: `output/report-${engine}.png`, timeout: 120000 });
    await page.reload();
    await page.waitForFunction(() => window.loopCourier);
    assert.match(await page.locator('#week [data-night="0"]').innerText(), new RegExp(`\\$${earned}`));
    await page.context().close();
  });

  await step("the whole ride works from the keyboard", async () => {
    const page = await visit("?seed=METRO-7&night=2");
    await page.locator('[data-do="plan"]').focus();
    await page.keyboard.press("Enter");
    for (const index of [2, 5, 8, 11]) {
      await page.locator(`.pin[data-place="${index}"]`).focus();
      await page.keyboard.press("Enter");
    }
    assert.deepEqual([...(await state(page)).loop].sort((a, b) => a - b), [2, 5, 8, 11]);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Enter");
    assert.equal((await state(page)).mode, "ride");
    await page.keyboard.press("Space");
    assert.equal((await state(page)).paused, true);
    const { upcoming } = await state(page);
    for (const index of [upcoming[1], upcoming[2]]) {
      await page.locator(`.pin[data-place="${index}"]`).focus();
      await page.keyboard.press("Enter");
    }
    assert.equal((await state(page)).proposal.splice.kind, "flip");
    await page.keyboard.press("Escape");
    assert.equal((await state(page)).proposal, null);
    await page.context().close();
  });

  await step("a shared ride opens on that ride", async () => {
    const code = encodeRun([0, 3, 6, 9], [{ time: 42.5, splice: { kind: "insert", stop: 1, after: 6 } }]);
    const page = await visit(`?seed=METRO-7&night=1&run=${encodeURIComponent(code)}`);
    assert.equal((await state(page)).run, code);
    assert.match(await page.locator("#detail").innerText(), /A friend rode this night/);
    await page.context().close();
  });

  await step("phone: nothing cut off, targets big enough, tapping builds a loop", async () => {
    const page = await visit("?seed=METRO-7", { phone: true });
    await studied(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    const heights = await page.locator(".top button:visible, .actions button:visible").evaluateAll((list) => list.map((item) => item.getBoundingClientRect().height));
    for (const height of heights) assert.ok(height >= 44, `${height}px target`);
    await page.locator('[data-do="plan"]').tap();
    for (const index of [0, 4, 8]) {
      const spot = await door(page, index);
      await page.touchscreen.tap(spot.x, spot.y);
    }
    assert.equal((await state(page)).loop.length, 3);
    await page.screenshot({ path: `output/phone-${engine}.png`, timeout: 120000 });
    await page.context().close();
  });

  await step("without WebGL2 the flat map plays the same", async () => {
    const page = await visit("?seed=METRO-7", { flat: true });
    assert.equal((await state(page)).three, false);
    await page.locator('[data-do="plan"]').click();
    await draw(page, [0, 3, 6]);
    assert.ok((await state(page)).loop.length >= 3);
    await page.screenshot({ path: `output/flat-${engine}.png`, timeout: 120000 });
    await page.context().close();
  });

  await step("a 3D model that crawls gives way to the flat map", async () => {
    const page = await visit("?seed=METRO-7", { crawl: true });
    await page.waitForFunction(() => !window.loopCourier.state.three);
    await page.locator('[data-do="plan"]').click();
    await draw(page, [0, 3, 6]);
    assert.ok((await state(page)).loop.length >= 3);
    await page.screenshot({ path: `output/crawl-${engine}.png` });
    await page.context().close();
  });

  await step("with motion on, the clock runs by itself", async () => {
    const page = await visit("?seed=METRO-7", { reduced: false });
    await page.locator('[data-do="plan"]').click();
    await page.locator('[data-do="base"]').click();
    await page.locator('[data-do="dispatch"]').click();
    await page.waitForFunction(() => window.loopCourier.state.minute > 3, null, { timeout: 60000 });
    three = (await state(page)).three;
    await page.context().close();
  });
  assert.deepEqual(problems, []);
  console.log(`All good in ${engine}, ${three ? "3D model" : "flat map"}.`);
} finally {
  await browser.close();
}
