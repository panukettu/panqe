#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "panqe requires macOS." >&2
  exit 1
fi

if [[ "$(uname -m)" != "arm64" ]]; then
  echo "panqe currently provides Apple Silicon (arm64) builds only." >&2
  exit 1
fi

REPO="${PANQE_REPO:-panukettu/panqe}"
VERSION="${PANQE_VERSION:-latest}"
DEST="${PANQE_INSTALL_DIR:-/Applications}"

if [[ -n "${PANQE_DMG_URL:-}" ]]; then
  URL="$PANQE_DMG_URL"
elif [[ "$VERSION" == "latest" ]]; then
  URL="https://github.com/${REPO}/releases/latest/download/macos-arm64-panqe.dmg"
else
  URL="https://github.com/${REPO}/releases/download/${VERSION}/macos-arm64-panqe.dmg"
fi

TMP="$(mktemp -d)"
MOUNT="$TMP/mnt"
cleanup() {
  hdiutil detach "$MOUNT" -quiet 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

echo "Downloading panqe (${VERSION})..."
curl -fsSL "$URL" -o "$TMP/panqe.dmg"

mkdir -p "$MOUNT"
hdiutil attach "$TMP/panqe.dmg" -nobrowse -quiet -mountpoint "$MOUNT"

APP="$(find "$MOUNT" -maxdepth 1 -name '*.app' -print -quit)"
if [[ -z "$APP" ]]; then
  echo "No .app bundle found inside DMG." >&2
  exit 1
fi

DEST_APP="${DEST%/}/panqe.app"
APP_PATTERN="^$(printf '%s' "$DEST_APP/Contents/MacOS/" | sed 's/[][\.()*^$+?{|]/\\&/g')"

if pgrep -f "$APP_PATTERN" >/dev/null 2>&1; then
  pkill -TERM -f "$APP_PATTERN" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    pgrep -f "$APP_PATTERN" >/dev/null 2>&1 || break
    sleep 0.2
  done
  pkill -KILL -f "$APP_PATTERN" 2>/dev/null || true
fi
mkdir -p "$DEST"
rm -rf "$DEST_APP"
ditto "$APP" "$DEST_APP"
xattr -dr com.apple.quarantine "$DEST_APP" 2>/dev/null || true

echo "Installed panqe to $DEST_APP"
