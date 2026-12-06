const fs = op.require("fs");
const path = op.require("path");

const DEFAULT_SHAPES_PATH = "slides_studio/slide-studio-app/gsap/shapes.js";
const FILE_HEADER = `/**
 * Camera shape SVG path registry (16:9 coordinate space: 0 0 1920 1080).
 * Managed by Ops.Extension.Standalone.SlideStudio.AddCameraShape.
 */
`;

// Inputs
const inFilePath = op.inString("Shapes File Path", DEFAULT_SHAPES_PATH);
const inShapeName = op.inString("Shape Name", "");
const inSvgData = op.inStringEditor("SVG / Path Data", "");
const inOverwrite = op.inBool("Overwrite Existing", true);
const inAddShape = op.inTriggerButton("Add Shape");
const inReload = op.inTriggerButton("Reload");

// Outputs
const outShapes = op.outObject("Shapes", {});
const outShapeNames = op.outArray("Shape Names", []);
const outOnSaved = op.outTrigger("On Saved");
const outStatus = op.outString("Status", "");
const outError = op.outString("Error", "");

op.setPortGroup("File", [inFilePath, inReload]);
op.setPortGroup("Shape", [inShapeName, inSvgData, inOverwrite, inAddShape]);

function resolveShapesPath(rawPath) {
    const target = (rawPath || "").trim() || DEFAULT_SHAPES_PATH;
    if (path.isAbsolute(target)) {
        return target;
    }
    return path.resolve(process.cwd(), target);
}

function extractPathData(rawInput) {
    if (!rawInput || typeof rawInput !== "string") return "";
    const trimmed = rawInput.trim();
    if (!trimmed) return "";

    // Extract d="..." from <path ...> or full <svg>...</svg>
    if (trimmed.includes("<")) {
        const pathTagMatch = trimmed.match(/<path\b[^>]*\bd\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        if (pathTagMatch) {
            return (pathTagMatch[1] || pathTagMatch[2] || "").trim();
        }
        return "";
    }

    // Extract from CSS path("...")
    if (trimmed.startsWith("path(")) {
        const cssMatch = trimmed.match(/^path\(\s*["']?([\s\S]*?)["']?\s*\)$/);
        return cssMatch ? cssMatch[1].trim() : "";
    }

    return trimmed;
}

function parseShapesFile(filePath) {
    if (!fs.existsSync(filePath)) {
        return {};
    }
    const content = fs.readFileSync(filePath, "utf8");
    const match = content.match(/export\s+const\s+CAMERA_SHAPES\s*=\s*(\{[\s\S]*?\})\s*;?/);
    if (!match) {
        throw new Error("Could not find 'export const CAMERA_SHAPES = { ... };' in shapes file.");
    }
    return JSON.parse(match[1]);
}

function writeShapesFile(filePath, shapes) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const serialized = `${FILE_HEADER}export const CAMERA_SHAPES = ${JSON.stringify(shapes, null, 2)};\n`;
    fs.writeFileSync(filePath, serialized, "utf8");
}

function publishOutputs(shapes, statusMsg) {
    outShapes.set(shapes);
    outShapeNames.set(Object.keys(shapes));
    outStatus.set(statusMsg);
    outError.set("");
}

function notifyBrowserReload() {
    if (typeof BroadcastChannel === "undefined") return;
    try {
        const bc = new BroadcastChannel("cameraShapes_channel");
        bc.postMessage({ type: "reloadShapes" });
        bc.close();
    } catch (_err) {
        // Ignore when running outside browser/Electron context
    }
}

function reloadShapes() {
    try {
        const filePath = resolveShapesPath(inFilePath.get());
        const shapes = parseShapesFile(filePath);
        publishOutputs(shapes, `Loaded ${Object.keys(shapes).length} shapes from ${filePath}`);
    } catch (err) {
        outError.set(err.message || String(err));
        outStatus.set("Error loading shapes");
    }
}

function addShape() {
    try {
        const filePath = resolveShapesPath(inFilePath.get());
        const name = (inShapeName.get() || "").trim();
        if (!name) {
            throw new Error("Shape Name is required.");
        }

        const pathData = extractPathData(inSvgData.get());
        if (!pathData || !/^[Mm]\s*-?\d/.test(pathData)) {
            throw new Error("Valid SVG path 'd' data (or <path d=\"...\">) is required.");
        }

        const shapes = parseShapesFile(filePath);
        if (Object.prototype.hasOwnProperty.call(shapes, name) && !inOverwrite.get()) {
            throw new Error(`Shape "${name}" already exists and Overwrite Existing is disabled.`);
        }

        shapes[name] = pathData;
        writeShapesFile(filePath, shapes);
        publishOutputs(shapes, `Saved shape "${name}" to ${filePath}`);
        notifyBrowserReload();
        outOnSaved.trigger();
    } catch (err) {
        outError.set(err.message || String(err));
        outStatus.set("Error saving shape");
    }
}

inReload.onTriggered = reloadShapes;
inAddShape.onTriggered = addShape;
inFilePath.onChange = reloadShapes;

op.onLoaded = reloadShapes;
reloadShapes();
