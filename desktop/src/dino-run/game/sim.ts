import { clamp, lerp } from "../math";

/* ============================================================
   The simulated migration and the runner. No DOM in here, so tests and
   bots can play it. A run is plain data: structuredClone is a save state.
   Units: logical pixels and seconds. Heights are measured up from the ground.
   ============================================================ */
export const VW = 960,
  VH = 400,
  GY = 312; // view size, ground line
export const DX = 170; // where the dino runs
export const SPAWN = 1010; // where new things enter

const PH = {
  g: 2622,
  v0: 787, // full jump: 118 px high, 0.57 s in the air
  fall: 1.25, // gravity is heavier on the way down
  cut: 2.6,
  minHold: 0.05, // let go early for a short hop
  slam: 3.4, // duck in the air to drop
  coyote: 0.08,
  buffer: 0.13,
  dash: 0.26,
  dashK: 2.1,
  dashGrace: 0.09,
  mudK: 0.74,
  mudJump: 0.94,
  slideK: 1.12,
  burstK: 1.3,
};

// Hitboxes are deliberately smaller than the drawing. [left, right, bottom, top] from the dino's centre.
type Box = [left: number, right: number, bottom: number, top: number];
const STAND: Box = [-10, 17, 3, 45],
  DUCK: Box = [-14, 25, 1, 22];

export type ObstacleKind = "c1" | "c2" | "c3" | "c4" | "layer1" | "layer2" | "layerW" | "flow" | "gateLo" | "gateHi" | "plugin";
interface KindShape {
  w: number;
  b: number;
  h: number;
  rel?: number;
  logic?: boolean;
  top?: boolean;
}
export interface Obstacle {
  id: number;
  k: ObstacleKind;
  x: number;
  w: number;
  b: number;
  h: number;
  /** How fast it moves against the ground; 1 = nailed down. */
  rel: number;
  /** Custom logic: Bypass goes through it. */
  logic: boolean;
  /** Safe to stand on. */
  top: boolean;
  batches?: number[];
  text?: string;
  pair?: number;
  dead?: boolean;
  open?: boolean;
  age?: number;
}
export interface Crate {
  id: number;
  x: number;
  y: number;
  rel: number;
  batch: number;
  n: number;
  half?: boolean;
  got?: boolean;
}
interface QueuedCrate {
  batch: number;
  n: number;
  half?: boolean;
}
export interface Pad {
  id: number;
  x: number;
  w: number;
  done?: boolean;
  hit?: boolean;
  seen?: boolean;
}
interface Mud {
  x0: number;
  x1: number;
  open: boolean;
}
interface Mark {
  x: number;
  on: boolean;
  done?: boolean;
}
type QueuedEvent = { k: "cactus"; batches: number[]; text: string } | { k: "gates" | "plugin"; batches: number[] } | { k: "burst" };
interface LevelItem {
  k: ObstacleKind | "row" | "pad" | "finish" | "on" | "off";
  gap: number;
  b?: number;
  form?: "line" | "hop";
  free?: boolean;
  batches?: number[];
  text?: string;
  pair?: number;
}
/** What just happened, for the page to turn into sound and particles. */
export type Fx =
  | { k: "denied" | "finishAhead" | "retry" | "charged" | "dig" | "finish" }
  | { k: "dash"; y: number }
  | { k: "jump"; mud: boolean }
  | { k: "land"; v: number; y: number }
  | { k: "crate"; x: number; y: number; n: number }
  | { k: "commit"; n: number; m: number; pts: number }
  | { k: "open"; n: number }
  | { k: "burst"; on: boolean }
  | { k: "smash"; o: Obstacle; burst: boolean }
  | { k: "crash"; by: ObstacleKind; batches?: number[]; mud: boolean; lost: number; y: number };
export type Action = "jump" | "duck" | "dash";
interface Runner {
  y: number;
  vy: number;
  ground: boolean;
  on: number;
  duck: boolean;
  down: boolean;
  hold: boolean;
  holdT: number;
  slam: boolean;
  coy: number;
  buf: number;
  dash: number;
  grace: number;
  mud: boolean;
  slide: number;
}
export interface Run {
  seed: number;
  heat: number;
  mode: "run" | "crash" | "finish";
  t: number;
  ta: number;
  scroll: number;
  v: number;
  k: number;
  stop: number;
  progress: number;
  d: Runner;
  obs: Obstacle[];
  crates: Crate[];
  pads: Pad[];
  muds: Mud[];
  fin: { x: number } | null;
  freeAt: number;
  lastPad: number;
  seq: LevelItem[];
  next: LevelItem | null;
  sinceEv: number;
  evQ: QueuedEvent[];
  crQ: QueuedCrate[];
  throttled: boolean;
  done: boolean;
  marks: Mark[];
  burst: boolean;
  carry: number;
  carryRec: number;
  bank: number;
  charge: number;
  st: {
    crashes: number;
    crates: number;
    records: number;
    commits: number;
    biggest: number;
    bypass: number;
    lost: number;
    longest: number;
    dug: number;
    deaths: number[];
  };
  fx: Fx[];
  id: number;
}
interface Seeded {
  seed: number;
}

// rel: how fast it moves against the ground (1 = nailed down). logic: Bypass goes through it.
const KIND: Record<ObstacleKind, KindShape> = {
  c1: { w: 14, b: 0, h: 28 },
  c2: { w: 16, b: 0, h: 44 },
  c3: { w: 48, b: 0, h: 32 },
  c4: { w: 80, b: 0, h: 32 },
  layer1: { w: 30, b: 0, h: 17 },
  layer2: { w: 34, b: 0, h: 30 },
  layerW: { w: 78, b: 0, h: 17 },
  flow: { w: 38, b: 31, h: 30, rel: 1.12, logic: true },
  gateLo: { w: 12, b: 0, h: 34, logic: true },
  gateHi: { w: 12, b: 31, h: 900, logic: true },
  plugin: { w: 108, b: 0, h: 50, rel: 0.8, logic: true, top: true },
};

function rnd(o: Seeded): number {
  // mulberry32 on a plain object, so runs can be cloned and replayed
  let t = (o.seed = (o.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(o: Seeded, a: readonly T[]): T => a[Math.floor(rnd(o) * a.length)];
const range = (o: Seeded, a: number, b: number) => a + (b - a) * rnd(o);

/* ---------- the job ---------- */
type Fault = [code: string, title: string, message: string];
const FAULTS: Fault[] = [
  ["0x80040237", "Duplicate record", "A record with matching key values already exists."],
  ["0x80040217", "Lookup not found", "account With Id = 7c1e… Does Not Exist"],
  ["0x80040220", "Privilege denied", "Principal user is missing prvCreateContact privilege."],
  ["0x80044331", "Text too long", "A validation error occurred. The length of 'address1_line1' exceeded 250."],
  ["0x80040216", "Unexpected error", "An unexpected error occurred."],
];
// Levels, easiest first. script forces outcomes on given batches, so each level shows its character early.
type Outcome = "ok" | "fail" | "dead" | "plug";
export interface Preset {
  id: string;
  heat: number;
  name: string;
  blurb: string;
  table: string;
  total: number;
  size: number;
  ms: number;
  p: { fail: number; dead: number; plug: number };
  throttle: { every: [number, number]; len: [number, number] } | null;
  script: Record<number, Outcome | "429" | "burst">;
}
export type JobEvent =
  | { type: "batch"; batch: number; n: number; sec: number; retried: boolean }
  | { type: "fail"; batch: number; n: number; fault: Fault }
  | { type: "pluginFail"; batch: number; n: number }
  | { type: "deadlock" | "plugin" | "burst" | "throttleEnd"; batch: number }
  | { type: "throttle"; batch: number; sec: number }
  | { type: "done" };
export const PRESETS: Preset[] = [
  {
    id: "smooth",
    heat: 0.5,
    name: "Smooth",
    blurb: "Clean data, quiet org",
    table: "account",
    total: 8400,
    size: 100,
    ms: 1.12,
    p: { fail: 0.04, dead: 0, plug: 0 },
    throttle: null,
    script: { 4: "fail", 9: "burst", 20: "plug", 27: "burst", 40: "dead", 46: "burst", 60: "plug", 66: "burst" },
  },
  {
    id: "throttled",
    heat: 0.8,
    name: "Throttled",
    blurb: "Everyone else is migrating too",
    table: "contact",
    total: 6400,
    size: 100,
    ms: 1.05,
    p: { fail: 0.06, dead: 0.02, plug: 0.01 },
    throttle: { every: [8, 13], len: [6, 10] },
    script: { 5: "429", 11: "fail", 22: "burst", 30: "dead", 48: "burst" },
  },
  {
    id: "disaster",
    heat: 1.2,
    name: "Disaster",
    blurb: "Somebody skipped the test run",
    table: "opportunity",
    total: 7600,
    size: 100,
    ms: 0.95,
    p: { fail: 0.24, dead: 0.11, plug: 0.08 },
    throttle: { every: [17, 24], len: [5, 7] },
    script: { 2: "fail", 5: "dead", 9: "plug", 12: "fail", 33: "burst", 58: "burst" },
  },
  {
    id: "overnight",
    heat: 1.35,
    name: "Overnight",
    blurb: "Five minutes. It will outlive you",
    table: "activitypointer",
    total: 26000,
    size: 100,
    ms: 1.1,
    p: { fail: 0.14, dead: 0.06, plug: 0.05 },
    throttle: { every: [26, 40], len: [6, 9] },
    script: { 7: "fail", 15: "dead", 21: "plug", 45: "burst", 100: "burst", 150: "burst", 200: "burst", 240: "burst" },
  },
];

export class Job {
  status: "running" | "completed" = "running";
  readonly total: number;
  private readonly batches: number;
  batch = 0;
  processed = 0;
  ok = 0;
  failed = 0;
  failedBatches = 0;
  deadlocks = 0;
  timeouts = 0;
  throttles = 0;
  throttledFor = 0;
  elapsed = 0;
  throttled = false;
  retryAfter = 0;
  private readonly p: Preset;
  private readonly rng: Seeded;
  private readonly emit: (event: JobEvent) => void;
  private fast = 0;
  private dur = 0;
  private left = 0;
  private outcome: Outcome = "ok";
  private next429: number;

  constructor(preset: Preset, seed: number, emit: (event: JobEvent) => void) {
    this.p = preset;
    this.rng = { seed };
    this.emit = emit;
    this.total = preset.total;
    this.batches = Math.ceil(preset.total / preset.size);
    this.next429 = preset.throttle ? Math.round(range(this.rng, ...preset.throttle.every)) : Infinity;
    this.begin();
  }
  private begin() {
    if (this.processed >= this.total) {
      this.status = "completed";
      this.emit({ type: "done" });
      return;
    }
    this.batch++;
    const r = rnd(this.rng),
      p = this.p.p,
      forced = this.p.script[this.batch];
    this.outcome =
      forced && forced !== "429" && forced !== "burst"
        ? forced
        : r < p.fail
          ? "fail"
          : r < p.fail + p.dead
            ? "dead"
            : r < p.fail + p.dead + p.plug
              ? "plug"
              : "ok";
    this.dur = this.p.ms * range(this.rng, 0.75, 1.3);
    if (this.fast > 0) {
      this.fast--;
      this.dur *= 0.4;
      if (!forced) this.outcome = "ok";
    }
    if (forced === "burst") {
      this.outcome = "ok";
      this.fast = 9;
      this.emit({ type: "burst", batch: this.batch });
    }
    this.left = this.dur;
    const { throttle } = this.p;
    if (throttle && (forced === "429" || (this.batch >= this.next429 && this.batch < this.batches - 2))) {
      const len = range(this.rng, ...throttle.len);
      this.next429 = this.batch + Math.round(range(this.rng, ...throttle.every));
      this.throttled = true;
      this.retryAfter = len;
      this.throttles++;
      this.emit({ type: "throttle", batch: this.batch, sec: Math.ceil(len) });
    } else this.startBatch();
  }
  private startBatch() {
    if (this.outcome === "dead") {
      this.deadlocks++;
      this.left += 0.9;
      this.emit({ type: "deadlock", batch: this.batch });
    }
    if (this.outcome === "plug") {
      this.timeouts++;
      this.left += 2.2;
      this.emit({ type: "plugin", batch: this.batch });
    }
  }
  step(dt: number) {
    if (this.status !== "running") return;
    this.elapsed += dt;
    if (this.throttled) {
      this.retryAfter -= dt;
      this.throttledFor += dt;
      if (this.retryAfter > 0) return;
      this.throttled = false;
      this.retryAfter = 0;
      this.emit({ type: "throttleEnd", batch: this.batch });
      this.startBatch();
      return;
    }
    this.left -= dt;
    if (this.left > 0) return;
    const n = Math.min(this.p.size, this.total - this.processed),
      bad = this.outcome === "fail" || this.outcome === "plug";
    this.processed += n;
    if (bad) {
      this.failed += n;
      this.failedBatches++;
    } else this.ok += n;
    if (this.outcome === "fail") this.emit({ type: "fail", batch: this.batch, n, fault: pick(this.rng, FAULTS) });
    else if (bad) this.emit({ type: "pluginFail", batch: this.batch, n });
    else this.emit({ type: "batch", batch: this.batch, n, sec: this.dur, retried: this.outcome === "dead" });
    this.begin();
  }
  get progress() {
    return this.processed / this.total;
  }
}

/* ---------- the run ---------- */
export function newRun(seed: number, heat = 1): Run {
  return {
    seed,
    heat,
    mode: "run",
    t: 0,
    ta: 0,
    scroll: 0,
    v: 0,
    k: 1,
    stop: 0,
    progress: 0,
    d: {
      y: 0,
      vy: 0,
      ground: true,
      on: 0,
      duck: false,
      down: false,
      hold: false,
      holdT: 0,
      slam: false,
      coy: 0,
      buf: 0,
      dash: 0,
      grace: 0,
      mud: false,
      slide: 0,
    },
    obs: [],
    crates: [],
    pads: [],
    muds: [],
    fin: null,
    freeAt: 0,
    lastPad: 0,
    seq: [],
    next: null,
    sinceEv: 0,
    evQ: [],
    crQ: [],
    throttled: false,
    done: false,
    marks: [],
    burst: false,
    carry: 0,
    carryRec: 0,
    bank: 0,
    charge: 3,
    st: { crashes: 0, crates: 0, records: 0, commits: 0, biggest: 0, bypass: 0, lost: 0, longest: 0, dug: 0, deaths: [] },
    fx: [],
    id: 1,
  };
}
const CHARGE_COST = 3,
  CHARGE_MAX = 6;
export const multOf = (n: number) => Math.min(6, 1 + Math.floor(n / 5));
export const worth = (n: number) => n * 10 * multOf(n);
const speedAt = (ta: number, heat: number) => 345 + (120 + 165 * heat) * (1 - Math.exp(-ta / 42));
const hardness = (S: Run) => clamp(S.heat * 0.8 * (1 - Math.exp(-S.ta / 34)) + 0.25 * S.progress, 0, 1);

// What the job does to the level.
export function jobEvent(S: Run, e: JobEvent) {
  if (e.type === "batch") {
    S.crQ.push({ batch: e.batch, n: e.n, half: false });
    if (S.crQ.length > 8) {
      const [oldest] = S.crQ.splice(0, 1);
      S.crQ[0].n += oldest.n;
    }
  } else if (e.type === "fail") S.evQ.push({ k: "cactus", batches: [e.batch], text: e.fault[1] });
  else if (e.type === "deadlock") S.evQ.push({ k: "gates", batches: [e.batch] });
  else if (e.type === "plugin") S.evQ.push({ k: "plugin", batches: [e.batch] });
  else if (e.type === "throttle") {
    S.throttled = true;
    if (S.mode === "run") openMud(S);
  } else if (e.type === "throttleEnd") {
    S.throttled = false;
    closeMud(S);
  } else if (e.type === "burst") S.evQ.push({ k: "burst" });
  else if (e.type === "done") S.done = true;
  // Too many failures to be fair: fold the oldest cacti into one bigger one.
  while (S.evQ.length > 3) {
    const c = S.evQ.flatMap(q => (q.k === "cactus" ? [q] : []));
    if (c.length < 2) {
      S.evQ.splice(
        Math.max(
          0,
          S.evQ.findIndex(q => q.k !== "burst"),
        ),
        1,
      );
      continue;
    }
    c[1].batches = c[0].batches.concat(c[1].batches);
    S.evQ.splice(S.evQ.indexOf(c[0]), 1);
  }
}
function openMud(S: Run) {
  if (!S.muds.some(m => m.open)) S.muds.push({ x0: SPAWN, x1: 1e6, open: true });
}
function closeMud(S: Run) {
  for (const m of S.muds)
    if (m.open) {
      m.open = false;
      m.x1 = Math.max(SPAWN, m.x0 + 420);
    }
}

export function press(S: Run, what: Action) {
  const d = S.d;
  if (what === "jump") {
    d.buf = PH.buffer;
    d.hold = true;
  }
  if (what === "duck") {
    d.down = true;
    if (!d.ground) {
      d.slam = true;
      d.vy = Math.min(d.vy, -240);
      d.dash = 0;
    }
  }
  if (what === "dash" && S.mode === "run") {
    if (d.dash > 0) return;
    if (S.charge < CHARGE_COST) {
      S.fx.push({ k: "denied" });
      return;
    }
    S.charge -= CHARGE_COST;
    d.dash = PH.dash;
    d.grace = PH.dash + PH.dashGrace;
    d.slam = false;
    d.vy = 0;
    S.fx.push({ k: "dash", y: d.y });
  }
}
export function release(S: Run, what: Action) {
  if (what === "jump") S.d.hold = false;
  if (what === "duck") S.d.down = false;
}

const boxOf = (d: Runner, inf = 0, side = inf): Box => {
  const b = d.duck ? DUCK : STAND;
  return [DX + b[0] - side, DX + b[1] + side, d.y + b[2] - inf, d.y + b[3] + inf];
};
const hits = (b: Box, o: Obstacle) => b[0] < o.x + o.w && b[1] > o.x && b[2] < o.b + o.h && b[3] > o.b;

function commit(S: Run) {
  if (!S.carry) return;
  const pts = worth(S.carry);
  S.bank += pts;
  S.st.commits++;
  S.st.biggest = Math.max(S.st.biggest, S.carry);
  S.st.records += S.carryRec;
  S.fx.push({ k: "commit", n: S.carry, m: multOf(S.carry), pts });
  S.carry = 0;
  S.carryRec = 0;
}
function crash(S: Run, o: Obstacle) {
  S.mode = "crash";
  S.st.crashes++;
  S.st.lost += S.carry;
  S.st.longest = Math.max(S.st.longest, S.ta);
  S.st.deaths.push(S.progress);
  S.fx.push({ k: "crash", by: o.k, batches: o.batches, mud: S.d.mud, lost: S.carry, y: S.d.y });
  S.carry = 0;
  S.carryRec = 0;
}
// The next attempt starts at once. The job kept going, so the level continues from wherever the job is now.
export function retry(S: Run) {
  const keep = S.ta * 0.35,
    f = newRun(S.seed, S.heat);
  const fresh: Partial<Run> = {
    mode: "run",
    ta: keep,
    k: 1,
    stop: 0,
    d: f.d,
    obs: [],
    crates: [],
    pads: [],
    muds: [],
    fin: null,
    seq: [],
    next: null,
    marks: [],
    burst: false,
    sinceEv: 0,
    freeAt: S.scroll,
    lastPad: S.scroll,
    carry: 0,
    carryRec: 0,
    charge: Math.max(S.charge, CHARGE_COST),
  };
  Object.assign(S, fresh);
  S.evQ = S.evQ.slice(-2);
  if (S.throttled) openMud(S);
  S.fx.push({ k: "retry" });
}

/* ---------- level building ---------- */
function choose(S: Run): LevelItem {
  const D = hardness(S),
    g = () => lerp(1.12, 0.76, D) * (1 + rnd(S) * lerp(0.75, 0.4, D));
  if (S.done) {
    S.seq = [];
    S.evQ = [];
    return { k: "finish", gap: 1 };
  }
  const planned = S.seq.shift();
  if (planned) return planned;
  if (S.scroll - S.lastPad > S.v * lerp(7.5, 10, D)) {
    S.lastPad = S.scroll;
    return { k: "pad", gap: 0.62 };
  }
  const e = S.sinceEv >= 1 || S.evQ.length > 2 ? S.evQ.shift() : undefined;
  if (e) {
    S.sinceEv = 0;
    if (e.k === "burst") {
      // UpdateMultiple: between the two markers everything orange breaks on contact, so pile it on
      for (let i = 0; i < 13; i++) {
        const q = rnd(S);
        S.seq.push(
          q < 0.56
            ? { k: "flow", gap: 0.17, b: pick(S, [4, 31, 62, 92]) }
            : q < 0.7
              ? { k: "gateLo", gap: 0.2 }
              : q < 0.8
                ? { k: "plugin", gap: 0.25 }
                : { k: "row", gap: 0.1, form: "hop", free: true },
        );
      }
      S.seq.push({ k: "off", gap: 0.5 });
      S.lastPad = S.scroll - S.v * 9;
      return { k: "on", gap: 0.7 };
    }
    if (e.k === "cactus") {
      const n = e.batches.length,
        r = rnd(S),
        slow = S.throttled || S.v < 430;
      return {
        batches: e.batches,
        text: e.text,
        k: n > 2 && !slow ? "c4" : n > 1 ? "c3" : r < 0.4 ? "c1" : r < 0.8 || S.throttled ? "c2" : "c3",
        gap: g(),
      };
    }
    if (e.k === "gates") {
      const flip = rnd(S) < 0.35;
      S.seq.push({ k: flip ? "gateLo" : "gateHi", gap: flip ? 0.52 : 0.66, batches: e.batches, pair: 1 });
      return { k: flip ? "gateHi" : "gateLo", gap: g(), batches: e.batches, pair: 1 };
    }
    return { k: "plugin", batches: e.batches, gap: g() };
  }
  S.sinceEv++;
  if (S.crQ.length && rnd(S) < 0.34) return { k: "row", gap: 0.4, form: rnd(S) < 0.5 ? "line" : "hop" };
  const r = rnd(S);
  if (D > 0.3 && r < 0.16) {
    S.seq.push({ k: "flow", gap: 0.7 });
    return { k: "layer1", gap: g() };
  }
  if (D > 0.4 && r < 0.32) {
    S.seq.push({ k: "layer1", gap: 0.56 });
    return { k: "flow", gap: g() };
  }
  if (D > 0.55 && r < 0.45) {
    S.seq.push({ k: "layer1", gap: 0.62 }, { k: "layer1", gap: 0.62 });
    return { k: "layer1", gap: g() };
  }
  const q = rnd(S);
  return { k: q < 0.4 ? "flow" : q < 0.62 ? "layer1" : q < 0.84 ? "layer2" : "layerW", gap: g() };
}
function takeCrate(S: Run): QueuedCrate | undefined {
  const c = S.crQ[0];
  if (!c) return undefined;
  if (S.crQ.length === 1 && !c.half && c.n > 1) {
    const n = Math.ceil(c.n / 2);
    c.n -= n;
    c.half = true;
    return { batch: c.batch, n };
  }
  return S.crQ.shift();
}
function addCrate(S: Run, x: number, y: number, rel = 1, free = false) {
  const c = takeCrate(S) || (free ? { batch: 0, n: 0 } : null);
  if (c) S.crates.push({ id: S.id++, x, y, rel, ...c });
}

function spawn(S: Run) {
  for (let guard = 0; guard < 6; guard++) {
    if (S.fin) return;
    const it = S.next || (S.next = choose(S));
    const kind = it.k in KIND ? KIND[it.k as ObstacleKind] : undefined,
      rel = kind?.rel ?? 1,
      w = kind ? kind.w : it.k === "row" ? 70 : it.k === "pad" ? 64 : 40;
    if (S.scroll + (SPAWN - DX - 25) / rel < S.freeAt + it.gap * S.v) return;
    S.next = null;
    S.freeAt = S.scroll + (SPAWN + w - DX + 14) / rel;
    if (it.k === "finish") {
      S.fin = { x: SPAWN };
      S.fx.push({ k: "finishAhead" });
      return;
    }
    if (it.k === "on" || it.k === "off") {
      S.marks.push({ x: SPAWN, on: it.k === "on" });
      S.freeAt = S.scroll + SPAWN - DX + (it.k === "on" ? 0 : 0.35 * S.v);
      continue;
    }
    if (it.k === "pad") {
      S.pads.push({ x: SPAWN, w: 64, id: S.id++ });
      S.freeAt -= 0.12 * S.v;
      continue;
    }
    const sp = clamp(S.v / 400, 0.8, 1.5);
    if (it.k === "row") {
      if (it.form === "line") for (let i = 0; i < 3; i++) addCrate(S, SPAWN + 6 + i * 32, 18);
      else [54, 92, 54].forEach((y, i) => addCrate(S, SPAWN + 35 + (i - 1) * 58 * sp, y, 1, it.free));
      S.freeAt -= 0.2 * S.v;
      continue;
    }
    if (!kind) continue;
    const o: Obstacle = {
      id: S.id++,
      k: it.k as ObstacleKind,
      x: SPAWN,
      w: kind.w,
      b: it.b ?? kind.b,
      h: kind.h,
      rel,
      logic: !!kind.logic,
      top: !!kind.top,
      batches: it.batches,
      text: it.text,
      pair: it.pair,
    };
    S.obs.push(o);
    const cx = SPAWN + kind.w / 2;
    if (it.batches === undefined && it.k !== "flow" && kind.logic) continue; // part of a burst
    if (it.b !== undefined) continue;
    if (it.k === "plugin") {
      for (let i = -1; i < 2; i++) addCrate(S, cx + i * 34, 70, rel);
    } else if (it.k === "flow" || it.k === "gateHi") addCrate(S, cx, 14, rel);
    else if (rnd(S) < 0.75) {
      const n = rnd(S) < 0.45 ? 3 : 1;
      if (n === 3) [66, 104, 66].forEach((y, i) => addCrate(S, cx + (i - 1) * 62 * sp, y));
      else addCrate(S, cx, kind.h + 52);
    }
  }
}

/* ---------- one physics step ---------- */
// inflate/side fatten the dino; only the test bot uses them, to prove there is room to spare.
export function step(S: Run, dt: number, inflate = 0, side = inflate) {
  const d = S.d;
  if (S.stop > 0) {
    S.stop -= dt;
    return;
  }
  S.t += dt;
  if (S.mode === "crash") {
    S.k = Math.max(0, S.k - dt * 5);
    scrollBy(S, S.v * S.k * dt);
    d.vy -= PH.g * 0.7 * dt;
    d.y = Math.max(0, d.y + d.vy * dt);
    return;
  }
  if (S.mode === "run") S.ta += dt;
  S.v = speedAt(S.ta, S.heat);
  const onEarth = d.ground && !d.on;
  d.mud = onEarth && S.muds.some(m => m.x0 < DX && m.x1 > DX);
  const sliding = d.mud && d.duck && d.dash <= 0;
  const k = d.dash > 0 ? PH.dashK : S.burst ? PH.burstK : d.mud ? (sliding ? PH.slideK : PH.mudK) : 1;
  S.k += (k - S.k) * (1 - Math.exp(-dt * (d.dash > 0 ? 40 : 13)));
  scrollBy(S, S.v * S.k * dt);

  // timers
  d.buf -= dt;
  d.coy -= dt;
  d.dash -= dt;
  d.grace -= dt;
  d.holdT += dt;

  // sliding through mud digs batches out of it
  if (sliding && S.mode === "run") {
    d.slide += dt;
    if (d.slide > 0.7) {
      d.slide = 0;
      S.st.dug++;
      gain(S, 1);
      S.fx.push({ k: "dig" });
    }
  } else d.slide = Math.max(0, d.slide - dt);

  // what is under the feet
  if (d.on) {
    const p = S.obs.find(o => o.id === d.on),
      b = boxOf(d);
    if (!p || p.x + p.w < b[0] || p.x > b[1]) {
      d.on = 0;
      d.ground = false;
      d.vy = 0;
      d.coy = PH.coyote;
    }
  }
  // jump: buffered before landing, forgiven just after an edge
  if (d.buf > 0 && (d.ground || d.coy > 0) && S.mode === "run") {
    d.vy = PH.v0 * (d.mud ? PH.mudJump : 1);
    d.ground = false;
    d.on = 0;
    d.coy = 0;
    d.buf = 0;
    d.holdT = 0;
    d.dash = 0;
    d.slam = false;
    S.fx.push({ k: "jump", mud: d.mud });
  }
  if (!d.ground) {
    if (d.dash > 0) d.vy = 0;
    else {
      let a = -PH.g;
      if (d.slam) a *= PH.slam;
      else if (d.vy <= 0) a *= PH.fall;
      else if (!d.hold && d.holdT > PH.minHold) a *= PH.cut;
      d.y += d.vy * dt + 0.5 * a * dt * dt;
      d.vy += a * dt;
      if (d.y <= 0) land(S, 0, 0);
    }
  }
  // duck, and stay ducked while something is still overhead
  let duck = d.ground && d.down;
  if (d.ground && !duck && d.duck) {
    const b: Box = [DX + DUCK[0], DX + DUCK[1], d.y + STAND[2], d.y + STAND[3]];
    duck = S.obs.some(o => !o.dead && !o.open && o.b > 0 && hits(b, o));
  }
  d.duck = duck;

  if (S.mode !== "run") return;
  const box = boxOf(d, inflate, side);
  for (const o of S.obs) {
    if (o.dead || o.open || !hits(box, o)) continue;
    if (o.logic && (d.dash > 0 || d.grace > 0 || S.burst)) {
      smash(S, o);
      continue;
    }
    if (o.top && d.y >= o.h - 17) {
      if (d.vy <= 0 && !(d.ground && d.on === o.id)) land(S, o.h, o.id);
      else if (d.vy > 0) d.y = Math.max(d.y, o.h - 2);
      continue;
    }
    crash(S, o);
    return;
  }
  const own = boxOf(d);
  for (const c of S.crates)
    if (!c.got && own[0] - 9 < c.x + 11 && own[1] + 9 > c.x - 11 && own[2] - 9 < c.y + 11 && own[3] + 9 > c.y - 11) {
      c.got = true;
      S.st.crates++;
      S.carryRec += c.n;
      gain(S, 1);
      S.fx.push({ k: "crate", x: c.x, y: c.y, n: c.n });
    }
  for (const p of S.pads)
    if (!p.done) {
      if (d.ground && !d.on && own[1] > p.x && own[0] < p.x + p.w) {
        p.done = true;
        p.hit = true;
        commit(S);
      } else if (p.x + p.w < own[0]) {
        p.done = true;
        if (S.carry) S.fx.push({ k: "open", n: S.carry });
      }
    }
  for (const m of S.marks)
    if (!m.done && m.x < DX) {
      m.done = true;
      if (S.burst !== m.on) {
        S.burst = m.on;
        S.fx.push({ k: "burst", on: m.on });
      }
    }
  if (S.fin && S.fin.x < DX) {
    S.mode = "finish";
    S.st.longest = Math.max(S.st.longest, S.ta);
    commit(S);
    S.fx.push({ k: "finish" });
    return;
  }
  spawn(S);
}
function gain(S: Run, n: number) {
  S.carry += n;
  const c = S.charge;
  S.charge = Math.min(CHARGE_MAX, S.charge + n);
  if (Math.floor(S.charge / 3) > Math.floor(c / 3)) S.fx.push({ k: "charged" });
}
function land(S: Run, y: number, on: number) {
  const d = S.d,
    v = d.vy;
  d.y = y;
  d.vy = 0;
  d.ground = true;
  d.on = on;
  d.slam = false;
  S.fx.push({ k: "land", v, y });
}
function smash(S: Run, o: Obstacle) {
  o.dead = true;
  S.st.bypass++;
  S.stop = S.burst ? 0.02 : 0.045;
  S.carry += S.burst ? 1 : 2;
  S.fx.push({ k: "smash", o: { ...o }, burst: S.burst });
  if (o.pair) for (const q of S.obs) if (q !== o && q.pair && q.batches?.[0] === o.batches?.[0]) q.open = true;
  if (o.pair) S.seq = S.seq.filter(q => !q.pair);
}
function scrollBy(S: Run, px: number) {
  S.scroll += px;
  for (const o of S.obs) o.x -= px * o.rel;
  for (const c of S.crates) c.x -= px * c.rel;
  for (const p of S.pads) p.x -= px;
  for (const m of S.muds) {
    m.x0 -= px;
    if (!m.open) m.x1 -= px;
  }
  for (const m of S.marks) m.x -= px;
  if (S.fin) S.fin.x -= px;
  S.obs = S.obs.filter(o => o.x + o.w > -80);
  S.crates = S.crates.filter(c => c.x > -40 && !c.got);
  S.pads = S.pads.filter(p => p.x + p.w > -40);
  S.muds = S.muds.filter(m => m.x1 > -40);
  S.marks = S.marks.filter(m => m.x > -40);
}
