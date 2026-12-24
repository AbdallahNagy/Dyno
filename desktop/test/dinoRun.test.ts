import { describe, expect, it } from "vitest";

import { footAt, PHASE_PER_PIXEL } from "../src/dino-run/art";
import { Job, jobEvent, newRun, press, PRESETS, release, retry, step, type JobEvent, type Obstacle } from "../src/dino-run/game/sim";

const TICK = 1 / 120;

function cactus(x: number): Obstacle {
  return { id: 999, k: "c1", x, w: 14, b: 0, h: 28, rel: 1, logic: false, top: false, batches: [1], text: "Duplicate record" };
}

describe("dino walk cycle", () => {
  it("lifts a foot on its way forward and pushes it back along the ground", () => {
    for (let angle = 0.05; angle < Math.PI * 2; angle += 0.1) {
      const foot = footAt(angle);
      const movesBy = footAt(angle + 0.01).x - foot.x;
      if (foot.lift > 0.5) expect(movesBy).toBeGreaterThan(0);
      if (foot.lift === 0 && angle > Math.PI + 0.05 && angle < Math.PI * 2 - 0.05) expect(movesBy).toBeLessThan(0);
    }
  });

  it("moves a planted foot back as far as the dino walks", () => {
    const pixels = 10;
    const start = Math.PI * 1.5 - (pixels * PHASE_PER_PIXEL) / 2;
    const slid = footAt(start + pixels * PHASE_PER_PIXEL).x - footAt(start).x + pixels;
    expect(Math.abs(slid)).toBeLessThan(6); // it swings, so not exact, but it does not skate
  });
});

describe("Dino Run", () => {
  it.each(PRESETS)("finishes the $name migration and accounts for every record", (preset) => {
    const events: JobEvent["type"][] = [];
    const job = new Job(preset, 7, (event) => events.push(event.type));
    for (let i = 0; i < 100_000 && job.status === "running"; i++) job.step(0.1);

    expect(job.status).toBe("completed");
    expect(job.ok + job.failed).toBe(preset.total);
    expect(events.filter((type) => type === "done")).toHaveLength(1);
    expect(events).toContain("burst");
  });

  it("crashes into a cactus unless the dino jumps, and rolls back what it carried", () => {
    const start = () => Object.assign(newRun(1), { obs: [cactus(330)], carry: 4, carryRec: 400 });
    const idle = start();
    const jumper = start();
    press(jumper, "jump");
    for (let i = 0; i < 65; i++) {
      step(idle, TICK);
      if (i === 25) press(jumper, "jump");
      step(jumper, TICK);
    }

    expect(idle.mode).toBe("crash");
    expect(idle.carry).toBe(0);
    expect(jumper.mode).toBe("run");
    expect(jumper.carry).toBe(4);
  });

  it("starts the next attempt at once and keeps what was committed", () => {
    const run = Object.assign(newRun(1), { obs: [cactus(200)], bank: 120 });
    for (let i = 0; i < 60; i++) step(run, TICK);
    expect(run.mode).toBe("crash");

    retry(run);
    expect(run).toMatchObject({ mode: "run", bank: 120, obs: [] });
  });

  it("turns a throttled job into mud that ends", () => {
    const run = newRun(1);
    jobEvent(run, { type: "throttle", batch: 1, sec: 5 });
    expect(run.muds).toMatchObject([{ open: true }]);
    jobEvent(run, { type: "throttleEnd", batch: 1 });
    expect(run.muds).toMatchObject([{ open: false }]);
  });

  it("ducks only while the key is down", () => {
    const run = newRun(1);
    press(run, "duck");
    step(run, TICK);
    expect(run.d.duck).toBe(true);
    release(run, "duck");
    step(run, TICK);
    expect(run.d.duck).toBe(false);
  });
});
