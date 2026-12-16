# Ops.Extension.Standalone.MacOs.AppleFramework.SpeechToText

Real-time, on-device macOS Speech-to-Text operator for Cables Standalone (Electron) that works **without modifying or re-signing the Cables `.app` `Info.plist`**.

## How It Works

macOS TCC (Transparency, Consent, and Control) attributes privacy permissions to the responsible `.app` bundle. Loading `Speech.framework` in-process or spawning a bare CLI binary via `child_process.spawn` causes macOS to check the parent Electron app's `Info.plist` and crash if `NSSpeechRecognitionUsageDescription` is absent.

This operator solves that by bundling `helper/CablesSpeechHelper.app` (with `LSUIElement = true`, `NSSpeechRecognitionUsageDescription`, and `NSMicrophoneUsageDescription` in its own `Info.plist`) and launching it via LaunchServices (`open -n -a`). `CablesSpeechHelper.app` becomes its own responsible process and communicates with the op over a local authenticated `127.0.0.1` NDJSON TCP socket.

## Permissions

On first use, macOS will prompt for **Microphone** and **Speech Recognition** permissions for `CablesSpeechHelper`. No edits to `Cables.app/Contents/Info.plist` are required.

## Building the Helper App

```bash
cd ops/Ops.Extension.Standalone.MacOs.AppleFramework.SpeechToText
./build_helper.sh
```
