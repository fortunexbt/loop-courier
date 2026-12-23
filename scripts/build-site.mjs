import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { stripTestHooks } from "./strip-test-hooks.mjs";

const root = resolve(import.meta.dirname, "..");
const site = resolve(root, "site");
await rm(site, { recursive: true, force: true });
await mkdir(site, { recursive: true });
for (const entry of ["index.html", "404.html", "style.css", "site.webmanifest", "src", "assets"]) await cp(resolve(root, entry), resolve(site, entry), { recursive: true });
await writeFile(resolve(site, "src/game.js"), stripTestHooks(await readFile(resolve(root, "src/game.js"), "utf8")));
console.log("Built site/");
