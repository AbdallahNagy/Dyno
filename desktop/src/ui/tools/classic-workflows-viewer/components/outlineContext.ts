import { createContext, useContext } from "react";
import type { Reference, Step } from "../model/types";
import type { ValueContext } from "../model/values";

/** What every part of the step outline needs. */
export interface Outline extends ValueContext {
  onShowDefinition: (step: Step) => void;
  onOpenChild: (child: Reference) => void;
}

export const OutlineContext = createContext<Outline | null>(null);

export function useOutline(): Outline {
  const outline = useContext(OutlineContext);
  if (!outline) throw new Error("The step outline has no context.");
  return outline;
}
