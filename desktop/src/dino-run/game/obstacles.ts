import { C, dot, line, MONO, rr, type Ctx } from "../art";
import { clamp, TAU } from "../math";
import { isCalm } from "../motion";
import type { Obstacle, ObstacleKind } from "./sim";

export function drawCrate(g: Ctx, x: number, y: number, t: number) {
  const b = isCalm() ? 0 : Math.sin(t * 4 + x * 0.01) * 2;
  g.save();
  g.translate(x, y + b);
  dot(g, 0, 0, 16, "#4daafc1c");
  rr(g, -10, -9, 20, 18, 3, C.sky, "#cfe7fd", 1.2);
  g.fillStyle = "#0b3c63";
  for (let i = 0; i < 3; i++) g.fillRect(-6, -5 + i * 4.4, i === 2 ? 7 : 12, 1.9);
  g.restore();
}

type Draw = (g: Ctx, o: Obstacle, t: number) => void;

function stripes(g: Ctx, x: number, y: number, w: number, h: number, open?: boolean) {
  g.save();
  g.globalAlpha *= open ? 0.3 : 1;
  rr(g, x, y, w, h, 3, C.alt);
  g.beginPath();
  g.roundRect(x, y, w, h, 3);
  g.clip();
  g.strokeStyle = "#3a2110";
  g.lineWidth = 5;
  for (let i = -w; i < h + w; i += 14) {
    g.beginPath();
    g.moveTo(x - 3, y + i + w);
    g.lineTo(x + w + 3, y + i - 3);
    g.stroke();
  }
  g.restore();
}

const DRAW = {
  cactus(g, o) {
    // data faults: red, rooted, not negotiable
    const w = o.w,
      n = o.k === "c4" ? 4 : o.k === "c3" ? 3 : 1,
      h = o.h + 5;
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? w / 2 : 6 + (i * (w - 12)) / (n - 1),
        hh = n === 1 ? h : h * [1, 0.78, 0.95, 0.7][i],
        lw = n === 1 && o.k === "c2" ? 13 : 11;
      const arm = (s: number, ay: number, up: number) =>
        line(
          g,
          [
            [x, -ay],
            [x + s * 11, -ay],
            [x + s * 11, -ay - up],
          ],
          C.dangerD,
          6.5,
        );
      if (n === 1 || i !== 1) {
        arm(-1, hh * 0.38, hh * 0.22);
        if (n === 1) arm(1, hh * 0.5, hh * 0.24);
      }
      line(
        g,
        [
          [x, 2],
          [x, -hh + lw / 2],
        ],
        C.danger,
        lw,
      );
      for (let s = 0; s < hh / 9 - 1; s++)
        line(
          g,
          [
            [x - 2, -7 - s * 9],
            [x + 1.5, -9 - s * 9],
          ],
          "#ffd9d1",
          1.4,
        );
      line(
        g,
        [
          [x - 3, -hh - 1],
          [x, -hh + 2],
          [x + 3, -hh - 1],
        ],
        C.cream,
        2,
      );
    }
  },
  layer(g, o) {
    // ambient: managed solution layers somebody left lying around
    const n = o.h > 20 ? 3 : 2,
      s = (o.h + 2) / n;
    for (let i = 0; i < n; i++) {
      const y = -s * (i + 1),
        off = i % 2 ? 3 : -1;
      rr(g, -3 + off, y + 1, o.w + 5, s - 2, 3, ["#4a5667", "#5b6a7f", "#718199"][i], "#8c9bb1", 1);
      g.fillStyle = "#cdd6e244";
      g.fillRect(3 + off, y + s / 2 - 0.8, o.w * 0.45, 1.6);
    }
  },
  flow(g, o, t) {
    // a cloud flow
    const y = -(o.b + 15) + (isCalm() ? 0 : Math.sin(t * 5 + o.id) * 1.5),
      w = o.w;
    for (let i = 0; i < 2; i++) {
      rr(g, w + 12 + i * 20, y - 4, 11, 9, 2, null, C.altD, 1.6);
      line(
        g,
        [
          [w + 3 + i * 20, y],
          [w + 10 + i * 20, y],
        ],
        C.altD,
        1.6,
      );
    }
    g.fillStyle = C.alt;
    g.beginPath();
    g.arc(8, y + 3, 11, 0, TAU);
    g.arc(20, y - 6, 13, 0, TAU);
    g.arc(32, y + 2, 11, 0, TAU);
    g.roundRect(4, y + 2, 32, 12, 6);
    g.fill();
    line(
      g,
      [
        [7, y - 4],
        [15, y - 1],
      ],
      "#3a2110",
      2.4,
    );
    line(
      g,
      [
        [27, y - 4],
        [19, y - 1],
      ],
      "#3a2110",
      2.4,
    );
    dot(g, 12, y + 2, 2.2, "#3a2110");
    dot(g, 22, y + 2, 2.2, "#3a2110");
    line(
      g,
      [
        [13, y + 8.5],
        [21, y + 8.5],
      ],
      "#3a2110",
      2,
    );
  },
  gate(g, o) {
    const lo = o.k === "gateLo",
      x = -3,
      w = o.w + 6;
    if (lo) {
      rr(g, -8, -5, o.w + 16, 5, 2, "#5b6a7f");
      stripes(g, x, o.open ? -10 : -36, w, o.open ? 8 : 34, o.open);
    } else {
      rr(g, o.w + 5, -204, 5, 204, 2, "#4a4d52");
      rr(g, -12, -206, o.w + 24, 9, 3, "#5b6a7f");
      const top = -197,
        bot = o.open ? -165 : -30;
      stripes(g, x, top, w, bot - top, o.open);
    }
    if (!o.open) {
      const y = lo ? -20 : -46;
      rr(g, o.w / 2 - 6, y - 4, 12, 10, 2, C.cream);
      g.beginPath();
      g.arc(o.w / 2, y - 4, 4, Math.PI, 0);
      g.strokeStyle = C.cream;
      g.lineWidth = 2;
      g.stroke();
    }
  },
  plugin(g, o, t) {
    // synchronous, heavy, unhurried. The top is flat on purpose.
    const h = o.h,
      w = o.w,
      s = isCalm() ? 0 : t * 2.4;
    for (let i = 0; i < 4; i++)
      line(
        g,
        [
          [14 + i * 25, -12],
          [14 + i * 25 + Math.sin(s + i * 1.7) * 4, -3],
        ],
        C.altD,
        11,
      );
    rr(g, w - 12, -h * 0.72, 25, 22, 9, C.alt);
    dot(g, w + 4, -h * 0.72 + 8, 3, "#3a2110");
    line(
      g,
      [
        [w - 1, -h * 0.72 + 4.5],
        [w + 8, -h * 0.72 + 5.5],
      ],
      C.altD,
      3.4,
    );
    rr(g, 0, -h, w - 2, h - 8, [6, 6, 12, 12], "#b56f38");
    rr(g, 0, -h, w - 2, 9, [6, 6, 0, 0], C.alt);
    dot(g, 24, -h / 2 + 3, 13, C.cream);
    g.beginPath();
    g.moveTo(24, -h / 2 + 3);
    g.arc(24, -h / 2 + 3, 10, -Math.PI / 2, -Math.PI / 2 + TAU * clamp((o.age || 0) / 3.4, 0.05, 1));
    g.fillStyle = C.danger;
    g.fill();
    g.fillStyle = C.cream;
    g.font = "600 12px " + MONO;
    g.textAlign = "left";
    g.fillText("plug-in", 42, -h / 2 + 1);
    const sec = Math.min(120, (61 + (o.age || 0) * 17) | 0);
    g.fillText(((sec / 60) | 0) + ":" + String(sec % 60).padStart(2, "0"), 42, -h / 2 + 15);
  },
} satisfies Record<Family, Draw>;
/** What an obstacle is, whatever its size. */
export type Family = "cactus" | "layer" | "flow" | "gate" | "plugin";
export const familyOf = (k: ObstacleKind): Family =>
  k === "flow" || k === "plugin" ? k : k.startsWith("layer") ? "layer" : k.startsWith("gate") ? "gate" : "cactus";
export const drawObstacle: Draw = (g, o, t) => DRAW[familyOf(o.k)](g, o, t);
