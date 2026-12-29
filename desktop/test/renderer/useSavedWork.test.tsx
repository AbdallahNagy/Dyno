import { act, screen, waitFor } from "@testing-library/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useSavedWork, type SavedWork } from "../../src/ui/shared/workspace";
import { ToolRuntimeContext } from "../../src/ui/shell/tool-runtime/ToolRuntimeContext";
import { renderWithProviders } from "../support/render";
import { fakeToolWork } from "../support/toolWork";

const setText = new Map<string, (text: string) => void>();
const onSaveFailed = vi.fn();
let beforeRestore = async (): Promise<void> => undefined;

function Editor({ name, work }: { name: string; work: SavedWork<string> }) {
  const [text, set] = useState(work.restored ?? "");
  const latest = useRef(text);
  latest.current = text;
  setText.set(name, set);
  const { changed } = work;
  useEffect(() => changed(() => latest.current || null), [changed, text]);
  return <output aria-label={name}>{text || "(blank)"}</output>;
}

function Tool({ name }: { name: string }) {
  const work = useSavedWork<string>({
    restore: async (data) => {
      await beforeRestore();
      return typeof data === "string" ? data : null;
    },
    onSaveFailed,
  });
  return work ? <Editor name={name} work={work} /> : <p>Loading</p>;
}

/** Each entry is an open tab, as "name@environment". */
const Tabs = ({ open }: { open: string[] }) => (
  <StrictMode>
    {open.map((tab) => {
      const [name, connectionId] = tab.split("@") as [string, string];
      return (
        <ToolRuntimeContext.Provider key={name} value={{ toolId: "demo", instanceId: name, connectionId }}>
          <Tool name={name} />
        </ToolRuntimeContext.Provider>
      );
    })}
  </StrictMode>
);

const type = (name: string, text: string) => act(() => setText.get(name)!(text));
const shown = (name: string) => screen.findByLabelText(name).then((element) => element.textContent);
const stored = (store: ReturnType<typeof fakeToolWork>) => [...store.works.values()].map(({ data, connectionId }) => `${data}@${connectionId}`).sort();

describe("useSavedWork", () => {
  it("brings back what a closed tab left, one for each tab, from the same environment first", async () => {
    const store = fakeToolWork();
    const { rerender } = renderWithProviders(<Tabs open={["a@dev", "b@qc"]} />, { bridgeOverrides: store });
    expect([await shown("a"), await shown("b")]).toEqual(["(blank)", "(blank)"]);
    type("a", "one");
    type("b", "two");
    rerender(<Tabs open={[]} />);
    expect(stored(store)).toEqual(["one@dev", "two@qc"]);

    rerender(<Tabs open={["c@dev"]} />);
    expect(await shown("c")).toBe("one");
    // "one" is open, so the next tab gets the other, even in another environment. After that there is nothing left.
    rerender(<Tabs open={["c@dev", "d@dev"]} />);
    expect(await shown("d")).toBe("two");
    rerender(<Tabs open={["c@dev", "d@dev", "e@dev"]} />);
    expect(await shown("e")).toBe("(blank)");
  });

  it("saves while the user works, and when Dyno closes", async () => {
    const store = fakeToolWork();
    renderWithProviders(<Tabs open={["a@dev"]} />, { bridgeOverrides: store });
    await shown("a");
    type("a", "one");
    expect(stored(store)).toEqual([]);
    await waitFor(() => expect(stored(store)).toEqual(["one@dev"]), { timeout: 3_000 });

    type("a", "two");
    window.dispatchEvent(new Event("beforeunload"));
    expect(stored(store)).toEqual(["two@dev"]);
  });

  it("forgets work that became nothing, and leaves alone what it cannot read", async () => {
    const store = fakeToolWork({ version: 99 });
    const { rerender } = renderWithProviders(<Tabs open={["a@dev"]} />, { bridgeOverrides: store });
    expect(await shown("a")).toBe("(blank)");
    type("a", "one");
    rerender(<Tabs open={[]} />);
    expect(store.works.size).toBe(2);

    rerender(<Tabs open={["b@dev"]} />);
    expect(await shown("b")).toBe("one");
    type("b", "");
    rerender(<Tabs open={[]} />);
    expect([...store.works.keys()]).toEqual(["earlier"]);
  });

  it("reports a failure once, and tries again with the next change", async () => {
    const store = fakeToolWork();
    let full = true;
    const saveToolWork: typeof store.saveToolWork = async (...args) => {
      if (full) throw new Error("disk full");
      await store.saveToolWork(...args);
    };
    renderWithProviders(<Tabs open={["a@dev"]} />, { bridgeOverrides: { ...store, saveToolWork } });
    await shown("a");
    const close = async () => act(async () => void window.dispatchEvent(new Event("beforeunload")));
    type("a", "one");
    await close();
    type("a", "two");
    await close();
    expect(onSaveFailed).toHaveBeenCalledOnce();

    full = false;
    await close();
    expect(stored(store)).toEqual(["two@dev"]);
  });

  it("never gives two open tabs the same work, also when one closed while it was still loading", async () => {
    const store = fakeToolWork("one");
    const waiting: (() => void)[] = [];
    beforeRestore = () => new Promise((resolve) => waiting.push(resolve));
    const { rerender } = renderWithProviders(<Tabs open={["a@dev"]} />, { bridgeOverrides: store });
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    rerender(<Tabs open={["b@dev"]} />);
    const before = waiting.length;
    await waitFor(() => expect(waiting.length).toBeGreaterThan(before));
    // "a" is gone and only now finds out. "b" has the work already.
    await act(async () => waiting.splice(0, before).forEach((go) => go()));

    beforeRestore = async () => undefined;
    rerender(<Tabs open={["b@dev", "c@dev"]} />);
    expect(await shown("c")).toBe("(blank)");
    waiting.forEach((go) => go());
    expect(await shown("b")).toBe("one");
  });

  it("gives a tab that opens while another closes what that one had last", async () => {
    const store = fakeToolWork("old");
    let hold: Promise<void> | null = null;
    const listToolWork: typeof store.listToolWork = async (toolId) => {
      const works = await store.listToolWork(toolId);
      await hold;
      return works;
    };
    const { rerender } = renderWithProviders(<Tabs open={["a@dev"]} />, { bridgeOverrides: { ...store, listToolWork } });
    expect(await shown("a")).toBe("old");
    type("a", "new");

    let release!: () => void;
    hold = new Promise((resolve) => (release = resolve));
    rerender(<Tabs open={["a@dev", "b@dev"]} />);
    await act(async () => undefined);
    rerender(<Tabs open={["b@dev"]} />);
    hold = null;
    release();
    expect(await shown("b")).toBe("new");
  });

  it("leaves work with its environment until something changes", async () => {
    const store = fakeToolWork();
    const { rerender } = renderWithProviders(<Tabs open={["a@qc"]} />, { bridgeOverrides: store });
    await shown("a");
    type("a", "one");
    rerender(<Tabs open={[]} />);

    rerender(<Tabs open={["b@dev"]} />);
    expect(await shown("b")).toBe("one");
    rerender(<Tabs open={[]} />);
    expect(stored(store)).toEqual(["one@qc"]);

    rerender(<Tabs open={["c@dev"]} />);
    await shown("c");
    type("c", "two");
    rerender(<Tabs open={[]} />);
    expect(stored(store)).toEqual(["two@dev"]);
  });
});
