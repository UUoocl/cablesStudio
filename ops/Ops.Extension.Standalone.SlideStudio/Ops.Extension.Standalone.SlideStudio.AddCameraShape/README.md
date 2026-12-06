# Ops.Extension.Standalone.SlideStudio.AddCameraShape

Cables Standalone op for managing SVG camera mask shapes in `slides_studio/slide-studio-app/gsap/shapes.js` (used by `camera_shape_gsap.html` with GSAP `MorphSVGPlugin`).

## Inputs
- **Shapes File Path** (`string`): Path to `shapes.js` (default: `slides_studio/slide-studio-app/gsap/shapes.js`).
- **Shape Name** (`string`): Key name for the shape (e.g., `star`, `diamond`).
- **SVG / Path Data** (`stringEditor`): Accepts a raw SVG `d` string, CSS `path("...")`, or full `<svg>...</svg>` / `<path d="...">` markup (automatically extracts the `d` attribute).
- **Overwrite Existing** (`boolean`): When `false`, prevents overwriting an existing shape name.
- **Add Shape** (`trigger`): Validates, saves the shape to `shapes.js`, and broadcasts a reload event on `cameraShapes_channel`.
- **Reload** (`trigger`): Reloads shapes from `shapes.js`.

## Outputs
- **Shapes** (`object`): Dictionary of all registered shapes (`{ name: pathData }`).
- **Shape Names** (`array`): List of registered shape names.
- **On Saved** (`trigger`): Fires after a shape is successfully written.
- **Status** (`string`): Last status message.
- **Error** (`string`): Last validation or file I/O error.

## Notes
- Built-in shapes use a 16:9 `0 0 1920 1080` coordinate space so GSAP `MorphSVGPlugin` morphs smoothly between shapes in `camera_shape_gsap.html`.
