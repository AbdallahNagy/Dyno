export interface Ledge {
  y: number;
  left: number;
  right: number;
}

/**
 * The line above the active connection, in the open sidebar. Null when the sidebar is collapsed to icons,
 * where a dino would cover them, and in windows without a sidebar.
 */
export function findLedge(): Ledge | null {
  const nav = document.querySelector('nav[aria-label="Tools"]:not([data-collapsed])');
  const footer = nav?.querySelector('button[aria-haspopup="menu"]')?.parentElement;
  if (!nav || !footer) return null;
  const { left, right } = nav.getBoundingClientRect();
  return { y: footer.getBoundingClientRect().top, left, right };
}
