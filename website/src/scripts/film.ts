/*
 * The home page film: one cloud of dots that takes a new shape for each section as the page
 * scrolls. The page scrolls natively and nothing is pinned; the film only follows it.
 *
 * The film position S runs from 0 to 6:
 *   0 dunes, 1 tables, 2 linked tables, 3 Dev to QC, 4 waiting at the gate,
 *   5 the tool count, 6 one picture per tool, lined up with the tool links.
 * Approving the plan slips one more shape (the finished lattice) in after the gate, so the
 * shader has eight shapes, 0 to 7, and uS is S with that extra step added.
 */
import * as THREE from "three";
import { PICTURE_COLS, PICTURE_ROWS, drawPicture, mountPictures } from "./toolPictures";

type Vec3 = [number, number, number];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const rand = Math.random;
const isNarrow = () => innerWidth <= 760;
const rgb = (hex: number) => new THREE.Vector3((hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

const INK = 0x17181a;
const TABLES = ["Account", "Contact", "Case", "Order", "Product", "Activity"];
/** Where each table's sheet floats. */
const SHEETS: Vec3[] = [[-3.1, 2.1, -1], [0.2, 2.5, -2.4], [3.3, 1.7, -0.4], [-2.6, -1.6, 0.6], [0.7, -1.3, -0.8], [3.7, -2, 0.9]];
/** The same tables as linked spheres: center and radius. */
const SPHERES = [[-3.2, 1.9, -0.5, 0.95], [0.3, 2.7, -1.4, 0.8], [1.1, -0.1, 1, 1.25], [-2.7, -2.1, 0.4, 0.72], [3.9, 1.4, -0.4, 0.7], [3.6, -2.2, 0.3, 0.85]];
const LINKS = [[0, 1], [0, 2], [1, 2], [0, 3], [3, 2], [2, 5], [4, 5], [2, 4]];
/** Page color at each whole step of S. */
const TONES = [INK, 0x1e1f22, 0x28292c, 0xd8d9da, 0xe4e5e5, 0xededed, 0xf6f6f5].map(rgb);

const vertexShader = (tools: number) => `
attribute vec3 p1, p2, p3, p4, p5, p6, p7;
attribute vec4 seed;
attribute float table, tool, lum;
uniform float uS, uT, uSize, uWide, uInset, uDot, uToolsY, uDepth, uTall, uActive[${tools}];
uniform vec2 uMouse;
uniform vec3 uBack, uFront;
varying vec3 vColor;
varying float vAlpha;

// How far this dot is from shape k to shape k + 1. Dots leave at different moments.
float stage(float k) {
  float t = clamp((uS - k) * 1.7 - seed.x * .7, 0., 1.);
  return t * t * (3. - 2. * t);
}

void main() {
  // Dunes
  vec3 p = position;
  float layer = clamp((p.z + 9.) / 12.6, 0., 1.), x = p.x;
  p.y = (sin(x * .33 + layer * 9. + uT * .17) * 1.05 + sin(x * .8 - uT * .23 + layer * 21.) * .4 + sin(x * 2.1 + uT * .3 + layer * 5.) * .1) * (1.15 - layer * .45)
    + mix(2.2, -3.6, layer) + uWide * mix(-2.6, 1.5, smoothstep(-8., 10., x)) - position.y * 3.2;

  // Some dots travel from Dev to QC
  vec3 q3 = p3;
  if (seed.z > .5) {
    float u = fract(seed.w + uT * .085);
    q3 = vec3(mix(-2.3, 2.3, u), sin(u * 3.1416) * (seed.y - .35) * 2.4 + (seed.x - .5) * 1.7, (seed.y - .5) * 2. + sin(u * 3.1416) * 1.2);
  }
  vec3 q4 = p4;
  q4.x -= abs(sin(uT * 1.6 + seed.w * 6.28)) * .22 * (1. - seed.x);
  q4.y += sin(uT * .8 + seed.y * 6.28) * .1;
  vec3 q5 = p5;
  q5.z += sin(q5.x * .8 + uT * .8) * .28 + cos(q5.y + uT * .6) * .2;
  vec3 q6 = p6;
  q6.z += sin(q6.x * 1.1 + uT * .9) * .16;
  vec3 q7 = p7;
  q7.y += uToolsY;
  float chosen = uActive[int(max(tool, 0.) + .5)];

  float a = stage(0.), b = stage(1.), c = stage(2.), d = stage(3.), e = stage(4.), f = stage(5.), g = stage(6.);
  p = mix(p, p1, a); p = mix(p, p2, b); p = mix(p, q3, c); p = mix(p, q4, d);
  p = mix(p, q5, e); p = mix(p, q6, f); p = mix(p, q7, g);
  float moving = a * (1. - a) + b * (1. - b) + c * (1. - c) + d * (1. - d) + e * (1. - e) + f * (1. - f) + g * (1. - g);
  p += vec3(sin(seed.w * 40.), cos(seed.y * 40.), sin(seed.x * 30.)) * moving * 2.4;

  // Dots step aside for the pointer
  vec4 world = modelMatrix * vec4(p, 1.);
  vec2 away = world.xy - uMouse;
  float dist = length(away);
  world.xy += normalize(away + .0001) * mix(.5, .1, g) * exp(-dist * dist * 1.4);
  vec4 view = viewMatrix * world;
  gl_Position = projectionMatrix * view;
  vec2 ndc = gl_Position.xy / gl_Position.w;
  ndc.y = 1. - (1. - ndc.y) * uTall;

  // Tone per shape, mixed the same way as the positions
  int k = int(table + .5);
  float tone = k == 0 ? .78 : k == 1 ? .5 : k == 2 ? 1. : k == 3 ? .66 : k == 4 ? .42 : .58;
  float found = smoothstep(.75, 1., uS) * (1. - smoothstep(1.05, 1.4, uS));
  float match = (k == 2 && seed.y < .075) ? 1. : 0.;
  float fog = smoothstep(18., 13.2, -view.z - uDepth);
  float t0 = mix(.2, 1., layer * layer) * mix(1., .3, position.y);
  // Keep the dunes dark behind the hero text: beside it on wide screens, above it on phones
  t0 *= mix(smoothstep(-.3, -.02, ndc.y), 1., uWide);
  t0 *= 1. - uWide * (1. - smoothstep(-.18, .3, ndc.x - uInset)) * smoothstep(-.6, -.34, ndc.y) * .93;
  float t3 = mix(.28, 1., seed.y * fog);
  float t = mix(t0, mix(tone * .62, 1., match), a);
  t = mix(t, tone * mix(.3, 1., fog), b);
  t = mix(t, t3, c);
  t = mix(t, t3, e);
  t = mix(t, mix(.18, 1., smoothstep(16.4, 14.4, -view.z - uDepth)), f);
  t = mix(t, mix(.17, 1., lum * mix(.18, 1., chosen)), g);
  vColor = mix(uBack, uFront, t);
  vAlpha = tool < -.5 ? 1. - g : 1.;

  float dune = mix(.03, .05, layer) + .02 * seed.w;
  float size = uSize * mix(mix(dune, .045 + .035 * seed.y, a), mix(.05, .105, match), found) / -view.z;
  gl_PointSize = max(1., mix(size, uDot * mix(.34, .96, lum * mix(.25, 1., chosen)), g));
}`;

const fragmentShader = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float a = smoothstep(.5, .38, length(gl_PointCoord - .5)) * vAlpha;
  if (a < .02) discard;
  gl_FragColor = vec4(vColor, a);
}`;

/** The dots that spell the number of tools, sampled from the page font. */
function numberDots(label: string): [number, number][] {
  const canvas = document.createElement("canvas");
  canvas.width = 150;
  canvas.height = 110;
  const x = canvas.getContext("2d", { willReadFrequently: true })!;
  x.font = '800 128px "Geologica Variable", sans-serif';
  x.textAlign = "center";
  x.fillText(label, 75, 100);
  const data = x.getImageData(0, 0, 150, 110).data;
  const dots: [number, number][] = [];
  for (let b = 0; b < 110; b += 2) {
    for (let a = 0; a < 150; a += 2) if (data[(b * 150 + a) * 4 + 3] > 120) dots.push([a, b]);
  }
  return dots;
}

function createRenderer(canvas: HTMLCanvasElement) {
  try {
    return new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  } catch {
    return null;
  }
}

export async function startFilm() {
  const root = document.documentElement;
  const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const canvas = find<HTMLCanvasElement>("#film-canvas");
  const toolsSection = find("#tools");
  const header = find(".site-header");
  const approve = find<HTMLButtonElement>("#approve");
  const scenes = [...document.querySelectorAll<HTMLElement>(".scene")];
  const sceneText = scenes.map((scene) => scene.firstElementChild as HTMLElement);
  const tiles = [...document.querySelectorAll<HTMLElement>("[data-tool]")];
  const boxes = tiles.map((tile) => tile.firstElementChild as HTMLElement);
  const ids = tiles.map((tile) => tile.dataset.tool!);
  const toolCount = tiles.length;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let approved = 0;
  approve.addEventListener("click", () => {
    approved = 1;
    approve.disabled = true;
    approve.textContent = "Approved. Every step ran.";
  });

  await Promise.race([
    document.fonts.load('800 100px "Geologica Variable"', "0123456789C#</>"),
    new Promise((resolve) => setTimeout(resolve, 2500))
  ]).catch(() => {});

  const renderer = createRenderer(canvas);
  if (!renderer) {
    // No WebGL: the page reads the same without the film, and the tools keep their pictures.
    void mountPictures(
      boxes.map((box, i) => {
        const picture = document.createElement("canvas");
        picture.dataset.toolPicture = ids[i];
        picture.style.cssText = "display:block;width:100%;height:100%";
        box.append(picture);
        return picture;
      })
    );
    return;
  }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  let pixelRatio = Math.min(devicePixelRatio, 1.5);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
  const group = new THREE.Group();
  scene.add(group);

  /* ---- shapes ---- */
  const count = isNarrow() ? 9000 : 21000;
  const shapes = Array.from({ length: 8 }, () => new Float32Array(count * 3));
  const seed = new Float32Array(count * 4);
  const table = new Float32Array(count);
  const tool = new Float32Array(count);
  const lum = new Float32Array(count);
  const put = (shape: number, i: number, x: number, y: number, z: number) => shapes[shape].set([x, y, z], i * 3);

  const perTable = Math.floor(count / 6);
  const sheetCols = Math.round(Math.sqrt(perTable * 1.3));
  const sheetRows = Math.ceil(perTable / sheetCols);
  const aspect = PICTURE_COLS / PICTURE_ROWS;
  const rows = Math.floor(Math.sqrt(count / toolCount / aspect));
  const cols = Math.floor(rows * aspect);
  const latticeCols = Math.round(Math.sqrt(count * 1.75));
  const latticeRows = Math.ceil(count / latticeCols);
  const digits = numberDots(String(toolCount));
  const cube = () => (Math.floor(rand() * 13) / 12 - 0.5) * 2.5;

  for (let i = 0; i < count; i++) {
    const t = i % 6;
    const j = Math.floor(i / 6);
    seed.set([rand(), rand(), rand() < 0.2 ? 1 : 0, rand()], i * 4);
    table[i] = t;

    const z = -9 + (i % 7) * 2.05;
    put(0, i, (rand() - 0.5) * (27 - z * 1.3) - (isNarrow() ? 0 : 3), Math.pow(rand(), 3.2), z + (rand() - 0.5) * 0.5);

    const [sx, sy, sz] = SHEETS[t];
    const u = (j % sheetCols) / sheetCols - 0.5;
    const v = 0.5 - Math.floor(j / sheetCols) / sheetRows;
    put(1, i, sx + u * 2.75, sy + v * 2.35, sz + u * 0.9);

    if (rand() < 0.17) {
      const [from, to] = LINKS[i % LINKS.length];
      const p = SPHERES[from];
      const q = SPHERES[to];
      const length = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      const s = (p[3] / length) * 0.9 + rand() * (1 - ((p[3] + q[3]) / length) * 0.9);
      const arc = Math.sin(s * Math.PI);
      const jitter = () => (rand() - 0.5) * 0.05;
      put(2, i, p[0] + (q[0] - p[0]) * s + jitter(), p[1] + (q[1] - p[1]) * s + arc * 0.35 + jitter(), p[2] + (q[2] - p[2]) * s + arc * 0.7);
    } else {
      const [cx, cy, cz, radius] = SPHERES[t];
      const y = 1 - 2 * rand();
      const angle = rand() * Math.PI * 2;
      const ring = Math.sqrt(1 - y * y);
      const r = radius * (0.93 + rand() * 0.07);
      put(2, i, cx + Math.cos(angle) * ring * r, cy + y * r, cz + Math.sin(angle) * ring * r);
    }

    put(3, i, (rand() < 0.5 ? -3.5 : 3.5) + cube(), cube(), cube());

    const back = Math.pow(rand(), 1.8) * 4.9;
    put(4, i, 1.72 - back, (rand() - 0.5) * (5.4 - back * 0.28), (rand() - 0.5) * 3.2);

    put(5, i, ((i % latticeCols) / latticeCols - 0.5) * 9.4 + 0.75, (Math.floor(i / latticeCols) / latticeRows - 0.5) * 6, 0);

    const [dx, dy] = digits[i % digits.length];
    put(6, i, (dx - 75) * 0.066 + 0.3, (52 - dy) * 0.066, -(Math.floor(i / digits.length) % 8) * 0.17 + 0.5);

    // Dot m of tool n is dot m * toolCount + n. The few left over fade out.
    tool[i] = Math.floor(i / toolCount) < cols * rows ? i % toolCount : -1;
  }

  const geometry = new THREE.BufferGeometry();
  const attribute = (name: string, data: Float32Array, size: number) => {
    const buffer = new THREE.BufferAttribute(data, size);
    geometry.setAttribute(name, buffer);
    return buffer;
  };
  attribute("position", shapes[0], 3);
  for (let k = 1; k < 7; k++) attribute(`p${k}`, shapes[k], 3);
  const tilePositions = attribute("p7", shapes[7], 3);
  const lumAttribute = attribute("lum", lum, 1);
  lumAttribute.setUsage(THREE.DynamicDrawUsage);
  attribute("seed", seed, 4);
  attribute("table", table, 1);
  attribute("tool", tool, 1);

  const uniforms = {
    uS: { value: 0 },
    uT: { value: 3 },
    uSize: { value: 1 },
    uWide: { value: 1 },
    uInset: { value: 0 },
    uDot: { value: 4 },
    uToolsY: { value: 0 },
    uDepth: { value: 0 },
    uTall: { value: 1 },
    uMouse: { value: new THREE.Vector2(99, 99) },
    uBack: { value: rgb(INK) },
    uFront: { value: rgb(0xffffff) },
    uActive: { value: new Float32Array(toolCount).fill(1) }
  };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, vertexShader: vertexShader(toolCount), fragmentShader })
  );
  points.frustumCulled = false;
  group.add(points);

  const gateMaterial = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0 });
  const gate = new THREE.Mesh(new THREE.PlaneGeometry(0.035, 6.2), gateMaterial);
  gate.position.set(2.24, 0, 0.4);
  group.add(gate);

  /* ---- labels that follow the shapes ---- */
  const label = (text: string, at: Vec3, step: number, big = false) => {
    const element = document.createElement("div");
    element.className = big ? "film-label is-big" : "film-label";
    element.setAttribute("aria-hidden", "true");
    element.textContent = text;
    canvas.after(element);
    return { element, at: new THREE.Vector3(...at), step, opacity: 0 };
  };
  const labels = [
    ...TABLES.map((name, i) => label(name, [SHEETS[i][0] - 1.35, SHEETS[i][1] + 1.5, SHEETS[i][2] - 0.4], 1)),
    ...TABLES.map((name, i) => label(name, [SPHERES[i][0] - 0.35, SPHERES[i][1] - SPHERES[i][3] - 0.28, SPHERES[i][2]], 2)),
    label("Dev", [-3.9, 2.1, 0], 3, true),
    label("QC", [3.15, 2.1, 0], 3, true)
  ];

  /* ---- layout ---- */
  let width = innerWidth;
  let height = innerHeight;
  let canvasHeight = height;
  let halfHeight = 5; // of the view, in scene units
  let sceneTops: number[] = [];
  let toolsTop = 0;

  const placeTiles = () => {
    const origin = toolsSection.getBoundingClientRect().top;
    const unit = (2 * halfHeight) / height;
    let cell = 4;
    boxes.forEach((box, n) => {
      const rect = box.getBoundingClientRect();
      cell = rect.width / cols;
      for (let m = 0; m < cols * rows; m++) {
        const x = rect.left + ((m % cols) + 0.5) * cell;
        const y = rect.top - origin + ((Math.floor(m / cols) + 0.5) * rect.height) / rows;
        put(7, m * toolCount + n, (x - width / 2) * unit - group.position.x, (height / 2 - y) * unit - group.position.y, 0);
      }
    });
    for (let i = cols * rows * toolCount; i < count; i++) put(7, i, (rand() - 0.5) * 8, (rand() - 0.5) * 6, -2);
    tilePositions.needsUpdate = true;
    uniforms.uDot.value = cell * pixelRatio;
  };

  const resize = () => {
    const w = root.clientWidth;
    // Phone browsers change the height a little as their bars slide away; ignore that.
    if (w !== width || Math.abs(innerHeight - height) > 120) height = innerHeight;
    width = w;
    // As tall as the tools section, so the last pictures are drawn when it scrolls past the screen.
    canvasHeight = Math.max(height, Math.ceil(toolsSection.offsetHeight));
    canvas.style.height = `${canvasHeight}px`;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, canvasHeight, false);

    const narrow = isNarrow();
    camera.aspect = width / height;
    camera.position.z = narrow ? 24 : Math.max(15, 25 / camera.aspect);
    camera.setViewOffset(width, height, 0, 0, width, canvasHeight);
    halfHeight = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;
    // On wide screens the text column starts further in, so the shapes move over with it.
    const gutter = Math.min(64, Math.max(20, width * 0.04));
    const inset = Math.max(0, sceneText[0].firstElementChild!.getBoundingClientRect().left - gutter);
    const shift = Math.min(0.5, ((inset * 2 * halfHeight) / height) * 0.35);
    group.position.set(narrow ? -0.3 : 3.4 + shift, narrow ? 3.6 : 0, 0);
    uniforms.uInset.value = (inset * 2) / width;
    uniforms.uTall.value = canvasHeight / height;
    uniforms.uWide.value = narrow ? 0 : 1;
    uniforms.uDepth.value = camera.position.z - 15;
    uniforms.uSize.value = height * pixelRatio * 1.25 * (narrow ? 1.3 : 1);

    sceneTops = scenes.map((element) => element.getBoundingClientRect().top + scrollY);
    toolsTop = toolsSection.getBoundingClientRect().top + scrollY;
    placeTiles();
  };
  resize();
  new ResizeObserver(resize).observe(toolsSection);
  addEventListener("resize", resize);

  /* ---- pointer ---- */
  let mouseX = 0;
  let mouseY = 0;
  let hovered = -1;
  addEventListener("pointermove", (event) => {
    mouseX = (event.clientX / width) * 2 - 1;
    mouseY = 1 - (event.clientY / height) * 2;
    uniforms.uMouse.value.set(mouseX * halfHeight * camera.aspect, mouseY * halfHeight);
  });
  tiles.forEach((tile, i) => {
    for (const type of ["pointerenter", "focus"]) tile.addEventListener(type, () => (hovered = i));
    for (const type of ["pointerleave", "blur"]) tile.addEventListener(type, () => (hovered = -1));
  });

  /* ---- tool pictures, drawn small and read back as dot sizes ---- */
  const context = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c.getContext("2d", { willReadFrequently: true })!;
  };
  const drawn = context(PICTURE_COLS, PICTURE_ROWS * toolCount);
  const sampled = context(cols, rows * toolCount);
  const drawPictures = (t: number) => {
    drawn.clearRect(0, 0, PICTURE_COLS, PICTURE_ROWS * toolCount);
    ids.forEach((id, n) => {
      drawn.save();
      drawn.translate(0, n * PICTURE_ROWS);
      drawPicture(drawn, id, t + n * 1.7);
      drawn.restore();
    });
    sampled.clearRect(0, 0, cols, rows * toolCount);
    sampled.drawImage(drawn.canvas, 0, 0, cols, rows * toolCount);
    const data = sampled.getImageData(0, 0, cols, rows * toolCount).data;
    for (let n = 0; n < toolCount; n++) {
      for (let m = 0; m < cols * rows; m++) lum[m * toolCount + n] = data[(n * rows * cols + m) * 4 + 3] / 255;
    }
    lumAttribute.needsUpdate = true;
  };
  drawPictures(2);

  /* ---- loop ---- */
  /** Film position for a scroll position. Moves from the first pixel, fastest between sections. */
  const target = (y: number) => {
    let s = 0;
    for (let i = 1; i <= scenes.length; i++) {
      const top = i < scenes.length ? sceneTops[i] : toolsTop;
      const p = clamp01((y + height - top) / (height * 0.94));
      s += p * 0.45 + p * p * (3 - 2 * p) * 0.55;
    }
    return s;
  };

  const lightFront = rgb(0x0c0d0e);
  const darkFront = rgb(0xffffff);
  const back = TONES[0].clone();
  const clearColor = new THREE.Color();
  const scratch = new THREE.Vector3();
  const textOpacity = scenes.map(() => 1);
  let S = 0;
  let approval = 0;
  let light = false;
  let headerHidden = false;
  let lastFrame = 0;
  let lastPictures = 0;
  let slowness = 0; // share of recent frames that were slow

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const elapsed = now - lastFrame;
    const dt = Math.min(0.05, elapsed / 1000);
    const follow = (rate: number) => 1 - Math.exp(-dt * rate);
    lastFrame = now;
    const y = scrollY;

    const hideHeader = y > toolsTop + 30;
    if (hideHeader !== headerHidden) {
      headerHidden = hideHeader;
      header.classList.toggle("is-hidden", hideHeader);
    }
    if (y > toolsTop + canvasHeight) return;

    if (elapsed < 120) {
      slowness += ((elapsed > 21 ? 1 : 0) - slowness) * 0.03;
      if (slowness > 0.6 && pixelRatio > 1) {
        pixelRatio = Math.max(1, pixelRatio - 0.25);
        slowness = 0;
        resize();
      }
    }

    S += (target(y) - S) * (calm ? 1 : follow(11));
    approval += (approved - approval) * follow(2.6);
    uniforms.uS.value = S <= 4 ? S + (S > 3.9 ? approval : 0) : S <= 5 ? 4 + approval + (2 - approval) * (S - 4) : S + 1;
    if (!calm) uniforms.uT.value += dt;

    // Colors. The step from dark to light is quick, so text never sits on a middle grey.
    const step = Math.min(TONES.length - 2, Math.floor(S));
    const between = S - step;
    scratch.lerpVectors(TONES[step], TONES[step + 1], step === 2 ? clamp01((between - 0.44) / 0.12) : between);
    back.lerp(scratch, follow(12));
    uniforms.uBack.value.copy(back);
    renderer.setClearColor(clearColor.setRGB(back.x, back.y, back.z));
    const nowLight = S > 2.5;
    uniforms.uFront.value.lerp(nowLight ? lightFront : darkFront, follow(12));
    if (nowLight !== light) {
      light = nowLight;
      root.classList.toggle("is-light", light);
    }

    // Styles are written only when they change; writing them every frame made scrolling stutter.
    for (let n = 0; n < scenes.length; n++) {
      const opacity = Math.round(clamp01(1.35 - (y - sceneTops[n]) / (height * 0.4)) * 50) / 50;
      if (opacity !== textOpacity[n]) {
        textOpacity[n] = opacity;
        sceneText[n].style.opacity = String(opacity);
      }
    }

    gateMaterial.opacity = Math.max(0, 1 - Math.abs(S - 4) * 3) * (1 - approval);
    gate.scale.y = 1 - approval * 0.9;
    const tilt = calm || S > 5.2 ? 0 : 1;
    group.rotation.y += (mouseX * 0.09 * tilt - group.rotation.y) * 0.07;
    group.rotation.x += (-mouseY * 0.05 * tilt - group.rotation.x) * 0.07;
    uniforms.uToolsY.value = (-Math.max(0, toolsTop - y) * 2 * halfHeight) / height;

    if (S > 5) {
      const active = uniforms.uActive.value;
      for (let n = 0; n < toolCount; n++) active[n] += ((hovered < 0 || n === hovered ? 1 : 0.55) - active[n]) * follow(9);
      if (!calm && now - lastPictures > (slowness > 0.3 ? 80 : 40)) {
        lastPictures = now;
        drawPictures(now / 1000);
      }
    }

    group.updateMatrixWorld();
    for (const item of labels) {
      const opacity = Math.round(Math.max(0, 1 - Math.abs(S - item.step) * 4) * 50) / 50;
      if (opacity !== item.opacity) {
        item.opacity = opacity;
        item.element.style.opacity = String(opacity);
      }
      if (opacity) {
        scratch.copy(item.at).applyMatrix4(group.matrixWorld).project(camera);
        item.element.style.transform = `translate(${((scratch.x + 1) / 2) * width}px, ${((1 - scratch.y) / 2) * canvasHeight - 22}px)`;
      }
    }
    renderer.render(scene, camera);
  };
  requestAnimationFrame(frame);
}
