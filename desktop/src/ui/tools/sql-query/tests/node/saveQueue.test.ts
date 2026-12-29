import { describe, expect, it } from "vitest";
import type { TextFile } from "../../../../platform/desktopBridge";
import { SaveQueue } from "../../model/saveQueue";

/** The same numbers for the same seed, so that a failing run can be repeated. */
function random(seed: number) {
  let state = seed + 1;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >>> 8) % below;
  };
}

/** Files as the desktop app keeps them: one thing at a time for each, and a save must know what the file holds. */
class FakeFiles {
  held = new Map<string, string>([["a", "a0"]]);
  private busy = new Map<string, Promise<unknown>>();
  private readonly wait: () => Promise<void>;
  private readonly fails: () => boolean;
  constructor(wait: () => Promise<void>, fails: () => boolean) {
    this.wait = wait;
    this.fails = fails;
  }

  private inTurn<T>(id: string, work: () => T): Promise<T> {
    const slowWork = () => this.wait().then(work);
    const turn = (this.busy.get(id) ?? Promise.resolve()).then(slowWork, slowWork);
    this.busy.set(id, turn);
    return turn;
  }
  put(id: string, text: string, version?: string): Promise<string> {
    return this.inTurn(id, () => {
      if (this.fails()) throw new Error("drive");
      const now = this.held.get(id);
      if (version !== undefined && now !== undefined && now !== text && now !== version) throw new Error("changed");
      this.held.set(id, text);
      return text;
    });
  }
}

/** One query that is saved, saved as and sometimes given up, in random order and with random waits. */
async function play(seed: number) {
  const pick = random(seed);
  const ticks = async (count: number) => {
    for (let i = 0; i < count; i++) await Promise.resolve();
  };
  const withFailures = seed % 3 === 0;
  const files = new FakeFiles(() => ticks(pick(40)), () => withFailures && pick(6) === 0);
  const start: TextFile | null = seed % 4 === 0 ? null : { id: "a", name: "a", version: "a0" };
  const query = { file: start?.id ?? null, savedText: start ? "a0" : "" };
  let destination = "b";
  let dialog = Promise.resolve();
  const queue = new SaveQueue(start, {
    write: ({ id, version }, text) => files.put(id, text, version),
    saveAs: async (text) => {
      const id = destination;
      const cancelled = pick(5) === 0;
      // Windows shows one dialog at a time, and blocks Dyno until it closes.
      dialog = dialog.then(() => ticks(pick(10)));
      await dialog;
      return cancelled ? null : { id, name: id, version: await files.put(id, text) };
    },
    onSaved: ({ id }, text) => Object.assign(query, { file: id, savedText: text }),
    onReplaced: () => undefined,
  });

  const saves: { text: string; asNew: boolean; wanted: boolean; result: Promise<string | null> }[] = [];
  for (let i = 1; i <= 8; i++) {
    destination = ["a", "b", "c"][pick(3)]!;
    const asNew = pick(3) === 0;
    const wanted = asNew || pick(6) > 0;
    const text = `text ${i}`;
    const saving = asNew ? queue.saveAs(text) : queue.save(text, () => wanted);
    const result = saving.then((file) => file?.id ?? null, (error: Error) => `failed: ${error.message}`);
    saves.push({ text, asNew, wanted, result });
    // The user is never so fast that one key press runs into the next.
    await ticks(5 + pick(30));
  }
  const results = await Promise.all(saves.map(async (save) => ({ ...save, result: await save.result })));
  return { files, query, start, results };
}

describe("SaveQueue", () => {
  it("puts each text in the file the query had when the user saved, whatever answers first", async () => {
    for (let seed = 0; seed < 5_000; seed++) {
      const { files, query, start, results } = await play(seed);
      const about = `seed ${seed}: ${JSON.stringify(results)} ${JSON.stringify([...files.held])}`;
      const isFile = (result: string | null) => result !== null && !result.startsWith("failed");

      // Where a save belongs: the file of the last Save as… before it that worked.
      let own = start?.id ?? null;
      const newest = new Map<string, string>(start ? [["a", "a0"]] : []);
      for (const { text, asNew, wanted, result } of results) {
        if (!wanted) expect(result, about).toBeNull();
        if (isFile(result)) {
          if (asNew || own === null) own = result;
          else expect(result, about).toBe(own);
          newest.set(result!, text);
        }
        // Only a drive that fails may make a save fail. Dyno must not take its own saves for someone else's.
        if (result?.startsWith("failed")) expect([result, seed % 3], about).toEqual(["failed: drive", 0]);
      }
      for (const [id, text] of newest) expect(files.held.get(id), about).toBe(text);
      // The query is where the last Save as… put it, and what it calls saved is in the file.
      expect(query.file, about).toBe(own);
      if (query.file) expect(query.savedText, about).toBe(files.held.get(query.file));
    }
  });

  it("leaves the saves of SQL that is gone with their own file", async () => {
    const written: string[] = [];
    const shown: string[] = [];
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    const queue = new SaveQueue({ id: "a", name: "a", version: "1" }, {
      write: async ({ id, version }, text) => {
        await gate;
        written.push(`${id}@${version}: ${text}`);
        return text;
      },
      saveAs: async () => null,
      onSaved: ({ id }, text) => void shown.push(`${id}: ${text}`),
      onReplaced: () => undefined,
    });
    const saves = [queue.save("one"), queue.save("two")];
    queue.startOver({ id: "b", name: "b", version: "9" });
    saves.push(queue.save("three"));
    go();
    await Promise.all(saves);
    expect(written.sort()).toEqual(["a@1: one", "a@one: two", "b@9: three"]);
    expect(shown).toEqual(["b: three"]);
  });
});
