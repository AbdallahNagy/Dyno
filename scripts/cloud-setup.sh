#!/usr/bin/env bash
# Prepares a Claude Code cloud session (Ubuntu 24.04) to build, test, and run
# the desktop client and the API sidecar.
#
# Environment setup script (cloud environment settings -> Setup script):
#   bash Dyno/scripts/cloud-setup.sh
#
# Safe to re-run. Needs root, npm registry, nuget.org, and the Ubuntu archive.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n==> %s\n' "$*"; }

# ─── .NET ────────────────────────────────────────────────────────────────
# builds.dotnet.microsoft.com is not reachable from cloud sessions, so the SDK
# comes from the Ubuntu archive.
if ! command -v dotnet >/dev/null 2>&1 || ! dotnet --list-sdks | grep -q '^10\.'; then
  log "Installing .NET 10 SDK"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq dotnet-sdk-10.0 >/dev/null
fi

export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
log "Restoring API solution"
dotnet restore "$REPO_DIR/api/Dyno/Dyno.sln" --verbosity quiet

# ─── Desktop ─────────────────────────────────────────────────────────────
log "Installing desktop npm dependencies"
(cd "$REPO_DIR/desktop" && npm ci --no-audit --no-fund --loglevel=error)

log "Done"
dotnet --list-sdks
dotnet --list-runtimes
node --version
