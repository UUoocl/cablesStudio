# Ops.Extension.Standalone.MacOs.Hid.MouseController

Generates synthetic OS-level mouse movements, clicks, drags, and scrolling events across all macOS displays using native CoreGraphics event generation.

---

## Features
- **Cursor Positioning**: Moves cursor to absolute coordinates (`x`, `y`).
- **Click & Drag**: Supports left, right, and center mouse down/up/click/drag actions.
- **Scroll Wheel**: Generates vertical and horizontal scroll wheel deltas (`scrollX`, `scrollY`).
- **Cursor Context Detection**: Reads the current system-wide macOS cursor shape (`arrow`, `ibeam`, `pointingHand`, `openHand`, `closedHand`, `crosshair`, resize cursors, etc.) on emit or via `Query Cursor`.

---

## Ports

### Inputs
* **`Active`**: Enables mouse emission.
* **`Emit`**: Trigger to emit the mouse event.
* **`Query Cursor`**: Trigger to query the current system cursor context without emitting a mouse event.
* **`Mouse Object`**: Object configuring the event:
  * `{ "action": "move", "x": 500, "y": 300 }`
  * `{ "action": "click", "button": "left" }`
  * `{ "action": "scroll", "scrollY": -5 }`

### Outputs
* **`On Emitted`**: Trigger executed when emission completes.
* **`Emitted Mouse`**: Echo of the executed mouse parameters (including `cursorContext`).
* **`Cursor Context`**: Current macOS system cursor name (`arrow`, `ibeam`, `ibeamVertical`, `pointingHand`, `openHand`, `closedHand`, `crosshair`, `operationNotAllowed`, `dragLink`, `dragCopy`, `contextualMenu`, `disappearingItem`, `resizeLeftRight`, `resizeLeft`, `resizeRight`, `resizeUpDown`, `resizeUp`, `resizeDown`, `zoomIn`, `zoomOut`, `columnResize`, `rowResize`, `frameResizeVertical`, `frameResizeHorizontal`, `frameResizeDiagonalNWSE`, `frameResizeDiagonalNESW`, `other`, or `unknown`).
* **`Raw Cursor Context`**: Raw cursor metadata (`size:<w>x<h>|hotSpot:<x>,<y>|bytes:<len>|hash:<fnv1a64>` plus optional `|name:<imageName>`) for identifying `other` cursors.
* **`Running`**: `true` while the driver is loaded and active.
* **`Status`**: Current runtime status.
