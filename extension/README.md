# Dyno Lens

A Chrome and Edge extension that adds a small pill bar to Dynamics 365 forms.

- **Names**: shows the logical name under each field, tab and section label. Click a name to copy it.
- **God mode**: shows hidden tabs, sections and fields, unlocks read-only fields and makes every field optional. Changed fields get a dashed outline. Switching it off restores everything without a reload.

Drag the pill bar by its logo, or by the space around its buttons, and drop it near any edge of the window. It snaps to that edge and turns vertical on the left and right. You can also focus the logo and press an arrow key to move it to that edge. The position is saved and applies in every org.

The pill bar appears only on `*.dynamics.com` pages with an open form. The extension uses your existing browser session and makes no network calls. The only thing it stores is the pill bar's position.

## Build

```sh
cd extension
npm install
npm run build   # writes the unpacked extension to dist/
npm run watch   # rebuilds on change, with source maps
```

## Load it in the browser

1. Open `edge://extensions` or `chrome://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose `extension/dist`.
4. Open a record in a model-driven app. After a rebuild, select the reload button on the extension card and refresh the page.

## Test

```sh
npm test         # unit tests with a fake Xrm
npm run lint
npm run typecheck
npm run check    # all of the above, then build
```
