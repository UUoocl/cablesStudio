# ObsMouseFollowZoom

Maps OBS screen capture sources to system monitors and overlay sources to the combined monitor perimeter using an interactive Cables editor tab (`Show Editor`), then outputs `SetSceneItemTransform` batch requests to follow the mouse and zoom smoothly across all mapped monitors.

## Editor Tab (`Show Editor`)

Click **Show Editor** in the op inspector to open the mapping & live stage preview tab:
- **Monitors**: Assign an OBS source to each detected monitor and set its `Resolution Factor` (or click **Auto** to compute `sourceWidth / monitorWidth`, e.g. `2.0` on Retina displays).
- **Perimeter Overlays**: Enable any unmapped OBS source as an overlay and choose its anchor (`Full Perimeter`, `View Window`, `Top`, `Bottom`, `Left`, `Right`, `Top-Left`, `Top-Right`, `Bottom-Left`, `Bottom-Right`). `View Window` fits the overlay to the OBS canvas (`0, 0, Canvas Width × Canvas Height`) instead of the zoomed monitor perimeter.
- **Live Stage Preview**: Displays the OBS stage, mapped monitors, combined orange perimeter, deadzone box, and live cursor.
- Mappings are persisted automatically in the hidden **Store Data** port inside the patch.

## Inputs

- **Show Editor**: Opens the interactive mapping & stage preview tab in Cables.
- **Store Data**: Hidden JSON persistence port for monitor and overlay mappings.
- **Scene Name**: Target OBS scene name.
- **OBS Sources**: `sceneItems` array from `GetSceneItemList` (`ObsRequestAdvanced`).
- **Monitors**: `monitors` array from `GetMonitorList` (`ObsRequestAdvanced`).
- **Canvas Width / Canvas Height**: OBS base canvas dimensions (default `1920` × `1080`, or from `GetVideoSettings`).
- **Mouse X / Mouse Y**: Absolute system cursor coordinates (e.g. from `MacOs.Hid.MouseMonitor`).
- **Zoom Scale**: Zoom multiplier (`>= 0.05`; values `< 1.0` zoom out to fit multiple monitors in the OBS canvas).
- **Follow Mode**: `Deadzone`, `Center`, or `Edge Push`.
- **Deadzone Margin**: Normalized inner margin (`0.0–0.45`) before panning begins.
- **Deadzone Aspect**: Constrains the deadzone box aspect ratio (`Canvas`, `Vertical (9:16)`, `Vertical (4:5)`, or `Square (1:1)`), useful for keeping the deadzone inside a vertical recording crop on a landscape canvas.
- **Deadzone Behavior**: `Follow Edge` (keeps cursor at deadzone boundary) or `Recenter` (glides back to center on the cursor when exiting deadzone).
- **Smoothing**: Smoothing amount (`0` = instant, `0.01–0.99` = smooth) when `Lerp Mode` is `Off (Update Trigger)`.
- **Easing**: Motion easing curve (`Exponential`, `Ease Out Quad`, `Ease Out Cubic`, `Ease In Out Quad`, `Ease In Out Cubic`, `Ease Out Expo`).
- **Lerp Mode**: `Timer Animation` (smooth internal frame-paced timer), `OBS Batch Sleep` (single `Batch Request` with `Sleep` steps executed serially by OBS), or `Off (Update Trigger)`.
- **Animation Duration (ms)**: Duration of each lerp transition (`Timer Animation` and `OBS Batch Sleep`).
- **Animation FPS**: Frame rate (`10–120`) for generating intermediate lerp steps.
- **Clamp to Monitor**: Keeps the mapped monitor layout covering the OBS stage without black borders.
- **Vendor Mouse Request**: Appends a `CallVendorRequest` with the relative mouse position (`x`, `y`) to `Batch Request` whenever it changes.
- **Normalize Vendor Mouse**: Outputs the vendor request `x`, `y` normalized `0..1` by `Canvas Width` / `Canvas Height` instead of canvas pixels.
- **Vendor Name / Vendor Request Type / Vendor Event Name**: Target OBS vendor plugin settings (defaults: `obs-browser`, `emit_event`, `mousePosition`).
- **Debug Log**: Logs transform anomalies (reversals, large jumps, mid-tween resets, overlapping batches) to the Cables console.
- **Update**: Trigger to evaluate transforms and emit changed requests.

## Outputs

- **Batch Request**: `{ requests: [...] }` payload ready for `ObsRequest` (`Request Data`).
- **Transforms**: Array of computed transform objects (`sourceName`, `sceneItemId`, `sceneItemTransform`).
- **Perimeter Bounds**: `{ x, y, width, height }` of the combined transformed monitor perimeter.
- **Active Monitor Index**: Index of the monitor currently containing the cursor.
- **View Mouse X / View Mouse Y**: Mouse position in OBS view window coordinates (`0..Canvas Width`, `0..Canvas Height`).
- **View Mouse**: `{ x, y, normX, normY }` object with pixel and normalized (`0..1`) cursor coordinates in the OBS view window.
- **On Transform**: Trigger fired when one or more source transforms change.
