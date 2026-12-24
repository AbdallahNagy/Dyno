const query = window.matchMedia("(prefers-reduced-motion: reduce)");
let calm = query.matches;
query.addEventListener("change", event => {
  calm = event.matches;
});

/** The user asked for less motion. */
export const isCalm = () => calm;
