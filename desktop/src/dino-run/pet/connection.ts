import type { DesktopBridge } from "../../ui/platform/desktopBridge";
import { toConnectionInfo } from "../../ui/shared/connections/connectionNaming";
import type { ConnectionSummary } from "../../ui/shared/connections/types";

export type ConnectionState = "none" | "normal" | "production";
export type ConnectionSource = Pick<
  DesktopBridge,
  "listConnections" | "getActiveConnectionId" | "onConnectionStatusUpdate" | "onConnectionsUpdated"
>;

/** Reports the active connection now and after every change. All the dino knows of it is whether it is production. */
export function watchConnection(source: ConnectionSource, onChange: (state: ConnectionState, id: string | null) => void): void {
  let connections: ConnectionSummary[] = [];
  let activeId: string | null = null;
  let heardFromMain = false;
  const report = () => {
    const active = connections.find(connection => connection.id === activeId);
    onChange(!active ? "none" : toConnectionInfo(active).environmentKind === "production" ? "production" : "normal", activeId);
  };

  source.onConnectionStatusUpdate(id => {
    heardFromMain = true;
    activeId = id;
    report();
  });
  source.onConnectionsUpdated(updated => {
    connections = updated;
    report();
  });
  void Promise.all([source.listConnections(), source.getActiveConnectionId()]).then(
    ([list, id]) => {
      connections = list;
      if (!heardFromMain) activeId = id;
      report();
    },
    () => undefined, // without connections the dino just sleeps
  );
}
