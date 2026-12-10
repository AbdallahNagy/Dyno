# Browser extension rules

Dyno Lens is a Manifest V3 extension for Chrome and Edge. It adds a floating pill bar to Dynamics 365 forms. The tracking issue is #188.

## Layout

- `src/page/`: page-world script (`"world": "MAIN"`). This is the only code that touches `Xrm`.
- `src/page/dom.ts`: the only module that reads or changes the Dynamics 365 DOM. That DOM is unsupported, so every function there must cope with finding nothing.
- `src/content/`: isolated content script. It renders the React pill bar in a shadow root and never touches `Xrm` or the page DOM.
- `src/bridge/protocol.ts`: the typed messages between the two scripts. Validate every incoming message with its `is*` guard.
- `src/theme/tokens.ts`: colors. They mirror the dark theme in `desktop/src/ui/styles/theme.css`, and `tokens.test.ts` fails if the two drift apart. Don't put hex colors anywhere else. Lint enforces this.

## Rules

- Prefer supported `Xrm` APIs. When you need the DOM, add it to `dom.ts` with a fallback through the API.
- Any change a toggle makes must be reversible without a reload. Record an undo step for each change, the way `godMode.ts` does.
- No credentials and no storage of Dataverse data. No network calls, with one exception: `src/page/metadata.ts` may ask the org's own Web API (same origin, the page's session, read-only) for metadata that `Xrm` doesn't expose. Never call another host. Ask only for the Dynamics hosts and `storage`, which holds UI preferences such as the pill bar position.
- Tests use the fake `Xrm` in `src/test/fakeXrm.ts`, never a live environment.

## Verification

From `extension/`, run `npm run check` (typecheck, lint, test and build).
