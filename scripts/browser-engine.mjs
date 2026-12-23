import { chromium, webkit } from "playwright";

const gpu = process.platform === "darwin" ? "metal" : "swiftshader";

/** LOOP_COURIER_BROWSER picks the engine; LOOP_COURIER_EXECUTABLE points at an installed browser. */
export function launchBrowser() {
  const name = process.env.LOOP_COURIER_BROWSER || "chromium";
  const engines = { chromium, webkit };
  if (!Object.hasOwn(engines, name)) throw new Error(`Unsupported browser engine: ${name}`);
  return engines[name].launch({
    executablePath: process.env.LOOP_COURIER_EXECUTABLE || undefined,
    args: name === "chromium" ? [`--use-angle=${gpu}`, "--enable-unsafe-swiftshader"] : [],
  });
}
