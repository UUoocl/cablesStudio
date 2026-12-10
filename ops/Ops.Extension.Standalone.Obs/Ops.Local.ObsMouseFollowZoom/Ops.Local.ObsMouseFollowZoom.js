const FOLLOW_MODES = ["Deadzone", "Center", "Edge Push"];
const DEADZONE_BEHAVIORS = ["Follow Edge", "Recenter"];
const DEADZONE_ASPECTS = ["Canvas", "Vertical (9:16)", "Vertical (4:5)", "Square (1:1)"];
const DEADZONE_ASPECT_RATIOS = {
    "Vertical (9:16)": 9 / 16,
    "Vertical (4:5)": 4 / 5,
    "Square (1:1)": 1
};
const LERP_MODES = ["Off (Update Trigger)", "Timer Animation", "OBS Batch Sleep"];
const EASING_MODES = [
    "Exponential",
    "Ease Out Quad",
    "Ease Out Cubic",
    "Ease In Out Quad",
    "Ease In Out Cubic",
    "Ease Out Expo"
];
const OVERLAY_ANCHORS = [
    "Full Perimeter",
    "View Window",
    "Top",
    "Bottom",
    "Left",
    "Right",
    "Top-Left",
    "Top-Right",
    "Bottom-Left",
    "Bottom-Right"
];

const OBS_ALIGN_TOP_LEFT = 5;

const
    inShow = op.inTriggerButton("Show Editor"),
    inStoreData = op.inString("Store Data", ""),
    inSceneName = op.inString("Scene Name", ""),
    inSources = op.inArray("OBS Sources", []),
    inMonitors = op.inArray("Monitors", []),
    inCanvasWidth = op.inInt("Canvas Width", 1920),
    inCanvasHeight = op.inInt("Canvas Height", 1080),
    inMouseX = op.inFloat("Mouse X", 0),
    inMouseY = op.inFloat("Mouse Y", 0),
    inZoomScale = op.inFloat("Zoom Scale", 1.0),
    inFollowMode = op.inDropDown("Follow Mode", FOLLOW_MODES, "Deadzone", true),
    inDeadzone = op.inFloat("Deadzone Margin", 0.2),
    inDeadzoneAspect = op.inDropDown("Deadzone Aspect", DEADZONE_ASPECTS, "Canvas", true),
    inDeadzoneBehavior = op.inDropDown("Deadzone Behavior", DEADZONE_BEHAVIORS, "Follow Edge", true),
    inSmoothing = op.inFloat("Smoothing", 0.15),
    inEasing = op.inDropDown("Easing", EASING_MODES, "Exponential", true),
    inLerpMode = op.inDropDown("Lerp Mode", LERP_MODES, "Timer Animation", true),
    inAnimDuration = op.inInt("Animation Duration (ms)", 250),
    inAnimFps = op.inInt("Animation FPS", 60),
    inClamp = op.inBool("Clamp to Monitor", true),
    inVendorMouseEnabled = op.inBool("Vendor Mouse Request", false),
    inVendorMouseNormalized = op.inBool("Normalize Vendor Mouse", false),
    inVendorName = op.inString("Vendor Name", "obs-browser"),
    inVendorRequestType = op.inString("Vendor Request Type", "emit_event"),
    inVendorEventName = op.inString("Vendor Event Name", "mousePosition"),
    inDebugLog = op.inBool("Debug Log", false),
    inUpdate = op.inTrigger("Update"),

    outBatchRequest = op.outObject("Batch Request", null),
    outTransforms = op.outArray("Transforms", []),
    outPerimeterBounds = op.outObject("Perimeter Bounds", null),
    outActiveMonitor = op.outNumber("Active Monitor Index", -1),
    outViewMouseX = op.outNumber("View Mouse X", 0),
    outViewMouseY = op.outNumber("View Mouse Y", 0),
    outViewMouse = op.outObject("View Mouse", null),
    outTrigger = op.outTrigger("On Transform");

inShow.setUiAttribs({ "hidePort": true });
inStoreData.setUiAttribs({ "hidePort": true, "greyout": true });
inFollowMode.set("Deadzone");
inFollowMode.defaultValue = "Deadzone";
inDeadzoneAspect.set("Canvas");
inDeadzoneAspect.defaultValue = "Canvas";
inDeadzoneAspect.setUiAttribs({
    tooltip: "Constrains the deadzone box aspect ratio (e.g. Vertical 9:16 for portrait recording output on a landscape canvas)."
});
inDeadzoneBehavior.set("Follow Edge");
inDeadzoneBehavior.defaultValue = "Follow Edge";
inEasing.set("Exponential");
inEasing.defaultValue = "Exponential";
inLerpMode.set("Timer Animation");
inLerpMode.defaultValue = "Timer Animation";
inZoomScale.setUiAttribs({
    tooltip: "Zoom multiplier (values < 1.0 zoom out to fit multiple monitors in the OBS canvas)."
});

let zoomLevel = 1.0;
let viewX = 0;
let viewY = 0;
let viewInitialized = false;

const tweenState = {
    startX: 0,
    startY: 0,
    startZoom: 1.0,
    targetX: 0,
    targetY: 0,
    targetZoom: 1.0,
    progress: 1.0,
    startTime: 0
};

const monitorCurrentState = {}; // monitorIndex -> { x, y, scale }
const lastSentTransforms = {}; // sceneItemId -> { positionX, positionY, scaleX, scaleY }
const lastTransformDeltas = {}; // sceneItemId -> { dx, dy, time }
let lastSentVendorMouse = null; // { x, y, normalized, vendorName, requestType, eventName }

let editorContainerId = null;
let editorState = null;
let editorTab = null;
let lastPreviewSnapshot = null;

let animTimer = null;
let animContext = null;
let lastBatchSleepEmitTime = 0;
let prevRawMouseX = null;
let prevRawMouseY = null;

function debugLog(tag, data) {
    if (!inDebugLog.get()) return;
    const ts = new Date().toISOString().slice(11, 23);
    op.log(`[ObsMouseFollowZoom ${ts}] ${tag}: ${JSON.stringify(data)}`);
}

function stopAnimationTimer() {
    if (animTimer !== null) {
        clearInterval(animTimer);
        animTimer = null;
    }
}

function computeDeadzoneBox(canvasW, canvasH, marginFrac, aspectMode) {
    const maxW = canvasW * (1 - marginFrac * 2);
    const maxH = canvasH * (1 - marginFrac * 2);
    const targetAspect = DEADZONE_ASPECT_RATIOS[aspectMode];
    let width = maxW;
    let height = maxH;
    if (targetAspect && maxW > 0 && maxH > 0) {
        if (maxW / maxH > targetAspect) {
            width = maxH * targetAspect;
        } else {
            height = maxW / targetAspect;
        }
    }
    return {
        x: (canvasW - width) / 2,
        y: (canvasH - height) / 2,
        width,
        height
    };
}

function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function applyEasing(name, t) {
    const x = clamp(t, 0, 1);
    switch (name) {
    case "Ease Out Quad":
        return 1 - (1 - x) * (1 - x);
    case "Ease Out Cubic":
        return 1 - Math.pow(1 - x, 3);
    case "Ease In Out Quad":
        return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case "Ease In Out Cubic":
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case "Ease Out Expo":
        return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
    default:
        return x;
    }
}

function parseStoreData() {
    const raw = inStoreData.get();
    if (raw && typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") {
                return {
                    monitors: (parsed.monitors && typeof parsed.monitors === "object") ? parsed.monitors : {},
                    overlays: Array.isArray(parsed.overlays) ? parsed.overlays : []
                };
            }
        } catch (e) {}
    }
    return { monitors: {}, overlays: [] };
}

function getSourcesList() {
    const raw = inSources.get();
    if (!Array.isArray(raw)) return [];
    return raw.filter((s) => s && typeof s === "object" && s.sceneItemId !== undefined);
}

function getMonitorsList() {
    const raw = inMonitors.get();
    if (!Array.isArray(raw)) return [];
    return raw.filter((m) =>
        m &&
        typeof m === "object" &&
        typeof m.monitorWidth === "number" &&
        typeof m.monitorHeight === "number" &&
        m.monitorWidth > 0 &&
        m.monitorHeight > 0
    );
}

function findSourceByName(sources, name) {
    if (!name) return null;
    for (let i = 0; i < sources.length; i++) {
        if (sources[i].sourceName === name) return sources[i];
    }
    return null;
}

function getSourceBaseDimensions(source) {
    const tf = source.sceneItemTransform || {};
    const w = (typeof tf.sourceWidth === "number" && tf.sourceWidth > 0) ? tf.sourceWidth : (tf.width || 1920);
    const h = (typeof tf.sourceHeight === "number" && tf.sourceHeight > 0) ? tf.sourceHeight : (tf.height || 1080);
    return { width: w, height: h };
}

function findActiveMonitorIndex(monitors, mouseX, mouseY) {
    if (monitors.length === 0) return -1;
    for (let i = 0; i < monitors.length; i++) {
        const m = monitors[i];
        const mx = m.monitorPositionX || 0;
        const my = m.monitorPositionY || 0;
        if (
            mouseX >= mx &&
            mouseX < mx + m.monitorWidth &&
            mouseY >= my &&
            mouseY < my + m.monitorHeight
        ) {
            return m.monitorIndex !== undefined ? m.monitorIndex : i;
        }
    }
    return monitors[0].monitorIndex !== undefined ? monitors[0].monitorIndex : 0;
}

function computeOverlayTransform(source, perimeterRect, viewRect, currentZoom, anchor) {
    const base = getSourceBaseDimensions(source);

    if (anchor === "View Window") {
        return {
            alignment: OBS_ALIGN_TOP_LEFT,
            positionX: viewRect.x,
            positionY: viewRect.y,
            scaleX: viewRect.width / base.width,
            scaleY: viewRect.height / base.height
        };
    }

    if (anchor === "Full Perimeter") {
        return {
            alignment: OBS_ALIGN_TOP_LEFT,
            positionX: perimeterRect.x,
            positionY: perimeterRect.y,
            scaleX: perimeterRect.width / base.width,
            scaleY: perimeterRect.height / base.height
        };
    }

    const scaleX = currentZoom;
    const scaleY = currentZoom;
    const w = base.width * scaleX;
    const h = base.height * scaleY;

    let x = perimeterRect.x;
    let y = perimeterRect.y;

    switch (anchor) {
    case "Top":
        x = perimeterRect.x + (perimeterRect.width - w) / 2;
        y = perimeterRect.y;
        break;
    case "Bottom":
        x = perimeterRect.x + (perimeterRect.width - w) / 2;
        y = perimeterRect.y + perimeterRect.height - h;
        break;
    case "Left":
        x = perimeterRect.x;
        y = perimeterRect.y + (perimeterRect.height - h) / 2;
        break;
    case "Right":
        x = perimeterRect.x + perimeterRect.width - w;
        y = perimeterRect.y + (perimeterRect.height - h) / 2;
        break;
    case "Top-Left":
        x = perimeterRect.x;
        y = perimeterRect.y;
        break;
    case "Top-Right":
        x = perimeterRect.x + perimeterRect.width - w;
        y = perimeterRect.y;
        break;
    case "Bottom-Left":
        x = perimeterRect.x;
        y = perimeterRect.y + perimeterRect.height - h;
        break;
    case "Bottom-Right":
        x = perimeterRect.x + perimeterRect.width - w;
        y = perimeterRect.y + perimeterRect.height - h;
        break;
    }

    return {
        alignment: OBS_ALIGN_TOP_LEFT,
        positionX: x,
        positionY: y,
        scaleX,
        scaleY
    };
}

function hasTransformChanged(sceneItemId, tf) {
    const prev = lastSentTransforms[sceneItemId];
    if (!prev) return true;
    return (
        Math.abs(prev.positionX - tf.positionX) > 0.01 ||
        Math.abs(prev.positionY - tf.positionY) > 0.01 ||
        Math.abs(prev.scaleX - tf.scaleX) > 0.0001 ||
        Math.abs(prev.scaleY - tf.scaleY) > 0.0001
    );
}

function updateTransforms() {
    const monitors = getMonitorsList();
    const sources = getSourcesList();
    if (monitors.length === 0 || sources.length === 0) return;

    const store = parseStoreData();
    const rawMouseX = inMouseX.get();
    const rawMouseY = inMouseY.get();
    if (inDebugLog.get()) {
        const invalidX = typeof rawMouseX !== "number" || Number.isNaN(rawMouseX);
        const invalidY = typeof rawMouseY !== "number" || Number.isNaN(rawMouseY);
        const zeroJump =
            (rawMouseX === 0 && rawMouseY === 0) &&
            prevRawMouseX !== null &&
            (Math.abs(prevRawMouseX) > 20 || Math.abs(prevRawMouseY) > 20);
        if (invalidX || invalidY || zeroJump) {
            debugLog("INPUT_ANOMALY", {
                rawMouseX,
                rawMouseY,
                prevRawMouseX,
                prevRawMouseY,
                rawZoom: inZoomScale.get()
            });
        }
        prevRawMouseX = rawMouseX;
        prevRawMouseY = rawMouseY;
    }
    const mouseX = rawMouseX || 0;
    const mouseY = rawMouseY || 0;
    outActiveMonitor.set(findActiveMonitorIndex(monitors, mouseX, mouseY));

    // Build list of mapped monitors
    const mappedMonitors = [];
    for (let i = 0; i < monitors.length; i++) {
        const m = monitors[i];
        const idx = String(m.monitorIndex !== undefined ? m.monitorIndex : i);
        const cfg = store.monitors[idx];
        if (!cfg || !cfg.sourceName) continue;
        const srcObj = findSourceByName(sources, cfg.sourceName);
        if (!srcObj) continue;

        let resFactor = cfg.resolutionFactor;
        if (!resFactor || resFactor <= 0) {
            const base = getSourceBaseDimensions(srcObj);
            resFactor = base.width / m.monitorWidth;
        }

        mappedMonitors.push({
            index: idx,
            x: m.monitorPositionX || 0,
            y: m.monitorPositionY || 0,
            width: m.monitorWidth,
            height: m.monitorHeight,
            source: srcObj,
            sourceName: cfg.sourceName,
            resolutionFactor: resFactor || 1.0
        });
    }

    if (mappedMonitors.length === 0) return;

    const canvasW = Math.max(1, inCanvasWidth.get() || 1920);
    const canvasH = Math.max(1, inCanvasHeight.get() || 1080);
    const stageCenterX = canvasW / 2;
    const stageCenterY = canvasH / 2;

    const rawZoom = inZoomScale.get();
    const targetZoom = Math.max(0.05, (typeof rawZoom === "number" && rawZoom > 0) ? rawZoom : 1.0);
    const smoothing = clamp(inSmoothing.get() || 0, 0, 0.99);
    const alpha = smoothing > 0 ? (1 - smoothing) : 1;
    const easing = inEasing.get() || "Exponential";

    const layoutMinX = Math.min(...mappedMonitors.map((m) => m.x));
    const layoutMaxX = Math.max(...mappedMonitors.map((m) => m.x + m.width));
    const layoutMinY = Math.min(...mappedMonitors.map((m) => m.y));
    const layoutMaxY = Math.max(...mappedMonitors.map((m) => m.y + m.height));
    const layoutW = layoutMaxX - layoutMinX;
    const layoutH = layoutMaxY - layoutMinY;

    if (!viewInitialized) {
        zoomLevel = targetZoom;
        viewX = (layoutMinX + layoutMaxX) / 2 - stageCenterX;
        viewY = (layoutMinY + layoutMaxY) / 2 - stageCenterY;
        tweenState.startX = tweenState.targetX = viewX;
        tweenState.startY = tweenState.targetY = viewY;
        tweenState.startZoom = tweenState.targetZoom = zoomLevel;
        tweenState.progress = 1.0;
        viewInitialized = true;
    }

    const mode = inFollowMode.get() || "Deadzone";
    const deadzoneAspect = inDeadzoneAspect.get() || "Canvas";
    const deadzoneBehavior = inDeadzoneBehavior.get() || "Follow Edge";
    const lerpMode = inLerpMode.get() || "Timer Animation";
    const animDurationMs = Math.max(0, inAnimDuration.get() || 0);
    const animFps = clamp(inAnimFps.get() || 60, 10, 120);
    const marginFrac = clamp(inDeadzone.get() || 0, 0, 0.45);
    const evalZoom = (lerpMode === "Off (Update Trigger)" && easing === "Exponential") ? lerp(zoomLevel, targetZoom, alpha) : targetZoom;
    const deadzoneBox = computeDeadzoneBox(canvasW, canvasH, marginFrac, deadzoneAspect);
    const bbHalfX = (deadzoneBox.width * 0.5) / evalZoom;
    const bbHalfY = (deadzoneBox.height * 0.5) / evalZoom;

    const targetViewX = mouseX - stageCenterX;
    const targetViewY = mouseY - stageCenterY;

    const refX = tweenState.progress < 1.0 ? tweenState.targetX : viewX;
    const refY = tweenState.progress < 1.0 ? tweenState.targetY : viewY;

    let desiredViewX = refX;
    let desiredViewY = refY;

    if (mode === "Center") {
        desiredViewX = targetViewX;
        desiredViewY = targetViewY;
    } else if (mode === "Edge Push") {
        if (Math.abs(targetViewX - refX) > bbHalfX) {
            desiredViewX = targetViewX - Math.sign(targetViewX - refX) * bbHalfX;
        }
        if (Math.abs(targetViewY - refY) > bbHalfY) {
            desiredViewY = targetViewY - Math.sign(targetViewY - refY) * bbHalfY;
        }
    } else {
        // Deadzone (default)
        const clampEnabled = !!inClamp.get();
        const followX = (deadzoneAspect !== "Canvas" && !clampEnabled) || (layoutW * evalZoom) > canvasW;
        const followY = (deadzoneAspect !== "Canvas" && !clampEnabled) || (layoutH * evalZoom) > canvasH;

        if (followX && Math.abs(targetViewX - refX) > bbHalfX) {
            desiredViewX = deadzoneBehavior === "Recenter"
                ? targetViewX
                : targetViewX - Math.sign(targetViewX - refX) * bbHalfX;
        } else if (!followX) {
            desiredViewX = (layoutMinX + layoutMaxX) / 2 - stageCenterX;
        }

        if (followY && Math.abs(targetViewY - refY) > bbHalfY) {
            desiredViewY = deadzoneBehavior === "Recenter"
                ? targetViewY
                : targetViewY - Math.sign(targetViewY - refY) * bbHalfY;
        } else if (!followY) {
            desiredViewY = (layoutMinY + layoutMaxY) / 2 - stageCenterY;
        }
    }

    // Clamp to combined outer perimeter if enabled
    if (inClamp.get()) {
        const limitX1 = layoutMinX - stageCenterX + stageCenterX / evalZoom;
        const limitX2 = layoutMaxX - stageCenterX - stageCenterX / evalZoom;
        const limitY1 = layoutMinY - stageCenterY + stageCenterY / evalZoom;
        const limitY2 = layoutMaxY - stageCenterY - stageCenterY / evalZoom;

        if (limitX1 <= limitX2) {
            desiredViewX = clamp(desiredViewX, limitX1, limitX2);
        } else {
            desiredViewX = (layoutMinX + layoutMaxX) / 2 - stageCenterX;
        }

        if (limitY1 <= limitY2) {
            desiredViewY = clamp(desiredViewY, limitY1, limitY2);
        } else {
            desiredViewY = (layoutMinY + layoutMaxY) / 2 - stageCenterY;
        }
    }

    const sceneName = (inSceneName.get() || "").trim();
    const frameCtx = {
        mappedMonitors,
        sources,
        store,
        sceneName,
        canvasW,
        canvasH,
        stageCenterX,
        stageCenterY,
        layoutMinX,
        layoutMinY,
        layoutW,
        layoutH,
        mouseX,
        mouseY,
        mode,
        marginFrac,
        deadzoneAspect,
        deadzoneBox,
        easing,
        animDurationMs,
        animFps
    };

    if (lerpMode === "Timer Animation") {
        if (animDurationMs <= 0) {
            stopAnimationTimer();
            viewX = desiredViewX;
            viewY = desiredViewY;
            zoomLevel = targetZoom;
            tweenState.targetX = desiredViewX;
            tweenState.targetY = desiredViewY;
            tweenState.targetZoom = targetZoom;
            tweenState.progress = 1.0;
            emitFrame(viewX, viewY, zoomLevel, frameCtx);
            return;
        }

        const targetChanged =
            Math.abs(desiredViewX - tweenState.targetX) > 0.5 ||
            Math.abs(desiredViewY - tweenState.targetY) > 0.5 ||
            Math.abs(targetZoom - tweenState.targetZoom) > 0.001;

        animContext = frameCtx;

        if (targetChanged) {
            if (inDebugLog.get() && (tweenState.progress < 1.0 || animTimer !== null)) {
                debugLog("TWEEN_RESET_TIMER", {
                    mode,
                    easing,
                    progress: Number(tweenState.progress.toFixed(3)),
                    viewX: Math.round(viewX),
                    viewY: Math.round(viewY),
                    prevTargetX: Math.round(tweenState.targetX),
                    prevTargetY: Math.round(tweenState.targetY),
                    desiredViewX: Math.round(desiredViewX),
                    desiredViewY: Math.round(desiredViewY),
                    mouseX: Math.round(mouseX),
                    mouseY: Math.round(mouseY)
                });
            }
            tweenState.startX = viewX;
            tweenState.startY = viewY;
            tweenState.startZoom = zoomLevel;
            tweenState.targetX = desiredViewX;
            tweenState.targetY = desiredViewY;
            tweenState.targetZoom = targetZoom;
            tweenState.progress = 0.0;
            tweenState.startTime = Date.now();

            if (animTimer === null) {
                const intervalMs = Math.max(8, Math.round(1000 / animFps));
                animTimer = setInterval(stepTimerAnimation, intervalMs);
                stepTimerAnimation();
            }
        } else if (animTimer === null) {
            // Update relative mouse & preview even when view is stationary
            emitFrame(viewX, viewY, zoomLevel, frameCtx);
        }
        return;
    }

    stopAnimationTimer();

    if (lerpMode === "OBS Batch Sleep") {
        const targetChanged =
            Math.abs(desiredViewX - viewX) > 0.5 ||
            Math.abs(desiredViewY - viewY) > 0.5 ||
            Math.abs(targetZoom - zoomLevel) > 0.001;

        if (!targetChanged || animDurationMs <= 0) {
            viewX = desiredViewX;
            viewY = desiredViewY;
            zoomLevel = targetZoom;
            emitFrame(viewX, viewY, zoomLevel, frameCtx);
            return;
        }

        const steps = Math.max(2, Math.round((animDurationMs / 1000) * animFps));
        const stepMs = Math.max(1, Math.round(animDurationMs / steps));
        const startX = viewX;
        const startY = viewY;
        const startZoom = zoomLevel;
        const combinedRequests = [];

        for (let s = 1; s <= steps; s++) {
            const eased = applyEasing(easing, s / steps);
            const vx = lerp(startX, desiredViewX, eased);
            const vy = lerp(startY, desiredViewY, eased);
            const z = lerp(startZoom, targetZoom, eased);
            const stepFrame = buildFrameForState(vx, vy, z, frameCtx);
            for (let r = 0; r < stepFrame.batchRequests.length; r++) {
                combinedRequests.push(stepFrame.batchRequests[r]);
            }
            if (s < steps && stepFrame.batchRequests.length > 0) {
                combinedRequests.push({
                    requestType: "Sleep",
                    requestData: { sleepMillis: stepMs }
                });
            }
        }

        viewX = desiredViewX;
        viewY = desiredViewY;
        zoomLevel = targetZoom;
        tweenState.targetX = desiredViewX;
        tweenState.targetY = desiredViewY;
        tweenState.targetZoom = targetZoom;
        tweenState.progress = 1.0;

        if (combinedRequests.length > 0) {
            const now = Date.now();
            if (inDebugLog.get() && lastBatchSleepEmitTime > 0 && (now - lastBatchSleepEmitTime) < animDurationMs) {
                debugLog("BATCH_SLEEP_OVERLAP", {
                    elapsedMs: now - lastBatchSleepEmitTime,
                    animDurationMs,
                    steps,
                    requestCount: combinedRequests.length
                });
            }
            lastBatchSleepEmitTime = now;
            outBatchRequest.set({ requests: combinedRequests });
            outTrigger.trigger();
        }
        return;
    }

    // Default: Off (Update Trigger)
    if (smoothing <= 0) {
        zoomLevel = targetZoom;
        viewX = desiredViewX;
        viewY = desiredViewY;
        tweenState.progress = 1.0;
    } else if (easing === "Exponential") {
        zoomLevel = evalZoom;
        if (Math.abs(zoomLevel - targetZoom) < 0.0005) zoomLevel = targetZoom;
        viewX = lerp(viewX, desiredViewX, alpha);
        viewY = lerp(viewY, desiredViewY, alpha);
    } else {
        const targetChanged =
            Math.abs(desiredViewX - tweenState.targetX) > 0.5 ||
            Math.abs(desiredViewY - tweenState.targetY) > 0.5 ||
            Math.abs(targetZoom - tweenState.targetZoom) > 0.001;

        if (targetChanged) {
            if (inDebugLog.get() && tweenState.progress < 1.0) {
                debugLog("TWEEN_RESET_OFF", {
                    mode,
                    easing,
                    progress: Number(tweenState.progress.toFixed(3)),
                    viewX: Math.round(viewX),
                    viewY: Math.round(viewY),
                    prevTargetX: Math.round(tweenState.targetX),
                    prevTargetY: Math.round(tweenState.targetY),
                    desiredViewX: Math.round(desiredViewX),
                    desiredViewY: Math.round(desiredViewY)
                });
            }
            tweenState.startX = viewX;
            tweenState.startY = viewY;
            tweenState.startZoom = zoomLevel;
            tweenState.targetX = desiredViewX;
            tweenState.targetY = desiredViewY;
            tweenState.targetZoom = targetZoom;
            tweenState.progress = tweenState.progress >= 1.0 ? 0.0 : Math.min(tweenState.progress, 0.25);
        }

        tweenState.progress = Math.min(1.0, tweenState.progress + alpha);
        const eased = applyEasing(easing, tweenState.progress);
        viewX = lerp(tweenState.startX, tweenState.targetX, eased);
        viewY = lerp(tweenState.startY, tweenState.targetY, eased);
        zoomLevel = lerp(tweenState.startZoom, tweenState.targetZoom, eased);
    }

    emitFrame(viewX, viewY, zoomLevel, frameCtx);
}

function stepTimerAnimation() {
    if (!animContext) {
        stopAnimationTimer();
        return;
    }

    const elapsed = Date.now() - (tweenState.startTime || Date.now());
    const duration = Math.max(1, animContext.animDurationMs || 250);
    tweenState.progress = Math.min(1.0, elapsed / duration);
    const eased = applyEasing(animContext.easing, tweenState.progress);

    viewX = lerp(tweenState.startX, tweenState.targetX, eased);
    viewY = lerp(tweenState.startY, tweenState.targetY, eased);
    zoomLevel = lerp(tweenState.startZoom, tweenState.targetZoom, eased);

    emitFrame(viewX, viewY, zoomLevel, animContext);

    if (tweenState.progress >= 1.0) {
        viewX = tweenState.targetX;
        viewY = tweenState.targetY;
        zoomLevel = tweenState.targetZoom;
        stopAnimationTimer();
    }
}

function emitFrame(vx, vy, z, ctx) {
    const frame = buildFrameForState(vx, vy, z, ctx);
    if (frame.batchRequests.length > 0) {
        outBatchRequest.set({ requests: frame.batchRequests });
        outTrigger.trigger();
    }
}

function buildFrameForState(vx, vy, z, ctx) {
    const {
        mappedMonitors,
        sources,
        store,
        sceneName,
        canvasW,
        canvasH,
        stageCenterX,
        stageCenterY,
        layoutMinX,
        layoutMinY,
        layoutW,
        layoutH,
        mouseX,
        mouseY,
        mode,
        marginFrac,
        deadzoneBox
    } = ctx;

    const computedTransforms = [];
    const batchRequests = [];

    function pushTransform(source, tf) {
        computedTransforms.push({
            sourceName: source.sourceName,
            sceneItemId: source.sceneItemId,
            sceneItemTransform: tf
        });

        if (hasTransformChanged(source.sceneItemId, tf)) {
            const prevSent = lastSentTransforms[source.sceneItemId];
            if (inDebugLog.get() && prevSent) {
                const dx = tf.positionX - prevSent.positionX;
                const dy = tf.positionY - prevSent.positionY;
                const ds = Math.max(Math.abs(tf.scaleX - prevSent.scaleX), Math.abs(tf.scaleY - prevSent.scaleY));
                const now = Date.now();
                const prevDelta = lastTransformDeltas[source.sceneItemId];
                const revX = prevDelta && (now - prevDelta.time) < 120 && Math.abs(dx) > 2 && Math.abs(prevDelta.dx) > 2 && Math.sign(dx) !== Math.sign(prevDelta.dx);
                const revY = prevDelta && (now - prevDelta.time) < 120 && Math.abs(dy) > 2 && Math.abs(prevDelta.dy) > 2 && Math.sign(dy) !== Math.sign(prevDelta.dy);
                if (revX || revY) {
                    debugLog("TRANSFORM_REVERSAL", {
                        sourceName: source.sourceName,
                        dtMs: now - prevDelta.time,
                        prevDx: Math.round(prevDelta.dx * 10) / 10,
                        dx: Math.round(dx * 10) / 10,
                        prevDy: Math.round(prevDelta.dy * 10) / 10,
                        dy: Math.round(dy * 10) / 10,
                        prevPos: [Math.round(prevSent.positionX), Math.round(prevSent.positionY)],
                        nextPos: [Math.round(tf.positionX), Math.round(tf.positionY)],
                        vx: Math.round(vx),
                        vy: Math.round(vy),
                        z: Math.round(z * 1000) / 1000
                    });
                }
                if (Math.abs(dx) > 120 || Math.abs(dy) > 120 || ds > 0.1) {
                    debugLog("TRANSFORM_JUMP", {
                        sourceName: source.sourceName,
                        dx: Math.round(dx * 10) / 10,
                        dy: Math.round(dy * 10) / 10,
                        ds: Math.round(ds * 1000) / 1000,
                        prevPos: [Math.round(prevSent.positionX), Math.round(prevSent.positionY)],
                        nextPos: [Math.round(tf.positionX), Math.round(tf.positionY)],
                        vx: Math.round(vx),
                        vy: Math.round(vy),
                        z: Math.round(z * 1000) / 1000,
                        mode,
                        lerpMode: inLerpMode.get()
                    });
                }
                lastTransformDeltas[source.sceneItemId] = { dx, dy, time: now };
            }
            lastSentTransforms[source.sceneItemId] = {
                positionX: tf.positionX,
                positionY: tf.positionY,
                scaleX: tf.scaleX,
                scaleY: tf.scaleY
            };
            const reqData = {
                sceneItemId: source.sceneItemId,
                sceneItemTransform: tf
            };
            if (sceneName) reqData.sceneName = sceneName;
            batchRequests.push({
                requestType: "SetSceneItemTransform",
                requestData: reqData
            });
        }
    }

    // 1. Transform all mapped monitor sources
    const previewMonitors = [];
    for (let i = 0; i < mappedMonitors.length; i++) {
        const mon = mappedMonitors[i];
        const targetScale = z / mon.resolutionFactor;
        const targetX = stageCenterX - (stageCenterX + vx - mon.x) * z;
        const targetY = stageCenterY - (stageCenterY + vy - mon.y) * z;

        let cur = monitorCurrentState[mon.index];
        if (!cur) {
            cur = { x: targetX, y: targetY, scale: targetScale };
            monitorCurrentState[mon.index] = cur;
        } else {
            cur.x = targetX;
            cur.y = targetY;
            cur.scale = targetScale;
        }

        pushTransform(mon.source, {
            alignment: OBS_ALIGN_TOP_LEFT,
            positionX: cur.x,
            positionY: cur.y,
            scaleX: cur.scale,
            scaleY: cur.scale
        });

        previewMonitors.push({
            sourceName: mon.sourceName,
            x: cur.x,
            y: cur.y,
            width: mon.width * z,
            height: mon.height * z
        });
    }

    // 2. Combined Outer Perimeter Bounds
    const perimeterRect = {
        x: stageCenterX - (stageCenterX + vx - layoutMinX) * z,
        y: stageCenterY - (stageCenterY + vy - layoutMinY) * z,
        width: layoutW * z,
        height: layoutH * z
    };
    outPerimeterBounds.set(perimeterRect);

    // 3. Relative mouse position in the OBS view window
    const viewMouseX = stageCenterX + (mouseX - (stageCenterX + vx)) * z;
    const viewMouseY = stageCenterY + (mouseY - (stageCenterY + vy)) * z;
    outViewMouseX.set(viewMouseX);
    outViewMouseY.set(viewMouseY);
    outViewMouse.set({
        x: viewMouseX,
        y: viewMouseY,
        normX: viewMouseX / canvasW,
        normY: viewMouseY / canvasH
    });

    if (inVendorMouseEnabled.get()) {
        const normalized = !!inVendorMouseNormalized.get();
        const vendorName = (inVendorName.get() || "obs-browser").trim();
        const vendorRequestType = (inVendorRequestType.get() || "emit_event").trim();
        const vendorEventName = (inVendorEventName.get() || "mousePosition").trim();
        const vMouseX = normalized ? (viewMouseX / canvasW) : viewMouseX;
        const vMouseY = normalized ? (viewMouseY / canvasH) : viewMouseY;
        const eps = normalized ? 0.0001 : 0.01;

        const changed = !lastSentVendorMouse ||
            Math.abs(lastSentVendorMouse.x - vMouseX) > eps ||
            Math.abs(lastSentVendorMouse.y - vMouseY) > eps ||
            lastSentVendorMouse.normalized !== normalized ||
            lastSentVendorMouse.vendorName !== vendorName ||
            lastSentVendorMouse.requestType !== vendorRequestType ||
            lastSentVendorMouse.eventName !== vendorEventName;

        if (changed && vendorName && vendorRequestType) {
            lastSentVendorMouse = {
                x: vMouseX,
                y: vMouseY,
                normalized,
                vendorName,
                requestType: vendorRequestType,
                eventName: vendorEventName
            };
            const payload = { x: vMouseX, y: vMouseY };
            const innerRequestData = vendorRequestType === "emit_event"
                ? { event_name: vendorEventName, event_data: payload }
                : payload;
            batchRequests.push({
                requestType: "CallVendorRequest",
                requestData: {
                    vendorName,
                    requestType: vendorRequestType,
                    requestData: innerRequestData
                }
            });
        }
    } else {
        lastSentVendorMouse = null;
    }

    // 4. Transform all configured perimeter / view-window overlays
    const viewRect = { x: 0, y: 0, width: canvasW, height: canvasH };
    const overlays = store.overlays || [];
    for (let i = 0; i < overlays.length; i++) {
        const ov = overlays[i];
        if (!ov || !ov.sourceName) continue;
        const ovSource = findSourceByName(sources, ov.sourceName);
        if (!ovSource) continue;
        const tf = computeOverlayTransform(ovSource, perimeterRect, viewRect, z, ov.anchor || "Full Perimeter");
        pushTransform(ovSource, tf);
    }

    outTransforms.set(computedTransforms);

    lastPreviewSnapshot = {
        zoomLevel: z,
        monitors: previewMonitors,
        perimeter: perimeterRect,
        deadzoneRect: mode === "Center" ? null : (deadzoneBox || {
            x: canvasW * marginFrac,
            y: canvasH * marginFrac,
            width: canvasW * (1 - marginFrac * 2),
            height: canvasH * (1 - marginFrac * 2)
        }),
        cursor: {
            x: viewMouseX,
            y: viewMouseY
        }
    };

    if (typeof CABLES !== "undefined" && CABLES.UI && editorState && typeof editorState.drawPreview === "function") {
        editorState.drawPreview();
    }

    return { batchRequests };
}

function openEditorTab() {
    if (typeof CABLES === "undefined" || !CABLES.UI) return;

    const containerId = "obs-mouse-follow-editor-" + op.id;
    const tabName = "Mouse Follow " + op.id.substring(0, 6);
    const html = `<div id="${containerId}" style="width:100%;height:100%;overflow:hidden;"></div>`;
    const tab = new CABLES.UI.Tab(tabName, { "icon": "edit", "padding": false, "singleton": true });

    gui.mainTabs.addTab(tab, true);
    tab.html(html);
    gui.maintabPanel.show(true);

    editorContainerId = containerId;
    editorTab = tab;
    editorState = null;

    const container = document.getElementById(containerId);
    if (container && typeof initMouseFollowEditor === "function") {
        editorState = initMouseFollowEditor(container);
    }
}

function refreshEditorIfOpen() {
    if (typeof CABLES !== "undefined" && CABLES.UI && editorState && typeof editorState.renderLists === "function") {
        editorState.renderLists();
        editorState.drawPreview();
    }
}

inShow.onTriggered = openEditorTab;
inMonitors.onChange = refreshEditorIfOpen;
inSources.onChange = refreshEditorIfOpen;
inUpdate.onTriggered = updateTransforms;

op.onDelete = () => {
    stopAnimationTimer();
    animContext = null;
    if (editorTab && typeof gui !== "undefined" && gui && gui.mainTabs && typeof gui.mainTabs.closeTab === "function") {
        gui.mainTabs.closeTab(editorTab.id);
    }
    editorTab = null;
    editorState = null;
    editorContainerId = null;
};
