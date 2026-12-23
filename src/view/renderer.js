// WebGL2 renderer. Pass order: route light map, wet reflection, multisampled scene, bloom, finish.
import { BOUNDS, COURIER_STRIDE, LANE_SAMPLES, STRIDE, buildCourierMesh } from "./mesh.js";
import { RIBBON_STRIDE } from "./ribbon.js";
import * as glsl from "./shaders.js";

/** @typedef {{x: number, y: number, dx: number, dy: number, pedal: number, lean: number, bag: number, hop: number, size: number}} Rider */

const LIGHT_SCALE = 0.55;
const MINE = [0.62, 0.9, 1];

/** Lamps painted once into a texture the size of the city. */
function paintLight(pools) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(BOUNDS.width * LIGHT_SCALE);
  canvas.height = Math.round(BOUNDS.height * LIGHT_SCALE);
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.globalCompositeOperation = "lighter";
  const sprites = new Map();
  for (const { x, y, color, reach, power } of pools) {
    const tint = color.map((part) => Math.round((Math.max(0, part) ** 0.6) * 15));
    const key = tint.join();
    let sprite = sprites.get(key);
    if (!sprite) {
      sprite = document.createElement("canvas");
      sprite.width = sprite.height = 64;
      const brush = /** @type {CanvasRenderingContext2D} */ (sprite.getContext("2d"));
      const glow = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
      const css = color.map((part) => Math.round(Math.min(1, part) * 255)).join();
      for (const [stop, alpha] of [[0, 0.95], [0.12, 0.72], [0.3, 0.36], [0.55, 0.12], [0.8, 0.025], [1, 0]]) glow.addColorStop(stop, `rgba(${css},${alpha})`);
      brush.fillStyle = glow;
      brush.fillRect(0, 0, 64, 64);
      sprites.set(key, sprite);
    }
    context.globalAlpha = Math.min(1, power * 0.8);
    const size = reach * 2 * LIGHT_SCALE;
    context.drawImage(sprite, (x - BOUNDS.x) * LIGHT_SCALE - size / 2, (y - BOUNDS.y) * LIGHT_SCALE - size / 2, size, size);
  }
  return canvas;
}

/** @param {HTMLCanvasElement} canvas */
export function createRenderer(canvas) {
  const context = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true, antialias: false, alpha: false, powerPreference: "high-performance" });
  if (!context) return null;
  const gl = context;
  const float = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
  const format = float ? gl.RGBA16F : gl.RGBA8;
  const samples = float ? Math.min(4, ...[gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)?.[0] ?? 0]) : 4;

  const program = (vertex, fragment) => {
    const made = /** @type {WebGLProgram} */ (gl.createProgram());
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = /** @type {WebGLShader} */ (gl.createShader(/** @type {number} */ (type)));
      gl.shaderSource(shader, /** @type {string} */ (source));
      gl.compileShader(shader);
      gl.attachShader(made, shader);
    }
    gl.linkProgram(made);
    return { made, uniforms: new Map() };
  };
  const programs = {
    city: program(glsl.cityVertex, glsl.cityFragment),
    lights: program(glsl.lightVertex, glsl.lightFragment),
    cars: program(glsl.carVertex, glsl.carFragment),
    beams: program(glsl.carVertex, glsl.beamFragment),
    tape: program(glsl.tapeVertex, glsl.tapeFragment),
    courier: program(glsl.courierVertex, glsl.courierFragment),
    rain: program(glsl.rainVertex, glsl.rainFragment),
    down: program(glsl.quadVertex, glsl.downFragment),
    up: program(glsl.quadVertex, glsl.upFragment),
    finish: program(glsl.quadVertex, glsl.finishFragment),
  };
  // Compile errors surface here, once, instead of stalling between each program.
  for (const [name, { made }] of Object.entries(programs)) {
    if (gl.getProgramParameter(made, gl.LINK_STATUS) || gl.isContextLost()) continue;
    const logs = (gl.getAttachedShaders(made) ?? []).map((shader) => gl.getShaderInfoLog(shader));
    throw new Error(`${name}: ${gl.getProgramInfoLog(made)} ${logs.join(" ")}`);
  }
  let active = programs.city;
  const use = (entry) => { active = entry; gl.useProgram(entry.made); };
  const at = (name) => {
    if (!active.uniforms.has(name)) active.uniforms.set(name, gl.getUniformLocation(active.made, name));
    return active.uniforms.get(name);
  };
  const f1 = (name, value) => gl.uniform1f(at(name), value);
  const bind = (name, unit, texture) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(at(name), unit); };

  /** @param {number} width @param {number} height @param {number} internal @param {number} [filter] */
  const texture = (width, height, internal, filter = gl.LINEAR) => {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, width, height);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    return made;
  };
  /** A texture you can draw into. */
  const target = (width, height, { internal = format, depth = false } = {}) => {
    const image = texture(width, height, internal);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image, 0);
    let store = null;
    if (depth) {
      store = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, store);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, store);
    }
    return { image, buffer, width, height, free() { gl.deleteTexture(image); gl.deleteFramebuffer(buffer); if (store) gl.deleteRenderbuffer(store); } };
  };

  /** Vertex array from interleaved buffers: [buffer, stride, divisor, [location, size, offset][]][] */
  const layout = (groups) => {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    for (const [buffer, stride, divisor, fields] of groups) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (const [location, size, offset] of fields) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
        gl.vertexAttribDivisor(location, divisor);
      }
    }
    gl.bindVertexArray(null);
    return array;
  };
  /** @param {WebGLBuffer | null} buffer @param {Float32Array} data @param {number} [usage] */
  const fill = (buffer, data, usage = gl.STATIC_DRAW) => { gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, usage); };

  const cityBuffer = gl.createBuffer();
  const cityArray = layout([[cityBuffer, STRIDE, 0, [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 4, 8], [4, 3, 12]]]]);
  const spotBuffer = gl.createBuffer();
  const spotArray = layout([[spotBuffer, 8, 0, [[0, 4, 0], [1, 4, 4]]]]);
  const box = carBody();
  const boxBuffer = gl.createBuffer();
  fill(boxBuffer, box);
  const beamBuffer = gl.createBuffer();
  fill(beamBuffer, new Float32Array([-14, -6, 0, 0, 0, 1, 34, -10, 0, 0, 0, 1, 34, 10, 0, 0, 0, 1, -14, -6, 0, 0, 0, 1, 34, 10, 0, 0, 0, 1, -14, 6, 0, 0, 0, 1]));
  const carBuffer = gl.createBuffer();
  const carFields = [carBuffer, 8, 1, [[2, 4, 0], [3, 4, 4]]];
  const carArray = layout([[boxBuffer, 6, 0, [[0, 3, 0], [1, 3, 3]]], carFields]);
  const beamArray = layout([[beamBuffer, 6, 0, [[0, 3, 0], [1, 3, 3]]], carFields]);
  const tapeBuffer = gl.createBuffer();
  const tapeArray = layout([[tapeBuffer, RIBBON_STRIDE, 0, [[0, 4, 0], [1, 4, 4]]]]);
  const trailBuffer = gl.createBuffer();
  const trailArray = layout([[trailBuffer, RIBBON_STRIDE, 0, [[0, 4, 0], [1, 4, 4]]]]);
  const riderBuffer = gl.createBuffer();
  const rider = buildCourierMesh();
  fill(riderBuffer, rider);
  const riderArray = layout([[riderBuffer, COURIER_STRIDE, 0, [[0, 3, 0], [1, 3, 3], [2, 3, 6], [3, 2, 9]]]]);
  const dropBuffer = gl.createBuffer();
  const DROPS = 2600;
  fill(dropBuffer, Float32Array.from({ length: DROPS * 4 }, () => Math.random()));
  const dropArray = layout([[dropBuffer, 4, 1, [[0, 4, 0]]]]);
  const empty = gl.createVertexArray();

  let lightMap = null;
  let laneMap = null;
  let counts = { city: 0, spots: 0, cars: 0, tape: 0, trail: 0 };
  const routeLight = target(Math.round(BOUNDS.width / 4), Math.round(BOUNDS.height / 4), { internal: gl.RGBA8 });
  /** @type {null | {width: number, height: number, multi: WebGLFramebuffer, scene: ReturnType<typeof target>, reflection: ReturnType<typeof target>, soft: ReturnType<typeof target>[], bloom: ReturnType<typeof target>[], free: () => void}} */
  let screen = null;

  function resize(width, height) {
    if (screen && screen.width === width && screen.height === height) return;
    screen?.free();
    canvas.width = width;
    canvas.height = height;
    const multi = /** @type {WebGLFramebuffer} */ (gl.createFramebuffer());
    gl.bindFramebuffer(gl.FRAMEBUFFER, multi);
    const color = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const half = (value, by) => Math.max(2, Math.round(value / by));
    const scene = target(width, height);
    const reflection = target(half(width, 2), half(height, 2), { depth: true });
    const soft = [target(half(width, 2), half(height, 2)), target(half(width, 4), half(height, 4)), target(half(width, 2), half(height, 2))];
    const bloom = [2, 4, 8, 16, 32].map((by) => target(half(width, by), half(height, by)));
    screen = {
      width, height, multi, scene, reflection, soft, bloom,
      free() {
        gl.deleteFramebuffer(multi); gl.deleteRenderbuffer(color); gl.deleteRenderbuffer(depth);
        [scene, reflection, ...soft, ...bloom].forEach((entry) => entry.free());
      },
    };
  }

  /** @param {ReturnType<typeof import("./mesh.js").buildCityMesh>} mesh */
  function setCity(mesh) {
    fill(cityBuffer, mesh.vertices);
    fill(spotBuffer, mesh.lights);
    fill(carBuffer, mesh.lanes.cars);
    counts = { ...counts, city: mesh.vertices.length / STRIDE, spots: mesh.lights.length / 8, cars: mesh.lanes.cars.length / 8 };
    if (lightMap) gl.deleteTexture(lightMap);
    const painted = paintLight(mesh.pools);
    lightMap = texture(painted.width, painted.height, gl.RGBA8);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, painted);
    if (laneMap) gl.deleteTexture(laneMap);
    laneMap = texture(LANE_SAMPLES, mesh.lanes.rows, gl.RGBA32F, gl.NEAREST);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LANE_SAMPLES, mesh.lanes.rows, gl.RGBA, gl.FLOAT, mesh.lanes.samples);
  }
  const setTape = (ribbon) => { fill(tapeBuffer, ribbon.data, gl.DYNAMIC_DRAW); counts.tape = ribbon.count; };
  const setTrail = (ribbon) => { fill(trailBuffer, ribbon.data, gl.DYNAMIC_DRAW); counts.trail = ribbon.count; };

  /**
   * @param {{matrix: Float32Array, eye: number[], time: number, lamps: number, wet: number, rain: number, density: number, travel: number[],
   *   shut: number, awake: number, rider: Rider | null, rival: Rider | null, drawn: number, area: number[], focus: number[], tilt: number, near: number, flash: number, grain: number}} view
   */
  function draw(view) {
    if (!screen || !lightMap || gl.isContextLost()) return;
    const { width, height } = screen;
    const shared = (entry, mirror = 1) => {
      use(entry);
      gl.uniformMatrix4fv(at("u_matrix"), false, view.matrix);
      gl.uniform4f(at("u_bounds"), BOUNDS.x, BOUNDS.y, BOUNDS.width, BOUNDS.height);
      f1("u_time", view.time); f1("u_lamps", view.lamps); f1("u_wet", view.wet); f1("u_rain", view.rain); f1("u_mirror", mirror); f1("u_near", view.near);
    };
    const surface = (to, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(0, 0, w, h); };
    const additive = () => { gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); };
    const solid = () => { gl.disable(gl.BLEND); gl.depthMask(true); };

    const tape = (flat, widen, alpha) => {
      shared(programs.tape);
      f1("u_flat", flat); f1("u_widen", widen); f1("u_alpha", alpha); f1("u_drawn", view.drawn); f1("u_dim", 1); f1("u_rain", view.rain);
      gl.uniform3fv(at("u_mine"), MINE);
      if (counts.trail) { gl.bindVertexArray(trailArray); gl.drawArrays(gl.TRIANGLES, 0, counts.trail); }
      if (counts.tape) { gl.bindVertexArray(tapeArray); gl.drawArrays(gl.TRIANGLES, 0, counts.tape); }
    };
    // 1. The tape's own light, as a soft wide ribbon seen from straight above.
    surface(routeLight.buffer, routeLight.width, routeLight.height);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.blendEquation(gl.MAX);
    tape(1, 7.5 - view.near * 3.5, 1);
    gl.blendEquation(gl.FUNC_ADD);

    const city = (mirror) => {
      shared(programs.city, mirror);
      bind("u_light", 0, lightMap); bind("u_route", 1, routeLight.image);
      bind("u_reflection", 2, mirror > 0 ? screen?.reflection.image ?? null : routeLight.image);
      gl.uniform2f(at("u_screen"), width, height);
      gl.uniform3fv(at("u_eye"), view.eye);
      f1("u_awake", view.awake);
      f1("u_bikeOn", view.rider ? 1 : 0);
      if (view.rider) gl.uniform4f(at("u_bike"), view.rider.x, view.rider.y, view.rider.dx, view.rider.dy);
      gl.bindVertexArray(cityArray);
      gl.drawArrays(gl.TRIANGLES, 0, counts.city);
    };
    const cars = (mirror) => {
      for (const [entry, array, vertices] of /** @type {[typeof active, WebGLVertexArrayObject, number][]} */ ([[programs.cars, carArray, box.length / 6], [programs.beams, beamArray, 6]])) {
        if (entry === programs.beams) { if (mirror < 0) break; additive(); }
        shared(entry, mirror);
        f1("u_density", view.density); f1("u_shut", view.shut);
        gl.uniform2f(at("u_travel"), view.travel[0], view.travel[1]);
        bind("u_lanes", 3, laneMap);
        if (entry === programs.cars) bind("u_light", 0, lightMap);
        gl.bindVertexArray(array);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, counts.cars);
      }
      solid();
    };
    const riders = (mirror) => {
      for (const [who, livery] of /** @type {[Rider | null, number[] | null][]} */ ([[view.rider, null], [view.rival, [1, 0.12, 0.03]]])) {
        if (!who) continue;
        shared(programs.courier, mirror);
        bind("u_light", 0, lightMap);
        gl.uniform4f(at("u_at"), who.x, who.y, who.dx, who.dy);
        f1("u_pedal", who.pedal); f1("u_lean", who.lean); f1("u_bag", who.bag); f1("u_hop", who.hop); f1("u_size", who.size);
        gl.uniform3fv(at("u_livery"), livery ?? [0, 0, 0]);
        f1("u_liveryOn", livery ? 1 : 0);
        gl.bindVertexArray(riderArray);
        gl.drawArrays(gl.TRIANGLES, 0, rider.length / COURIER_STRIDE);
      }
    };
    const spots = (mirror) => {
      additive();
      shared(programs.lights, mirror);
      f1("u_scale", (view.matrix[5] ** 2 + view.matrix[1] ** 2 + view.matrix[9] ** 2) ** 0.5 * height * 0.5 * (mirror < 0 ? 0.6 : 1));
      gl.bindVertexArray(spotArray);
      gl.drawArrays(gl.POINTS, 0, counts.spots);
      solid();
    };

    // 2. The city upside down under the street, at half size.
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    surface(screen.reflection.buffer, screen.reflection.width, screen.reflection.height);
    gl.clearColor(0.012, 0.014, 0.022, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    solid();
    city(-1);
    riders(-1);
    spots(-1);

    // 3. The city.
    surface(screen.multi, width, height);
    gl.clearColor(0.03, 0.019, 0.017, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    city(1);
    cars(1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    // Tape shows faintly through buildings, so a street behind a tower is still readable.
    gl.disable(gl.DEPTH_TEST);
    tape(0, 1 - view.near * 0.55, 0.34 * (1 - view.near * 0.7));
    gl.enable(gl.DEPTH_TEST);
    tape(0, 1 - view.near * 0.55, 1);
    solid();
    riders(1);
    spots(1);
    if (view.rain > 0) {
      additive();
      shared(programs.rain);
      gl.uniform4fv(at("u_area"), view.area);
      gl.bindVertexArray(dropArray);
      gl.drawArraysInstanced(gl.LINES, 0, 2, Math.round(DROPS * view.rain));
      solid();
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, screen.multi);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, screen.scene.buffer);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);

    // 4. Soft copy for the lens blur, then bloom.
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(empty);
    const pass = (entry, from, to, first = 0) => {
      use(entry);
      surface(to.buffer, to.width, to.height);
      bind("u_image", 0, from.image);
      gl.uniform2f(at("u_texel"), 1 / from.width, 1 / from.height);
      if (entry === programs.down) f1("u_first", first);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const { soft, bloom, scene } = screen;
    pass(programs.down, scene, soft[0]);
    pass(programs.down, soft[0], soft[1]);
    pass(programs.up, soft[1], soft[2]);
    pass(programs.down, soft[0], bloom[0], 1);
    for (let index = 1; index < bloom.length; index += 1) pass(programs.down, bloom[index - 1], bloom[index]);
    additive();
    for (let index = bloom.length - 1; index > 0; index -= 1) pass(programs.up, bloom[index], bloom[index - 1]);
    solid();
    use(programs.finish);
    surface(null, width, height);
    bind("u_image", 0, scene.image); bind("u_bloom", 1, bloom[0].image); bind("u_soft", 2, soft[2].image);
    f1("u_time", view.time); f1("u_grain", view.grain); f1("u_tilt", view.tilt); f1("u_flash", view.flash); f1("u_near", view.near); f1("u_rain", view.rain);
    gl.uniform2f(at("u_focus"), view.focus[0], view.focus[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
  return { gl, resize, setCity, setTape, setTrail, draw, get size() { return screen ? [screen.width, screen.height] : [0, 0]; } };
}
/** @typedef {NonNullable<ReturnType<typeof createRenderer>>} Renderer */

/** A small saloon: body and cabin. */
function carBody() {
  const out = [];
  const box = (x0, x1, w, z0, z1) => {
    const c = (x, y, z) => [x ? x1 : x0, y ? w : -w, z ? z1 : z0];
    const face = (a, b, d, e, n) => { for (const point of [a, b, d, a, d, e]) out.push(...point, ...n); };
    face(c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1), [0, 0, 1]);
    face(c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1), [1, 0, 0]);
    face(c(0, 0, 0), c(0, 1, 0), c(0, 1, 1), c(0, 0, 1), [-1, 0, 0]);
    face(c(0, 1, 0), c(1, 1, 0), c(1, 1, 1), c(0, 1, 1), [0, 1, 0]);
    face(c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1), [0, -1, 0]);
  };
  box(-3.3, 3.3, 1.45, 0.2, 1.7);
  box(-1.9, 1.3, 1.2, 1.7, 2.7);
  return new Float32Array(out);
}
