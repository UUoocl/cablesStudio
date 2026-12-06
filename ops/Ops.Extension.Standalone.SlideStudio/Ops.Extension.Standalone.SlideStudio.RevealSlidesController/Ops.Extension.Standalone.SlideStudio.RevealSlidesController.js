const fs = op.require("fs");
const path = op.require("path");

// --- Inputs ---
const inShow = op.inTriggerButton("Show Editor");
const inStoreData = op.inString("Store Data", "");
const inDeckUrl = op.inString("Deck URL", "");

const inGetSlides = op.inTriggerButton("Get Slides");
const inNextSlide = op.inTriggerButton("Next Slide");
const inPrevSlide = op.inTriggerButton("Prev Slide");
const inToggleOverview = op.inTriggerButton("Toggle Overview");
const inIndexH = op.inInt("Target H", 0);
const inIndexV = op.inInt("Target V", 0);
const inIndexF = op.inInt("Target F", 0);
const inGoToSlide = op.inTriggerButton("Go To Slide");

const inObsConn = op.inObject("OBS Connection", null);
const inAutoSwitchObs = op.inBool("Auto Switch OBS Scene", true);
const inMapSceneName = op.inString("Map Current Slide Scene", "");
const inSetSlideScene = op.inTriggerButton("Set Slide Scene");
const inMappingsFile = op.inString("Mappings File Path", "");
const inSlideSceneMap = op.inObject("External Slide-Scene Map", null);

// --- Outputs ---
const outIndexH = op.outNumber("Index H", 0);
const outIndexV = op.outNumber("Index V", 0);
const outIndexF = op.outNumber("Index F", 0);
const outCurrentScene = op.outString("Current Scene", "");
const outSlideNotes = op.outString("Slide Notes", "");
const outSlides = op.outArray("Slides", []);
const outSlideSceneMap = op.outObject("Slide-Scene Map", {});
const outObsConnected = op.outBoolNum("OBS Connected", false);
const outOnSlideChanged = op.outTrigger("On Slide Changed");
const outOnSceneMapped = op.outTrigger("On Scene Mapped");
const outStatus = op.outString("Status", "ready");

inShow.setUiAttribs({ hidePort: true });
inStoreData.setUiAttribs({ hidePort: true, greyout: true });

op.setPortGroup("Deck & Inspector", [inShow, inDeckUrl]);
op.setPortGroup("Slide Navigation", [inGetSlides, inNextSlide, inPrevSlide, inToggleOverview, inIndexH, inIndexV, inIndexF, inGoToSlide]);
op.setPortGroup("OBS & Mapping", [inObsConn, inAutoSwitchObs, inMapSceneName, inSetSlideScene, inMappingsFile, inSlideSceneMap]);

// --- State ---
let slidesArray = [];
let slideSceneMap = {};
let obsScenes = [];
let currentObsScene = "";
let currentState = { indexh: 0, indexv: 0, indexf: 0 };

const sourceStateCache = new Map();
let pendingTargetScene = null;
let pendingAnimations = null;
let pendingMoveConfig = null;
let lastBroadcastedScene = null;

const EASING = {
    linear: (t) => t,
    "ease-in": (t) => t * t,
    "ease-out": (t) => t * (2 - t),
    bounce: (t) => {
        if (t < (1 / 2.75)) {
            return 7.5625 * t * t;
        } else if (t < (2 / 2.75)) {
            return 7.5625 * (t -= (1.5 / 2.75)) * t + 0.75;
        } else if (t < (2.5 / 2.75)) {
            return 7.5625 * (t -= (2.25 / 2.75)) * t + 0.9375;
        } else {
            return 7.5625 * (t -= (2.625 / 2.75)) * t + 0.984375;
        }
    }
};

let editorTab = null;
let editorState = null;

function slideKey(h, v, f) {
    return `${h || 0},${v || 0},${typeof f === "number" ? f : 0}`;
}

// --- Persistence (Patch Store Data + Optional Sidecar File) ---
function loadStoreData() {
    const raw = inStoreData.get();
    if (raw && typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") {
                slideSceneMap = parsed.slideSceneMap && typeof parsed.slideSceneMap === "object"
                    ? parsed.slideSceneMap
                    : parsed;
                outSlideSceneMap.set({ ...slideSceneMap });
            }
        } catch (_err) {}
    }
}

function saveStoreData() {
    try {
        inStoreData.set(JSON.stringify(slideSceneMap));
        if (typeof gui !== "undefined" && gui && typeof gui.savedState !== "undefined") {
            gui.savedState.setUnSaved("RevealSlidesController", op.id);
        }
    } catch (_err) {}
}

function loadMappingsFromFile() {
    const rawPath = (inMappingsFile.get() || "").trim();
    if (!rawPath) return;
    try {
        const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath);
        if (fs.existsSync(resolved)) {
            const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
            if (parsed && typeof parsed === "object") {
                slideSceneMap = parsed;
                outSlideSceneMap.set({ ...slideSceneMap });
                saveStoreData();
            }
        }
    } catch (err) {
        op.logWarn("[RevealSlidesController] Failed to read mappings file:", err.message || err);
    }
}

function saveMappingsToFile() {
    const rawPath = (inMappingsFile.get() || "").trim();
    if (!rawPath) return;
    try {
        const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, JSON.stringify(slideSceneMap, null, 2), "utf8");
    } catch (err) {
        op.logWarn("[RevealSlidesController] Failed to write mappings file:", err.message || err);
    }
}

function updateMapping(key, patch, triggerOutput = true) {
    const prev = slideSceneMap[key];
    const base = typeof prev === "string" ? { scene: prev } : (prev && typeof prev === "object" ? { ...prev } : {});
    slideSceneMap[key] = { ...base, ...patch };
    outSlideSceneMap.set({ ...slideSceneMap });
    saveStoreData();
    saveMappingsToFile();
    if (triggerOutput) outOnSceneMapped.trigger();
    refreshEditorIfOpen();
}

// --- OBS Connection Helpers ---
function getObsClient() {
    const conn = inObsConn.get();
    if (!conn || typeof conn !== "object") return null;
    if (typeof conn.call === "function") return conn;
    if (conn.obs && typeof conn.obs.call === "function") return conn.obs;
    return null;
}

function isObsConnected(client) {
    if (!client) return false;
    if (typeof client.identified === "boolean") return client.identified;
    if (typeof client.connected === "boolean") return client.connected;
    return true;
}

async function obsCall(requestType, requestData = {}) {
    const client = getObsClient();
    if (!client) throw new Error("OBS Connection is not connected");
    return client.call(requestType, requestData);
}

async function obsCallBatch(requests) {
    const client = getObsClient();
    if (!client) throw new Error("OBS Connection is not connected");
    if (typeof client.callBatch === "function") {
        return client.callBatch(requests);
    }
    const results = [];
    for (const req of requests) {
        if (req.requestType === "Sleep") {
            const ms = (req.requestData && req.requestData.sleepMillis) || 0;
            if (ms > 0) await new Promise((r) => setTimeout(r, ms));
            results.push({});
        } else {
            results.push(await client.call(req.requestType, req.requestData || {}));
        }
    }
    return results;
}

async function cacheAllSourceTransforms(sceneName) {
    if (!sceneName || !isObsConnected(getObsClient())) return;
    try {
        const response = await obsCall("GetSceneItemList", { sceneName });
        if (response && Array.isArray(response.sceneItems)) {
            await Promise.all(response.sceneItems.map(async (item) => {
                try {
                    const res = await obsCall("GetSceneItemTransform", {
                        sceneName,
                        sceneItemId: item.sceneItemId
                    });
                    if (res && res.sceneItemTransform) {
                        sourceStateCache.set(item.sourceName, res.sceneItemTransform);
                    }
                } catch (_err) {}
            }));
        }
    } catch (err) {
        op.logWarn(`[RevealSlidesController] Failed to cache transforms for ${sceneName}:`, err.message || err);
    }
}

async function prepareMoveTransition(targetScene, moveConfig) {
    if (!moveConfig || !Array.isArray(moveConfig.sources)) return null;
    const sources = moveConfig.sources.filter((src) => src !== "Slide_deck");
    if (sources.length === 0) return null;

    try {
        const response = await obsCall("GetSceneItemList", { sceneName: targetScene });
        const sceneItems = (response && Array.isArray(response.sceneItems)) ? response.sceneItems : [];
        const animations = [];
        const snapBatch = [];

        for (const sourceName of sources) {
            const item = sceneItems.find((i) => i.sourceName === sourceName);
            const prevTransform = sourceStateCache.get(sourceName);
            if (!item || !prevTransform) continue;

            try {
                const res = await obsCall("GetSceneItemTransform", {
                    sceneName: targetScene,
                    sceneItemId: item.sceneItemId
                });
                const targetTransform = res && res.sceneItemTransform;
                if (!targetTransform) continue;

                const posDiff = Math.abs((targetTransform.positionX ?? 0) - (prevTransform.positionX ?? 0)) +
                    Math.abs((targetTransform.positionY ?? 0) - (prevTransform.positionY ?? 0));
                const scaleDiff = Math.abs((targetTransform.scaleX ?? 1) - (prevTransform.scaleX ?? 1)) +
                    Math.abs((targetTransform.scaleY ?? 1) - (prevTransform.scaleY ?? 1));

                if (posDiff > 1 || scaleDiff > 0.001) {
                    const cleanStart = {
                        positionX: prevTransform.positionX ?? 0,
                        positionY: prevTransform.positionY ?? 0,
                        scaleX: prevTransform.scaleX ?? 1,
                        scaleY: prevTransform.scaleY ?? 1,
                        rotation: prevTransform.rotation ?? 0
                    };
                    const cleanEnd = {
                        positionX: targetTransform.positionX ?? 0,
                        positionY: targetTransform.positionY ?? 0,
                        scaleX: targetTransform.scaleX ?? 1,
                        scaleY: targetTransform.scaleY ?? 1,
                        rotation: targetTransform.rotation ?? 0
                    };
                    animations.push({
                        sourceName,
                        itemId: item.sceneItemId,
                        start: cleanStart,
                        end: cleanEnd
                    });
                    snapBatch.push({
                        requestType: "SetSceneItemTransform",
                        requestData: {
                            sceneName: targetScene,
                            sceneItemId: item.sceneItemId,
                            sceneItemTransform: cleanStart
                        }
                    });
                }
            } catch (_err) {}
        }

        if (snapBatch.length > 0) {
            // Ensure OBS commits the pre-snap on the target scene before switching to it
            snapBatch.push({ requestType: "Sleep", requestData: { sleepMillis: 20 } });
            await obsCallBatch(snapBatch);
        }
        return animations;
    } catch (err) {
        op.logWarn("[RevealSlidesController] Move preparation failed:", err.message || err);
        return null;
    }
}

async function runMoveTransition(targetScene, moveConfig, animations) {
    if (!animations || animations.length === 0) return;

    const duration = (moveConfig && typeof moveConfig.duration === "number") ? moveConfig.duration : 500;
    const defaultSteps = Math.max(15, Math.round((duration / 1000) * 60));
    const steps = Math.max(1, (moveConfig && typeof moveConfig.steps === "number") ? moveConfig.steps : defaultSteps);
    const ease = (moveConfig && moveConfig.ease) || "linear";
    const delay = (moveConfig && typeof moveConfig.delay === "number") ? moveConfig.delay : 0;
    const easingFn = EASING[ease] || EASING.linear;
    const sleepMillis = Math.max(1, Math.floor(duration / steps));

    if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
    }

    try {
        const batch = [];
        // Start at step 1 because the target scene is already pre-snapped to start (step 0)
        for (let i = 1; i <= steps; i++) {
            const t = easingFn(i / steps);
            animations.forEach((anim) => {
                const intermediate = {};
                ["positionX", "positionY", "scaleX", "scaleY", "rotation"].forEach((prop) => {
                    const startVal = anim.start[prop] ?? 0;
                    const endVal = anim.end[prop] ?? 0;
                    intermediate[prop] = startVal + (endVal - startVal) * t;
                });
                batch.push({
                    requestType: "SetSceneItemTransform",
                    requestData: {
                        sceneName: targetScene,
                        sceneItemId: anim.itemId,
                        sceneItemTransform: intermediate
                    }
                });
            });

            if (i < steps) {
                batch.push({
                    requestType: "Sleep",
                    requestData: { sleepMillis }
                });
            }
        }
        await obsCallBatch(batch);
    } catch (err) {
        op.logWarn("[RevealSlidesController] Move transition failed:", err.message || err);
    }
}

async function refreshObsScenes() {
    const client = getObsClient();
    const connected = isObsConnected(client);
    outObsConnected.set(connected);
    if (!connected) {
        obsScenes = [];
        refreshEditorIfOpen();
        return [];
    }
    try {
        const [sceneListResp, currentResp] = await Promise.all([
            obsCall("GetSceneList"),
            obsCall("GetCurrentProgramScene").catch(() => null)
        ]);
        obsScenes = (sceneListResp && Array.isArray(sceneListResp.scenes))
            ? sceneListResp.scenes.map((s) => s.sceneName).reverse()
            : [];
        if (currentResp && currentResp.currentProgramSceneName) {
            currentObsScene = currentResp.currentProgramSceneName;
            await cacheAllSourceTransforms(currentObsScene);
        }
        refreshEditorIfOpen();
        return obsScenes;
    } catch (err) {
        op.logWarn("[RevealSlidesController] Failed to fetch OBS scenes:", err.message || err);
        return obsScenes;
    }
}

async function fetchSceneConfigFromObs(sceneName) {
    if (!sceneName || !isObsConnected(getObsClient())) return null;

    // 1. Try scene-specific SceneConfig inputs first
    for (const inputName of [`SceneConfig-${sceneName}`, `sceneConfig-${sceneName}`]) {
        try {
            const resp = await obsCall("GetInputSettings", { inputName });
            const text = resp && resp.inputSettings && resp.inputSettings.text;
            if (text) return JSON.parse(text);
        } catch (_err) {}
    }

    // 2. Scan the scene's items for any source containing "sceneconfig" (e.g. "SceneConfig...")
    try {
        const itemsRes = await obsCall("GetSceneItemList", { sceneName });
        const sceneItems = (itemsRes && Array.isArray(itemsRes.sceneItems)) ? itemsRes.sceneItems : [];
        const foundConfig = sceneItems.find((i) => i.sourceName && i.sourceName.toLowerCase().includes("sceneconfig"));
        if (foundConfig) {
            const resp = await obsCall("GetInputSettings", { inputName: foundConfig.sourceName });
            const text = resp && resp.inputSettings && resp.inputSettings.text;
            if (text) return JSON.parse(text);
        }
    } catch (_err) {}

    // 3. Fallback to global SceneConfig
    for (const inputName of ["SceneConfig", "sceneConfig"]) {
        try {
            const resp = await obsCall("GetInputSettings", { inputName });
            const text = resp && resp.inputSettings && resp.inputSettings.text;
            if (text) return JSON.parse(text);
        } catch (_err) {}
    }

    return null;
}

function broadcastChannelMessage(channelName, payload) {
    if (typeof BroadcastChannel === "undefined") return;
    try {
        const bc = new BroadcastChannel(channelName);
        bc.postMessage(payload);
        bc.close();
    } catch (_err) {}
}

async function broadcastObsCustomEvent(channel, eventName, msgParam) {
    if (!isObsConnected(getObsClient())) return;
    try {
        await obsCall("CallVendorRequest", {
            vendorName: "obs-browser",
            requestType: "emit_event",
            requestData: {
                event_name: "slidesCommand",
                event_data: { channel, eventName, msgParam }
            }
        });
    } catch (err) {
        op.logWarn("[RevealSlidesController] CallVendorRequest (obs-browser emit_event) failed:", err.message || err);
    }
}

async function applyMappingForSlide(h, v, f) {
    const key = slideKey(h, v, f);
    const entry = slideSceneMap[key] || slideSceneMap[`${h},${v},-1`] || null;
    const mappedScene = entry ? (typeof entry === "string" ? entry : entry.scene || "") : "";

    outCurrentScene.set(mappedScene);

    if (mappedScene && inAutoSwitchObs.get() && isObsConnected(getObsClient())) {
        try {
            if (currentObsScene) {
                await cacheAllSourceTransforms(currentObsScene);
            }

            const sceneConfig = await fetchSceneConfigFromObs(mappedScene);
            const moveConfig = sceneConfig && sceneConfig.moveTransition ? sceneConfig.moveTransition : null;
            const animations = moveConfig ? await prepareMoveTransition(mappedScene, moveConfig) : null;

            if (mappedScene !== currentObsScene) {
                if (animations && animations.length > 0) {
                    pendingTargetScene = mappedScene;
                    pendingAnimations = animations;
                    pendingMoveConfig = moveConfig;
                }

                if (sceneConfig) {
                    if (sceneConfig.cameraComponent) {
                        broadcastChannelMessage("cameraShapes_channel", sceneConfig.cameraComponent);
                    }
                    await broadcastObsCustomEvent("custom_slidesCommands", "CHOREOGRAPHY_UPDATE", {
                        scene: mappedScene,
                        config: sceneConfig
                    });
                    lastBroadcastedScene = mappedScene;
                }

                await obsCall("SetCurrentProgramScene", { sceneName: mappedScene });
                currentObsScene = mappedScene;
            } else {
                if (animations && animations.length > 0) {
                    runMoveTransition(mappedScene, moveConfig, animations);
                }
                if (sceneConfig) {
                    if (sceneConfig.cameraComponent) {
                        broadcastChannelMessage("cameraShapes_channel", sceneConfig.cameraComponent);
                    }
                    await broadcastObsCustomEvent("custom_slidesCommands", "CHOREOGRAPHY_UPDATE", {
                        scene: mappedScene,
                        config: sceneConfig
                    });
                }
            }
        } catch (err) {
            op.logWarn("[RevealSlidesController] Failed to switch OBS scene:", err.message || err);
        }
    }
}

// --- Headless Deck Parsing & Indexing ---
function stripHtml(html) {
    return (html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function parseRevealHtmlWithDom(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const slidesRoot = doc.querySelector(".reveal .slides") || doc.querySelector(".slides") || doc.body;
    if (!slidesRoot) return [];

    const result = [];
    const topSections = Array.from(slidesRoot.children).filter((el) => el.tagName === "SECTION");

    const getEmbeddedScene = (el) => {
        if (!el) return "";
        const direct = el.getAttribute("data-scene") || el.getAttribute("data-obs-scene");
        if (direct) return direct.trim();
        const dataEl = el.querySelector(":scope > data[data-scene], :scope > data[data-obs-scene]");
        if (dataEl) {
            return (dataEl.getAttribute("data-scene") || dataEl.getAttribute("data-obs-scene") || "").trim();
        }
        return "";
    };

    const pushSection = (section, h, v) => {
        const clone = section.cloneNode(true);
        clone.querySelectorAll("aside.notes, section").forEach((n) => n.remove());
        const heading = clone.querySelector("h1,h2,h3,h4");
        const snippet = ((heading ? heading.textContent : clone.textContent) || "").trim().replace(/\s+/g, " ").slice(0, 60);
        const notesEl = Array.from(section.children).find((el) => el.tagName === "ASIDE" && el.classList.contains("notes"));
        const notes = notesEl ? notesEl.textContent.trim() : "";
        const embeddedScene = getEmbeddedScene(section);

        result.push({
            key: slideKey(h, v, 0),
            h,
            v,
            f: 0,
            snippet: snippet || `(Slide ${h}.${v})`,
            notes,
            scene: embeddedScene
        });

        const fragments = section.querySelectorAll(":scope > *:not(section) .fragment, :scope > .fragment");
        fragments.forEach((fragEl, idx) => {
            const f = idx + 1;
            const fragScene = (
                fragEl.getAttribute("data-fragment-scene") ||
                fragEl.getAttribute("data-scene") ||
                fragEl.getAttribute("data-obs-scene") ||
                ""
            ).trim();
            result.push({
                key: slideKey(h, v, f),
                h,
                v,
                f,
                snippet: `${snippet || `Slide ${h}.${v}`} [frag ${f}]`,
                notes,
                scene: fragScene
            });
        });
    };

    topSections.forEach((sec, h) => {
        const verticalSections = Array.from(sec.children).filter((el) => el.tagName === "SECTION");
        if (verticalSections.length > 0) {
            verticalSections.forEach((vSec, v) => pushSection(vSec, h, v));
        } else {
            pushSection(sec, h, 0);
        }
    });

    return result;
}

function parseRevealHtmlFallback(html) {
    const slidesMatch = html.match(/<div[^>]*class=["'][^"']*\bslides\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const body = slidesMatch ? slidesMatch[1] : html;
    const sections = [];
    const sectionRegex = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
    let match;
    let h = 0;

    while ((match = sectionRegex.exec(body)) !== null) {
        const attrs = match[1] || "";
        const inner = match[2] || "";
        const secSceneMatch = attrs.match(/\bdata-(?:obs-)?scene\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const dataTagSceneMatch = inner.match(/<data\b[^>]*\bdata-(?:obs-)?scene\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const embeddedScene = (
            (secSceneMatch && (secSceneMatch[1] || secSceneMatch[2])) ||
            (dataTagSceneMatch && (dataTagSceneMatch[1] || dataTagSceneMatch[2])) ||
            ""
        ).trim();

        const notesMatch = inner.match(/<aside[^>]*class=["'][^"']*\bnotes\b[^"']*["'][^>]*>([\s\S]*?)<\/aside>/i);
        const notes = notesMatch ? stripHtml(notesMatch[1]) : "";
        const cleanInner = inner.replace(/<aside[\s\S]*?<\/aside>/gi, "");
        const headingMatch = cleanInner.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
        const snippet = stripHtml(headingMatch ? headingMatch[1] : cleanInner).slice(0, 60);

        sections.push({
            key: slideKey(h, 0, 0),
            h,
            v: 0,
            f: 0,
            snippet: snippet || `(Slide ${h}.0)`,
            notes,
            scene: embeddedScene
        });

        const fragRegex = /<[^>]*\bclass=["'][^"']*\bfragment\b[^"']*["']([^>]*)>/gi;
        let fragMatch;
        let f = 0;
        while ((fragMatch = fragRegex.exec(cleanInner)) !== null) {
            f++;
            const fAttrs = fragMatch[0];
            const fSceneMatch = fAttrs.match(/\bdata-(?:fragment-|obs-)?scene\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
            const fragScene = fSceneMatch ? (fSceneMatch[1] || fSceneMatch[2] || "").trim() : "";
            sections.push({
                key: slideKey(h, 0, f),
                h,
                v: 0,
                f,
                snippet: `${snippet || `Slide ${h}.0`} [frag ${f}]`,
                notes,
                scene: fragScene
            });
        }
        h++;
    }
    return sections;
}

function seedMapFromSlides(slides) {
    let changed = false;
    slides.forEach((s) => {
        if (!s.scene) return;
        const existing = slideSceneMap[s.key];
        const existingScene = typeof existing === "string" ? existing : (existing && existing.scene) || "";
        if (!existingScene) {
            slideSceneMap[s.key] = { scene: s.scene };
            changed = true;
        }
    });
    if (changed) {
        outSlideSceneMap.set({ ...slideSceneMap });
        saveStoreData();
        saveMappingsToFile();
    }
}

async function indexDeckHeadlessly() {
    const rawUrl = (inDeckUrl.get() || "").trim();
    if (!rawUrl) {
        outStatus.set("Deck URL is empty");
        return [];
    }

    try {
        let html = "";
        if (/^https?:\/\//i.test(rawUrl)) {
            const resp = await fetch(rawUrl);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            html = await resp.text();
        } else {
            const resolved = path.isAbsolute(rawUrl) ? rawUrl : path.resolve(process.cwd(), rawUrl);
            html = fs.readFileSync(resolved, "utf8");
        }

        const parsed = typeof DOMParser !== "undefined"
            ? parseRevealHtmlWithDom(html)
            : parseRevealHtmlFallback(html);

        slidesArray = parsed;
        seedMapFromSlides(slidesArray);
        outSlides.set(slidesArray);
        outStatus.set(`Indexed ${slidesArray.length} slides/fragments`);
        refreshEditorIfOpen();
        return slidesArray;
    } catch (err) {
        outStatus.set(`Index failed: ${err.message || err}`);
        op.logWarn("[RevealSlidesController] Failed to index deck:", err.message || err);
        return slidesArray;
    }
}

// --- Headless Navigation ---
function navigateToSlide(h, v, f, notesOverride) {
    const nextH = Number(h) || 0;
    const nextV = Number(v) || 0;
    const nextF = typeof f === "number" ? f : 0;

    currentState = { indexh: nextH, indexv: nextV, indexf: nextF };
    outIndexH.set(nextH);
    outIndexV.set(nextV);
    outIndexF.set(nextF);

    const matched = slidesArray.find((s) => s.h === nextH && s.v === nextV && s.f === nextF);
    outSlideNotes.set(typeof notesOverride === "string" ? notesOverride : (matched ? matched.notes : ""));

    broadcastChannelMessage("slides_navigation", { indexh: nextH, indexv: nextV, indexf: nextF });
    broadcastObsCustomEvent("slides_navigation", "slide-changed", { indexh: nextH, indexv: nextV, indexf: nextF });
    broadcastObsCustomEvent("studio_to_currentSlide", "navigate", { method: "slide", args: [nextH, nextV, nextF] });

    applyMappingForSlide(nextH, nextV, nextF);
    outOnSlideChanged.trigger();
    refreshEditorIfOpen();
}

function stepSlide(delta) {
    if (slidesArray.length > 0) {
        const curIdx = slidesArray.findIndex(
            (s) => s.h === currentState.indexh && s.v === currentState.indexv && s.f === currentState.indexf
        );
        const baseIdx = curIdx === -1 ? 0 : curIdx;
        const nextIdx = Math.max(0, Math.min(slidesArray.length - 1, baseIdx + delta));
        const target = slidesArray[nextIdx];
        if (target) {
            navigateToSlide(target.h, target.v, target.f, target.notes);
            return;
        }
    }
    const nextH = Math.max(0, (currentState.indexh || 0) + delta);
    navigateToSlide(nextH, 0, 0);
}

// --- Cables Built-in Inspector Window (CABLES.UI.Tab) ---
function initSlideInspectorTab(container) {
    container.innerHTML = `
      <div style="display:flex;flex-direction:column;height:100%;background:#18181b;color:#e4e4e7;font-family:sans-serif;font-size:12px;">
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;background:#222227;border-bottom:1px solid #33333b;">
          <button data-act="get-slides" style="background:#4ec9b0;color:#111;border:none;padding:5px 9px;border-radius:4px;cursor:pointer;font-weight:600;">Get Slides</button>
          <button data-act="prev" style="background:#2c2c34;color:#e4e4e7;border:1px solid #3f3f46;padding:5px 9px;border-radius:4px;cursor:pointer;">Prev</button>
          <button data-act="next" style="background:#2c2c34;color:#e4e4e7;border:1px solid #3f3f46;padding:5px 9px;border-radius:4px;cursor:pointer;">Next</button>
          <button data-act="overview" style="background:#2c2c34;color:#e4e4e7;border:1px solid #3f3f46;padding:5px 9px;border-radius:4px;cursor:pointer;">Overview</button>
          <span data-role="state-badge" style="padding:3px 8px;border-radius:999px;background:#3f3f46;font-family:monospace;">0,0,0</span>
          <span data-role="obs-badge" style="padding:3px 8px;border-radius:999px;background:#451a1a;color:#fca5a5;">OBS: Disconnected</span>
          <button data-act="refresh-obs" style="background:#2c2c34;color:#e4e4e7;border:1px solid #3f3f46;padding:5px 9px;border-radius:4px;cursor:pointer;">Refresh OBS</button>
          <button data-act="set-scene" style="background:#4ec9b0;color:#111;border:none;padding:5px 9px;border-radius:4px;cursor:pointer;font-weight:600;">Set Slide Scene</button>
          <label style="display:flex;align-items:center;gap:4px;">
            <input data-role="auto-switch" type="checkbox" checked /> Auto-Switch OBS
          </label>
          <div style="margin-left:auto;display:flex;gap:4px;align-items:center;">
            <input data-role="new-scene" type="text" placeholder="New OBS Scene" style="background:#141418;color:#e4e4e7;border:1px solid #3f3f46;padding:4px 7px;border-radius:4px;width:140px;" />
            <button data-act="create-scene" style="background:#ce9178;color:#111;border:none;padding:5px 9px;border-radius:4px;cursor:pointer;font-weight:600;">Create Scene</button>
          </div>
        </div>
        <div data-role="notes-bar" style="padding:6px 10px;background:#1d1d22;border-bottom:1px solid #33333b;color:#a1a1aa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          Notes: (none)
        </div>
        <div style="flex:1;overflow:auto;">
          <table style="width:100%;border-collapse:collapse;">
            <thead>
              <tr style="background:#222227;color:#a1a1aa;text-align:left;position:sticky;top:0;">
                <th style="padding:6px 10px;border-bottom:1px solid #33333b;">Slide</th>
                <th style="padding:6px 10px;border-bottom:1px solid #33333b;">Title / Snippet</th>
                <th style="padding:6px 10px;border-bottom:1px solid #33333b;">OBS Scene</th>
                <th style="padding:6px 10px;border-bottom:1px solid #33333b;">Notes</th>
              </tr>
            </thead>
            <tbody data-role="tbody"></tbody>
          </table>
        </div>
      </div>
    `;

    const stateBadge = container.querySelector('[data-role="state-badge"]');
    const obsBadge = container.querySelector('[data-role="obs-badge"]');
    const notesBar = container.querySelector('[data-role="notes-bar"]');
    const tbody = container.querySelector('[data-role="tbody"]');
    const autoSwitchChk = container.querySelector('[data-role="auto-switch"]');
    const newSceneInput = container.querySelector('[data-role="new-scene"]');

    container.querySelector('[data-act="get-slides"]').onclick = () => indexDeckHeadlessly();
    container.querySelector('[data-act="prev"]').onclick = () => stepSlide(-1);
    container.querySelector('[data-act="next"]').onclick = () => stepSlide(1);
    container.querySelector('[data-act="overview"]').onclick = () => {
        broadcastObsCustomEvent("studio_to_currentSlide", "navigate", { method: "toggleOverview", args: [] });
    };
    container.querySelector('[data-act="refresh-obs"]').onclick = () => refreshObsScenes();
    container.querySelector('[data-act="set-scene"]').onclick = () => {
        const sceneName = (inMapSceneName.get() || "").trim() || currentObsScene;
        if (!sceneName) return;
        updateMapping(slideKey(currentState.indexh, currentState.indexv, currentState.indexf), { scene: sceneName });
    };
    container.querySelector('[data-act="create-scene"]').onclick = () => {
        const name = (newSceneInput.value || "").trim();
        if (!name || !isObsConnected(getObsClient())) return;
        obsCall("CreateScene", { sceneName: name })
            .then(() => {
                newSceneInput.value = "";
                return refreshObsScenes();
            })
            .catch((err) => op.logWarn("[RevealSlidesController] CreateScene failed:", err.message || err));
    };
    autoSwitchChk.onchange = () => {
        inAutoSwitchObs.set(autoSwitchChk.checked);
    };

    function render() {
        const curKey = slideKey(currentState.indexh, currentState.indexv, currentState.indexf);
        const connected = isObsConnected(getObsClient());
        stateBadge.textContent = curKey;
        obsBadge.textContent = connected ? `OBS: ${currentObsScene || "Connected"}` : "OBS: Disconnected";
        obsBadge.style.background = connected ? "#14532d" : "#451a1a";
        obsBadge.style.color = connected ? "#86efac" : "#fca5a5";
        autoSwitchChk.checked = Boolean(inAutoSwitchObs.get());

        const activeSlide = slidesArray.find((s) => s.key === curKey);
        notesBar.textContent = `Notes: ${(activeSlide && activeSlide.notes) ? activeSlide.notes : "(none)"}`;

        tbody.innerHTML = "";

        slidesArray.forEach((row) => {
            const tr = document.createElement("tr");
            if (row.key === curKey) tr.style.background = "rgba(78, 201, 176, 0.14)";

            const mapping = slideSceneMap[row.key];
            const mappedScene = typeof mapping === "string" ? mapping : (mapping && mapping.scene) || row.scene || "";

            const keyTd = document.createElement("td");
            keyTd.style.cssText = "padding:6px 10px;border-bottom:1px solid #33333b;font-family:monospace;color:#4ec9b0;cursor:pointer;white-space:nowrap;";
            keyTd.textContent = row.key;
            keyTd.title = "Click to jump to slide";
            keyTd.onclick = () => navigateToSlide(row.h, row.v, row.f, row.notes);

            const snipTd = document.createElement("td");
            snipTd.style.cssText = "padding:6px 10px;border-bottom:1px solid #33333b;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
            snipTd.textContent = row.snippet || "";

            const sceneTd = document.createElement("td");
            sceneTd.style.cssText = "padding:6px 10px;border-bottom:1px solid #33333b;";
            const sceneSel = document.createElement("select");
            sceneSel.style.cssText = "background:#141418;color:#e4e4e7;border:1px solid #3f3f46;padding:3px 6px;border-radius:4px;";
            const noneOpt = document.createElement("option");
            noneOpt.value = "";
            noneOpt.textContent = "-- None --";
            sceneSel.appendChild(noneOpt);
            [...new Set([...obsScenes, ...(mappedScene ? [mappedScene] : [])])].forEach((sc) => {
                const opt = document.createElement("option");
                opt.value = sc;
                opt.textContent = sc;
                if (sc === mappedScene) opt.selected = true;
                sceneSel.appendChild(opt);
            });
            sceneSel.onchange = () => updateMapping(row.key, { scene: sceneSel.value });
            sceneTd.appendChild(sceneSel);

            const notesTd = document.createElement("td");
            notesTd.style.cssText = "padding:6px 10px;border-bottom:1px solid #33333b;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#a1a1aa;";
            notesTd.textContent = row.notes || "";

            tr.append(keyTd, snipTd, sceneTd, notesTd);
            tbody.appendChild(tr);
        });
    }

    render();
    return { render };
}

function openEditorTab() {
    if (typeof CABLES === "undefined" || !CABLES.UI || typeof gui === "undefined") {
        outStatus.set("CABLES.UI unavailable");
        return;
    }

    const containerId = "reveal-slides-controller-" + op.id;
    const tabName = "Slides Map " + op.id.substring(0, 6);
    const html = `<div id="${containerId}" style="width:100%;height:100%;overflow:hidden;"></div>`;
    const tab = new CABLES.UI.Tab(tabName, { icon: "edit", padding: false, singleton: true });

    gui.mainTabs.addTab(tab, true);
    tab.html(html);
    gui.maintabPanel.show(true);

    editorTab = tab;
    editorState = null;

    const container = document.getElementById(containerId);
    if (container) {
        editorState = initSlideInspectorTab(container);
    }
    refreshObsScenes();
}

function refreshEditorIfOpen() {
    if (typeof CABLES !== "undefined" && CABLES.UI && editorState && typeof editorState.render === "function") {
        editorState.render();
    }
}

// --- Port Handlers ---
inShow.onTriggered = openEditorTab;
inGetSlides.onTriggered = indexDeckHeadlessly;
inNextSlide.onTriggered = () => stepSlide(1);
inPrevSlide.onTriggered = () => stepSlide(-1);
inToggleOverview.onTriggered = () => {
    broadcastObsCustomEvent("studio_to_currentSlide", "navigate", { method: "toggleOverview", args: [] });
};
inGoToSlide.onTriggered = () => {
    navigateToSlide(inIndexH.get() || 0, inIndexV.get() || 0, inIndexF.get() || 0);
};
inSetSlideScene.onTriggered = () => {
    const sceneName = (inMapSceneName.get() || "").trim() || currentObsScene;
    if (!sceneName) return;
    updateMapping(slideKey(currentState.indexh, currentState.indexv, currentState.indexf), { scene: sceneName });
};

inDeckUrl.onChange = () => {
    const url = (inDeckUrl.get() || "").trim();
    if (url) {
        broadcastObsCustomEvent("custom_slidesCommands", "set-slides-studio-url", { url });
    }
};
let boundObsClient = null;

function bindObsSceneListener(client) {
    if (!client || typeof client.on !== "function" || boundObsClient === client) return;
    boundObsClient = client;
    client.on("CurrentProgramSceneChanged", async (data) => {
        const sceneName = data && data.sceneName;
        if (!sceneName) return;
        currentObsScene = sceneName;
        refreshEditorIfOpen();

        if (pendingTargetScene === sceneName && pendingAnimations && pendingAnimations.length > 0) {
            const anims = pendingAnimations;
            const mCfg = pendingMoveConfig;
            pendingTargetScene = null;
            pendingAnimations = null;
            pendingMoveConfig = null;
            await runMoveTransition(sceneName, mCfg, anims);
        }

        await cacheAllSourceTransforms(sceneName);

        if (lastBroadcastedScene === sceneName) {
            lastBroadcastedScene = null;
            return;
        }
        lastBroadcastedScene = null;

        const sceneConfig = await fetchSceneConfigFromObs(sceneName);
        if (sceneConfig) {
            if (sceneConfig.cameraComponent) {
                broadcastChannelMessage("cameraShapes_channel", sceneConfig.cameraComponent);
            }
            await broadcastObsCustomEvent("custom_slidesCommands", "CHOREOGRAPHY_UPDATE", {
                scene: sceneName,
                config: sceneConfig
            });
        }
    });
}

inObsConn.onChange = () => {
    bindObsSceneListener(getObsClient());
    refreshObsScenes();
};
inMappingsFile.onChange = () => loadMappingsFromFile();
inSlideSceneMap.onChange = () => {
    const ext = inSlideSceneMap.get();
    if (ext && typeof ext === "object") {
        slideSceneMap = { ...ext };
        outSlideSceneMap.set({ ...slideSceneMap });
        saveStoreData();
        refreshEditorIfOpen();
    }
};

op.onLoaded = () => {
    loadStoreData();
    loadMappingsFromFile();
    refreshObsScenes();
    if ((inDeckUrl.get() || "").trim()) {
        indexDeckHeadlessly();
    }
};

op.onDelete = () => {
    if (editorTab && typeof gui !== "undefined" && gui && gui.mainTabs && typeof gui.mainTabs.closeTab === "function") {
        gui.mainTabs.closeTab(editorTab.id);
    }
    editorTab = null;
    editorState = null;
};

loadStoreData();
loadMappingsFromFile();
