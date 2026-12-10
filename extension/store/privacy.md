# Privacy practices and permissions

Answers for the Chrome Web Store **Privacy practices** tab and the Edge Add-ons **Properties** page. The public policy is at https://dyno.abdallahnagy.com/lens/privacy/ (source: `website/src/pages/lens/privacy.astro`). Keep the two in step.

## What the extension does with data

- **Reads** the open form through the page's `Xrm` client API and the form's DOM: labels, logical names, field values, the org URL and the environment id. All of it stays in the browser tab. Field values are shown in the pill bar and never stored or sent.
- **One network request**, to the org the user is already on: the first time the Open menu opens on a table, `GET <org>/api/data/v9.2/EntityDefinitions(LogicalName='<table>')?$select=MetadataId`. Same origin as the page, read-only, with the page's existing session. The answer (one id) is kept in memory for the tab and used only to build the maker portal link. See `src/page/metadata.ts`.
- **Stores** one value in `chrome.storage.local`: the pill bar's position (`{ edge, offset }`).
- Opens links the user picks: the maker portal (`make.powerapps.com` or the sovereign-cloud equivalent) in a new tab, `dyno://open?…` to start Dyno desktop, and the Dyno download page.
- No analytics, telemetry, ads, accounts or credentials. No remote code: every script is in the package.

## Permission justifications

### `storage`

> Saves where the user drags the pill bar (which window edge and how far along it), so the bar stays there on every Dynamics 365 page. Nothing else is stored.

### Host permission `https://*.dynamics.com/*`

> Dynamics 365 and Power Apps model-driven apps run on *.dynamics.com. The extension's content scripts must run on those pages to show the pill bar, read the open form's logical names and field values through the page's Xrm client API, and, when the user opens the Open menu, read the table's metadata id from that same org's Web API to build the maker portal link. It doesn't run on any other site.

### Remote code

> No, I am not using remote code. All JavaScript is bundled in the package. The extension makes no requests except one same-origin, read-only Dataverse Web API request for a table's metadata id.

## Chrome Web Store: data usage

Under **What user data do you plan to collect from users now or in the future?**, check **nothing**. Dyno Lens collects no user data: nothing leaves the browser, and the one request goes to the user's own org for public table metadata, which isn't user data and isn't sent to the developer.

Certify all three:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

Privacy policy URL: `https://dyno.abdallahnagy.com/lens/privacy/`

## Edge Add-ons

- **Does your extension access, collect or transmit personal information?** No.
- Privacy policy URL: `https://dyno.abdallahnagy.com/lens/privacy/` (Edge asks for one even when the answer is no).

## Notes for reviewers (both stores)

> Dyno Lens only runs on Dynamics 365 model-driven forms (https://*.dynamics.com). To try it, open any record in a model-driven app, such as an account in Sales Hub in a trial environment (https://trials.dynamics.com). A pill bar appears at the bottom of the form. Names shows logical names, God mode reveals hidden fields, Fields lists every field, and Open ↗ links to the maker portal or the Dyno desktop app. The extension needs no account of its own.
