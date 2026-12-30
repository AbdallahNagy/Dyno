# Code signing

**Status: not signed yet.** SignPath Foundation turned down the first application (December 2026) because the project does not yet have enough public traction (downloads, stars, forks, coverage). Apply again once that grows. Until then, leave `SIGNPATH_ORGANIZATION_ID` unset so releases go through the unsigned path, and keep the website's code signing page saying releases are unsigned. Everything below describes the setup once SignPath accepts the project.

Windows releases will be signed through [SignPath Foundation](https://signpath.org), which signs open source projects for free. Unsigned builds trip antivirus behavior detection (see issue #221): an unsigned `Dyno.exe` that downloads and runs an unsigned installer looks like a dropper. Signing also lets installed apps refuse an update that SignPath Foundation did not sign, instead of trusting only the SHA-512 in `latest.yml`.

The public policy SignPath requires is the website's [code signing page](https://dyno.abdallahnagy.com/code-signing/) (`website/src/pages/code-signing.astro`). Keep it accurate when release steps, maintainers, or what the app sends over the network change.

## How the release workflow signs

[Release Desktop](../.github/workflows/release-desktop.yml) signs only when the `SIGNPATH_ORGANIZATION_ID` repository variable is set. Without it, the workflow builds and publishes unsigned, as before.

With it, the workflow:

1. Builds the unpacked app (`electron-builder --dir`) with `win.signtoolOptions.publisherName` set to `SignPath Foundation`. That name goes into `resources/app-update.yml`, so from this release on, electron-updater checks the publisher of every update before it runs the installer.
2. Uploads `dist/win-unpacked` and sends it to SignPath with the `app` artifact configuration, which signs `Dyno.exe`, `Dyno.Api.exe` and `Dyno.McpConnector.exe`.
3. Builds the NSIS installer from the signed app (`electron-builder --prepackaged`).
4. Sends the installer to SignPath with the `installer` artifact configuration.
5. Checks every signature, then runs `scripts/refresh-update-info.mjs` to rebuild the block map and the size and SHA-512 in `latest.yml`, which signing changed.
6. Publishes the release with `gh`, with the same tag, title, notes and draft option as before.

Each signing request waits for manual approval in SignPath.

The NSIS uninstaller is built inside the installer and stays unsigned. Signing it needs a custom `win.sign` hook that calls SignPath during the build.

## One-time setup

1. Apply at <https://signpath.org/apply> for the `AbdallahNagy/Dyno` repository.
2. In SignPath, create the project with slug `Dyno` and link it to the GitHub repository as a trusted build system. Add two artifact configurations, `app` and `installer`, and paste in the XML from [`.signpath/artifact-configurations`](../.signpath/artifact-configurations). Use the `release-signing` policy and require manual approval.
3. Turn on multi-factor authentication for every maintainer, in GitHub and in SignPath.
4. In the repository, add:
   - secret `SIGNPATH_API_TOKEN`: a SignPath CI user token with submitter rights on the project,
   - variable `SIGNPATH_ORGANIZATION_ID`,
   - optional variables `SIGNPATH_PROJECT_SLUG` and `SIGNPATH_SIGNING_POLICY_SLUG`, if they differ from `Dyno` and `release-signing`.
5. Release with **Draft** checked first. Download the draft installer, check its signature (`Get-AuthenticodeSignature`), install it, and confirm that SmartScreen and antivirus stay quiet. Then publish.

## Rollback

Clearing `SIGNPATH_ORGANIZATION_ID` goes back to unsigned builds, but apps that installed a signed release will not accept them, because their `app-update.yml` requires a SignPath Foundation signature. Those users would have to reinstall from the website. Fix signing instead of rolling back.
