# Dyno Lens

A Chrome and Edge extension that adds a small pill bar to Dynamics 365 forms and views. Website: [dyno.abdallahnagy.com/lens](https://dyno.abdallahnagy.com/lens/).

Get it from [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/dyno-lens/pchhjdbbohgblgafejfeamglgjcebdhk) or the [Chrome Web Store](https://chromewebstore.google.com/detail/dyno-lens/bokflbkpcblgjbgkhoomejobhiapmopo). To work on it, [build it](#build) and [load it unpacked](#load-it-in-the-browser).

- **Names**: shows the logical name under each field, tab and section label. Click a name to copy it.
- **God mode**: shows hidden tabs, sections and fields, unlocks read-only fields and makes every field optional. Switching it off restores everything without a reload.
- **Fields**: opens a popover that lists every field on the form with its display name, logical name and current value. Lookups show the record names, choices their labels and dates `YYYY-MM-DD`. The number on the button is how many fields have unsaved changes.
  - Type to search by display name or logical name.
  - Choice, multi-select choice and yes/no fields have an arrow that lists every option's label and value. The current option is highlighted.
  - **Changed** shows only the fields with unsaved changes and puts a blue dot next to their labels on the form. The dots go away when you switch back to **All**, close the popover or open another record.
  - Select a field to switch to its tab, scroll to it and focus it.
  - The search box has focus when the popover opens. The down arrow moves into the list, the up and down arrows move between fields, the right and left arrows open and close a field's options, and Esc closes the popover.

- **Open ↗**: a small menu for the table on the form, or for the view on a grid page.
  - On a form, **Maker portal** opens the table in the Default Solution in Power Apps (make.powerapps.com, or the maker portal of your cloud) in a new tab. **Dyno** opens the table in Attribute Explorer in [Dyno](https://dyno.abdallahnagy.com) desktop, through a `dyno://open?org=<org url>&table=<logical name>` link.
  - On a view, the bar shows only the logo and **Open**. The menu lists **FetchXML Builder** and **FetchXML Tester** (each opens Dyno on that view), **Maker portal** (the table's Views list in the Default Solution) and **Attribute Explorer**. Names, God mode and Fields stay on forms.
  - Maker portal needs the environment id, so it isn't available on-premises. The table's metadata id isn't in `Xrm`, so the first time you open the menu on a table, the extension reads it from the org's Web API.
  - Dyno switches to the saved connection for the org, or opens Add connection with its URL filled in. If the page keeps focus for two seconds, Dyno probably isn't installed, and the menu adds **Get Dyno**, which opens the download page. The browser may ask "Open Dyno?" the first time.
  - The up and down arrows move between items, Enter or Space opens one, and Esc closes the menu and returns focus to the button.

Drag the pill bar by its logo, or by the space around its buttons, and drop it near any edge of the window. It snaps to that edge and turns vertical on the left and right. The Fields popover and the Open menu open toward the middle of the window from whichever edge the bar is on. You can also focus the logo and press an arrow key to move it to that edge. The position is saved and applies in every org.

The pill bar appears on `*.dynamics.com` pages with an open form or a grid view (`pagetype=entitylist`). It follows view switches and opening a record without a reload. The extension uses your existing browser session. Its only request goes to the org itself: when the Open menu needs a table's metadata id, it reads just that id from the org's Web API with your session. Nothing goes anywhere else. The org URL and environment id for the Open menu come from `Xrm.Utility.getGlobalContext()`. The only thing it stores is the pill bar's position. Field values stay in the page and are never saved.

## Build

```sh
cd extension
npm install
npm run build   # writes the unpacked extension to dist/
npm run watch   # rebuilds on change, with source maps
npm run package # builds, then zips dist/ into release/dyno-lens-<version>.zip for the stores
```

## Load it in the browser

1. Open `edge://extensions` or `chrome://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose `extension/dist`.
4. Open a record or a view in a model-driven app. After a rebuild, select the reload button on the extension card and refresh the page.

## Test

```sh
npm test         # unit tests with a fake Xrm
npm run lint
npm run typecheck
npm run check    # all of the above, then build
```

## Store listing

[`store/`](store/README.md) holds the listing copy, the privacy answers, the screenshots and the release checklist for the Chrome Web Store and Edge Add-ons. `npm run screenshots` regenerates the images in Microsoft Edge with desktop's Playwright, on a fake Dynamics 365 form. The privacy policy the listings link to is [`website/src/pages/lens/privacy.astro`](../website/src/pages/lens/privacy.astro).
