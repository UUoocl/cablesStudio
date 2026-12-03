// Editor Tab UI for Ops.Local.ObsMouseFollowZoom
// Loaded by Cables as an attachment in the op's scope when running in CABLES.UI.

function initMouseFollowEditor(container) {
    container.innerHTML = "";
    container.style.cssText = "display:flex;flex-direction:column;height:100%;background:#1e1e1e;color:#ddd;font-family:sans-serif;font-size:12px;overflow:hidden;";

    const header = document.createElement("div");
    header.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:#262626;border-bottom:1px solid #333;";
    header.innerHTML = "<strong style=\"font-size:13px;\">OBS Mouse Follow & Zoom — Source Mapping</strong>";

    const refreshBtn = document.createElement("button");
    refreshBtn.textContent = "Refresh Lists";
    refreshBtn.style.cssText = "background:#3a3a3a;color:#eee;border:1px solid #555;border-radius:3px;padding:4px 10px;cursor:pointer;";
    header.appendChild(refreshBtn);
    container.appendChild(header);

    const body = document.createElement("div");
    body.style.cssText = "display:flex;flex:1;min-height:0;overflow:hidden;";
    container.appendChild(body);

    const leftPane = document.createElement("div");
    leftPane.style.cssText = "width:340px;min-width:280px;overflow-y:auto;padding:12px;border-right:1px solid #333;box-sizing:border-box;";
    body.appendChild(leftPane);

    const rightPane = document.createElement("div");
    rightPane.style.cssText = "flex:1;display:flex;flex-direction:column;padding:12px;min-width:0;box-sizing:border-box;";
    body.appendChild(rightPane);

    const previewTitle = document.createElement("div");
    previewTitle.style.cssText = "margin-bottom:6px;color:#aaa;font-size:11px;";
    previewTitle.textContent = "Live Stage Preview (OBS Canvas, Mapped Monitors, Perimeter & Cursor)";
    rightPane.appendChild(previewTitle);

    const canvasWrap = document.createElement("div");
    canvasWrap.style.cssText = "flex:1;position:relative;background:#141414;border:1px solid #333;border-radius:4px;overflow:hidden;";
    rightPane.appendChild(canvasWrap);

    const canvas = document.createElement("canvas");
    canvas.style.cssText = "width:100%;height:100%;display:block;";
    canvasWrap.appendChild(canvas);

    function saveStore(store) {
        inStoreData.set(JSON.stringify(store));
        if (typeof op.refreshParams === "function") op.refreshParams();
    }

    function renderLists() {
        const monitors = getMonitorsList();
        const sources = getSourcesList();
        const store = parseStoreData();
        const sourceNames = sources.map((s) => s.sourceName).filter(Boolean);

        leftPane.innerHTML = "";

        // --- Monitors Section ---
        const monHeader = document.createElement("div");
        monHeader.style.cssText = "font-weight:bold;margin-bottom:8px;color:#fff;";
        monHeader.textContent = `Monitors (${monitors.length})`;
        leftPane.appendChild(monHeader);

        if (monitors.length === 0) {
            const empty = document.createElement("div");
            empty.style.cssText = "color:#888;margin-bottom:14px;";
            empty.textContent = "No monitors received yet. Wire GetMonitorList -> Monitors.";
            leftPane.appendChild(empty);
        } else {
            monitors.forEach((m, i) => {
                const idx = String(m.monitorIndex !== undefined ? m.monitorIndex : i);
                const mapping = store.monitors[idx] || { sourceName: "", resolutionFactor: 1.0 };

                const card = document.createElement("div");
                card.style.cssText = "background:#252525;border:1px solid #383838;border-radius:4px;padding:8px;margin-bottom:8px;";

                const title = document.createElement("div");
                title.style.cssText = "font-weight:bold;margin-bottom:6px;color:#8ecae6;";
                title.textContent = `Monitor ${idx}: ${m.monitorName || "Display"} (${m.monitorWidth}×${m.monitorHeight} @ ${m.monitorPositionX || 0},${m.monitorPositionY || 0})`;
                card.appendChild(title);

                const row1 = document.createElement("div");
                row1.style.cssText = "display:flex;align-items:center;gap:6px;margin-bottom:6px;";
                const lbl1 = document.createElement("label");
                lbl1.textContent = "Source:";
                lbl1.style.width = "65px";
                const sel = document.createElement("select");
                sel.style.cssText = "flex:1;background:#1a1a1a;color:#eee;border:1px solid #444;padding:3px 6px;border-radius:3px;";
                const noneOpt = document.createElement("option");
                noneOpt.value = "";
                noneOpt.textContent = "-- None --";
                sel.appendChild(noneOpt);
                sourceNames.forEach((sn) => {
                    const opt = document.createElement("option");
                    opt.value = sn;
                    opt.textContent = sn;
                    if (mapping.sourceName === sn) opt.selected = true;
                    sel.appendChild(opt);
                });
                row1.appendChild(lbl1);
                row1.appendChild(sel);
                card.appendChild(row1);

                const row2 = document.createElement("div");
                row2.style.cssText = "display:flex;align-items:center;gap:6px;";
                const lbl2 = document.createElement("label");
                lbl2.textContent = "Res Factor:";
                lbl2.style.width = "65px";
                const resInput = document.createElement("input");
                resInput.type = "number";
                resInput.step = "0.25";
                resInput.min = "0.25";
                resInput.value = mapping.resolutionFactor || 1.0;
                resInput.style.cssText = "width:70px;background:#1a1a1a;color:#eee;border:1px solid #444;padding:3px 6px;border-radius:3px;";

                const autoBtn = document.createElement("button");
                autoBtn.textContent = "Auto";
                autoBtn.title = "Detect resolutionFactor from sourceWidth / monitorWidth";
                autoBtn.style.cssText = "background:#333;color:#ccc;border:1px solid #555;border-radius:3px;padding:3px 8px;cursor:pointer;";

                sel.onchange = () => {
                    const nextStore = parseStoreData();
                    const srcObj = findSourceByName(sources, sel.value);
                    let rf = parseFloat(resInput.value) || 1.0;
                    if (srcObj) {
                        const base = getSourceBaseDimensions(srcObj);
                        if (base.width > 0 && m.monitorWidth > 0) {
                            rf = Math.round((base.width / m.monitorWidth) * 100) / 100;
                            resInput.value = rf;
                        }
                    }
                    nextStore.monitors[idx] = { sourceName: sel.value, resolutionFactor: rf };
                    saveStore(nextStore);
                    drawPreview();
                };

                resInput.onchange = () => {
                    const nextStore = parseStoreData();
                    nextStore.monitors[idx] = {
                        sourceName: sel.value,
                        resolutionFactor: Math.max(0.1, parseFloat(resInput.value) || 1.0)
                    };
                    saveStore(nextStore);
                    drawPreview();
                };

                autoBtn.onclick = () => {
                    const srcObj = findSourceByName(sources, sel.value);
                    if (!srcObj || !m.monitorWidth) return;
                    const base = getSourceBaseDimensions(srcObj);
                    const rf = Math.round((base.width / m.monitorWidth) * 100) / 100;
                    resInput.value = rf;
                    const nextStore = parseStoreData();
                    nextStore.monitors[idx] = { sourceName: sel.value, resolutionFactor: rf };
                    saveStore(nextStore);
                    drawPreview();
                };

                row2.appendChild(lbl2);
                row2.appendChild(resInput);
                row2.appendChild(autoBtn);
                card.appendChild(row2);

                leftPane.appendChild(card);
            });
        }

        // --- Overlays Section ---
        const ovHeader = document.createElement("div");
        ovHeader.style.cssText = "font-weight:bold;margin:14px 0 8px 0;color:#fff;";
        ovHeader.textContent = `Perimeter Overlays (${sourceNames.length} sources)`;
        leftPane.appendChild(ovHeader);

        if (sourceNames.length === 0) {
            const empty = document.createElement("div");
            empty.style.cssText = "color:#888;";
            empty.textContent = "No OBS sources received yet. Wire GetSceneItemList -> OBS Sources.";
            leftPane.appendChild(empty);
        } else {
            const mappedMonitorSources = new Set(
                Object.values(store.monitors).map((m) => m && m.sourceName).filter(Boolean)
            );
            const overlayMap = {};
            (store.overlays || []).forEach((ov) => {
                if (ov && ov.sourceName) overlayMap[ov.sourceName] = ov.anchor || "Full Perimeter";
            });

            sourceNames.forEach((sn) => {
                if (mappedMonitorSources.has(sn)) return;
                const row = document.createElement("div");
                row.style.cssText = "display:flex;align-items:center;gap:6px;background:#252525;border:1px solid #383838;border-radius:4px;padding:6px 8px;margin-bottom:6px;";

                const chk = document.createElement("input");
                chk.type = "checkbox";
                chk.checked = Boolean(overlayMap[sn]);

                const nameSpan = document.createElement("span");
                nameSpan.textContent = sn;
                nameSpan.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
                nameSpan.title = sn;

                const anchorSel = document.createElement("select");
                anchorSel.style.cssText = "background:#1a1a1a;color:#eee;border:1px solid #444;padding:2px 4px;border-radius:3px;";
                OVERLAY_ANCHORS.forEach((a) => {
                    const opt = document.createElement("option");
                    opt.value = a;
                    opt.textContent = a;
                    if ((overlayMap[sn] || "Full Perimeter") === a) opt.selected = true;
                    anchorSel.appendChild(opt);
                });

                function updateOverlay() {
                    const nextStore = parseStoreData();
                    nextStore.overlays = (nextStore.overlays || []).filter((o) => o && o.sourceName !== sn);
                    if (chk.checked) {
                        nextStore.overlays.push({ sourceName: sn, anchor: anchorSel.value });
                    }
                    saveStore(nextStore);
                    drawPreview();
                }

                chk.onchange = updateOverlay;
                anchorSel.onchange = () => {
                    if (!chk.checked) chk.checked = true;
                    updateOverlay();
                };

                row.appendChild(chk);
                row.appendChild(nameSpan);
                row.appendChild(anchorSel);
                leftPane.appendChild(row);
            });
        }
    }

    function drawPreview() {
        const rect = canvasWrap.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        if (canvas.width !== Math.floor(rect.width) || canvas.height !== Math.floor(rect.height)) {
            canvas.width = Math.floor(rect.width);
            canvas.height = Math.floor(rect.height);
        }

        const ctx = canvas.getContext("2d");
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        const canvasW = Math.max(1, inCanvasWidth.get() || 1920);
        const canvasH = Math.max(1, inCanvasHeight.get() || 1080);
        const visualScale = Math.min(w / canvasW, h / canvasH) * 0.72;

        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(visualScale, visualScale);
        ctx.translate(-canvasW / 2, -canvasH / 2);

        // OBS Stage
        ctx.fillStyle = "#2b2b2b";
        ctx.strokeStyle = "#888";
        ctx.lineWidth = 2 / visualScale;
        ctx.fillRect(0, 0, canvasW, canvasH);
        ctx.strokeRect(0, 0, canvasW, canvasH);

        const snap = lastPreviewSnapshot;
        if (snap) {
            // Mapped Monitors
            snap.monitors.forEach((m) => {
                ctx.fillStyle = "rgba(0, 150, 255, 0.2)";
                ctx.strokeStyle = "#0096ff";
                ctx.lineWidth = 2 / visualScale;
                ctx.fillRect(m.x, m.y, m.width, m.height);
                ctx.strokeRect(m.x, m.y, m.width, m.height);

                ctx.fillStyle = "#fff";
                ctx.font = `${Math.round(28 / Math.max(0.4, snap.zoomLevel))}px sans-serif`;
                ctx.fillText(m.sourceName, m.x + 16, m.y + 38);
            });

            // Combined Perimeter
            if (snap.perimeter) {
                ctx.strokeStyle = "#ff9f1c";
                ctx.lineWidth = 4 / visualScale;
                ctx.strokeRect(snap.perimeter.x, snap.perimeter.y, snap.perimeter.width, snap.perimeter.height);
            }

            // Deadzone Box
            if (snap.deadzoneRect) {
                ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
                ctx.setLineDash([8 / visualScale, 6 / visualScale]);
                ctx.lineWidth = 1.5 / visualScale;
                ctx.strokeRect(snap.deadzoneRect.x, snap.deadzoneRect.y, snap.deadzoneRect.width, snap.deadzoneRect.height);
                ctx.setLineDash([]);
            }

            // Mouse Cursor
            if (snap.cursor) {
                ctx.fillStyle = "#ff4d6d";
                ctx.beginPath();
                ctx.arc(snap.cursor.x, snap.cursor.y, 10 / visualScale, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        ctx.restore();
    }

    refreshBtn.onclick = () => {
        renderLists();
        drawPreview();
    };

    renderLists();
    drawPreview();

    return {
        renderLists,
        drawPreview
    };
}
