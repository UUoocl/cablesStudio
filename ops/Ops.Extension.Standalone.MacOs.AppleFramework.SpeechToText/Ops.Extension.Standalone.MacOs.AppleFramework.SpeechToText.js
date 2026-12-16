const path = op.require("path");
const fs = op.require("fs");
const net = op.require("net");
const crypto = op.require("crypto");
const nodeProcess = op.require("process");
const { spawn } = op.require("child_process");

const
    inActive = op.inBool("Active", false),
    inContinuous = op.inBool("Continuous Capture", true),
    inLocale = op.inValueSelect("Language Locale", ["en-US", "en-GB", "es-ES", "fr-FR", "de-DE", "it-IT", "ja-JP", "zh-CN", "pt-BR"], "en-US"),
    inAudioDevice = op.inValueSelect("Audio Input Device", ["Default System Microphone"], "Default System Microphone"),
    inOutputMode = op.inValueSelect("Output Mode", ["Full Transcript", "New Words Only", "Chunk"], "Full Transcript"),
    inSilenceDuration = op.inValue("Silence Duration (s)", 1.5),
    inResetText = op.inTrigger("Reset Text"),

    outText = op.outString("Transcribed Text", ""),
    outTrigger = op.outTrigger("On Word Received"),
    outIsFinal = op.outBool("Is Final Segment", false),
    outRunning = op.outBool("Running", false),
    outStatus = op.outString("Status", "Stopped");

let server = null;
let clientSocket = null;
let sessionToken = "";
let helperAuthenticated = false;
let helperLaunching = false;
let audioDevicesList = [{ name: "Default System Microphone", id: "Default" }];
let lastEmittedText = "";
let recvBuffer = "";
let pendingStart = false;
let isDeleted = false;

function getHelperAppPath() {
    const relative = "ops/Ops.Extension.Standalone.MacOs.AppleFramework.SpeechToText/helper/CablesSpeechHelper.app";
    if (op.patch && typeof op.patch.filePath === "function") {
        return op.patch.filePath(relative);
    }
    const prefix = (op.patch && op.patch.config && op.patch.config.prefixAssetPath) || "";
    return path.join(prefix, relative);
}

function sendCommand(obj) {
    if (!clientSocket || !helperAuthenticated || clientSocket.destroyed) return false;
    try {
        clientSocket.write(JSON.stringify(obj) + "\n");
        return true;
    } catch (e) {
        return false;
    }
}

function getSelectedDeviceId() {
    const selectedName = inAudioDevice.get();
    const found = audioDevicesList.find(d => d.name === selectedName);
    return found ? found.id : "Default";
}

function sendStartCommand() {
    const locale = inLocale.get() || "en-US";
    const device = getSelectedDeviceId();
    const silenceDur = parseFloat(inSilenceDuration.get()) || 1.5;
    const continuous = !!inContinuous.get();
    sendCommand({
        cmd: "start",
        locale: locale,
        device: device,
        silenceDuration: silenceDur,
        continuous: continuous
    });
}

function handleHelperEvent(event) {
    if (!event || isDeleted) return;

    if (event.type === "transcription") {
        const text = event.text || "";
        const isFinal = !!event.isFinal;
        outIsFinal.set(isFinal);

        if (isFinal) {
            lastEmittedText = "";
        }

        const mode = inOutputMode.get();
        if (mode === "New Words Only") {
            const prevWords = lastEmittedText.trim().split(/\s+/).filter(Boolean);
            const currWords = text.trim().split(/\s+/).filter(Boolean);

            const isNewSentence = prevWords.length === 0 ||
                                  currWords.length === 0 ||
                                  currWords[0].toLowerCase() !== prevWords[0].toLowerCase();

            if (isNewSentence) {
                if (currWords.length <= 5) {
                    const delta = currWords.join(" ");
                    if (delta) {
                        outText.set(delta);
                        outTrigger.trigger();
                    }
                }
            } else if (currWords.length > prevWords.length) {
                const deltaWords = currWords.slice(prevWords.length);
                const delta = deltaWords.join(" ");
                if (delta) {
                    outText.set(delta);
                    outTrigger.trigger();
                }
            }
            lastEmittedText = text;
        } else if (mode === "Chunk") {
            if (isFinal) {
                outText.set(text);
                outTrigger.trigger();
            }
        } else {
            outText.set(text);
            outTrigger.trigger();
        }
    } else if (event.type === "devices") {
        audioDevicesList = event.devices || [{ name: "Default System Microphone", id: "Default" }];
        const names = audioDevicesList.map(dev => dev.name);
        inAudioDevice.setUiAttribs({ "values": names });
    } else if (event.type === "status") {
        const st = event.status || "Stopped";
        outStatus.set(st);
        if (typeof event.running === "boolean") {
            outRunning.set(event.running);
        } else if (st === "Running") {
            outRunning.set(true);
        } else if (st === "Stopped" || st.indexOf("Failed") !== -1 || st.indexOf("Denied") !== -1 || st.indexOf("Missing") !== -1) {
            outRunning.set(false);
        }
    }
}

function handleLine(line) {
    let msg = null;
    try {
        msg = JSON.parse(line);
    } catch (e) {
        return;
    }
    if (!msg) return;

    if (!helperAuthenticated) {
        if (msg.type === "auth" && msg.token === sessionToken) {
            helperAuthenticated = true;
            helperLaunching = false;
            if (pendingStart || inActive.get()) {
                pendingStart = false;
                sendStartCommand();
            }
        } else {
            try { clientSocket.destroy(); } catch (e) {}
        }
        return;
    }

    handleHelperEvent(msg);
}

function ensureHelperRunning() {
    if (isDeleted) return false;
    if (clientSocket && helperAuthenticated && !clientSocket.destroyed) return true;
    if (helperLaunching) return true;

    const appPath = getHelperAppPath();
    if (!fs.existsSync(appPath)) {
        outStatus.set("Helper Not Built");
        op.logError("[MacOs.AppleFramework.SpeechToText] Helper app not found at: " + appPath);
        return false;
    }

    helperLaunching = true;
    helperAuthenticated = false;
    sessionToken = crypto.randomBytes(16).toString("hex");
    recvBuffer = "";

    if (!server) {
        server = net.createServer((socket) => {
            if (clientSocket && !clientSocket.destroyed) {
                try { socket.destroy(); } catch (e) {}
                return;
            }
            clientSocket = socket;
            socket.setNoDelay(true);

            socket.on("data", (chunk) => {
                recvBuffer += chunk.toString("utf8");
                let idx;
                while ((idx = recvBuffer.indexOf("\n")) !== -1) {
                    const line = recvBuffer.slice(0, idx).trim();
                    recvBuffer = recvBuffer.slice(idx + 1);
                    if (line) handleLine(line);
                }
            });

            socket.on("close", () => {
                clientSocket = null;
                helperAuthenticated = false;
                helperLaunching = false;
                if (!isDeleted) {
                    outRunning.set(false);
                    if (inActive.get()) {
                        outStatus.set("Helper Disconnected");
                    } else {
                        outStatus.set("Stopped");
                    }
                }
            });

            socket.on("error", () => {});
        });

        server.on("error", (err) => {
            helperLaunching = false;
            outStatus.set("IPC Error");
            op.logError("[MacOs.AppleFramework.SpeechToText] IPC server error: " + err.message);
        });
    }

    const launchOpen = (port) => {
        outStatus.set("Starting Helper...");
        const args = [
            "-n",
            "-a", appPath,
            "--args",
            "--port", String(port),
            "--parent-pid", String((nodeProcess && nodeProcess.pid) || 0),
            "--token", sessionToken
        ];
        const cp = spawn("open", args, { detached: true, stdio: "ignore" });
        cp.on("error", (err) => {
            helperLaunching = false;
            outStatus.set("Launch Failed");
            op.logError("[MacOs.AppleFramework.SpeechToText] Failed to launch helper: " + err.message);
        });
        cp.unref();
    };

    const addr = server.address();
    if (addr && typeof addr === "object" && addr.port) {
        launchOpen(addr.port);
    } else {
        server.listen(0, "127.0.0.1", () => {
            const bound = server.address();
            if (bound && bound.port) {
                launchOpen(bound.port);
            }
        });
    }

    return true;
}

function shutdownHelper() {
    pendingStart = false;
    helperLaunching = false;
    if (clientSocket && !clientSocket.destroyed) {
        sendCommand({ cmd: "quit" });
        try { clientSocket.end(); } catch (e) {}
        clientSocket = null;
    }
    helperAuthenticated = false;
    if (server) {
        try { server.close(); } catch (e) {}
        server = null;
    }
}

inActive.onChange = () => {
    if (inActive.get()) {
        pendingStart = true;
        if (ensureHelperRunning() && helperAuthenticated) {
            pendingStart = false;
            sendStartCommand();
        }
    } else {
        pendingStart = false;
        sendCommand({ cmd: "stop" });
        outRunning.set(false);
        outStatus.set("Stopped");
    }
};

inContinuous.onChange = () => {
    if (helperAuthenticated) {
        sendCommand({ cmd: "setContinuous", continuous: !!inContinuous.get() });
    }
};

inLocale.onChange = () => {
    if (helperAuthenticated && inActive.get()) {
        sendCommand({ cmd: "setLocale", locale: inLocale.get() || "en-US" });
    }
};

inAudioDevice.onChange = () => {
    if (helperAuthenticated && inActive.get()) {
        sendCommand({ cmd: "setAudioDevice", device: getSelectedDeviceId() });
    }
};

inSilenceDuration.onChange = () => {
    if (helperAuthenticated && inActive.get()) {
        sendCommand({ cmd: "setSilenceDuration", seconds: parseFloat(inSilenceDuration.get()) || 1.5 });
    }
};

inResetText.onTriggered = () => {
    if (helperAuthenticated) {
        sendCommand({ cmd: "reset" });
    }
    outText.set("");
    lastEmittedText = "";
};

op.onDelete = () => {
    isDeleted = true;
    shutdownHelper();
};

// Pre-launch helper to populate audio input devices dropdown
ensureHelperRunning();
