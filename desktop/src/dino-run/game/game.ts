// Dino Run, the game. It has its own page and window and shares nothing with the app but the local best scores.
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import { C, drawDino, line, MONO, rr, SANS, type Ctx, type DinoPose } from "../art";
import { clamp, lerp, TAU } from "../math";
import { isCalm } from "../motion";
import { drawCrate, drawObstacle, familyOf, type Family } from "./obstacles";
import {
  DX,
  GY,
  Job,
  jobEvent,
  multOf,
  newRun,
  press,
  PRESETS,
  release,
  retry,
  step,
  VH,
  VW,
  worth,
  type Action,
  type JobEvent,
  type Obstacle,
  type Preset,
} from "./sim";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const cv = $("view") as HTMLCanvasElement,
  G = cv.getContext("2d") as Ctx,
  stage = $("stage");
let fit = 1,
  fs = 1; // canvas scale, and how much to enlarge text on a small stage
function resize() {
  const w = cv.clientWidth || VW,
    dpr = Math.min(3, devicePixelRatio || 1);
  cv.width = Math.round(w * dpr);
  cv.height = Math.round((w * dpr * VH) / VW);
  fit = cv.width / VW;
  fs = clamp(VW / w, 0.9, 1.35);
}
new ResizeObserver(() => {
  resize();
  wake(); // resizing clears the canvas, also while paused
}).observe(cv);
resize();

const BEST_KEY = "dyno.dinoRun.best";
let bestScores: Record<string, number> = {};
try {
  bestScores = JSON.parse(localStorage.getItem(BEST_KEY) || "{}");
} catch {
  /* start without scores */
}
function saveBest(id: string, score: number) {
  bestScores[id] = score;
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(bestScores));
  } catch {
    /* kept until the window closes */
  }
}
const num = (n: number) => Math.round(n).toLocaleString("en-US");

type Screen = "title" | "play" | "crash" | "paused" | "results";
let preset = PRESETS[0],
  job: Job | null = null,
  S = newRun(1),
  screen: Screen = "title",
  screenAt = 0,
  now = 0;
let best = 0,
  startBest = 0;
const seen: Record<string, number> = {};
const held = { jump: false, duck: false };
interface Part {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  c: string;
  t: number;
  life: number;
  spin: number;
}
interface Float {
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
  t: number;
}
interface View {
  parts: Part[];
  floats: Float[];
  toasts: { text: string; color: string; t: number }[];
  ghosts: { y: number; t: number; pose: DinoPose; s: number }[];
  shake: number;
  sq: number;
  phase: number;
  sway: number;
  swayV: number;
  finish: number;
  denied: number;
  doneAt: number;
  bankPop: number;
  carryPop: number;
  hints: Map<number, boolean>;
}
const V: View = {
  parts: [],
  floats: [],
  toasts: [],
  ghosts: [],
  shake: 0,
  sq: 0,
  phase: 0,
  sway: 0,
  swayV: 0,
  finish: 0,
  denied: 0,
  doneAt: 0,
  bankPop: 0,
  carryPop: 0,
  hints: new Map(),
};

/* ---------- sound, on until muted ---------- */
const MUTED_KEY = "dyno.dinoRun.muted";
let audio: AudioContext | null = null,
  soundOn = true;
try {
  soundOn = localStorage.getItem(MUTED_KEY) !== "1";
} catch {
  /* start with sound */
}
function blip(f: number, len = 0.08, type: OscillatorType = "square", vol = 0.05, to = f) {
  if (!soundOn) return;
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume();
  const o = audio.createOscillator(),
    a = audio.createGain(),
    t = audio.currentTime;
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + len);
  a.gain.setValueAtTime(vol, t);
  a.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(a).connect(audio.destination);
  o.start(t);
  o.stop(t + len);
}

/* ---------- words ---------- */
const DEATHS: Record<Family | "mud", string[]> = {
  cactus: [
    "Duplicate detected. It was you.",
    "Lookup not found. Neither was the jump.",
    "The error was “Unexpected error”. It never is.",
    "Bad data. The test run would have caught it. There was no test run.",
    "Continue on error: false.",
    "The record was invalid. So was the approach.",
    "Rejected by the target. Try not to take it personally.",
  ],
  layer: [
    "Tripped over a managed layer. Nobody remembers who added it.",
    "You cannot edit a managed layer. You can fall over one.",
    "Active layer: you. Position: face down.",
    "Somebody else’s solution. Your problem.",
  ],
  flow: [
    "Hit by a cloud flow. Its owner left the company in 2021.",
    "The flow ran on update. Then on its own update. Then on you.",
    "Flow run succeeded. You did not.",
    "Turned off due to inactivity, minutes too late.",
  ],
  gate: [
    "Deadlock victim: you. SQL Server considers the matter closed.",
    "Two gates, each waiting for the other. You waited for neither.",
    "Error 1205. Rerun the transaction, it says. So politely.",
    "Both sessions are fine, thanks for asking.",
  ],
  plugin: [
    "Timed out after two minutes inside a synchronous plug-in.",
    "Registered on Update of every column. Including this one.",
    "It retrieves all columns. It has a reason. It will not share it.",
    "You ran into someone’s first plug-in.",
  ],
  mud: [
    "429. You were asked to wait.",
    "Service protection has protected the service. From you.",
    "Retry-After was a suggestion with consequences.",
  ],
};
const SHRUG = [
  "The job did not notice.",
  "The job is unaffected.",
  "Somewhere, a real batch just finished.",
  "Your records are fine. They were never in the crates.",
  "Only the score was harmed.",
  "The migration has continued without comment.",
];
const bag: Record<string, string[]> = {};
/** A line from the list, without repeats until all were used. */
function say(list: string[], key: string) {
  let b = bag[key];
  if (!b || !b.length)
    b = bag[key] = list
      .map(text => ({ at: Math.random(), text }))
      .sort((x, y) => x.at - y.at)
      .map(x => x.text);
  return b.pop() as string;
}

/* ---------- job panel and log ---------- */
const clock = (s: number) => {
  const t = 17 * 3600 + 40 * 60 + Math.floor(s);
  return [(t / 3600) | 0, ((t / 60) | 0) % 60, t % 60].map(x => String(x).padStart(2, "0")).join(":");
};
function log(cls: string, text: string, note?: string) {
  const li = document.createElement("li"),
    tm = document.createElement("time"),
    sp = document.createElement("span");
  tm.textContent = clock(job ? job.elapsed : 0);
  sp.className = cls;
  sp.textContent = text;
  if (note) {
    const em = document.createElement("em");
    em.textContent = "  → " + note;
    sp.append(em);
  }
  li.append(tm, sp);
  $("log").prepend(li);
  while ($("log").children.length > 12) $("log").lastChild?.remove();
}
function toast(text: string, color: string) {
  V.toasts.push({ text, color, t: 0 });
  if (V.toasts.length > 3) V.toasts.shift();
}
function onJob(e: JobEvent) {
  jobEvent(S, e);
  if (e.type === "batch") log("", `Batch ${e.batch}: ${e.n} records in ${e.sec.toFixed(1)} s${e.retried ? ", second try" : ""}`);
  if (e.type === "fail") {
    log("bad", `Batch ${e.batch}: failed. ${e.fault[0]} ${e.fault[2]}`, "cactus");
    toast(`Batch ${e.batch} failed: ${e.fault[1].toLowerCase()}`, C.danger);
  }
  if (e.type === "deadlock") {
    log("odd", `Batch ${e.batch}: SQL error 1205, chosen as deadlock victim. Retrying`, "blocked gates");
    toast(`Batch ${e.batch}: deadlock`, C.alt);
  }
  if (e.type === "plugin") {
    log("odd", `Batch ${e.batch}: waiting on a synchronous plug-in`, "something heavy");
    toast(`Batch ${e.batch}: plug-in is thinking`, C.alt);
  }
  if (e.type === "pluginFail") log("bad", `Batch ${e.batch}: plug-in timed out after 2:00. ${e.n} records rolled back`);
  if (e.type === "burst") {
    log("good", `Batch ${e.batch}: switching to UpdateMultiple`, "everything orange breaks");
    toast("UpdateMultiple ahead", C.sky);
  }
  if (e.type === "throttle") {
    log("slow", `429 Too Many Requests. Retry-After: ${e.sec}`, "mud");
    toast("429: mud ahead", C.warn);
  }
  if (e.type === "throttleEnd" && e.batch) log("slow", `Resending batch ${e.batch}`);
  if (e.type === "done") {
    log("good", `Completed. ${num(job?.ok ?? 0)} migrated, ${num(job?.failed ?? 0)} failed`);
    toast("Job finished", C.ok);
    V.doneAt = performance.now();
    if (screen === "crash") $("deathSub").textContent = "The job just finished. Get up and cross the line.";
  }
}
let paintKey = "";
function paintJob() {
  const p = job ? job.progress : 0,
    key = [
      job && job.batch,
      job && job.status,
      job && job.throttled,
      job && Math.ceil(job.retryAfter),
      S.st.deaths.length,
      preset.id,
    ].join();
  if (key === paintKey) return;
  paintKey = key;
  const j = job,
    jobline = $("jobline");
  jobline.replaceChildren();
  const add = (text: string, cls = "") => {
    const s = document.createElement("span");
    s.className = cls;
    s.textContent = text;
    jobline.append(s);
  };
  add(preset.name, "level");
  add(`${num(j ? j.processed : 0)} of ${num(preset.total)} ${preset.table} records`);
  if (j && j.failed) add(`${num(j.failed)} failed`, "bad");
  if (j && j.throttled) add(`429, retrying in ${Math.ceil(j.retryAfter)} s`, "slow");
  $("fill").style.width = $("marker").style.left = p * 100 + "%";
  $("fill").className = "fill" + (j && j.throttled ? " slow" : "");
  $("rail").setAttribute("aria-valuenow", String(Math.round(p * 100)));
  $("rail")
    .querySelectorAll("i")
    .forEach(i => i.remove());
  for (const d of S.st.deaths) {
    const i = document.createElement("i");
    i.style.left = d * 100 + "%";
    i.title = "You crashed here";
    $("rail").append(i);
  }
}

/* ---------- flow of the game ---------- */
function show(name: Screen) {
  screen = name;
  wake();
  screenAt = performance.now();
  for (const id of ["title", "crash", "paused", "results"]) $(id).hidden = id !== name;
}
function startJob() {
  const seed = (Date.now() ^ (Math.random() * 1e9)) | 0;
  S = newRun(seed, preset.heat);
  Object.assign(V, { parts: [], floats: [], toasts: [], ghosts: [], shake: 0, finish: 0, hints: new Map() });
  $("log").replaceChildren();
  job = new Job(preset, seed ^ 0x5bd1e995, onJob);
  best = startBest = bestScores[preset.id] || 0;
  lastTick = performance.now();
  show("play");
  stage.focus({ preventScroll: true });
  if (held.duck) press(S, "duck");
}
function again() {
  retry(S);
  S.fx = [];
  V.parts = [];
  show("play");
  if (held.duck) press(S, "duck");
  if (held.jump) {
    S.d.hold = true;
  }
}
function finishUp(down: boolean) {
  if (!job) return;
  const j = job,
    st = S.st,
    score = S.bank,
    isBest = score > startBest;
  if (isBest) saveBest(preset.id, score);
  const min = Math.max(0.5, S.t / 60),
    rate = st.crashes / min;
  const title = down ? "The job finished without you" : "Migration complete. You came too";
  const verdict = down
    ? "It waited 3 seconds, which is more than most jobs would."
    : st.crashes === 0
      ? st.biggest >= 25
        ? "No crashes and one alarmingly long transaction. Please never review our SQL."
        : "No crashes. Consider a larger migration."
      : j.failed / j.total > 0.2
        ? "The job failed more often than you did. That is not a compliment to either party."
        : rate < 1.5
          ? "Acceptable. Close the ticket."
          : rate < 4
            ? "Completed with warnings. The warnings were about you."
            : "Partial success, in the way vendors use the phrase.";
  const next = PRESETS[PRESETS.indexOf(preset) + 1];
  const row = (k: string, v: string | number) => `<dt>${k}</dt><dd>${v}</dd>`;
  $("card").innerHTML = `<h2>${title}</h2><p>${verdict}</p>
    <div class="score"><b>${num(score)}</b><span class="${isBest ? "new" : "lbl"}">${isBest ? "New local best" : "Best on " + preset.name + ": " + num(startBest)}</span></div>
    <div class="cols"><section><h3>The job</h3><dl>${row("Migrated", num(j.ok) + " of " + num(j.total))}${row("Failed", num(j.failed) + " in " + j.failedBatches + (j.failedBatches === 1 ? " batch" : " batches"))}${row("Throttled", j.throttles ? (j.throttles === 1 ? "Once, " : j.throttles + " times, ") + Math.round(j.throttledFor) + " s" : "Never")}${row("Deadlocks, timeouts", j.deadlocks + ", " + j.timeouts)}</dl></section>
    <section><h3>The run</h3><dl>${row("Records carried", num(st.records))}${row("Largest commit", st.biggest + (st.biggest === 1 ? " batch" : " batches"))}${row("Rolled back", st.lost + (st.lost === 1 ? " batch" : " batches"))}${row("Crashes", st.crashes)}${row("Longest life", Math.round(st.longest) + " s")}</dl></section></div>
    <div class="go"><button class="primary" id="rerun">Run it again</button><span class="lbl"><kbd>Space</kbd></span>${next ? `<button id="nextPreset">Next level: ${next.name}</button>` : ""}<button id="levelsBtn">All levels</button></div>`;
  $("rerun").onclick = startJob;
  if (next)
    $("nextPreset").onclick = () => {
      setPreset(next);
      startJob();
    };
  $("levelsBtn").onclick = toLevels;
  best = Math.max(best, score);
  $("live").textContent = `${title}. Score ${score}.`;
  show("results");
}
function setPreset(p: Preset) {
  preset = p;
  paintLevels();
  best = bestScores[p.id] || 0;
  paintKey = "";
}
function paintLevels() {
  $("levels").replaceChildren(
    ...PRESETS.map((p, i) => {
      const b = document.createElement("button"),
        n = document.createElement("strong"),
        t = document.createElement("span"),
        s = document.createElement("span");
      n.textContent = `${i + 1}. ${p.name}`;
      t.textContent = p.blurb;
      s.textContent = bestScores[p.id] ? `Best ${num(bestScores[p.id])}` : "Not played yet";
      s.className = bestScores[p.id] ? "best" : "";
      b.setAttribute("aria-pressed", String(p === preset));
      b.append(n, t, s);
      b.onclick = () => {
        setPreset(p);
        startJob();
      };
      return b;
    }),
  );
}
const pause = () => {
  if (screen === "play" && S.mode === "run") {
    show("paused");
    held.jump = held.duck = false;
    release(S, "jump");
    release(S, "duck");
  }
};
const toLevels = () => {
  job = null;
  S = newRun(1);
  S.k = 0;
  $("log").replaceChildren();
  paintLevels();
  paintKey = "";
  show("title");
  stage.focus({ preventScroll: true });
};
$("start").onclick = startJob;
$("toLevels").onclick = toLevels;
function paintSound() {
  const label = soundOn ? "Mute sound" : "Turn sound on";
  $("sound").dataset.on = String(soundOn);
  $("sound").setAttribute("aria-label", label);
  $("sound").title = `${label} (M)`;
}
function toggleSound() {
  soundOn = !soundOn;
  try {
    localStorage.setItem(MUTED_KEY, soundOn ? "0" : "1");
  } catch {
    /* kept until the window closes */
  }
  paintSound();
}
$("sound").onclick = () => {
  toggleSound();
  stage.focus({ preventScroll: true });
};

/* ---------- input: acts on the key event itself, never on a poll ---------- */
const KEYS: Record<string, Action | undefined> = {
  Space: "jump",
  ArrowUp: "jump",
  KeyW: "jump",
  ArrowDown: "duck",
  KeyS: "duck",
  ArrowRight: "dash",
  KeyD: "dash",
  KeyX: "dash",
};
/** On the title screen the arrows pick a level. */
const LEVEL_KEYS: Record<string, number> = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
function act(what: Action) {
  const since = performance.now() - screenAt;
  if (screen === "play") {
    press(S, what);
    return;
  }
  if (what !== "jump") return;
  if (screen === "title") startJob();
  else if (screen === "paused") {
    show("play");
  } else if (screen === "crash" && since > 180)
    again(); // long enough to swallow a panicked late jump
  else if (screen === "results" && since > 700) startJob();
}
addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (screen === "title" && /^Digit[1-4]$/.test(e.code)) {
    setPreset(PRESETS[Number(e.code[5]) - 1]);
    return startJob();
  }
  if (screen === "title" && LEVEL_KEYS[e.code]) {
    e.preventDefault();
    const level = PRESETS.indexOf(preset) + LEVEL_KEYS[e.code] + PRESETS.length;
    return setPreset(PRESETS[level % PRESETS.length]);
  }
  if (e.target instanceof HTMLButtonElement && (e.code === "Space" || e.code === "Enter")) return; // let the focused button work
  if (e.code === "KeyP" || e.code === "Escape") {
    if (screen === "play") pause();
    else if (screen === "paused") show("play");
    return;
  }
  if (e.code === "KeyM" && !e.repeat) return toggleSound();
  if (e.code === "KeyR" && !e.repeat && screen === "crash") return again();
  const what = KEYS[e.code] ?? (e.code === "Enter" && screen !== "play" ? "jump" : undefined);
  if (!what) return;
  e.preventDefault();
  if (e.repeat) return;
  if (what !== "dash") held[what] = true;
  act(what);
});
addEventListener("keyup", e => {
  const what = KEYS[e.code];
  if (what && what !== "dash") {
    held[what] = false;
    release(S, what);
  }
});
addEventListener("blur", pause);
document.addEventListener("visibilitychange", () => document.hidden && pause());
stage.addEventListener("pointerdown", e => {
  if ((e.target as Element).closest("button")) return;
  e.preventDefault();
  stage.focus({ preventScroll: true });
  if (screen === "title" || screen === "results") return;
  const w = e.button === 2 ? "dash" : "jump";
  if (w === "jump") held.jump = true;
  act(w);
});
addEventListener("pointerup", () => {
  if (held.jump) {
    held.jump = false;
    release(S, "jump");
  }
});
stage.addEventListener("contextmenu", e => e.preventDefault());
for (const b of $("touch").querySelectorAll("button")) {
  const a = b.dataset.act as Action;
  b.onpointerdown = e => {
    e.preventDefault();
    if (a !== "dash") held[a] = true;
    act(a);
  };
  b.onpointerup =
    b.onpointercancel =
    b.onpointerleave =
      () => {
        if (a !== "dash" && held[a]) {
          held[a] = false;
          release(S, a);
        }
      };
}

/* ---------- the job runs on its own clock, whatever the game is doing ---------- */
let lastTick = performance.now();
setInterval(() => {
  const t = performance.now();
  let dt = (t - lastTick) / 1000;
  lastTick = t;
  if (screen === "paused") dt = 0; // the level waits for you; a crash does not stop it
  if (job) {
    while (dt > 0 && job.status === "running") {
      job.step(Math.min(0.1, dt));
      dt -= 0.1;
    }
    S.progress = job.progress;
  }
  paintJob();
}, 80);

/* ---------- turning events into feedback ---------- */
function burst(x: number, y: number, n: number, colors: string[], pow = 200, up = 160, size = 4) {
  if (isCalm()) n = Math.min(n, 4);
  for (let i = 0; i < n; i++)
    V.parts.push({
      x,
      y,
      vx: (Math.random() - 0.5) * pow * 2,
      vy: Math.random() * pow + up * 0.4,
      r: size * (0.5 + Math.random() * 0.8),
      c: colors[i % colors.length],
      t: 0,
      life: 0.4 + Math.random() * 0.5,
      spin: Math.random() * 6,
    });
}
function float(text: string, x: number, y: number, color: string, size = 14) {
  V.floats.push({ text, x, y, color, size, t: 0 });
}
function feedback() {
  for (const f of S.fx) {
    if (f.k === "jump") {
      V.sq = -0.75;
      if (!f.mud) burst(DX - 6, 2, 4, ["#5b6a7f"], 60, 40, 3);
      else burst(DX, 4, 9, [C.warn, "#7a5c22"], 110, 170, 4);
      blip(300, 0.11, "triangle", 0.07, 560);
    }
    if (f.k === "land") {
      V.sq = clamp(-f.v / 900, 0.25, 1);
      if (!f.y) burst(DX, 2, 4, ["#5b6a7f"], 80, 30, 3);
      V.swayV -= f.v * -0.004;
      blip(150, 0.05, "triangle", 0.05, 90);
    }
    if (f.k === "crate") {
      burst(f.x, f.y, 5, [C.sky, "#dfeefb"], 90, 90, 3);
      V.carryPop = 1;
      V.swayV += 6;
      blip(520 * Math.pow(2, Math.min(S.carry, 24) / 12), 0.07, "square", 0.03);
    }
    if (f.k === "dig") {
      float("+1 dug up", DX + 6, 52, C.warn);
      V.carryPop = 1;
      blip(240, 0.08, "square", 0.03, 330);
    }
    if (f.k === "commit") {
      float(`+${num(f.pts)}`, DX + 10, 92, C.ok, 14 + Math.min(12, f.n * 0.5));
      burst(DX, 20, 8 + Math.min(20, f.n), [C.ok, C.sky], 170, 220, 4);
      V.bankPop = 1;
      [0, 4, 7].forEach((s, i) => setTimeout(() => blip(440 * Math.pow(2, s / 12), 0.12, "triangle", 0.06), i * 60));
    }
    if (f.k === "open") {
      float(`still open: ×${multOf(f.n)}`, DX + 20, 96, C.fg, 13);
    }
    if (f.k === "dash") {
      if (!isCalm()) V.shake = Math.max(V.shake, 2);
      blip(180, 0.2, "sawtooth", 0.04, 700);
    }
    if (f.k === "denied") {
      V.denied = 1;
      float("Missing privilege: prvBypassCustomPlugins", DX + 90, 108, C.alt, 12);
      blip(110, 0.12, "square", 0.04);
    }
    if (f.k === "charged") {
      float("bypass ready", DX, 104, C.alt, 12);
    }
    if (f.k === "burst") {
      if (!isCalm() && f.on) V.shake = 6;
      if (f.on) {
        float("UpdateMultiple!", DX + 120, 150, C.sky, 22);
        [0, 4, 7, 12, 16].forEach((s, i) => setTimeout(() => blip(330 * Math.pow(2, s / 12), 0.12, "square", 0.04), i * 55));
      } else float("back to one at a time", DX + 110, 120, C.muted, 13);
    }
    if (f.k === "smash" && f.burst) {
      const o = f.o;
      burst(o.x + o.w / 2, Math.min(90, o.b + o.h / 2), 9, [C.alt, C.sky, C.cream], 380, 240, 5);
      if (!isCalm()) V.shake = Math.max(V.shake, 4);
      V.carryPop = 1;
      blip(200 * Math.pow(2, Math.min(S.carry, 30) / 14), 0.08, "sawtooth", 0.05, 90);
    } else if (f.k === "smash") {
      const o = f.o;
      burst(o.x + o.w / 2, Math.min(60, o.b + o.h / 2), 18, [C.alt, "#b56f38", C.cream], 330, 200, 6);
      if (!isCalm()) V.shake = 7;
      float(o.pair ? "victim chosen +2" : o.k === "plugin" ? "bypassed +2" : "flow turned off +2", DX + 60, 112, C.alt);
      blip(120, 0.18, "sawtooth", 0.07, 50);
    }
    if (f.k === "crash") {
      if (!isCalm()) V.shake = 11;
      burst(DX + 8, f.y + 24, 6 + Math.min(18, f.lost * 2), [C.sky, "#dfeefb", C.danger], 260, 260, 6);
      blip(260, 0.35, "sawtooth", 0.07, 50);
      const key = familyOf(f.by),
        useMud = f.mud && Math.random() < 0.5;
      const msg = useMud ? say(DEATHS.mud, "mud") : say(DEATHS[key], key);
      $("deathMsg").textContent = msg;
      $("deathSub").textContent = (f.lost ? `${f.lost} ${f.lost === 1 ? "batch" : "batches"} rolled back. ` : "") + say(SHRUG, "shrug");
      $("live").textContent = msg;
      show("crash");
    }
    if (f.k === "finishAhead") toast("Finish line ahead", C.ok);
    if (f.k === "finish") {
      V.finish = 0.01;
      burst(DX + 20, 60, 34, [C.sky, C.cream, C.ok], 300, 340, 5);
      [0, 4, 7, 12].forEach((s, i) => setTimeout(() => blip(392 * Math.pow(2, s / 12), 0.2, "triangle", 0.07), i * 90));
      setTimeout(() => {
        if (S.mode === "finish" && screen !== "results") finishUp(false);
      }, 1500);
    }
  }
  S.fx.length = 0;
}

/* ---------- drawing the world ---------- */
const wave = (x: number, s: number) =>
  Math.sin(x * 0.013 + s) * 0.5 + Math.sin(x * 0.031 + s * 2.3) * 0.3 + Math.sin(x * 0.071 + s * 5) * 0.2;
const mix = (a: string, b: string, t: number) => {
  const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)),
    x = p(a),
    y = p(b);
  return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], t))).join()})`;
};
function txt(
  g: Ctx,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign = "left",
  weight = 400,
  font = SANS,
) {
  g.font = `${weight} ${size * fs}px ${font}`;
  g.textAlign = align;
  g.fillStyle = color;
  g.fillText(s, x, y);
}

const HILLS: [speed: number, base: number, height: number, seed: number, fill: string, stroke: string][] = [
  [0.08, 118, 44, 1, "#1e2a38", "#34495f"],
  [0.2, 66, 34, 4, "#1a222d", "#2c3d50"],
];

function drawWorld(g: Ctx, dt: number) {
  const p = S.progress,
    par = isCalm() ? 0 : S.scroll,
    mud = S.throttled ? 1 : 0;
  // the night ends when the migration does
  const sky = g.createLinearGradient(0, 0, 0, GY);
  sky.addColorStop(0, mix("#12151a", "#17314a", p));
  sky.addColorStop(1, mud ? "#33291a" : mix("#1c2531", "#4b7397", p));
  g.fillStyle = sky;
  g.fillRect(0, 0, VW, GY);
  g.fillStyle = "#fff";
  for (let i = 0; i < 46; i++) {
    const x = (((i * 173.3 - par * 0.02) % VW) + VW) % VW;
    g.globalAlpha = (1 - p) * (0.15 + (i % 5) * 0.08);
    g.fillRect(x, 14 + ((i * 67) % 170), 1.6, 1.6);
  }
  g.globalAlpha = 1;
  // hills are usage charts, gridlines included
  for (const [sp, base, amp, seed, col, stroke] of HILLS) {
    const at = (x: number) => GY - base - wave(x + Math.floor((par * sp) / 24) * 24, seed) * amp,
      o = (par * sp) % 24;
    g.beginPath();
    for (let x = -24; x <= VW + 48; x += 24) g.lineTo(x - o, at(x));
    g.strokeStyle = stroke;
    g.lineWidth = 4;
    g.stroke();
    g.lineTo(VW + 48, GY);
    g.lineTo(-48, GY);
    g.closePath();
    g.fillStyle = col;
    g.fill();
  }
  // the target environment, getting closer
  const tx = lerp(905, 760, p),
    ts = lerp(0.35, 1.1, p);
  g.save();
  g.translate(tx, GY - 6);
  g.scale(ts, ts);
  g.globalAlpha = 0.35 + p * 0.5;
  for (const [x, h, w] of [
    [-34, 70, 24],
    [-6, 104, 28],
    [26, 56, 22],
  ]) {
    rr(g, x, -h, w, h, 3, "#24384c", "#3c5b78", 1.5);
    for (let i = 0; i < h / 13 - 1; i++) {
      g.fillStyle = (i * 7 + x + (isCalm() ? 0 : (S.t * 2) | 0)) % 3 ? "#4daafc66" : "#5cbf7acc";
      g.fillRect(x + 5, -h + 7 + i * 13, w - 10, 3);
    }
  }
  g.restore();
  // the ground is a data grid
  g.fillStyle = C.surface;
  g.fillRect(0, GY, VW, VH - GY);
  const off = S.scroll % 128;
  for (let r = 0; r < 4; r++) {
    g.fillStyle = r % 2 ? "#1b1f26" : "#1e232b";
    g.fillRect(0, GY + r * 22, VW, 22);
  }
  for (let x = -off - 128, i = Math.floor(S.scroll / 128) - 1; x < VW; x += 128, i++) {
    g.fillStyle = C.line;
    g.fillRect(x, GY, 1, VH - GY);
    for (let r = 1; r < 4; r++) {
      g.fillStyle = "#2b323d";
      g.fillRect(x + 10, GY + r * 22 + 9, 28 + ((((i * 37 + r * 53) % 5) + 5) % 5) * 15, 4);
    }
  }
  g.fillStyle = C.lineS;
  g.fillRect(0, GY, VW, 2);
  // 429
  for (const m of S.muds) {
    const a = Math.max(-10, m.x0),
      b = Math.min(VW + 10, m.x1);
    if (b <= a) continue;
    g.beginPath();
    g.moveTo(a, GY + 17);
    for (let x = a; x <= b; x += 12) g.lineTo(x, GY - 2 + Math.sin((x + S.scroll) * 0.06 + (isCalm() ? 0 : S.t * 2)) * 1.6);
    g.lineTo(b, GY + 17);
    g.closePath();
    g.fillStyle = "#6b4f1f";
    g.fill();
    g.strokeStyle = "#b98e33";
    g.lineWidth = 2;
    g.stroke();
    for (let i = Math.floor((a + S.scroll) / 46); i * 46 - S.scroll < b; i++) {
      const x = i * 46 - S.scroll;
      if (x < a + 8) continue;
      const c = (S.t * 0.9 + i * 0.37) % 1;
      g.beginPath();
      g.arc(x, GY + 6 - (isCalm() ? 0 : c * 5), 2 + c * 3, 0, TAU);
      g.strokeStyle = `rgba(224,177,58,${0.7 * (1 - c)})`;
      g.lineWidth = 1.4;
      g.stroke();
    }
    if (m.x0 > -30 && m.x0 < VW) {
      line(
        g,
        [
          [m.x0 - 16, GY],
          [m.x0 - 16, GY - 52],
        ],
        "#5b6a7f",
        4,
      );
      rr(g, m.x0 - 46, GY - 84, 60, 34, 4, C.warn);
      g.fillStyle = "#2a1f05";
      g.textAlign = "center";
      g.font = "600 21px " + MONO;
      g.fillText("429", m.x0 - 16, GY - 60);
    }
  }
  // UpdateMultiple: a blue curtain opens it, and the air streaks while it lasts
  if (S.burst) {
    g.fillStyle = "#0078d41f";
    g.fillRect(0, 0, VW, GY);
    if (!isCalm())
      for (let i = 0; i < 16; i++) {
        const x = VW - ((S.scroll * (1.5 + (i % 4) * 0.4) + i * 211) % (VW + 260)),
          y = 74 + ((i * 57) % 220);
        g.fillStyle = i % 3 ? "#4daafc40" : "#c4e2fb55";
        g.fillRect(x, y, 90 + (i % 5) * 34, 2);
      }
  }
  for (const m of S.marks)
    if (m.on && !m.done) {
      const gr = g.createLinearGradient(m.x - 26, 0, m.x + 26, 0);
      gr.addColorStop(0, "#4daafc00");
      gr.addColorStop(0.5, "#4daafccc");
      gr.addColorStop(1, "#4daafc00");
      g.fillStyle = gr;
      g.fillRect(m.x - 26, 0, 52, GY);
      for (let i = 0; i < 3; i++)
        line(
          g,
          [
            [m.x - 14 + i * 10, GY - 74],
            [m.x - 5 + i * 10, GY - 62],
            [m.x - 14 + i * 10, GY - 50],
          ],
          C.strong,
          4,
        );
      txt(g, "UpdateMultiple", m.x, GY + 36, 13, C.sky, "center", 600);
    }
  // commit pads
  for (const q of S.pads) {
    const on = !q.done || q.hit;
    g.globalAlpha = on ? 1 : 0.35;
    rr(g, q.x, GY - 5, q.w, 9, 4, q.hit ? "#bff0cd" : C.ok);
    if (!q.done) {
      const gr = g.createLinearGradient(0, GY - 58, 0, GY);
      gr.addColorStop(0, "#5cbf7a00");
      gr.addColorStop(1, "#5cbf7a55");
      g.fillStyle = gr;
      g.fillRect(q.x + 3, GY - 58, q.w - 6, 54);
    }
    txt(g, S.carry && !q.done ? `commit ${num(worth(S.carry))}` : "commit", q.x + q.w / 2, GY + 36, 12, C.ok, "center", 600);
    g.globalAlpha = 1;
  }
  // the finish line
  if (S.fin) drawFinish(g, false);
  // deadlock: each gate waits for the other
  for (const o of S.obs)
    if (o.pair && !o.dead && !o.open) {
      const q = S.obs.find(z => z.id > o.id && z.pair && !z.dead && !z.open && z.batches?.[0] === o.batches?.[0]);
      if (q) {
        const a = o.x + o.w / 2,
          b = q.x + q.w / 2,
          y = GY - 76;
        g.setLineDash([6, 6]);
        g.lineDashOffset = isCalm() ? 0 : -S.t * 24;
        for (const s of [1, -1]) {
          g.beginPath();
          g.moveTo(a, y);
          g.quadraticCurveTo((a + b) / 2, y - 34 * s, b, y);
          g.strokeStyle = C.alt;
          g.lineWidth = 2;
          g.stroke();
        }
        g.setLineDash([]);
        g.lineDashOffset = 0;
      }
    }
  for (const c of S.crates) drawCrate(g, c.x, GY - c.y, S.t);
  for (const o of S.obs) {
    if (o.dead) continue;
    o.age = (o.age || 0) + dt;
    g.save();
    g.translate(o.x, GY);
    drawObstacle(g, o, S.t);
    g.restore();
    let label = null,
      col = C.danger;
    if (o.batches && familyOf(o.k) === "cactus")
      label =
        o.batches.length > 1
          ? `#${o.batches[0]}–${o.batches[o.batches.length - 1]} failed`
          : `#${o.batches[0]} ${(o.text ?? "").toLowerCase()}`;
    else if (o.pair) {
      label = o.open ? "released" : "waiting";
      col = C.alt;
    } else if (o.k === "plugin" && o.batches) {
      label = `#${o.batches[0]} timeout`;
      col = C.alt;
    }
    if (label) txt(g, label, o.x + o.w / 2, GY + 36, 12, col, "center", 600);
    hint(g, o);
  }
}
/** Two posts, a banner, and a tape that snaps. Half is drawn behind the dino and half in front. */
function drawFinish(g: Ctx, front: boolean) {
  const x = S.fin ? S.fin.x : 0,
    top = GY - 178;
  if (x < -120) return;
  if (!front) {
    line(
      g,
      [
        [x + 16, GY - 8],
        [x + 16, top],
      ],
      C.lineS,
      7,
    );
    const gone = Math.min(1, V.finish * 2);
    g.globalAlpha = 1 - gone;
    if (V.finish) {
      line(
        g,
        [
          [x + 16, GY - 62],
          [x + 46 + gone * 60, GY - 72 - gone * 34],
        ],
        C.ok,
        4,
      );
      line(
        g,
        [
          [x - 12, GY - 52],
          [x + 26 + gone * 60, GY - 44 + gone * 20],
        ],
        C.ok,
        4,
      );
    } else
      line(
        g,
        [
          [x + 16, GY - 62],
          [x - 12, GY - 52],
        ],
        C.ok,
        4,
      );
    g.globalAlpha = 1;
    return;
  }
  line(
    g,
    [
      [x - 12, GY + 6],
      [x - 12, top + 8],
    ],
    C.cream,
    8,
  );
  rr(g, x - 50, top - 14, 104, 34, 4, C.cream);
  g.fillStyle = C.bg;
  for (let row = 0; row < 2; row++)
    for (let i = row; i < 13; i += 2) for (const edge of [top - 14, top + 12]) g.fillRect(x - 50 + i * 8, edge + row * 4, 8, 4);
  g.font = `600 13px ${MONO}`;
  g.textAlign = "center";
  g.fillText("100%", x + 2, top + 7.5);
  txt(g, "uat", x, GY + 36, 13, C.strong, "center", 600, MONO);
}
const HINTS: Record<Exclude<Family, "gate"> | "gateLo" | "gateHi", [key: string, text: string]> = {
  cactus: ["Space", "jump"],
  layer: ["Space", "jump"],
  flow: ["↓", "hold to duck"],
  gateLo: ["→", "bypass, or jump then duck"],
  gateHi: ["→", "bypass, or duck then jump"],
  plugin: ["Space", "land on it, or → bypass"],
};
function bubble(g: Ctx, key: string, text: string, x: number, y: number) {
  g.font = `600 ${12 * fs}px ${SANS}`;
  const kw = g.measureText(key).width + 12,
    tw = g.measureText(text).width,
    w = kw + tw + 24,
    h = 23 * fs;
  x = Math.min(x, VW - w / 2 - 8);
  rr(g, x - w / 2, y - h, w, h, 6, "#1b1f26ee", C.lineS, 1);
  rr(g, x - w / 2 + 6, y - h + 4, kw, h - 8, 3, C.raised, "#5b6a7f", 1);
  txt(g, key, x - w / 2 + 6 + kw / 2, y - h / 2 + 4.3 * fs, 12, C.strong, "center", 600);
  txt(g, text, x - w / 2 + kw + 12, y - h / 2 + 4.3 * fs, 12, C.fg, "left", 600);
}
function hint(g: Ctx, o: Obstacle) {
  if (o.k === "gateHi" && S.obs.some(z => z.pair && z.id < o.id && z.batches?.[0] === o.batches?.[0])) return;
  if (o.k === "gateLo" && S.obs.some(z => z.pair && z.id < o.id && z.batches?.[0] === o.batches?.[0])) return;
  if (S.burst || (o.logic && o.k !== "flow" && !o.batches)) return;
  const family = familyOf(o.k),
    key = family === "gate" ? (o.k === "gateLo" ? "gateLo" : "gateHi") : family;
  if (!V.hints.has(o.id)) {
    seen[key] = (seen[key] || 0) + 1;
    V.hints.set(o.id, seen[key] <= 2);
  }
  if (!V.hints.get(o.id) || o.x > VW - 10 || o.x < DX - 20) return;
  bubble(g, ...HINTS[key], o.x + o.w / 2, GY - (o.k === "gateHi" ? 214 : o.b + o.h + 18 + (o.k === "plugin" ? 34 : 0)));
}

function drawRunner(g: Ctx, dt: number) {
  const d = S.d,
    dead = S.mode === "crash",
    slide = d.mud && d.duck,
    dash = (d.dash > 0 || S.burst) && !dead;
  V.phase += dt * S.v * S.k * 0.047;
  V.sq += (0 - V.sq) * (1 - Math.exp(-dt * 16));
  V.swayV += (-V.sway * 160 - V.swayV * 9) * dt;
  V.sway = clamp(V.sway + V.swayV * dt, -4, 4);
  const idle = screen === "title",
    pose: DinoPose = {
      phase: V.phase,
      duck: d.duck,
      air: d.ground ? 0 : d.vy > 0 ? 1 : -1,
      dash,
      dead,
      slide,
      sq: isCalm() ? 0 : V.sq,
      carry: S.carry,
      sway: V.sway,
      t: now / 1000,
      idle,
    };
  if (dash && !isCalm() && !S.burst) {
    V.ghosts.push({ y: d.y, t: 0, pose: { ...pose, carry: 0 }, s: S.scroll });
  }
  for (const q of V.ghosts) {
    q.t += dt;
    g.save();
    g.globalAlpha = 0.28 * (1 - q.t / 0.22);
    g.translate(DX - (S.scroll - q.s) * 0.5, GY - q.y);
    drawDino(g, q.pose);
    g.restore();
  }
  V.ghosts = V.ghosts.filter(q => q.t < 0.2);
  g.fillStyle = "#0005";
  g.beginPath();
  g.ellipse(DX, GY + 3, 20 - Math.min(10, d.y * 0.06), 3.4, 0, 0, TAU);
  g.fill();
  if (dash) {
    g.save();
    g.translate(DX + 4, GY - d.y - 26);
    g.beginPath();
    g.ellipse(4, 0, 40, d.duck ? 22 : 34, 0, 0, TAU);
    g.fillStyle = S.burst ? "#4daafc2b" : "#e39a5f22";
    g.fill();
    g.strokeStyle = S.burst ? C.sky : C.alt;
    g.lineWidth = 2.5;
    g.stroke();
    g.restore();
    if (!isCalm())
      for (let i = 0; i < 5; i++)
        line(
          g,
          [
            [DX - 40 - ((i * 13) % 40), GY - d.y - 8 - i * 11],
            [DX - 100 - ((i * 31) % 60), GY - d.y - 8 - i * 11],
          ],
          S.burst ? "#4daafc88" : "#e39a5f77",
          2,
        );
  }
  g.save();
  g.translate(DX, GY - d.y + (d.mud ? 4 : 0));
  drawDino(g, pose);
  g.restore();
  if (d.mud && !dead && Math.random() < (slide ? 1 : 0.35) && screen === "play")
    V.parts.push({
      x: DX - 8,
      y: 4,
      vx: -90 - Math.random() * 160,
      vy: 60 + Math.random() * (slide ? 170 : 80),
      r: 2 + Math.random() * 3,
      c: Math.random() < 0.5 ? "#7a5c22" : "#b98e33",
      t: 0,
      life: 0.4,
      spin: 0,
    });
}
function drawFx(g: Ctx, dt: number) {
  for (const q of V.parts) {
    q.t += dt;
    q.vy -= 900 * dt;
    q.x += q.vx * dt;
    q.y += q.vy * dt;
    if (q.y < 2) {
      q.y = 2;
      q.vy *= -0.35;
      q.vx *= 0.7;
    }
    g.save();
    g.globalAlpha = clamp((q.life - q.t) / 0.2, 0, 1);
    g.translate(q.x, GY - q.y);
    g.rotate(q.spin * q.t);
    g.fillStyle = q.c;
    g.fillRect(-q.r, -q.r, q.r * 2, q.r * 2);
    g.restore();
  }
  V.parts = V.parts.filter(q => q.t < q.life);
  for (const q of V.floats) {
    q.t += dt;
    g.globalAlpha = clamp((1.1 - q.t) * 3, 0, 1);
    txt(g, q.text, q.x, GY - q.y - (isCalm() ? 0 : 26 * (1 - Math.exp(-q.t * 4))), q.size, q.color, "center", 600);
    g.globalAlpha = 1;
  }
  V.floats = V.floats.filter(q => q.t < 1.1);
}
function drawHud(g: Ctx, dt: number) {
  if (screen === "title") return;
  V.bankPop = Math.max(0, V.bankPop - dt * 4);
  V.carryPop = Math.max(0, V.carryPop - dt * 6);
  V.denied = Math.max(0, V.denied - dt * 2.5);
  const pop = isCalm() ? 0 : 1;
  txt(g, num(S.bank), 18, 38, 26 + V.bankPop * 5 * pop, V.bankPop ? C.ok : C.strong, "left", 600);
  txt(
    g,
    S.bank > startBest && startBest ? "new best" : "best " + num(best),
    18,
    38 + 17 * fs,
    12,
    S.bank > startBest && startBest ? C.ok : C.muted,
  );
  // open transaction
  const cx = VW / 2;
  if (S.carry) {
    const m = multOf(S.carry);
    txt(g, `${S.carry} × ${m}`, cx, 38, 24 + V.carryPop * 4 * pop, C.sky, "center", 600);
    const w = 110;
    rr(g, cx - w / 2, 46, w, 5, 2, "#ffffff1f");
    rr(g, cx - w / 2, 46, w * (m === 6 ? 1 : (S.carry % 5) / 5), 5, 2, m === 6 ? C.ok : C.sky);
    txt(g, `${num(worth(S.carry))} uncommitted`, cx, 50 + 16 * fs, 12, C.muted, "center");
  } else if (S.mode === "run") txt(g, "nothing uncommitted", cx, 34, 12, C.muted, "center");
  // bypass charges
  const bx = VW - 18,
    dx = V.denied && !isCalm() ? Math.sin(V.denied * 30) * 4 : 0;
  for (let i = 0; i < 2; i++) {
    const x = bx - 62 + i * 34 + dx,
      f = clamp(S.charge / 3 - i, 0, 1);
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.moveTo(x + k * 9, 21);
      g.lineTo(x + k * 9 + 7, 28);
      g.lineTo(x + k * 9, 35);
      g.strokeStyle = f * 3 > k + 0.5 ? (f === 1 ? C.alt : "#a87448") : V.denied ? C.danger : "#ffffff30";
      g.lineWidth = 4;
      g.lineCap = g.lineJoin = "round";
      g.stroke();
    }
  }
  txt(g, S.burst ? "free bypass" : S.charge >= 3 ? "→ bypass" : "bypass", bx, 38 + 17 * fs, 12, S.charge >= 3 ? C.alt : C.muted, "right");
  if (S.d.mud && (seen.mud = seen.mud || 0) < 5) {
    if (S.d.duck) seen.mud += dt;
    else bubble(g, "↓", "hold to slide, dig up batches", DX + 60, GY - 112);
  }
  const pad = S.pads.find(q => !q.done);
  if (pad && S.carry && pad.x < VW - 60 && (seen.pad || 0) < 3) {
    bubble(g, "land", "to commit, or jump it to raise the multiplier", pad.x + 30, GY - 66);
    if (!pad.seen) {
      pad.seen = true;
      seen.pad = (seen.pad || 0) + 1;
    }
  }
  if (job && job.throttled) txt(g, `Retry-After: ${Math.ceil(job.retryAfter)}`, cx, 50 + 38 * fs, 14, C.warn, "center", 600, MONO);
  V.toasts.forEach((q, i) => {
    q.t += dt;
    g.globalAlpha = clamp((2.6 - q.t) * 3, 0, 1);
    txt(g, q.text, VW - 18, 78 * fs + i * 19 * fs, 13, q.color, "right", 600);
    g.globalAlpha = 1;
  });
  V.toasts = V.toasts.filter(q => q.t < 2.6);
}

/* ---------- loop: every frame, except while paused ---------- */
let last = performance.now(),
  queued = 0;
/** Draws again after a pause, without counting the time in between. */
function wake() {
  if (queued) return;
  last = performance.now();
  queued = requestAnimationFrame(frame);
}
function advance(dt: number) {
  // physics in slices of 1/120 s or less, so the feel does not depend on the monitor
  if (screen === "play" || S.mode === "crash" || S.mode === "finish") {
    const n = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < n; i++) step(S, dt / n);
  }
  if (S.mode === "finish" && V.finish) V.finish += dt;
  feedback();
  if (screen === "crash" && S.done && performance.now() - Math.max(screenAt, V.doneAt) > 3500) finishUp(true);
}
function frame(t: number) {
  const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
  last = t;
  now = t;
  if (screen !== "paused") advance(dt);
  const vis = screen === "paused" ? 0 : dt;
  V.shake *= Math.exp(-dt * 11);
  const a = isCalm() || screen === "paused" ? 0 : V.shake;
  G.setTransform(fit, 0, 0, fit, (Math.random() - 0.5) * a * fit, (Math.random() - 0.5) * a * fit);
  G.clearRect(-20, -20, VW + 40, VH + 40);
  drawWorld(G, vis);
  drawRunner(G, vis);
  if (S.fin) drawFinish(G, true);
  drawFx(G, vis);
  G.setTransform(fit, 0, 0, fit, 0, 0);
  drawHud(G, vis);
  queued = screen === "paused" ? 0 : requestAnimationFrame(frame);
}

paintSound();
setPreset(PRESETS[0]);
$("app").classList.remove("is-loading");
paintJob();
if (screen === "title") {
  S.v = 0;
  S.k = 0;
}
wake();
stage.focus({ preventScroll: true });
