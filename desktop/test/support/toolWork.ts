import type { DesktopBridge, ToolWork } from "../../src/ui/platform/desktopBridge";

/** The desktop app's saved work, in memory. With `data`, an earlier tab already left that behind. */
export function fakeToolWork(data?: unknown): Pick<DesktopBridge, "listToolWork" | "saveToolWork" | "removeToolWork"> & { works: Map<string, ToolWork> } {
  const works = new Map<string, ToolWork>();
  let time = 0;
  const save = (id: string, connectionId: string | null, value: unknown) =>
    void works.set(id, { id, savedAt: ++time, connectionId, data: JSON.parse(JSON.stringify(value)) });
  if (data !== undefined) save("earlier", null, data);
  return {
    works,
    listToolWork: async () => [...works.values()].sort((a, b) => b.savedAt - a.savedAt),
    saveToolWork: async (_toolId, id, connectionId, value) => save(id, connectionId, value),
    removeToolWork: async (_toolId, id) => void works.delete(id),
  };
}
