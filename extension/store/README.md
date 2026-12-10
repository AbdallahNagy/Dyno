# Store listing

Everything needed to submit Dyno Lens to the Chrome Web Store and Edge Add-ons.

- [listing.md](listing.md): name, descriptions, category, single purpose and which image goes where.
- [privacy.md](privacy.md): privacy practices answers and permission justifications.
- [images/](images/): screenshots and promo tiles, generated. Don't edit them by hand.
- [screenshots/fake-dynamics.html](screenshots/fake-dynamics.html): the fake Dynamics 365 form the screenshots are taken on, with a mock `Xrm`.

## Regenerate the images

The screenshots come from the real extension, loaded into Microsoft Edge, on the fake form. Every request is answered by the script, so it needs no Dynamics 365 environment.

```sh
cd desktop && npm install      # once: the script uses desktop's Playwright
cd ../extension
npm run screenshots            # builds, then writes store/images/ and public/icons/icon-128.png
npm run screenshots -- --headed   # to watch it
```

It needs Microsoft Edge installed. Look at every image before committing.

## Release checklist

Desktop must ship the `dyno://` handler (#207) in a release before the first listing goes live, or the Open ↗ **Dyno** item has nothing to open.

1. Bump `version` in `extension/package.json`. The build copies it into the manifest. Each upload needs a higher version than the last.
2. If the UI changed, run `npm run screenshots` and commit the new images.
3. Check that [listing.md](listing.md), [privacy.md](privacy.md) and the website's [privacy page](../../website/src/pages/lens/privacy.astro) still match what the extension does, especially if permissions or requests changed.
4. `npm run check`, then `npm run package`. Upload `release/dyno-lens-<version>.zip`. Extension CI builds the same zip as the `dyno-lens-package` artifact.
5. **Chrome Web Store** ([developer dashboard](https://chrome.google.com/webstore/devconsole)): upload the zip, fill in **Store listing** and **Privacy practices** from the files here, set visibility, and submit for review.
6. **Edge Add-ons** ([Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview)): upload the same zip, fill in **Properties** and **Store listings**, and publish.
7. After the first approval, replace the placeholder store links on the website's Dyno Lens page (`storeLinks` in `website/src/pages/lens/index.astro`) and in `extension/README.md`.
