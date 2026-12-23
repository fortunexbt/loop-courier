const HOOKS = /^[ \t]*\/\/ test-hooks:start[^\n]*\n[\s\S]*?^[ \t]*\/\/ test-hooks:end[ \t]*\n/m;

/** Removes the browser test hooks (window.loopCourier) from a source file. */
export function stripTestHooks(source) {
  if (!HOOKS.test(source)) throw new Error("test-hooks markers not found");
  return source.replace(HOOKS, "");
}
