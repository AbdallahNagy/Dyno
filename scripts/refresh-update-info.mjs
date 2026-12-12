// Brings the auto-update files back in line with an installer that was signed
// after electron-builder wrote them. Signing changes the installer's bytes, so
// the size and SHA-512 in latest.yml and the differential-download block map
// no longer match. The Release Desktop workflow runs this after SignPath signs
// Dyno-Setup.exe.
//
// Usage:
//   node scripts/refresh-update-info.mjs <installer.exe> <latest.yml>
//
// Rebuilds <installer.exe>.blockmap with electron-builder's app-builder and
// rewrites every `sha512:` and `size:` line in <latest.yml>. latest.yml lists
// only the one installer, so every hash and size in it belongs to that file.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "desktop");

export function sha512Base64(buffer) {
  return createHash("sha512").update(buffer).digest("base64");
}

/** Replaces the value of every `sha512:` and `size:` key, keeping indentation and list markers. */
export function updateLatestYml(text, { sha512, size }) {
  return text
    .replace(/^(\s*(?:-\s+)?sha512:\s*).*$/gm, `$1${sha512}`)
    .replace(/^(\s*(?:-\s+)?size:\s*).*$/gm, `$1${size}`);
}

function rebuildBlockmap(installer) {
  const requireFromDesktop = createRequire(join(desktopDir, "package.json"));
  const { appBuilderPath } = requireFromDesktop("app-builder-bin");
  execFileSync(appBuilderPath, ["blockmap", "--input", installer, "--output", `${installer}.blockmap`], {
    stdio: ["ignore", "ignore", "inherit"],
  });
}

function main(argv) {
  const [installerArg, latestArg] = argv;
  if (!installerArg || !latestArg) {
    console.error("Usage: node scripts/refresh-update-info.mjs <installer.exe> <latest.yml>");
    process.exit(2);
  }
  const installer = resolve(installerArg);
  const latest = resolve(latestArg);

  const info = { sha512: sha512Base64(readFileSync(installer)), size: statSync(installer).size };
  rebuildBlockmap(installer);

  const before = readFileSync(latest, "utf8");
  const after = updateLatestYml(before, info);
  if (!/^\s*sha512:/m.test(before)) throw new Error(`${latest} has no top-level sha512 to update`);
  writeFileSync(latest, after);
  console.log(`Updated ${latest}: size ${info.size}, sha512 ${info.sha512}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
