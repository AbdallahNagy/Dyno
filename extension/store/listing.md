# Store listing copy

Paste these into the Chrome Web Store developer dashboard and Microsoft Partner Center (Edge Add-ons). Both stores take the same text. The privacy answers and permission justifications are in [privacy.md](privacy.md).

## Name

Dyno Lens

## Short description

Chrome shows the manifest `description` as the summary (132 characters at most). Edge asks for it separately; paste the same text.

> See inside Dynamics 365 forms: logical names, god mode, every field's value and quick links, in one small pill bar.

115 characters.

## Category

- Chrome Web Store: **Developer Tools** (under Productivity).
- Edge Add-ons: **Developer tools**.

## Language

English.

## Website and support

- Website: https://dyno.abdallahnagy.com/lens/
- Support: https://github.com/AbdallahNagy/Dyno/issues
- Privacy policy: https://dyno.abdallahnagy.com/lens/privacy/

## Full description

```text
Dyno Lens adds one small pill bar to Dynamics 365 and Power Apps model-driven forms. It shows what's behind the form while you work, then gets out of the way.

NAMES
Shows the logical name under every field, tab and section label. Click a name to copy it.

GOD MODE
Shows hidden tabs, sections and fields, unlocks read-only fields and makes every field optional. Each control it changed gets a dashed outline. Switch it off and everything goes back the way it was, without a reload.

FIELDS
Lists every field on the form with its display name, logical name and current value. Lookups show the record names, choices their labels.
- Search by display name or logical name.
- See every option of a choice, multi-select choice or yes/no field, with its value. The current one is highlighted.
- The Fields button counts unsaved changes. "Changed" lists only those fields and marks them on the form.
- Select a field to jump to it.
- Works from the keyboard: arrows to move, Esc to close.

OPEN ↗
- Maker portal: opens the form's table in the Default Solution in Power Apps.
- Dyno: opens the table in Attribute Explorer in Dyno, the free desktop toolkit for Dataverse. If Dyno isn't installed, the menu offers a link to get it.

Drag the bar to any edge of the window. It remembers where you put it.

PRIVATE BY DESIGN
- No sign-in and no credentials. It uses the session you already have.
- No tracking, no analytics, no ads. It sends nothing anywhere.
- Its only request goes to your own org: the first time you open the Open menu on a table, it reads that table's metadata id from the org's Web API, so it can build the maker portal link.
- The only thing it stores is the pill bar's position.
- Field values stay in the page and are never saved.

Dyno Lens is free and open source (MIT): https://github.com/AbdallahNagy/Dyno

Dyno Lens is not made by or affiliated with Microsoft. Dynamics 365, Dataverse and Power Apps are trademarks of the Microsoft group of companies.
```

## Single purpose

Chrome asks for the extension's single purpose.

> Dyno Lens helps Dynamics 365 developers and administrators inspect the model-driven form they have open: it shows the form's logical names, reveals hidden and locked fields, lists field values, and opens the form's table in the Power Apps maker portal or the Dyno desktop app.

## Search terms (Edge)

Edge allows up to seven search terms.

Dynamics 365, Dataverse, Power Apps, logical names, god mode, model-driven app, CRM developer

## Images

All in [images/](images/). Regenerate them with `npm run screenshots` (see [README.md](README.md)).

| File | Size | Chrome Web Store | Edge Add-ons |
| --- | --- | --- | --- |
| `1-names.png` | 1280×800 | Screenshot 1 | Screenshot 1 |
| `2-god-mode.png` | 1280×800 | Screenshot 2 | Screenshot 2 |
| `3-fields.png` | 1280×800 | Screenshot 3 | Screenshot 3 |
| `4-open.png` | 1280×800 | Screenshot 4 | Screenshot 4 |
| `promo-small-440x280.png` | 440×280 | Small promo tile (required) | Small promotional tile |
| `promo-marquee-1400x560.png` | 1400×560 | Marquee promo tile (optional) | Large promotional tile (optional) |
| `../../public/icons/icon-128.png` | 128×128 | Store icon | Not used |
| `logo-300.png` | 300×300 | Not used: Chrome wants exactly 128×128 | Extension logo |

Chrome's store icon is `public/icons/icon-128.png`, the same file as the manifest icon: 96×96 artwork with 16 px of transparent padding, as Chrome recommends. Upload it in the Store listing tab.
