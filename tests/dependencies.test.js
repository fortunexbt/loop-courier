import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("..", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("the shipped game uses no packages", () => {
  const pack = JSON.parse(read("package.json"));
  for (const kind of ["dependencies", "optionalDependencies", "peerDependencies", "bundleDependencies"]) assert.deepEqual(Object.keys(pack[kind] ?? {}), [], kind);
  for (const file of readdirSync(new URL("src", root), { recursive: true }).filter((name) => name.endsWith(".js"))) {
    for (const [, still, late] of read(`src/${file}`).matchAll(/^\s*(?:import|export)\s(?:[^"';]*\sfrom\s*)?["']([^"']+)|\b(?:import|require|importScripts)\s*\(\s*["']([^"']+)/gm)) {
      assert.match(still ?? late, /^\.{1,2}\//, `src/${file} imports ${still ?? late}`);
    }
  }
  assert.doesNotMatch(read("index.html"), /<script[^>]+src="(?:https?:)?\/\//, "a script from another site");
});
