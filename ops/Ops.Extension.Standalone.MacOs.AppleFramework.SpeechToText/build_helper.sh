#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

APP_DIR="helper/CablesSpeechHelper.app"
MACOS_DIR="$APP_DIR/Contents/MacOS"
BIN_PATH="$MACOS_DIR/CablesSpeechHelper"

echo "Building CablesSpeechHelper.app..."

rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR"

clang++ -std=c++17 -O2 -fobjc-arc \
  -mmacosx-version-min=10.15 \
  -arch arm64 -arch x86_64 \
  helper_src/SpeechBridge_mac.mm \
  helper_src/main.mm \
  -framework AVFoundation \
  -framework Speech \
  -framework CoreAudio \
  -framework AudioToolbox \
  -framework Foundation \
  -framework AppKit \
  -o "$BIN_PATH"

cp helper_src/Info.plist "$APP_DIR/Contents/Info.plist"
chmod +x "$BIN_PATH"

codesign --force --deep --sign - "$APP_DIR"

echo "Build complete: $APP_DIR"
