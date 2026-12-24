import { TAU } from "./math";

/** Illustration colors, the same in every theme. App chrome uses the theme tokens instead. */
export const C = {
  bg: "#17181a",
  surface: "#1e1f22",
  raised: "#28292c",
  line: "#303236",
  lineS: "#4a4d52",
  strong: "#f6f6f5",
  fg: "#c4c5c6",
  muted: "#a0a2a6",
  accent: "#0078d4",
  sky: "#4daafc",
  danger: "#f0846f",
  dangerD: "#a9493a",
  warn: "#e0b13a",
  ok: "#5cbf7a",
  alt: "#e39a5f",
  altD: "#94592c",
  cream: "#f3f4ec",
};
export type Ctx = CanvasRenderingContext2D;
type Point = [x: number, y: number];
export const MONO = '"IBM Plex Mono","Cascadia Mono",Consolas,monospace';
export const SANS = '"IBM Plex Sans","Segoe UI",system-ui,sans-serif';

export function rr(
  g: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | number[],
  fill?: string | null,
  stroke?: string | null,
  lw = 1.5,
) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.stroke();
  }
}
export function line(g: Ctx, pts: Point[], color: string, w: number) {
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.strokeStyle = color;
  g.lineWidth = w;
  g.lineCap = g.lineJoin = "round";
  g.stroke();
}
export function dot(g: Ctx, x: number, y: number, r: number, c: string) {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = c;
  g.fill();
}

export interface DinoPose {
  phase?: number;
  duck?: boolean;
  /** 1 going up, -1 coming down, 0 on the ground. */
  air?: number;
  dash?: boolean;
  dead?: boolean;
  slide?: boolean;
  /** Squash (positive) or stretch (negative). */
  sq?: number;
  carry?: number;
  sway?: number;
  t?: number;
  idle?: boolean;
  asleep?: boolean;
  dangle?: boolean;
  wide?: boolean;
  look?: { x: number; y: number } | null;
  hat?: boolean;
}

const STRIDE = 13;
/**
 * Where a foot is in the walk cycle, from its hip, for a dino that faces right. It swings forward in the
 * air and goes back along the ground; the other way round it looks like it walks backwards.
 */
export const footAt = (angle: number) => ({ x: -Math.cos(angle) * STRIDE, lift: Math.max(0, Math.sin(angle)) * 10 });
/** Phase per pixel walked at which a foot on the ground stays where it is. */
export const PHASE_PER_PIXEL = Math.PI / (2 * STRIDE);

/** The courier: a deadpan blue dino with a pack frame. The origin is between its feet. */
export function drawDino(g: Ctx, p: DinoPose) {
  const {
    phase = 0,
    duck = false,
    air = 0,
    dash = false,
    dead = false,
    slide = false,
    sq = 0,
    carry = 0,
    sway = 0,
    t = 0,
    idle = false,
    asleep = false,
    dangle = false,
    wide = false,
    look = null,
    hat = false,
  } = p;
  const B = "#2b8fe0",
    D = "#1766a6",
    L = "#c4e2fb";
  g.save();
  g.scale(1 + sq * 0.22, 1 - sq * 0.26);
  if (dead) {
    g.translate(0, -23);
    g.rotate(1.35);
    g.translate(0, 26);
  } // face first
  const bob = idle ? Math.sin(t * 3) * 0.8 : air || slide ? 0 : Math.abs(Math.sin(phase)) * -2.4;
  const leg = (hx: number, hy: number, ph: number, col: string) => {
    let fx: number, fy: number;
    if (dead) {
      fx = hx + 8;
      fy = hy + 13;
    } else if (dangle) {
      fx = hx + Math.sin(t * 15 + ph) * 6;
      fy = hy + 13;
    } else if (asleep) {
      fx = hx + 3;
      fy = -2;
    } else if (slide) {
      fx = hx - 16;
      fy = -3;
    } else if (air) {
      fx = hx + (air > 0 ? -7 : 5) * (ph > 1 ? 1 : -0.4);
      fy = hy + (air > 0 ? 13 : 11);
    } else if (idle) {
      fx = hx;
      fy = -2;
    } else {
      const foot = footAt(phase + ph);
      fx = hx + foot.x;
      fy = -2 - foot.lift;
    }
    const kx = (hx + fx) / 2 + 4,
      ky = (hy + fy) / 2 - 1;
    line(
      g,
      [
        [hx, hy],
        [kx, ky],
        [fx, fy],
      ],
      col,
      6.5,
    );
    line(
      g,
      [
        [fx, fy],
        [fx + 6, fy + 0.5],
      ],
      col,
      5,
    );
  };
  const low = duck || slide,
    by = low ? -15 + bob * 0.4 : -26 + bob;
  leg(4, by + 9, Math.PI, D);
  // tail
  g.beginPath();
  const tw = Math.sin(phase * 0.5 + t * 2) * 3 - (air > 0 ? 7 : air < 0 ? -7 : 0);
  g.moveTo(-6, by - 9);
  g.quadraticCurveTo(-24, by - 4, -40, by - 8 - tw);
  g.quadraticCurveTo(-24, by + 9, -4, by + 11);
  g.closePath();
  g.fillStyle = B;
  g.fill();
  // body
  g.beginPath();
  g.ellipse(0, by, low ? 20 : 16, low ? 10.5 : 14, low ? 0 : -0.3, 0, TAU);
  g.fillStyle = B;
  g.fill();
  g.beginPath();
  g.ellipse(low ? 5 : 5, by + 4, low ? 13 : 9, low ? 5.5 : 9, low ? 0 : -0.3, 0, TAU);
  g.fillStyle = L;
  g.fill();
  leg(-4, by + 10, 0, B);
  // neck and head
  const hx = low ? 17 : 8,
    hy = low ? by - 5 : by - 24;
  line(
    g,
    [
      [low ? 10 : 6, by - 4],
      [hx + 5, hy + 4],
    ],
    B,
    low ? 12 : 13,
  );
  for (let i = 0; i < 3; i++) {
    // crest
    const cx = low ? 6 - i * 7 : hx - 1 - i * 3.4,
      cy = low ? hy - 4 - (i ? 0 : 2) : hy - 5 + i * 8;
    g.beginPath();
    g.moveTo(cx + 4, cy - 1);
    g.lineTo(cx - 5, cy - 4 + i);
    g.lineTo(cx + 1, cy + 6);
    g.closePath();
    g.fillStyle = C.cream;
    g.fill();
  }
  rr(g, hx - 1, hy - 8, 27, 15, [8, 7, 6, 6], B);
  line(
    g,
    [
      [hx + 13, hy + 3.4],
      [hx + 24, hy + (dead ? 5 : 2.6)],
    ],
    D,
    1.6,
  );
  dot(g, hx + 22.5, hy - 3.6, 1.1, D);
  // eye: unimpressed at all times
  const ex = hx + 10,
    ey = hy - 3;
  dot(g, ex, ey, 4.4, "#fff");
  if (dead) {
    g.beginPath();
    g.arc(ex, ey, 2.6, t * 7, t * 7 + 4.2);
    g.strokeStyle = C.accent;
    g.lineWidth = 1.7;
    g.stroke();
  } // it is still loading
  else if (asleep) {
    dot(g, ex, ey, 4.9, D);
    line(
      g,
      [
        [ex - 3, ey + 1.5],
        [ex, ey + 2.6],
        [ex + 3, ey + 1.5],
      ],
      "#0b3c63",
      1.5,
    );
  } else {
    dot(g, ex + (look ? look.x : 1.4), ey + (look ? look.y : 0.7), wide ? 1.5 : 2, "#17181a");
    if (!wide) {
      g.beginPath();
      g.arc(ex, ey, 4.9, Math.PI * (dash ? 0.92 : 1.02), Math.PI * (dash ? 2.08 : 1.98));
      g.closePath();
      g.fillStyle = D;
      g.fill();
    }
  }
  if (hat) {
    g.beginPath();
    g.arc(hx + 9, hy - 7, 10, Math.PI, 0);
    g.closePath();
    g.fillStyle = C.warn;
    g.fill();
    rr(g, hx - 3, hy - 8.5, 27, 3.4, 1.7, "#f0c95e");
  }
  if (!low)
    line(
      g,
      [
        [9, by - 3],
        [15, by + 1 + (air ? -5 : 0)],
        [18, by - 1 + (air ? -6 : 0)],
      ],
      D,
      3.6,
    );
  // pack frame and the open transaction
  line(
    g,
    low
      ? [
          [-6, by - 9],
          [4, by + 6],
        ]
      : [
          [-6, by - 11],
          [7, by + 3],
        ],
    C.cream,
    2.4,
  );
  const n = dead ? 0 : Math.min(carry, low ? 3 : 6);
  for (let i = 0; i < n; i++) {
    const cy = by - (low ? 13 : 15) - i * (low ? 7 : 9),
      cx = -11 - (low ? 2 : 0) + sway * (i + 1) * 0.55;
    rr(g, cx - 9, cy - (low ? 6 : 8), 18, low ? 6 : 8, 2, i % 2 ? "#dfeefb" : C.sky, "#0e3a5e", 1);
    g.fillStyle = "#0e3a5e";
    g.fillRect(cx - 5, cy - (low ? 4 : 5), 10, 1.4);
  }
  g.restore();
}
