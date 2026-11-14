#!/bin/bash
# Skopíruje nový binár z hlavnej appky do všetkých klonov v /Applications.
# Je to to isté, čo robí `update_clones` v src-tauri/src/update.rs po aktualizácii:
# bez toho by `npm run release` nechal klony na starej verzii a ich lišta
# „Verzia X je už nainštalovaná (toto okno beží na Y)“ by sa po každom reštarte
# vracala donekonečna — klon by reštartoval stále ten istý starý binár.
set -euo pipefail

MAIN_BIN="/Applications/WanderHUB CC.app/Contents/MacOS/wanderhub-cc"
if [ ! -f "$MAIN_BIN" ]; then
  echo "Chýba $MAIN_BIN — najprv musí byť nainštalovaná hlavná appka." >&2
  exit 1
fi

for app in /Applications/CC*.app; do
  [ -d "$app" ] || continue
  [ -f "$app/Contents/Resources/profile.json" ] || continue
  dest="$app/Contents/MacOS/wanderhub-cc"
  tmp="$dest.new"
  # cez dočasný súbor a premenovanie, aby bežiaci klon nespadol
  cp "$MAIN_BIN" "$tmp"
  mv "$tmp" "$dest"
  xattr -cr "$app"
  codesign --force --deep --sign - "$app" >/dev/null 2>&1 || echo "codesign zlyhal pre $app" >&2
  echo "Klon aktualizovaný: $app"
done
