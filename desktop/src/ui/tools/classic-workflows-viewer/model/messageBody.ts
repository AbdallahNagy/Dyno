import type { StepValue } from "./types";

// Run-time values stand as one private-use character each while the HTML around them is read.
const FIRST_PLACEHOLDER = 0xe000;
const LAST_PLACEHOLDER = 0xf8ff;

const BLOCKS = new Set([
  "ADDRESS", "ARTICLE", "BLOCKQUOTE", "CENTER", "DIV", "DL", "DT", "DD", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6",
  "HEADER", "HR", "LI", "OL", "P", "PRE", "SECTION", "TABLE", "TR", "UL",
]);
const SKIPPED = new Set(["SCRIPT", "STYLE", "HEAD", "TITLE", "TEMPLATE", "NOSCRIPT"]);

/** One line of a message: text and run-time values, in order. */
export type BodyLine = (string | StepValue)[];

/**
 * An email body as readable text. The parts are joined before the HTML is read, because a tag or a link can be
 * spread over several of them. The HTML goes through a document that runs nothing and loads nothing.
 */
export function messageLines(value: StepValue): BodyLine[] {
  const parts = value.kind === "join" ? (value.items ?? []) : [value];
  const tokens: StepValue[] = [];
  const places = new Map<string, string>();
  const html = parts
    .map((part) => {
      if (part.kind === "literal") return (part.text ?? "").replace(/[\ue000-\uf8ff]/g, "");
      // The same value gets the same character, so a link whose text is its own address is seen as one.
      const key = JSON.stringify(part);
      let place = places.get(key);
      if (!place && FIRST_PLACEHOLDER + tokens.length <= LAST_PLACEHOLDER) {
        place = String.fromCharCode(FIRST_PLACEHOLDER + tokens.length);
        places.set(key, place);
        tokens.push(part);
      }

      return place ?? "";
    })
    .join("");

  const text = tidy(designerLinks(readText(new DOMParser().parseFromString(html, "text/html").body)));
  return text.split("\n").map((line) => withTokens(line, tokens));
}

/** The designer keeps a dynamic link as its own markup, encoded inside the message. */
function designerLinks(text: string): string {
  return text.replace(
    /<hyperlink>\s*<name>([\s\S]*?)<\/name>\s*<value>([\s\S]*?)<\/value>\s*<\/hyperlink>/gi,
    (_, name: string, address: string) => link(name.trim(), address.trim()),
  );
}

function link(name: string, address: string): string {
  if (!address || name === address) return name || address;
  return name ? `${name} (${address})` : address;
}

function readText(node: Node): string {
  let text = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += (child.nodeValue ?? "").replace(/[ \t\r\n\f]+/g, " ");
      continue;
    }

    if (!(child instanceof Element) || SKIPPED.has(child.tagName)) continue;
    const inner = readText(child);
    if (child.tagName === "BR") text += "\n";
    else if (child.tagName === "A") text += link(inner.trim(), child.getAttribute("href")?.trim() ?? "");
    else if (child.tagName === "IMG") text += `[Image: ${child.getAttribute("alt") || child.getAttribute("src") || "no name"}]`;
    else if (child.tagName === "TD" || child.tagName === "TH") text += `${inner} `;
    else if (child.tagName === "LI") text += `\n- ${inner.trim()}\n`;
    else if (BLOCKS.has(child.tagName)) text += `\n${inner}\n`;
    else text += inner;
  }

  return text;
}

function tidy(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.trim().replace(/ {2,}/g, " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function withTokens(line: string, tokens: readonly StepValue[]): BodyLine {
  return line
    .split(/([\ue000-\uf8ff])/)
    .filter((part) => part !== "")
    .map((part) => tokens[part.charCodeAt(0) - FIRST_PLACEHOLDER] ?? part);
}

const LONG_AFTER_LINES = 12;
const CHARACTERS_PER_LINE = 100;

/** Whether a body takes more than about twelve lines on screen. */
export function isLongBody(lines: readonly BodyLine[]): boolean {
  const length = (line: BodyLine) => line.reduce((sum, part) => sum + (typeof part === "string" ? part.length : 20), 0);
  return lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(length(line) / CHARACTERS_PER_LINE)), 0) > LONG_AFTER_LINES;
}
