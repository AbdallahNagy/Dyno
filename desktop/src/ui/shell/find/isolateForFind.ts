/**
 * Marks everything outside `scope` inert, so Chromium's find skips it: the title bar, the
 * sidebar, the tab strip, the status bar, and the find bar's own input. Chromium finds text
 * in input values and, after the first request, looks again at the live page on every
 * Next and Previous, so the scope must be in place during each request. Returns a function
 * that removes exactly what this call added.
 */
export function isolateForFind(scope: HTMLElement): () => void {
  const changed: Element[] = [];
  let node: Element = scope;
  while (node.parentElement && node !== node.ownerDocument.body) {
    const parent: HTMLElement = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || sibling.hasAttribute("inert")) continue;
      sibling.setAttribute("inert", "");
      changed.push(sibling);
    }
    node = parent;
  }
  return () => {
    for (const element of changed) element.removeAttribute("inert");
  };
}
