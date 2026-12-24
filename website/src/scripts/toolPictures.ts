/*
 * One small animated picture per tool, drawn on a 45 x 26 grid. Nothing shows the drawing
 * itself: each cell's opacity becomes the size of a dot, on the home page (film.ts) and on
 * the tool pages (mountPictures). Keys are the tool ids of publicCatalog.ts. A tool without
 * a picture gets the plain wave at the end, so a new tool never needs one to ship.
 */
export const PICTURE_COLS = 45;
export const PICTURE_ROWS = 26;

type Ctx = CanvasRenderingContext2D;
type Pen = ReturnType<typeof pen>;
type Point = [number, number];

const FACE = '"Geologica Variable", sans-serif';
const fract = (v: number) => v - Math.floor(v);
const ease = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v * v * (3 - 2 * v));

const pen = (x: Ctx) => {
  const alpha = (v: number) => (x.globalAlpha = Math.max(0, Math.min(1, v)));
  const box = (a: number, b: number, w: number, h: number, v = 1) => {
    alpha(v);
    x.fillRect(a, b, w, h);
  };
  const dot = (a: number, b: number, r: number, v = 1) => {
    alpha(v);
    x.beginPath();
    x.arc(a, b, r, 0, 7);
    x.fill();
  };
  const line = (a: number, b: number, c: number, d: number, v = 0.5, w = 1) => {
    alpha(v);
    x.lineWidth = w;
    x.beginPath();
    x.moveTo(a, b);
    x.lineTo(c, d);
    x.stroke();
  };
  const shape = (v: number, points: Point[]) => {
    alpha(v);
    x.beginPath();
    points.forEach(([a, b]) => x.lineTo(a, b));
    x.fill();
  };
  const text = (s: string, font: string, a: number, b: number, v = 1) => {
    alpha(v);
    x.font = font;
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText(s, a, b);
  };
  /** A dot travelling from one point to another; u runs from 0 to 1. */
  const travel = (a: number, b: number, c: number, d: number, u: number, r = 1.7) =>
    dot(a + (c - a) * u, b + (d - b) * u, r);
  return { x, alpha, box, dot, line, shape, text, travel };
};

const pictures: Record<string, (p: Pen, t: number) => void> = {
  "attribute-explorer": ({ box }, t) => {
    box(4, 3, 37, 3);
    const active = Math.floor(t * 1.6) % 5;
    for (let r = 0; r < 5; r++) {
      for (const [a, w] of [[4, 12], [18, 9], [29, 12]]) box(a, 8 + r * 3.2, w, 2, r === active ? 1 : 0.3);
    }
  },
  "bulk-data-updater": ({ box }, t) => {
    const done = fract(t * 0.22) * 13.5;
    for (let r = 0; r < 8; r++) {
      box(4, 2 + r * 2.9, 14, 1.9, 0.35);
      box(21, 2 + r * 2.9, 20, 1.9, r < done ? 1 : 0.18);
    }
  },
  "bulk-workflow-execution": ({ box, shape }, t) => {
    for (let r = 0; r < 5; r++) {
      const y = 3 + r * 4.4;
      box(12, y, 29, 2.4, 0.2);
      box(12, y, 29 * ease(fract(t * (0.2 + r * 0.035) + r * 0.23) * 1.3), 2.4);
      shape(1, [[4, y - 0.5], [8.5, y + 1.3], [4, y + 3]]);
    }
  },
  "data-migration": ({ box, travel }, t) => {
    box(3, 4, 12, 18, 0.55);
    box(30, 4, 12, 18, 0.3);
    for (let i = 0; i < 6; i++) travel(12, 6 + i * 2.8, 33, 6 + i * 2.8, ease(fract(t * 0.35 + i / 6)), 1.5);
    const filled = fract(t * 0.35) * 18;
    box(30, 22 - filled, 12, filled, 0.75);
  },
  "early-bound-generator": ({ box, text }, t) => {
    text("C#", `800 21px ${FACE}`, 22, 14);
    box(38, 20, 4, 2, fract(t) < 0.5 ? 1 : 0.1);
  },
  "environment-variables-manager": ({ box, dot }, t) => {
    for (let r = 0; r < 3; r++) {
      const y = 5 + r * 8;
      const u = 22 + Math.sin(t * (0.7 + r * 0.25) + r * 2) * 13;
      box(4, y, 37, 1.4, 0.3);
      box(4, y, u - 4, 1.4, 0.8);
      dot(u, y + 0.7, 2.9);
    }
  },
  "fetchxml-builder": ({ box }, t) => {
    const typed = fract(t * 0.2) * 8 + 1;
    [[3, 16], [8, 24], [13, 20], [13, 26], [8, 18], [3, 12]].forEach(([a, w], r) => {
      box(a, 3 + r * 3.6, w, 2.2, 0.22);
      box(a, 3 + r * 3.6, w * ease(typed - r), 2.2);
    });
  },
  "fetchxml-tester": ({ x, box, text }, t) => {
    const font = `700 17px ${FACE}`;
    const u = fract(t * 0.3) * 50 - 3;
    text("</>", font, 22.5, 13, 0.55);
    box(u, 1, 1.6, 24);
    x.save();
    x.beginPath();
    x.rect(u - 14, 0, 14, 26);
    x.clip();
    text("</>", font, 22.5, 13);
    x.restore();
  },
  "many-to-many-migration": ({ line, dot, travel }, t) => {
    const ys = [4, 13, 22];
    for (const a of ys) for (const b of ys) line(9, a, 36, b, 0.28);
    const k = Math.floor(t * 0.9);
    travel(9, ys[k % 3], 36, ys[(k * 2 + 1) % 3], ease(fract(t * 0.9) * 1.2), 1.8);
    for (const y of ys) {
      dot(8, y, 3);
      dot(37, y, 3);
    }
  },
  "plugin-registration": ({ box, dot }, t) => {
    box(2, 12.4, 41, 1.2, 0.35);
    const u = fract(t * 0.28) * 46 - 2;
    [7, 17, 28, 38].forEach((a, i) =>
      box(a - 3, i === 1 ? 6 : 8.5, 6, i === 1 ? 14 : 9, Math.abs(u - a) < 4 || i === 1 ? 1 : 0.4)
    );
    dot(u, 13, 2);
  },
  "polymorphic-lookup-creator": ({ line, dot }, t) => {
    const active = Math.floor(t * 0.8) % 3;
    [4, 13, 22].forEach((y, i) => {
      line(10, 13, 35, y, i === active ? 1 : 0.28, i === active ? 1.6 : 1);
      dot(36, y, 3, i === active ? 1 : 0.4);
    });
    dot(9, 13, 4.2);
  },
  "solution-components-mover": ({ x, alpha, box }, t) => {
    const u = fract(t * 0.32) * 4;
    x.lineWidth = 1.2;
    alpha(0.45);
    x.strokeRect(3, 3, 15, 20);
    x.strokeRect(27, 3, 15, 20);
    for (let i = 0; i < 4; i++) {
      const v = ease(u - i + 0.2);
      box(6 + (i % 2) * 5 + 24 * v, 6 + Math.floor(i / 2) * 8 - Math.sin(v * 3.14) * 2, 4.4, 5);
    }
  },
  "solution-layers-explorer": ({ shape }, t) => {
    const lift = ease(0.5 + 0.6 * Math.sin(t * 0.9));
    for (let i = 2; i >= 0; i--) {
      const y = 9 + i * 5 - (i ? 0 : lift * 4);
      shape([1, 0.55, 0.3][i], [[22, y - 5], [40, y], [22, y + 5], [4, y]]);
    }
  },
  translator: ({ text }, t) => {
    const u = fract(t * 0.2) * 3;
    const letter = ["A", "ع", "é"][Math.floor(u)];
    const shown = Math.min(1, Math.sin(fract(u) * 3.14) * 2.4);
    text(letter, `700 23px "Geologica Variable", "Segoe UI", sans-serif`, 22, letter === "ع" ? 10 : 14, shown);
  },
  "workflow-activities-viewer": ({ line, dot }, t) => {
    const nodes: Point[] = [[22, 4], [10, 13], [34, 13], [4, 22], [16, 22], [28, 22], [40, 22]];
    const k = Math.floor(t * 0.6) % 4;
    const path = [0, k < 2 ? 1 : 2, 3 + k];
    for (const [a, b] of [[0, 1], [0, 2], [1, 3], [1, 4], [2, 5], [2, 6]]) {
      line(...nodes[a], ...nodes[b], path.includes(a) && path.includes(b) ? 1 : 0.25, 1.2);
    }
    nodes.forEach(([a, b], i) => dot(a, b, 2.8, path.includes(i) ? 1 : 0.35));
  }
};

const wave = ({ box }: Pen, t: number) => {
  for (let i = 0; i < 9; i++) {
    const h = 6 + 7 * (1 + Math.sin(t * 1.2 + i * 0.7));
    box(4 + i * 4.2, 23 - h, 2.6, h, 0.4 + 0.06 * i);
  }
};

/** Draws one tool's picture in white at time t (seconds), clipped to its grid. */
export function drawPicture(x: Ctx, id: string, t: number) {
  x.save();
  x.beginPath();
  x.rect(0, 0, PICTURE_COLS, PICTURE_ROWS);
  x.clip();
  x.fillStyle = x.strokeStyle = "#fff";
  (pictures[id] ?? wave)(pen(x), t);
  x.restore();
}

const FRAME_MS = 40;
const LEVELS = 14;

/** Draws the picture named by data-tool-picture into each canvas, in the canvas's text color. */
export async function mountPictures(canvases: HTMLCanvasElement[]) {
  if (!canvases.length) return;
  await document.fonts.load(`800 21px ${FACE}`, "C#</>").catch(() => {});

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const small = document.createElement("canvas");
  small.width = PICTURE_COLS;
  small.height = PICTURE_ROWS;
  const source = small.getContext("2d", { willReadFrequently: true })!;
  const visible = new Set<HTMLCanvasElement>();
  const sprites = new Map<string, HTMLCanvasElement>();

  // Dots are stamped from one strip per size and color; drawing arcs for every dot is far slower.
  const strip = (cell: number, color: string) => {
    const key = `${cell}|${color}`;
    let sheet = sprites.get(key);
    if (!sheet) {
      sheet = document.createElement("canvas");
      sheet.width = cell * LEVELS;
      sheet.height = cell;
      const s = sheet.getContext("2d")!;
      s.fillStyle = color;
      for (let i = 0; i < LEVELS; i++) {
        const v = i / (LEVELS - 1);
        s.globalAlpha = 0.2 + 0.8 * v;
        s.beginPath();
        s.arc(cell * (i + 0.5), cell / 2, (cell / 2) * (0.34 + 0.62 * v), 0, 7);
        s.fill();
      }
      sprites.set(key, sheet);
    }
    return sheet;
  };

  const draw = (canvas: HTMLCanvasElement, t: number) => {
    const cell = Math.max(2, Math.round((canvas.clientWidth * Math.min(devicePixelRatio, 2)) / PICTURE_COLS));
    const width = cell * PICTURE_COLS;
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = cell * PICTURE_ROWS;
    }
    source.clearRect(0, 0, PICTURE_COLS, PICTURE_ROWS);
    drawPicture(source, canvas.dataset.toolPicture ?? "", t + canvases.indexOf(canvas) * 1.7);
    const data = source.getImageData(0, 0, PICTURE_COLS, PICTURE_ROWS).data;
    const sheet = strip(cell, getComputedStyle(canvas).color);
    const out = canvas.getContext("2d")!;
    out.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < PICTURE_COLS * PICTURE_ROWS; i++) {
      const level = Math.round((data[i * 4 + 3] / 255) * (LEVELS - 1));
      out.drawImage(sheet, level * cell, 0, cell, cell, (i % PICTURE_COLS) * cell, Math.floor(i / PICTURE_COLS) * cell, cell, cell);
    }
  };

  let last = 0;
  let running = false;
  const loop = (now: number) => {
    running = visible.size > 0;
    if (!running) return;
    requestAnimationFrame(loop);
    if (now - last < FRAME_MS) return;
    last = now;
    visible.forEach((canvas) => draw(canvas, now / 1000));
  };

  if (still) {
    const all = () => canvases.forEach((canvas) => draw(canvas, 2));
    all();
    addEventListener("resize", all);
    new MutationObserver(all).observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target as HTMLCanvasElement);
        else visible.delete(target as HTMLCanvasElement);
      }
      if (visible.size && !running) {
        running = true;
        requestAnimationFrame(loop);
      }
    },
    { rootMargin: "80px" }
  );
  canvases.forEach((canvas) => observer.observe(canvas));
}
