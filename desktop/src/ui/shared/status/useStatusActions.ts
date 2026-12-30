import { useContext } from "react";
import { StatusActionsContext } from "./StatusContext";

export function useStatusActions() {
  const context = useContext(StatusActionsContext);
  if (!context) {
    throw new Error("useStatusActions must be used within StatusBarProvider");
  }
  return context;
}
