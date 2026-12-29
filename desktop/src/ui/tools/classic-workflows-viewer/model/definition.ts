import type { DefinitionPosition } from "./types";

export interface LaidOutDefinition {
  text: string;
  /** Whether line breaks were added. */
  changed: boolean;
  /** The line, from 1, that shows a place in the original. */
  lineOf: (position: DefinitionPosition) => number;
}

const INDENT = "  ";

/**
 * Dataverse returns most definitions as one line, which has no lines to number, fold or jump to. This puts each
 * element that directly follows another on its own line. Only line breaks and indents are added, never inside text or
 * a tag. A definition that has lines already stays as it is.
 */
export function layOutDefinition(xaml: string): LaidOutDefinition {
  const starts = lineStarts(xaml);
  if (starts.length > 3) return { text: xaml, changed: false, lineOf: ({ line }) => line };

  const parts: string[] = [];
  /** Where each laid-out line starts in the original. */
  const offsets = [0];
  let depth = 0;
  let written = 0;
  let previousEnd = -1;
  let previousOpened = false;

  for (let at = xaml.indexOf("<"); at >= 0; at = xaml.indexOf("<", previousEnd)) {
    const end = tagEnd(xaml, at);
    const closing = xaml.startsWith("</", at);
    const markup = xaml.startsWith("<!", at) || xaml.startsWith("<?", at);
    const opening = !closing && !markup && xaml[end - 2] !== "/";
    if (closing) depth = Math.max(0, depth - 1);
    // An element without content keeps both its tags on one line.
    if (at === previousEnd && !(closing && previousOpened)) {
      parts.push(xaml.slice(written, at), "\n", INDENT.repeat(depth));
      written = at;
      offsets.push(at);
    }

    if (opening) depth += 1;
    previousOpened = opening;
    previousEnd = end;
  }

  parts.push(xaml.slice(written));
  // The original can still have a line break of its own, such as after the declaration.
  const own = (offset: number) => starts.filter((start) => start > 0 && start <= offset).length;
  return {
    text: parts.join(""),
    changed: offsets.length > 1,
    lineOf: ({ line, position }) => {
      const offset = (starts[line - 1] ?? 0) + position - 1;
      let index = 0;
      while (index + 1 < offsets.length && offsets[index + 1]! <= offset) index += 1;
      return index + 1 + own(offset);
    },
  };
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) starts.push(match.index + match[0].length);
  return starts;
}

/** The offset after the tag, comment or instruction that starts at `at`. */
function tagEnd(text: string, at: number): number {
  const until = (mark: string) => {
    const found = text.indexOf(mark, at);
    return found < 0 ? text.length : found + mark.length;
  };
  if (text.startsWith("<!--", at)) return until("-->");
  if (text.startsWith("<![CDATA[", at)) return until("]]>");
  if (text.startsWith("<?", at)) return until("?>");
  let quote = "";
  for (let i = at + 1; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return i + 1;
  }

  return text.length;
}
