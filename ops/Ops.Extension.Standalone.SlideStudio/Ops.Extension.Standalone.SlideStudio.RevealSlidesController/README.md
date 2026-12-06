# Ops.Extension.Standalone.SlideStudio.RevealSlidesController

Headless Reveal.js slide navigation controller for `slides_studio/slide-studio-app/slide_view/slides_studio_slide_view.html`, with a built-in Cables inspector tab (`CABLES.UI.Tab`) for mapping slides to OBS scenes.

## Inputs

### Deck & Inspector
- **Show Editor** (`trigger`, hidden port): Opens the Slide-to-OBS-Scene mapping table in the Cables built-in inspector tab.
- **Store Data** (`string`, hidden port): Persists the Slide-to-OBS-Scene mapping directly in the Cables patch.
- **Deck URL** (`string`): Local path or HTTP URL to the Reveal.js presentation HTML.

### Slide Navigation
- **Get Slides** (`trigger`): Headlessly parses the Reveal.js deck (`Deck URL`) into slides, fragments, snippets, speaker notes, and embedded OBS scene attributes (`data-scene`, `<data data-scene="...">`, `data-fragment-scene`), seeding the initial Slide-to-Scene map. Also runs automatically on load when `Deck URL` is set.
- **Next Slide** / **Prev Slide** (`trigger`): Steps through the indexed slides/fragments and broadcasts navigation events.
- **Toggle Overview** (`trigger`): Toggles Reveal.js overview mode.
- **Target H / Target V / Target F** (`integer`) + **Go To Slide** (`trigger`): Jumps directly to a specific slide/fragment.

### OBS & Mapping
- **OBS Connection** (`object`): Active OBS WebSocket connection object from your OBS Connect op.
- **Auto Switch OBS Scene** (`boolean`): Automatically switches the OBS Program Scene (`SetCurrentProgramScene`) and broadcasts `CHOREOGRAPHY_UPDATE` on slide change.
- **Map Current Slide Scene** (`string`) + **Set Slide Scene** (`trigger`): Maps the active slide to an OBS scene.
- **Mappings File Path** (`string`): Optional JSON file path for sidecar persistence on disk.
- **External Slide-Scene Map** (`object`): Optional external mapping object override.

## Outputs
- **Index H / Index V / Index F** (`number`): Active slide indices.
- **Current Scene** (`string`): OBS scene mapped to the active slide.
- **Slide Notes** (`string`): Speaker notes for the active slide.
- **Slides** (`array`): Indexed slides and fragments.
- **Slide-Scene Map** (`object`): Current mapping dictionary (`{ "h,v,f": { scene } }`).
- **OBS Connected** (`boolean`): Connection status of `OBS Connection`.
- **On Slide Changed** (`trigger`): Fires on slide navigation.
- **On Scene Mapped** (`trigger`): Fires when a mapping is updated.
- **Status** (`string`): Status message.
