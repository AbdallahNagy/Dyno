// The dino that lives on the line above the active connection. Click it to play Dino Run in a window of its
// own, throw it out of the window to be rid of it. It draws over the app and never touches the app's state.
import "./pet.css";
import { C, dot, drawDino, line, MONO, PHASE_PER_PIXEL, type Ctx } from "../art";
import { clamp, lerp, TAU } from "../math";
import { isCalm } from "../motion";
import { watchConnection, type ConnectionSource, type ConnectionState } from "./connection";
import { findLedge } from "./ledge";

type Mode =
  | "walk"
  | "idle"
  | "hop"
  | "chase"
  | "sniff"
  | "sleep" // at home
  | "held"
  | "fly"
  | "dizzy"
  | "return"
  | "climb" // picked up, dropped, on the way back
  | "leap"
  | "game" // off to play
  | "exit"
  | "gone"
  | "hatch"; // sent away, an egg, and back

interface Point {
  x: number;
  y: number;
}
interface Walkway {
  x0: number;
  x1: number;
  y: number;
  left: number;
  right: number;
}
interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  t: number;
  life: number;
  still?: boolean;
  star?: boolean;
}

const SCALE = 0.54;
const GRAVITY = 2000;
/** Faster than this through an edge of the window, in px/s, and it is gone. */
const THROW_OUT = 950;
const STATUS_BAR = 24;
const TITLE_BAR = 32;
const GONE_KEY = "dyno.dino.gone";
const TIPS_KEY = "dyno.dino.tips";
/** The dino's own small canvas, and where its feet are on it. */
const BOX = { width: 128, height: 100, x: 64, y: 78 };
/** Pause between two everyday frames, in ms. With the wait for the next screen refresh that is about 30 a second. */
const FRAME_GAP = 25;
/** Too fast, or too close to the pointer, for that. */
const EVERY_FRAME: Mode[] = ["held", "fly", "leap"];
const AT_HOME: Mode[] = ["walk", "idle", "hop", "chase", "sniff", "sleep"];
const DINO_LABEL = "Dyno dino. Enter plays Dino Run, Delete sends it away.";
const EGG_LABEL = "Bring the dino back";

const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not remembered */
  }
};

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent: HTMLElement): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  parent.append(element);
  return element;
}

export function startDino(source: ConnectionSource | undefined): void {
  // Connection windows load the same page on another route.
  if (!/^(#\/?)?$/.test(window.location.hash)) return;

  const layer = make("div", "dino-layer", document.body);
  const sky = make("canvas", "dino-sky", layer);
  const pet = make("button", "dino-pet", layer);
  const body = make("canvas", "", pet);
  const bubble = make("div", "dino-say", layer);
  const toast = make("div", "dino-toast", layer);
  const menu = make("div", "dino-menu", layer);
  const skyContext = sky.getContext("2d");
  const bodyContext = body.getContext("2d");
  if (!skyContext || !bodyContext) return layer.remove();

  layer.hidden = true;
  sky.hidden = true;
  pet.type = "button";
  bubble.setAttribute("aria-hidden", "true");
  toast.hidden = true;
  toast.setAttribute("role", "status");
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Dino");
  make("span", "", toast).textContent = "It’s gone. It left an egg above your connection, just in case.";
  const undo = make("button", "", toast);
  undo.type = "button";
  undo.textContent = "Bring it back";

  let mode: Mode = read(GONE_KEY) === "1" ? "gone" : "idle";
  let t = 0; // seconds in this mode
  let wait = 1;
  let x = 0,
    y = 0,
    vx = 0,
    vy = 0;
  let rotation = 0,
    spin = 0,
    facing = 1,
    phase = 0,
    squash = 0;
  let target = 0,
    ideas = 0,
    bounces = 0;
  let thrown = false,
    landedHome = false,
    arrived = false;
  let from: Point = { x: 0, y: 0 };
  const look: Point = { x: 0, y: 0 };
  const cursor: Point = { x: 400, y: 300 };
  let hold: { x: number; y: number; moved: boolean; trail: { at: number; x: number; y: number }[] } | null = null;
  let bits: Bit[] = [];
  let sayLeft = 0;
  let quietUntil = 0;
  let toastTimer = 0;
  let tips = Number(read(TIPS_KEY)) || 0;
  let connection: ConnectionState = "none";
  let connectionId: string | null | undefined;
  let game: Window | null = null;
  let walkway: Walkway | null = null;
  let measuredAt = -Infinity;

  /* ---------- helpers ---------- */
  const home = (): Walkway => walkway ?? { x0: 20, x1: 20, y: window.innerHeight - 60, left: 0, right: 40 };
  const floor = () => window.innerHeight - STATUS_BAR;
  const nest = () => ({ x: home().x1 + 6, y: home().y });
  const isHome = () => AT_HOME.includes(mode);
  /** Nobody is looking: Dyno is not the window in use, there is no connection, or somebody is typing. */
  const isQuiet = () => connection === "none" || performance.now() < quietUntil || !document.hasFocus();

  function measure(now: number) {
    if (now - measuredAt < 100) return;
    measuredAt = now;
    const ledge = findLedge();
    walkway = ledge && { ...ledge, x0: ledge.left + 22, x1: ledge.right - 22 };
  }
  function enter(next: Mode, seconds = 0) {
    mode = next;
    t = 0;
    wait = seconds;
    arrived = false;
    wake();
  }
  function say(text: string, seconds = 1.9) {
    bubble.textContent = text;
    bubble.classList.add("is-on");
    sayLeft = seconds;
  }
  function puff(px: number, py: number, count: number, colors: string[], power = 120) {
    if (isCalm()) return;
    for (let i = 0; i < count; i++) {
      bits.push({
        x: px,
        y: py,
        vx: (Math.random() - 0.5) * power * 2,
        vy: -Math.random() * power,
        color: pick(colors),
        r: 1.2 + Math.random() * 1.8,
        t: 0,
        life: 0.3 + Math.random() * 0.4,
      });
    }
  }
  const trail = (color: string) => {
    if (!isCalm()) bits.push({ x, y: y - 12, vx: 0, vy: 0, color, r: 2.2, t: 0, life: 0.32, still: true });
  };

  /* ---------- what it does when nobody bothers it: mostly nap ---------- */
  function nextIdea() {
    const { x0, x1 } = home();
    if (isCalm() || isQuiet()) return enter("sleep", 12);
    if (++ideas > 6) {
      ideas = 0;
      return enter("sleep", 25 + Math.random() * 45);
    }
    const roll = Math.random();
    if (roll < 0.5) {
      target = lerp(x0, x1, Math.random());
      return enter("walk");
    }
    if (roll < 0.62) return enter("hop", 0.9);
    if (roll < 0.74) return enter("chase", 2.6);
    if (roll < 0.86) return enter("sniff", 1.8);
    enter("idle", 1.4 + Math.random() * 2);
  }
  function connectionChanged(state: ConnectionState, id: string | null) {
    const first = connectionId === undefined;
    const changed = connectionId !== id || connection !== state;
    connection = state;
    connectionId = id;
    if (first || !changed || !isHome()) return;
    ideas = 0;
    if (state === "production") {
      quietUntil = 0;
      say(pick(["Production. Nobody move.", "Hard hat on.", "Is this the right one? Check again."]), 2.6);
      enter("idle", 1.6);
    } else if (state === "none") enter("sleep", 12);
    else enter("hop", 0.8);
  }

  /* ---------- leaving and coming back ---------- */
  function vanish() {
    write(GONE_KEY, "1");
    const px = clamp(x, 16, window.innerWidth - 16),
      py = clamp(y - 14, TITLE_BAR + 12, window.innerHeight - 40);
    bits.push({ star: true, x: px, y: py, vx: 0, vy: 0, r: 0, color: C.cream, t: 0, life: 0.9 });
    puff(px, py, 10, [C.sky, C.warn], 160);
    enter("gone");
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 7000);
  }
  function sendAway() {
    if (!isHome()) return;
    if (isCalm()) return vanish();
    say("Fine.");
    facing = -1;
    enter("exit");
  }
  function bringBack() {
    if (mode !== "gone") return;
    toast.hidden = true;
    write(GONE_KEY, "0");
    ideas = 0;
    rotation = 0;
    enter("hatch");
  }
  function play() {
    if (!isHome() && mode !== "dizzy" && mode !== "return") return;
    if (isCalm()) return openGame();
    say("Hold my batches.", 1);
    from = { x, y };
    enter("leap");
  }
  function openGame() {
    game = window.open(
      new URL("dino-run.html", window.location.href),
      "dyno-dino-run",
      `popup,width=1120,height=620,autoHideMenuBar=yes,backgroundColor=${C.bg}`,
    );
    if (!game) {
      say("My window did not open. Rude.", 3);
      return comeBack();
    }
    enter("game");
    const closed = window.setInterval(() => {
      if (!game?.closed) return;
      window.clearInterval(closed);
      game = null;
      comeBack();
    }, 400);
  }
  function comeBack() {
    rotation = 0;
    if (isCalm()) {
      x = (home().x0 + home().x1) / 2;
      return enter("sleep", 12);
    }
    x = window.innerWidth * 0.52;
    y = -20;
    vx = -190;
    vy = 60;
    spin = -6;
    bounces = 0;
    thrown = false;
    enter("fly");
  }

  /* ---------- hands on ---------- */
  pet.addEventListener("mousedown", event => event.preventDefault()); // keep the focus where the user is typing
  pet.addEventListener("pointerdown", event => {
    if (event.button !== 0 || mode === "gone" || mode === "hatch" || mode === "leap" || mode === "exit") return;
    pet.setPointerCapture(event.pointerId);
    hold = { x: event.clientX, y: event.clientY, moved: false, trail: [{ at: performance.now(), x: event.clientX, y: event.clientY }] };
  });
  pet.addEventListener("pointermove", event => {
    if (!hold) return;
    hold.trail.push({ at: performance.now(), x: event.clientX, y: event.clientY });
    if (hold.trail.length > 12) hold.trail.shift();
    if (hold.moved || Math.hypot(event.clientX - hold.x, event.clientY - hold.y) <= 5) return;
    hold.moved = true;
    pet.classList.add("is-held");
    rotation = 0;
    spin = 0;
    enter("held");
    say(pick(["This is unsupported.", "Put me down. Gently.", "I have a depth limit.", "Was this in the release notes?"]));
  });
  function letGo(cancelled: boolean) {
    if (!hold) return;
    const { moved, trail: path } = hold;
    hold = null;
    pet.classList.remove("is-held");
    if (!moved) {
      if (!cancelled) play();
      return;
    }
    const now = performance.now(),
      last = path[path.length - 1],
      old = path.find(point => now - point.at < 90) ?? last;
    const seconds = Math.max(0.016, (last.at - old.at) / 1000),
      stopped = now - last.at > 70;
    vx = stopped ? 0 : (last.x - old.x) / seconds;
    vy = stopped ? 0 : (last.y - old.y) / seconds;
    const speed = Math.hypot(vx, vy),
      limit = Math.min(1, 3200 / Math.max(1, speed));
    vx *= limit;
    vy *= limit;
    if (speed > 1300) say(pick(["ROLLBACK!", "Uninstalliiing…", "Worth iiit!", "Unhandled exceptiooon!"]), 1.2);
    spin = clamp(vx / 90, -22, 22);
    bounces = 0;
    thrown = speed > 500;
    enter("fly");
  }
  pet.addEventListener("pointerup", () => letGo(false));
  pet.addEventListener("pointercancel", () => letGo(true));
  pet.addEventListener("click", event => {
    if (mode === "gone") bringBack();
    else if (event.detail === 0) play(); // from the keyboard; the pointer already played on release
  });
  pet.addEventListener("keydown", event => {
    if (event.key === "Delete") sendAway();
  });
  pet.addEventListener("pointerenter", () => {
    if (hold || !isHome()) return;
    const slept = mode === "sleep";
    enter("idle", 2.2);
    if (tips < 3) {
      write(TIPS_KEY, String(++tips));
      say("Click me to play. Throw me out if I’m in the way.", 3.2);
    } else if (slept) say(pick(["Five more minutes.", "I was publishing.", "Yes?"]));
  });
  undo.addEventListener("click", bringBack);
  window.addEventListener(
    "pointermove",
    event => {
      cursor.x = event.clientX;
      cursor.y = event.clientY;
    },
    { passive: true },
  );
  // Somebody is working: settle down.
  window.addEventListener(
    "keydown",
    event => {
      if (!(event.target instanceof HTMLElement) || !event.target.matches("input, textarea, [contenteditable='true']")) return;
      quietUntil = performance.now() + 12_000;
      if (isHome() && mode !== "sleep") enter("sleep", 12);
    },
    { capture: true, passive: true },
  );
  // Off to another app: nap until Dyno is back in use. Focus moving into a frame inside Dyno also blurs the window.
  window.addEventListener("blur", () => {
    if (isHome() && mode !== "sleep" && !document.hasFocus()) enter("sleep", 12);
  });
  // The game does not outlive Dyno's own window.
  window.addEventListener("pagehide", () => game?.close());

  /* ---------- its menu ---------- */
  const actions: [label: string, run: () => void][] = [
    ["Play Dino Run", play],
    [
      "Take a nap",
      () => {
        quietUntil = performance.now() + 600_000;
        if (isHome()) enter("sleep", 12);
      },
    ],
    ["Send away", sendAway],
  ];
  const items = actions.map(([label, run]) => {
    const item = make("button", "", menu);
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.textContent = label;
    item.addEventListener("click", () => {
      menu.hidden = true;
      run();
    });
    return item;
  });
  pet.addEventListener("contextmenu", event => {
    event.preventDefault();
    if (!isHome()) return;
    sayLeft = 0;
    bubble.classList.remove("is-on");
    menu.hidden = false;
    menu.style.left = `${Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 4)}px`;
    menu.style.top = `${event.clientY - menu.offsetHeight}px`;
    items[0].focus();
  });
  menu.addEventListener("keydown", event => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) items[(items.indexOf(event.target as HTMLButtonElement) + step + items.length) % items.length].focus();
    else if (event.key === "Escape") {
      menu.hidden = true;
      pet.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  menu.addEventListener("focusout", event => {
    if (!menu.contains(event.relatedTarget as Node | null)) menu.hidden = true;
  });
  window.addEventListener(
    "pointerdown",
    event => {
      if (!menu.contains(event.target as Node)) menu.hidden = true;
    },
    true,
  );

  /* ---------- behaviour ---------- */
  /** Walks towards a point without its feet slipping. True on arrival. */
  function walkTo(to: number, speed: number, dt: number): boolean {
    const distance = to - x;
    facing = distance < 0 ? -1 : 1;
    phase += dt * Math.min(26, (speed * PHASE_PER_PIXEL) / SCALE);
    if (Math.abs(distance) <= speed * dt) {
      x = to;
      return true;
    }
    x += facing * speed * dt;
    return false;
  }
  function land(on: number) {
    const impact = Math.abs(vy);
    y = on;
    puff(x, y, 5, [C.muted, C.lineS], 70);
    squash = clamp(impact / 900, 0.3, 1);
    if (impact > 260 && bounces < 4) {
      vy = -impact * 0.46;
      vx *= 0.72;
      spin *= 0.6;
      bounces++;
      return;
    }
    rotation = spin = vx = vy = 0;
    landedHome = on === home().y;
    if (thrown) say(pick(["Recovered.", "Rethrown.", "Throw harder. I dare you.", "Retrying in 3…"]), 1.5);
    enter("dizzy", thrown ? 1.3 : 0.5);
  }
  function fly(dt: number) {
    const { y: ledgeY, left, right } = home(),
      before = y,
      width = window.innerWidth;
    vy += GRAVITY * dt;
    x += vx * dt;
    y += vy * dt;
    rotation += spin * dt;
    const speed = Math.hypot(vx, vy);
    if (speed > 900) trail(C.sky);
    if (x < 0 || x > width || (y < TITLE_BAR && vy < 0)) {
      if (speed > THROW_OUT && thrown && bounces < 3) return vanish();
      if (x < 12 || x > width - 12) {
        x = clamp(x, 12, width - 12);
        vx = (x < width / 2 ? 1 : -1) * Math.abs(vx) * 0.55;
        puff(x, y - 12, 5, [C.muted]);
      }
    }
    if (vy <= 0) return;
    if (before <= ledgeY && y >= ledgeY && x > left && x < right) land(ledgeY);
    else if (y >= floor()) land(floor());
  }
  function update(dt: number) {
    const { x0, x1, y: ledgeY } = home();
    t += dt;
    squash += -squash * (1 - Math.exp(-dt * 13));
    if (isHome()) {
      y = ledgeY;
      x = clamp(x, x0, x1);
    }
    switch (mode) {
      case "walk":
        if (walkTo(clamp(target, x0, x1), connection === "production" ? 15 : 32, dt)) enter("idle", 0.5 + Math.random() * 1.6);
        break;
      case "idle":
        if (Math.abs(cursor.x - x) > 30) facing = Math.sign(cursor.x - x); // keeps an eye on you
        if (t > wait) nextIdea();
        break;
      case "hop":
        y -= Math.sin(clamp(t / 0.34, 0, 1) * Math.PI) * 12 + Math.sin(clamp((t - 0.42) / 0.3, 0, 1) * Math.PI) * 7;
        if (t > wait) nextIdea();
        break;
      case "chase": {
        // after its own tail
        const was = facing;
        if (walkTo(was > 0 ? x1 : x0, 90, dt)) facing = -was;
        if (t > wait) {
          if (Math.random() < 0.4) say(pick(["Nearly had it.", "Circular reference."]), 1.2);
          enter("idle", 1);
        }
        break;
      }
      case "sniff": // inspects the connection
        if (!arrived && walkTo(x0, 32, dt)) arrived = true;
        if (arrived) {
          facing = -1;
          wait -= dt;
          if (wait < 0) enter("idle", 0.8);
        }
        break;
      case "sleep":
        if (!isCalm() && !isQuiet() && t > wait) {
          ideas = 0;
          enter("hop", 0.8);
        }
        break;
      case "held": {
        const dx = cursor.x - x,
          dy = cursor.y + 25 - y,
          follow = 1 - Math.exp(-dt * 34);
        spin += (-rotation * 90 - spin * 6 + dx * 9) * dt;
        rotation = clamp(rotation + spin * dt, -0.8, 0.8);
        x += dx * follow;
        y += dy * follow;
        break;
      }
      case "fly":
        fly(dt);
        break;
      case "dizzy":
        if (t > wait) {
          if (landedHome) enter("idle", 0.6);
          else enter("return");
        }
        break;
      case "return":
        y = floor();
        if (walkTo(clamp(x, x0 + 8, x1), clamp(Math.abs(x - x1) * 0.8, 110, 420), dt)) {
          from = { x, y };
          enter("climb");
        }
        break;
      case "climb": {
        const k = Math.min(1, t / 0.42);
        y = lerp(from.y, ledgeY, k) - Math.sin(k * Math.PI) * 22;
        if (k === 1) {
          squash = 0.5;
          enter("idle", 0.8);
        }
        break;
      }
      case "hatch":
        x = nest().x;
        y = ledgeY;
        if (t > (isCalm() ? 0 : 0.75)) {
          puff(x, y - 6, 14, [C.cream, C.sky], 120);
          squash = -0.7;
          say(pick(["Reinstalled.", "Missed me.", "Restored from backup."]), 2);
          enter("hop", 1.2);
        }
        break;
      case "exit":
        phase += (dt * 60 * PHASE_PER_PIXEL) / SCALE;
        x -= 60 * dt;
        if (x < -22) vanish();
        break;
      case "leap": {
        facing = 1;
        if (t < 0.32) {
          squash = (0.55 * t) / 0.32;
          break;
        } // wind up
        const k = Math.min(1, (t - 0.32) / 0.78);
        x = lerp(from.x, window.innerWidth * 0.52, k);
        y = lerp(from.y, -10, k) - Math.sin(k * Math.PI) * 40;
        rotation = k * TAU * 2;
        trail(Math.random() < 0.5 ? C.sky : C.warn);
        if (k === 1) {
          rotation = 0;
          openGame();
        }
        break;
      }
    }
  }

  /* ---------- drawing ---------- */
  function fitCanvas(canvas: HTMLCanvasElement, g: Ctx, width: number, height: number) {
    const ratio = window.devicePixelRatio || 1,
      w = Math.round(width * ratio),
      h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
  }
  function drawSky(g: Ctx, dt: number) {
    sky.hidden = !bits.length;
    if (sky.hidden) return;
    fitCanvas(sky, g, window.innerWidth, window.innerHeight);
    for (const bit of bits) {
      bit.t += dt;
      const left = Math.max(0, 1 - bit.t / bit.life);
      g.globalAlpha = left;
      if (bit.star) {
        const size = isCalm() ? 8 : 26 * Math.sin(Math.min(1, bit.t * 3) * Math.PI * 0.5) * left;
        g.beginPath();
        for (let i = 0; i < 8; i++) {
          const radius = i % 2 ? size * 0.22 : size,
            angle = (i * Math.PI) / 4 + bit.t * 3;
          g.lineTo(bit.x + Math.cos(angle) * radius, bit.y + Math.sin(angle) * radius);
        }
        g.closePath();
        g.fillStyle = bit.color;
        g.fill();
        g.strokeStyle = C.warn;
        g.lineWidth = 1;
        g.stroke();
        continue;
      }
      if (!bit.still) {
        bit.vy += 500 * dt;
        bit.x += bit.vx * dt;
        bit.y += bit.vy * dt;
      }
      dot(g, bit.x, bit.y, bit.r, bit.color);
    }
    g.globalAlpha = 1;
    bits = bits.filter(bit => bit.t < bit.life);
  }
  function drawEgg(g: Ctx) {
    const hatching = mode === "hatch";
    if (hatching) g.rotate(Math.sin(t * 42) * 0.22 * Math.min(1, t * 2));
    g.scale(0.9, 0.9);
    g.beginPath();
    g.moveTo(-6, -6);
    g.bezierCurveTo(-6, -17, 6, -17, 6, -6);
    g.bezierCurveTo(6, 1, -6, 1, -6, -6);
    g.fillStyle = C.cream;
    g.fill();
    g.strokeStyle = C.muted;
    g.lineWidth = 0.8;
    g.stroke();
    dot(g, -2, -9, 1.3, C.sky);
    dot(g, 2.4, -5, 1.6, C.sky);
    dot(g, -2.6, -3.6, 1, C.sky);
    if (hatching && t > 0.35)
      line(
        g,
        [
          [-5, -7],
          [-2, -9],
          [0, -6.5],
          [2, -9],
          [5, -7],
        ],
        C.bg,
        1.2,
      );
  }
  function drawPet(g: Ctx, now: number, dt: number) {
    fitCanvas(body, g, BOX.width, BOX.height);
    g.translate(BOX.x, BOX.y);
    if (mode === "gone" || mode === "hatch") return drawEgg(g);

    const flying = mode === "fly" || (mode === "leap" && t > 0.32),
      asleep = mode === "sleep";
    const moving = ["walk", "chase", "return", "exit"].includes(mode) || (mode === "sniff" && !arrived);
    const ease = Math.min(1, dt * 9);
    look.x += (clamp(((cursor.x - x) * facing) / 90, -1.6, 1.6) - look.x) * ease;
    look.y += (clamp((cursor.y - y + 28) / 90, -1.4, 1.4) - look.y) * ease;
    if (!flying && mode !== "held") {
      const ground = mode === "hop" ? home().y - y : 0;
      g.globalAlpha = 0.25;
      g.beginPath();
      g.ellipse(0, ground - 0.5, 10, 1.6, 0, 0, TAU);
      g.fillStyle = C.bg;
      g.fill();
      g.globalAlpha = 1;
    }
    const pivot = mode === "held" ? 44 : 26; // hangs from the scruff, spins about the middle
    g.save();
    g.scale(SCALE * facing, SCALE);
    g.translate(0, -pivot);
    g.rotate(rotation * facing);
    g.translate(0, pivot);
    drawDino(g, {
      phase,
      t: now / 1000,
      sq: isCalm() ? 0 : squash,
      idle: !moving && !flying,
      air: flying ? -1 : mode === "hop" && y < home().y - 1 ? 1 : 0,
      dangle: mode === "held" || mode === "fly",
      wide: mode === "held" || flying,
      asleep,
      duck: asleep || (mode === "sniff" && arrived),
      look: mode === "idle" || mode === "walk" || mode === "hop" ? look : null,
      hat: connection === "production",
    });
    g.restore();
    if (asleep) {
      for (let i = 0; i < 3; i++) {
        const k = isCalm() ? (i + 1) / 4 : (now / 2900 + i / 3) % 1;
        g.globalAlpha = Math.sin(k * Math.PI) * 0.8;
        g.font = `600 ${7 + k * 4}px ${MONO}`;
        g.fillStyle = C.muted;
        g.fillText("z", facing * 18 + k * 8, -14 - k * 19);
      }
      g.globalAlpha = 1;
    }
    if (mode === "dizzy")
      for (let i = 0; i < 3; i++) dot(g, facing * 8 + Math.cos(t * 6 + i * 2.1) * 11, -35 + Math.sin(t * 6 + i * 2.1) * 3, 1.5, C.warn);
  }
  /** Moves the button over the dino, with the small canvas lined up behind it. */
  function place(dt: number) {
    const egg = mode === "gone" || mode === "hatch";
    if (egg) {
      x = nest().x;
      y = nest().y;
    }
    pet.classList.toggle("is-egg", egg);
    pet.classList.toggle("is-hatching", mode === "hatch");
    pet.hidden = mode === "game";
    const label = egg ? EGG_LABEL : DINO_LABEL;
    if (pet.getAttribute("aria-label") !== label) pet.setAttribute("aria-label", label);
    const width = egg ? 18 : 38,
      height = egg ? 18 : 34;
    pet.style.transform = `translate(${x - width / 2}px, ${y - height}px)`;
    body.style.cssText = `width:${BOX.width}px;height:${BOX.height}px;left:${width / 2 - BOX.x}px;top:${height - BOX.y}px`;
    if (sayLeft <= 0) return;
    sayLeft -= dt;
    const w = bubble.offsetWidth,
      h = bubble.offsetHeight;
    bubble.style.transform = `translate(${clamp(x - w / 2, 6, window.innerWidth - w - 6)}px, ${clamp(y - 44 - h, TITLE_BAR + 4, window.innerHeight)}px)`;
    if (sayLeft <= 0 || pet.hidden) {
      sayLeft = 0;
      bubble.classList.remove("is-on");
    }
  }

  /* ---------- the loop: every frame in your hands or in flight, about 30 a second otherwise, a few at rest ---------- */
  let last = performance.now(),
    timer = 0,
    queued = 0;
  function frame(now: number) {
    queued = 0;
    const resting = (mode === "sleep" || mode === "gone" || mode === "game" || layer.hidden) && !bits.length && sayLeft <= 0;
    const dt = Math.min(resting ? 0.5 : 0.05, Math.max(0, now - last) / 1000);
    last = now;
    measure(now);
    // No open sidebar, no dino. In flight it may finish its trip.
    layer.hidden = !walkway && (isHome() || mode === "gone" || mode === "hatch" || mode === "game");
    if (!layer.hidden) {
      update(dt);
      drawSky(skyContext as Ctx, dt);
      place(dt);
      if (!pet.hidden) drawPet(bodyContext as Ctx, now, dt);
    }
    if (queued) return; // something just changed, and the next frame is on its way
    if (EVERY_FRAME.includes(mode)) return wake();
    timer = window.setTimeout(wake, !resting ? FRAME_GAP : mode === "sleep" && !layer.hidden ? 90 : 300);
  }
  function wake() {
    window.clearTimeout(timer);
    if (!queued) queued = window.requestAnimationFrame(frame);
  }

  if (source) watchConnection(source, connectionChanged);
  x = 60;
  wake();
}
