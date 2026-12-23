// A flat Canvas 2D map for browsers without WebGL2. Same geometry, same camera, no lighting.
import { ROAD_WIDTH } from "../engine/city.js";
import { project } from "./camera.js";
import { inset } from "./geometry.js";
import { STYLE } from "./ribbon.js";

const INK = { [STYLE.mine]: "#b9ecff", [STYLE.cut]: "#6f757c", [STYLE.fresh]: "#e3ff2e", [STYLE.rival]: "#ff4a26", [STYLE.quiet]: "#b9ecff" };

export function createSketch(canvas) {
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  let night;
  let blocks = [];
  return {
    resize(width, height) { canvas.width = width; canvas.height = height; },
    setCity(next) {
      night = next;
      blocks = night.city.faces.map((face) => ({ kind: face.kind, points: inset(face.points, face.sides.map((side) => (side < 0 ? 0 : ROAD_WIDTH[side] / 2))) })).filter((block) => block.points);
    },
    draw({ matrix, tapeLines, riders, lamps }) {
      const { width, height } = canvas;
      const trace = (points, close) => {
        context.beginPath();
        points.forEach((point, index) => {
          const spot = project(matrix, point.x, point.y, 0);
          context[index ? "lineTo" : "moveTo"](((spot.x + 1) / 2) * width, ((1 - spot.y) / 2) * height);
        });
        if (close) context.closePath();
      };
      context.fillStyle = "#3a2a1e";
      context.fillRect(0, 0, width, height);
      for (const { kind, points } of blocks) {
        context.fillStyle = kind === "river" ? "#101c26" : kind === "park" ? "#142012" : lamps > 0.5 ? "#1c1614" : "#141110";
        trace(points, true);
        context.fill();
      }
      context.lineCap = context.lineJoin = "round";
      for (const { points, style, width: wide } of tapeLines) {
        context.strokeStyle = INK[style];
        context.lineWidth = (wide * 2 * width) / 1300;
        trace(points, false);
        context.stroke();
      }
      for (const [name, color] of [["rival", "#ff4a26"], ["mine", "#e3ff2e"]]) {
        const rider = riders[name];
        if (!rider) continue;
        const spot = project(matrix, rider.x, rider.y, 0);
        context.fillStyle = color;
        context.beginPath();
        context.arc(((spot.x + 1) / 2) * width, ((1 - spot.y) / 2) * height, width / 180 + 3, 0, Math.PI * 2);
        context.fill();
      }
    },
  };
}
