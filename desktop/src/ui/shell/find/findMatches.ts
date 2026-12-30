/**
 * Find in tab works on the renderer's own DOM: it collects the matching text as ranges and paints
 * them with the CSS Custom Highlight API. Nothing in the page changes and focus never moves, so the
 * find input keeps the caret while the user types.
 */

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA"]);

export const FIND_HIGHLIGHT = "dyno-find";
export const FIND_ACTIVE_HIGHLIGHT = "dyno-find-active";

/** Case-insensitive matches of `query` in the visible text under `scope`, in document order. */
export function findMatches(scope: HTMLElement, query: string): Range[] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const doc = scope.ownerDocument;
  const visibility = new Map<Element, boolean>();
  const isVisible = (element: Element) => {
    let visible = visibility.get(element);
    if (visible === undefined) {
      visible = element.checkVisibility?.({ visibilityProperty: true }) ?? true;
      visibility.set(element, visible);
    }
    return visible;
  };
  const walker = doc.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!node.nodeValue || !parent || SKIPPED_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      return isVisible(parent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  const ranges: Range[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? "";
    const lower = value.toLowerCase();
    // A few characters change length when lowercased; search those nodes as written.
    const haystack = lower.length === value.length ? lower : value;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
      const range = doc.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Paints every match, and the active one on top. An `active` of -1 paints no active match. */
export function paintMatches(ranges: Range[], active: number): void {
  const registry = globalThis.CSS?.highlights;
  if (!registry || typeof Highlight === "undefined") return;
  if (ranges.length === 0) {
    clearMatches();
    return;
  }
  registry.set(FIND_HIGHLIGHT, new Highlight(...ranges));
  const current = ranges[active];
  if (!current) {
    registry.delete(FIND_ACTIVE_HIGHLIGHT);
    return;
  }
  const highlight = new Highlight(current);
  highlight.priority = 1;
  registry.set(FIND_ACTIVE_HIGHLIGHT, highlight);
}

export function clearMatches(): void {
  const registry = globalThis.CSS?.highlights;
  registry?.delete(FIND_HIGHLIGHT);
  registry?.delete(FIND_ACTIVE_HIGHLIGHT);
}

/** Scrolls the match into view only when it is not already visible. */
export function revealMatch(range: Range): void {
  const element = range.startContainer.parentElement;
  element?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
