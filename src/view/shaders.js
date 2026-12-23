// GLSL for the model. Everything is lit from below: lamps are painted into one light map, the
// taped route into another, and walls, kerbs and wet asphalt all read from those two.
const COMMON = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 u_bounds;
uniform float u_time, u_lamps, u_wet, u_rain;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec2 lightUv(vec2 p) { return (p - u_bounds.xy) / u_bounds.zw; }
// Past the edge of the playable city the haze takes over.
float haze(vec2 p) { vec2 d = max(max(-p, p - vec2(1200., 760.)), 0.); return smoothstep(0., 330., length(d)); }
const vec3 HAZE = vec3(.030, .019, .017);
`;

export const cityVertex = `${COMMON}
layout(location=0) in vec3 a_position; layout(location=1) in vec3 a_normal; layout(location=2) in vec2 a_uv;
layout(location=3) in vec4 a_data; layout(location=4) in vec3 a_color;
uniform mat4 u_matrix; uniform float u_mirror;
out vec3 v_world, v_normal, v_color; out vec2 v_uv; flat out vec4 v_data; out float v_z;
void main() {
  v_world = a_position; v_normal = a_normal; v_color = a_color; v_uv = a_uv; v_data = a_data; v_z = a_position.z;
  gl_Position = u_matrix * vec4(a_position.xy, a_position.z * u_mirror, 1.);
}`;

export const cityFragment = `${COMMON}
in vec3 v_world, v_normal, v_color; in vec2 v_uv; flat in vec4 v_data; in float v_z;
uniform sampler2D u_light, u_route, u_reflection;
uniform vec2 u_screen; uniform vec3 u_eye; uniform vec4 u_bike; uniform float u_mirror, u_bikeOn, u_awake;
out vec4 color;
vec3 lamps(vec2 p) { return texture(u_light, lightUv(p)).rgb * u_lamps; }
vec3 tape(vec2 p) { return texture(u_route, lightUv(p)).rgb; }
vec3 beam(vec2 p) {
  vec2 d = p - u_bike.xy; float along = dot(d, u_bike.zw), across = abs(dot(d, vec2(-u_bike.w, u_bike.z)));
  float cone = smoothstep(along * .42 + 3., along * .16, across) * smoothstep(2., 9., along) * smoothstep(78., 6., along);
  float halo = .5 * exp(-dot(d, d) / 160.);
  return vec3(1., .95, .82) * (cone * 1.1 + halo) * u_bikeOn;
}
void main() {
  if (u_mirror < 0. && v_z < .05) discard;
  int mat = int(v_data.x + .5);
  vec3 n = normalize(v_normal), p = v_world, base = v_color;
  vec3 moon = vec3(.040, .049, .068) * (.35 + .65 * max(dot(n, normalize(vec3(-.5, -.45, .75))), 0.));
  float fog = haze(p.xy);
  vec3 lit;
  if (mat == 4) {
    vec2 out2 = p.xy + n.xy * 5.; float up = max(v_uv.y, 0.);
    vec3 spill = lamps(out2);
    vec3 near = spill * (exp(-up / 9.) * 1.5 + .07);
    lit = base * (moon + near + tape(out2) * exp(-up / 13.) * 1.7 + beam(out2) * exp(-up / 10.));
    // Windows, faded to their average once they are smaller than a pixel.
    vec2 cell = v_uv / vec2(2.7, 3.5), id = floor(cell), f = fract(cell);
    vec2 px = max(fwidth(cell), 1e-4);
    float pane = smoothstep(.16 - px.x, .16 + px.x, f.x) * smoothstep(.84 + px.x, .84 - px.x, f.x)
      * smoothstep(.22 - px.y, .22 + px.y, f.y) * smoothstep(.80 + px.y, .80 - px.y, f.y);
    float far = smoothstep(.45, 1.3, max(px.x, px.y));
    float seed = hash(id + v_data.y * 7.13);
    float change = floor(u_time * .045 + seed * 17.);
    float roll = hash(id * 1.7 + v_data.y * 3.1 + change);
    float share = v_data.z * u_awake;
    float on = step(roll, share);
    float tone = hash(id + v_data.y * 1.9 + 4.);
    vec3 warm = mix(vec3(1., .56, .2), vec3(1., .82, .52), tone);
    if (tone > .87) warm = vec3(.55, .8, 1.);
    float ground = step(1., cell.y);
    float glow = mix(pane * on * (.55 + .9 * seed), share * .30, far) * mix(1., ground, v_data.w);
    lit += warm * glow * 1.5 * mix(u_lamps, 1., .1);
    if (v_data.w > .5) {
      float front = smoothstep(.4, .9, v_uv.y) * smoothstep(3.5, 2.9, v_uv.y);
      float bay = step(.14, fract(v_uv.x / 6.4));
      float shop = hash(vec2(floor(v_uv.x / 6.4), v_data.y));
      vec3 sign = shop < .3 ? vec3(1., .3, .16) : shop < .55 ? vec3(1., .82, .5) : shop < .7 ? vec3(.35, .95, .75) : vec3(1., .6, .24);
      lit += sign * front * bay * step(.28, shop) * 1.25 * u_lamps;
    }
    lit += base * .02 * (1. - pane);
  } else if (mat == 5) {
    float edge = 1. - smoothstep(0., .12, v_uv.x);
    float grain = .82 + .36 * noise(p.xy * .8);
    lit = base * grain * (moon * 1.7 + lamps(p.xy) * .10 + tape(p.xy) * .10) + base * edge * moon * 1.2;
    lit += base * vec3(.35, .5, .75) * u_wet * .05;
  } else if (mat == 7) {
    lit = base * v_data.z * 2.2 * u_lamps;
  } else if (mat == 3) {
    vec2 flow = p.xy * vec2(.05, .035) + vec2(0., u_time * .05);
    float a = noise(flow * 2.6), b = noise(flow * 7. + 9.);
    vec2 bend = (vec2(a, b) - .5) * vec2(.020, .055);
    vec2 uv = gl_FragCoord.xy / u_screen;
    vec3 mirror = vec3(0.);
    for (int i = 0; i < 6; i++) mirror += texture(u_reflection, uv + bend + vec2(0., float(i) * .011 - .012)).rgb;
    lit = base + mirror / 6. * vec3(.8, .92, 1.) * 1.5 + lamps(p.xy) * vec3(.05, .055, .06) + tape(p.xy) * .10;
    lit += vec3(.012, .017, .023) * smoothstep(.62, .8, a * .6 + b * .5);
  } else {
    vec3 spill = lamps(p.xy);
    float lift = mat == 9 ? .35 + .65 * clamp(1. - n.z, 0., 1.) : 1.;
    vec3 light = moon + spill * lift + tape(p.xy) * (mat == 0 ? 1.6 : 1.9) + beam(p.xy) * (n.z > .5 ? 1. : .5);
    if (mat == 8) light = moon + spill * .55 + tape(p.xy);
    float speck = .86 + .28 * noise(p.xy * 1.9);
    lit = base * speck * light;
    if (u_mirror > 0. && (mat == 0 || mat == 1 || mat == 6)) {
      float puddle = smoothstep(.34, .74, noise(p.xy * .055) * .7 + noise(p.xy * .21) * .3);
      float gloss = mat == 0 ? mix(.16, .62, puddle) : mix(.03, .24, puddle);
      vec2 ripple = (vec2(noise(p.xy * .9 + u_time * .4), noise(p.xy * 1.1 - u_time * .3)) - .5) * .006;
      if (u_rain > 0.) {
        vec2 tile = p.xy * .32, id = floor(tile), f = fract(tile) - .5;
        float seed = hash(id), age = fract(u_time * 1.5 + seed * 9.), ring = length(f - (vec2(seed, fract(seed * 7.)) - .5) * .5);
        ripple += normalize(f + .001) * smoothstep(.06, .0, abs(ring - age * .42)) * (1. - age) * .011 * u_rain;
      }
      vec2 uv = gl_FragCoord.xy / u_screen + ripple;
      vec3 mirror = vec3(0.);
      for (int i = 0; i < 5; i++) mirror += texture(u_reflection, uv + vec2(0., float(i) * .0075)).rgb;
      lit = mix(lit, lit * .82, u_wet) + mirror / 5. * gloss * mix(.32, 1.1, u_wet) * vec3(1., .97, .93);
      lit += spill * spill * gloss * u_wet * .11;
    }
  }
  // A corner sample can land outside its triangle and blow up; one such pixel would bloom into a flare.
  lit = clamp(lit, 0., 5.); if (!(lit.r + lit.g + lit.b < 99.)) lit = base;
  color = vec4(mix(lit, HAZE * mix(.5, 1., u_lamps), fog * .93), 1.);
}`;

export const lightVertex = `${COMMON}
layout(location=0) in vec4 a_spot; layout(location=1) in vec4 a_tint;
uniform mat4 u_matrix; uniform float u_mirror, u_scale; out vec3 v_tint;
void main() {
  gl_Position = u_matrix * vec4(a_spot.xy, a_spot.z * u_mirror, 1.);
  gl_PointSize = clamp(a_spot.w * u_scale / gl_Position.w, 1.2, 90.);
  float blink = a_tint.a > 1.5 ? step(.5, fract(u_time * 1.1 + a_spot.x * .013)) : a_tint.a > .5 ? smoothstep(.35, .5, fract(u_time * .42 + a_spot.x * .37)) : 1.;
  v_tint = a_tint.rgb * blink * u_lamps * (1. - haze(a_spot.xy) * .96) * min(1., a_spot.w * u_scale / gl_Position.w / 1.6);
}`;
export const lightFragment = `${COMMON}
in vec3 v_tint; out vec4 color;
void main() { float d = length(gl_PointCoord - .5) * 2.; float core = smoothstep(.42, .1, d), halo = exp(-d * d * 5.) * .35 * smoothstep(1., .7, d);
  color = vec4(v_tint * (core * 3.2 + halo), 0.); }`;

export const carVertex = `${COMMON}
layout(location=0) in vec3 a_position; layout(location=1) in vec3 a_normal;
layout(location=2) in vec4 a_lane; layout(location=3) in vec4 a_car;
uniform highp sampler2D u_lanes; uniform mat4 u_matrix; uniform float u_mirror, u_density, u_shut; uniform vec2 u_travel;
out vec3 v_normal, v_local, v_world; out float v_paint;
void main() {
  // a_lane: row, phase, length, speed.  a_car: rank, avenue, paint, bridge
  float travel = a_car.y > .5 ? u_travel.y : u_travel.x;
  float t = fract(a_lane.y + travel * a_lane.w / a_lane.z);
  float at = t * float(${64 - 1}); int i = int(floor(at)); float f = at - float(i); int row = int(a_lane.x + .5);
  vec4 a = texelFetch(u_lanes, ivec2(i, row), 0), b = texelFetch(u_lanes, ivec2(min(i + 1, ${64 - 1}), row), 0);
  vec2 spot = mix(a.xy, b.xy, f), way = mix(a.zw, b.zw, f); way = dot(way, way) < .01 ? a.zw : normalize(way);
  float busy = a_car.y > .5 ? u_density : .55;
  float show = step(a_car.x, busy) * smoothstep(0., .03, t) * smoothstep(1., .97, t);
  if (a_car.w > .5 && a_car.w < 1.5) show *= 1. - u_shut;
  vec3 local = a_position;
  v_local = local; v_paint = a_car.z;
  vec2 xy = spot + way * local.x * show + vec2(-way.y, way.x) * local.y * show;
  v_normal = vec3(way * a_normal.x + vec2(-way.y, way.x) * a_normal.y, a_normal.z);
  v_world = vec3(xy, local.z * show);
  gl_Position = u_matrix * vec4(xy, (local.z * show + .15) * u_mirror, 1.);
}`;
export const carFragment = `${COMMON}
in vec3 v_normal, v_local, v_world; in float v_paint; uniform sampler2D u_light; out vec4 color;
void main() {
  vec3 light = texture(u_light, lightUv(v_world.xy)).rgb * u_lamps;
  vec3 paint = v_paint < .3 ? vec3(.5) : v_paint < .5 ? vec3(.08, .1, .16) : v_paint < .64 ? vec3(.42, .06, .04) : v_paint < .78 ? vec3(.62, .4, .04) : vec3(.05);
  vec3 lit = paint * (vec3(.05, .07, .1) + light * (.55 + .45 * abs(v_normal.z)));
  if (v_local.z > 1.75 && abs(v_local.x) < 1.6 && v_normal.z < .5) lit = vec3(.02);
  float lamps2 = smoothstep(.25, .5, abs(v_local.y)) * smoothstep(1.7, 1.3, abs(v_local.y)) * step(v_local.z, 1.5) * step(.5, v_local.z);
  if (v_local.x > 3.1) lit += vec3(1., .93, .78) * lamps2 * 5. * mix(.25, 1., u_lamps);
  if (v_local.x < -3.1) lit += vec3(1., .05, .02) * lamps2 * 3.4 * mix(.25, 1., u_lamps);
  color = vec4(mix(lit, HAZE, haze(v_world.xy) * .95), 1.);
}`;
export const beamFragment = `${COMMON}
in vec3 v_normal, v_local, v_world; in float v_paint; out vec4 color;
void main() {
  float x = v_local.x, side = abs(v_local.y);
  float ahead = x > 0. ? smoothstep(3., 7., x) * smoothstep(30., 5., x) * smoothstep(x * .16 + 1.9, x * .03, side) : 0.;
  float behind = x < 0. ? smoothstep(-3., -4., x) * smoothstep(-14., -4., x) * smoothstep(3.4, .3, side) : 0.;
  color = vec4((vec3(1., .88, .66) * ahead * .16 + vec3(1., .06, .02) * behind * .32) * mix(.2, 1., u_lamps) * (1. - haze(v_world.xy)), 0.);
}`;

/** Ribbons: position, side, distance, style. Style 0 mine, 1 cut away, 2 new, 3 solver, 4 trail, 5 my route in the report. */
export const tapeVertex = `${COMMON}
layout(location=0) in vec4 a_point; layout(location=1) in vec4 a_mark;
uniform mat4 u_matrix; uniform float u_widen, u_flat; out vec4 v_mark; out vec2 v_xy;
void main() {
  // a_point: x, y, normal x, normal y.  a_mark: side, distance, style, fade
  vec2 xy = a_point.xy + a_point.zw * a_mark.x * u_widen; v_mark = a_mark; v_xy = xy;
  gl_Position = u_flat > .5 ? vec4(lightUv(xy) * 2. - 1., 0., 1.) : u_matrix * vec4(xy, 1.5, 1.);
}`;
export const tapeFragment = `${COMMON}
in vec4 v_mark; in vec2 v_xy; uniform float u_flat, u_alpha, u_drawn, u_dim, u_near; uniform vec3 u_mine; out vec4 color;
vec3 tint(float style) { return style < .5 ? u_mine : style < 1.5 ? vec3(.42, .46, .5) : style < 2.5 ? vec3(.86, 1., .16) : style < 3.5 ? vec3(1., .17, .045) : style < 4.5 ? vec3(.82, 1., .1) : u_mine; }
void main() {
  if (v_mark.y > u_drawn && v_mark.z < .5) discard;
  // Multisampling can carry the side just past 1, and pow() of a negative is not a number.
  float side = min(1., abs(v_mark.x)); vec3 ink = tint(v_mark.z); float a = v_mark.w;
  if (u_flat > .5) { float glow = pow(1. - side, 2.2); if (v_mark.z > .5 && v_mark.z < 1.5) glow *= .12; color = vec4(ink * glow * a * (v_mark.z > 3.5 && v_mark.z < 4.5 ? .3 : .72) * mix(1., .4, u_near) * u_dim, 1.); return; }
  float px = fwidth(v_mark.x); float shape = smoothstep(1., 1. - px * 1.6, side);
  float travel = v_mark.y / 15. - u_time * 1.1 + side * .42;
  float stripe = smoothstep(.0, .09, fract(travel)) * smoothstep(.40, .31, fract(travel));
  float bright = 1.35;
  if (v_mark.z < .5) bright = mix(1.65, .62, stripe * .72);
  else if (v_mark.z < 1.5) { shape *= step(.5, fract(v_mark.y / 9.)); bright = .8; }
  else if (v_mark.z < 2.5) bright = mix(1.9, 1.1, step(.5, fract(v_mark.y / 12. - u_time * 2.2)));
  else if (v_mark.z < 3.5) bright = 1.5;
  else if (v_mark.z < 4.5) { bright = 1.4; shape = pow(1. - side, 1.4); }
  color = vec4(ink * bright, 1.) * shape * a * u_alpha;
}`;

export const courierVertex = `${COMMON}
layout(location=0) in vec3 a_position; layout(location=1) in vec3 a_normal; layout(location=2) in vec3 a_color; layout(location=3) in vec2 a_part;
uniform mat4 u_matrix; uniform float u_mirror, u_pedal, u_lean, u_bag, u_hop, u_size; uniform vec4 u_at;
out vec3 v_normal, v_color, v_world; out float v_glow;
void main() {
  vec3 p = a_position; int part = int(a_part.x + .5);
  if (part == 1 || part == 2) { float k = u_pedal + (part == 1 ? 0. : 3.1416); float low = clamp((6.6 - p.z) / 4., 0., 1.); p.x += cos(k) * 1.3 * low; p.z += (sin(k) * 1.1 + .5) * low; }
  if (part == 3) { vec3 pivot = vec3(-.9, 0., 7.6); p = pivot + (p - pivot) * vec3(1. + u_bag * .16, 1. + u_bag * .2, .72 + u_bag * .32); }
  p.yz = mat2(cos(u_lean), sin(u_lean), -sin(u_lean), cos(u_lean)) * p.yz;
  p *= u_size; p.z += u_hop + 1.;
  vec2 way = u_at.zw, side = vec2(-way.y, way.x);
  vec3 world = vec3(u_at.xy + way * p.x + side * p.y, p.z);
  v_normal = vec3(way * a_normal.x + side * a_normal.y, a_normal.z); v_color = a_color; v_glow = a_part.y; v_world = world;
  gl_Position = u_matrix * vec4(world.xy, world.z * u_mirror, 1.);
}`;
export const courierFragment = `${COMMON}
in vec3 v_normal, v_color, v_world; in float v_glow; uniform sampler2D u_light; uniform vec3 u_livery; uniform float u_liveryOn; out vec4 color;
void main() {
  vec3 base = mix(v_color, u_livery, u_liveryOn * step(.1, v_glow));
  vec3 light = texture(u_light, lightUv(v_world.xy)).rgb * max(u_lamps, .4);
  float shape = .55 + .45 * max(dot(normalize(v_normal), normalize(vec3(-.3, .35, .85))), 0.);
  color = vec4(base * (light * .9 + .24) * shape + base * v_glow, 1.);
}`;

export const rainVertex = `${COMMON}
layout(location=0) in vec4 a_drop; uniform mat4 u_matrix; uniform vec4 u_area; uniform float u_near; out float v_a;
void main() {
  float end = float(gl_VertexID & 1); float z = mod(a_drop.z * 150. - u_time * (170. + a_drop.w * 60.), 150.);
  vec2 xy = u_area.xy + (a_drop.xy - .5) * u_area.zw + vec2(z * .10, z * .05);
  gl_Position = u_matrix * vec4(xy + vec2(.9, .45) * end * mix(4., 1., u_near), z + 8. * end * mix(4., 1., u_near), 1.);
  v_a = (.35 + .65 * a_drop.w) * end * mix(1.7, 1., u_near);
}`;
export const rainFragment = `${COMMON}
in float v_a; out vec4 color; void main() { color = vec4(vec3(.46, .56, .68) * v_a * .30 * u_rain, 0.); }`;

export const quadVertex = `#version 300 es
out vec2 v_uv; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); v_uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
export const downFragment = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_image; uniform vec2 u_texel; uniform float u_first; out vec4 color;
vec3 tap(vec2 o) { vec3 c = texture(u_image, v_uv + o * u_texel).rgb; return min(c, vec3(4.)); }
void main() { vec3 c = tap(vec2(0)) * .25 + (tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1))) * .125
  + (tap(vec2(-2, 0)) + tap(vec2(2, 0)) + tap(vec2(0, -2)) + tap(vec2(0, 2))) * .0625;
  if (u_first > .5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.22, 1.1, l); } color = vec4(c, 1.); }`;
export const upFragment = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_image; uniform vec2 u_texel; out vec4 color;
void main() { vec3 c = texture(u_image, v_uv).rgb * .25;
  for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -1. : 1., (i & 1) == 0 ? -1. : 1.); c += texture(u_image, v_uv + o * u_texel).rgb * .1875; } color = vec4(c, 1.); }`;
export const finishFragment = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_image, u_bloom, u_soft; uniform float u_time, u_grain, u_tilt, u_flash, u_near, u_rain; uniform vec2 u_focus; out vec4 color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  // Focus falls off towards the near and far edges, which is what makes a street look like a model.
  float blur = u_tilt * smoothstep(u_focus.y * .72, u_focus.y * 1.6, abs(v_uv.y - u_focus.x));
  vec3 c = mix(texture(u_image, v_uv).rgb, texture(u_soft, v_uv).rgb, blur) + texture(u_bloom, v_uv).rgb * .62;
  c *= mix(1.55, .82, u_near) + u_flash;
  // Rain takes the warmth out of the air and leaves the streets shining.
  c = mix(c, vec3(dot(c, vec3(.3, .55, .15))) * vec3(.86, 1., 1.16), u_rain * .38);
  c = (c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14);
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  c += (hash(gl_FragCoord.xy + fract(u_time) * 91.) - .5) * .022 * u_grain;
  color = vec4(c, 1.);
}`;
