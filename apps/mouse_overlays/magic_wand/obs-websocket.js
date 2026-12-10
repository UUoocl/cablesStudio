/**
 * Magic Wand Overlay - OBS Browser Source Vendor Event Bridge
 * Receives mouse position and button events dispatched by obs-browser via
 * CallVendorRequest("obs-browser", "emit_event") without opening an OBS WebSocket connection.
 * Enabled via query parameter: ?obsws=1
 * Optional query parameters:
 *   - normalized=1 (force 0..1 normalized mouse coordinates)
 */

(function () {
    const urlParams = window.urlParams || new URLSearchParams(window.location.search);
    window.urlParams = urlParams;

    const obswsParam = urlParams.get('obsws');
    const isEnabled = obswsParam === '1' || obswsParam === 'true';
    if (!isEnabled) return;

    const forceNormalized = urlParams.get('normalized') === '1' || urlParams.get('normalized') === 'true';
    const lastButtonStates = {};

    function applyMousePosition(payload) {
        if (!payload || typeof payload !== 'object') return;
        const rawX = payload.x !== undefined ? payload.x : payload.normX;
        const rawY = payload.y !== undefined ? payload.y : payload.normY;
        if (typeof rawX !== 'number' || typeof rawY !== 'number' || Number.isNaN(rawX) || Number.isNaN(rawY)) {
            return;
        }

        const isNormalized = payload.normalized !== undefined
            ? Boolean(payload.normalized)
            : (forceNormalized ||
                (payload.normX !== undefined && payload.normY !== undefined && payload.x === undefined) ||
                (Math.abs(rawX) <= 1.5 && Math.abs(rawY) <= 1.5 && (!Number.isInteger(rawX) || !Number.isInteger(rawY))));

        const targetX = isNormalized ? Math.round(rawX * window.innerWidth) : Math.round(rawX);
        const targetY = isNormalized ? Math.round(rawY * window.innerHeight) : Math.round(rawY);

        if (typeof window.mousePosX !== 'undefined') {
            window.mousePosX = targetX;
            window.mousePosY = targetY;
        }
    }

    function applyMouseButton(button, pressed) {
        const key = String(button !== undefined ? button : 'left');
        const wasPressed = Boolean(lastButtonStates[key]);
        const isPressed = Boolean(pressed);
        lastButtonStates[key] = isPressed;

        if (isPressed && !wasPressed && typeof window.mousePressed === 'function') {
            window.mousePressed(button);
        } else if (!isPressed && wasPressed && typeof window.mouseReleased === 'function') {
            window.mouseReleased(button);
        }
    }

    function handleVendorPayload(eventName, payload) {
        if (!payload || typeof payload !== 'object') return;

        // Forward standard magic_wand message types if provided
        if (payload.type && typeof window.handleMessage === 'function') {
            window.handleMessage(payload);
            return;
        }

        const name = (eventName || '').toLowerCase();

        if (name === 'mouseposition' || name === 'mouse_move' || name === 'mousemove') {
            applyMousePosition(payload);
            if (payload.button !== undefined && payload.pressed !== undefined) {
                applyMouseButton(payload.button, payload.pressed);
            }
            return;
        }

        if (name === 'mouseclick' || name === 'mouse_click' || name === 'mousebutton' || name === 'mouse_button') {
            if (payload.x !== undefined && payload.y !== undefined) {
                applyMousePosition(payload);
            }
            if (payload.pressed !== undefined) {
                applyMouseButton(payload.button, payload.pressed);
            } else if (typeof window.mousePressed === 'function') {
                window.mousePressed(payload.button);
            }
            return;
        }

        if (name === 'mousedown' || name === 'mouse_down') {
            if (payload.x !== undefined && payload.y !== undefined) {
                applyMousePosition(payload);
            }
            applyMouseButton(payload.button, true);
            return;
        }

        if (name === 'mouseup' || name === 'mouse_up') {
            if (payload.x !== undefined && payload.y !== undefined) {
                applyMousePosition(payload);
            }
            applyMouseButton(payload.button, false);
            return;
        }

        // Generic fallback: update position and/or buttons if present
        if (payload.x !== undefined && payload.y !== undefined) {
            applyMousePosition(payload);
        }
        if (payload.buttons && typeof payload.buttons === 'object') {
            const keys = Object.keys(payload.buttons);
            for (let i = 0; i < keys.length; i++) {
                applyMouseButton(keys[i], payload.buttons[keys[i]]);
            }
        } else if (payload.button !== undefined && payload.pressed !== undefined) {
            applyMouseButton(payload.button, payload.pressed);
        }
    }

    // Listen for obs-browser CallVendorRequest("obs-browser", "emit_event") events
    const browserEvents = [
        'mousePosition',
        'mouse_move',
        'mouseClick',
        'mouse_click',
        'mouseButton',
        'mouse_button',
        'mouseDown',
        'mouseUp'
    ];
    for (let i = 0; i < browserEvents.length; i++) {
        const evtName = browserEvents[i];
        window.addEventListener(evtName, (event) => {
            handleVendorPayload(evtName, event && event.detail ? event.detail : event);
        });
    }

    console.log('[Magic Wand OBS-Browser] Listening for vendor events (no WebSocket connection)');
})();
