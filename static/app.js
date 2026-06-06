/**
 * Frontend Application Script for Color-Sorting Robotic Arm Console
 */

const API_BASE = "/api";

// DOM Registers
const statusDot = document.getElementById("status_dot");
const statusText = document.getElementById("status_text");
const detectedColorSpan = document.getElementById("val_color");

const btnStartSort = document.getElementById("btn_start_sort");
const btnEStop = document.getElementById("btn_estop");
const btnResume = document.getElementById("btn_resume");
const btnSavePos = document.getElementById("btn_save_pos");
const selectPosition = document.getElementById("select_position");

// Mode buttons
const btnModeTesting = document.getElementById("btn_mode_testing");
const btnModeProduction = document.getElementById("btn_mode_production");

// Spawner buttons
const btnSpawnRed = document.getElementById("btn_spawn_red");
const btnSpawnBlue = document.getElementById("btn_spawn_blue");
const btnSpawnOther = document.getElementById("btn_spawn_other");
const btnSpawnClear = document.getElementById("btn_spawn_clear");

// Joint sliders / labels arrays
const joints = [];
const jointLabels = [];
for (let i = 0; i <= 5; i++) {
    joints.push(document.getElementById(`joint${i}`));
    jointLabels.push(document.getElementById(`label_joint${i}`));
}

let savedPositions = {};
let pollingInterval = null;
let activeOperationMode = "testing";
let lastManualActionTime = 0;

// Initial Setup
document.addEventListener("DOMContentLoaded", () => {
    initEventListeners();
    fetchPositions();
    fetchStats();
    startStatusPolling();
});

function initEventListeners() {
    // Range Slider handlers - triggers direct move to FastAPI
    joints.forEach((slider, index) => {
        if (slider) {
            slider.addEventListener("input", (e) => {
                lastManualActionTime = Date.now();
                const val = e.target.value;
                if (jointLabels[index]) {
                    jointLabels[index].innerText = `${val}°`;
                }
                sendServoCommand();
            });
        }
    });

    // Operation Mode Triggers
    if (btnModeTesting) {
        btnModeTesting.addEventListener("click", () => setSystemMode("testing"));
    }
    if (btnModeProduction) {
        btnModeProduction.addEventListener("click", () => setSystemMode("production"));
    }

    // Interactive Spawners
    if (btnSpawnRed) {
        btnSpawnRed.addEventListener("click", () => triggerSpawnItem("Red"));
    }
    if (btnSpawnBlue) {
        btnSpawnBlue.addEventListener("click", () => triggerSpawnItem("Blue"));
    }
    if (btnSpawnOther) {
        btnSpawnOther.addEventListener("click", () => triggerSpawnItem("Yellow"));
    }
    if (btnSpawnClear) {
        btnSpawnClear.addEventListener("click", () => triggerSpawnItem("None"));
    }

    // Emergency Stop
    if (btnEStop) {
        btnEStop.addEventListener("click", async () => {
            try {
                const res = await fetch(`${API_BASE}/estop`, { method: "POST" });
                const data = await res.json();
                alert("🛑 EMERGENCY LATCH ACTIVE: Servos de-energized!");
                console.log(data);
            } catch (err) {
                console.error("Estop error:", err);
            }
        });
    }

    // Resume/Reset after Stop
    if (btnResume) {
        btnResume.addEventListener("click", async () => {
            try {
                const res = await fetch(`${API_BASE}/resume`, { method: "POST" });
                const data = await res.json();
                alert("✓ SYSTEM ONLINE: Servos re-energized successfully.");
                console.log(data);
            } catch (err) {
                console.error("Resume error:", err);
            }
        });
    }

    // Start Auto-Sort
    if (btnStartSort) {
        btnStartSort.addEventListener("click", async () => {
            const targetColorSelect = document.getElementById("select_target_color");
            const targetColor = targetColorSelect ? targetColorSelect.value : "Any";
            try {
                const res = await fetch(`${API_BASE}/start_sort`, { 
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ target_color: targetColor })
                });
                if (res.status === 409) {
                    alert("⚠ System is already active in a sorting routine.");
                    return;
                }
                if (res.status === 400) {
                    alert("🛑 Cannot start: Reset Emergency Stop latch first.");
                    return;
                }
                const data = await res.json();
                console.log("Sorting sequence initiated:", data);
            } catch (err) {
                console.error("Sort trigger error:", err);
            }
        });
    }

    // Save Position Calibration
    if (btnSavePos) {
        btnSavePos.addEventListener("click", async () => {
            const selectedKey = selectPosition.value;
            const currentAngles = getCurrentAnglesFromSliders();
            
            try {
                const res = await fetch(`${API_BASE}/save_position`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: selectedKey,
                        angles: currentAngles
                    })
                });
                const data = await res.json();
                alert(`💾 Position '${selectedKey}' calibrated successfully:\n[${currentAngles.join(", ")}]`);
                fetchPositions(); // refresh cached positions
            } catch (err) {
                console.error("Save position error:", err);
            }
        });
    }

    // Reset statistics handler
    const btnResetStats = document.getElementById("btn_reset_stats");
    if (btnResetStats) {
        btnResetStats.addEventListener("click", async () => {
            if (confirm("Are you sure you want to reset all color sorting statistics?")) {
                try {
                    const res = await fetch(`${API_BASE}/reset_counts`, { method: "POST" });
                    const data = await res.json();
                    fetchStats();
                } catch (err) {
                    console.error("Failed to reset statistics:", err);
                }
            }
        });
    }

    // Tactile direction pads handlers
    setupJoypadButtons();
}

// Set Operational mode via FastAPI
async function setSystemMode(mode) {
    try {
        const res = await fetch(`${API_BASE}/set_mode?mode=${mode}`, { method: "POST" });
        if (res.ok) {
            const data = await res.json();
            activeOperationMode = data.current_mode;
            syncOperationModeUI(activeOperationMode);
        }
    } catch (err) {
        console.error("Failed to set system mode:", err);
    }
}

// Spawn simulation items
async function triggerSpawnItem(color) {
    try {
        const res = await fetch(`${API_BASE}/spawn_item?color=${color}`, { method: "POST" });
        if (res.ok) {
            console.log(`Conveyor spawned ${color} block on pickup sensor!`);
        }
    } catch (err) {
        console.error("Failed to spawn object:", err);
    }
}

function syncOperationModeUI(mode) {
    if (mode === "testing") {
        if (btnModeTesting) btnModeTesting.className = "text-[10px] uppercase font-bold px-3 py-1.5 rounded text-white bg-amber-600 transition-all";
        if (btnModeProduction) btnModeProduction.className = "text-[10px] uppercase font-bold px-3 py-1.5 rounded text-neutral-500 hover:text-neutral-300 transition-all";
    } else {
        if (btnModeTesting) btnModeTesting.className = "text-[10px] uppercase font-bold px-3 py-1.5 rounded text-neutral-500 hover:text-neutral-300 transition-all";
        if (btnModeProduction) btnModeProduction.className = "text-[10px] uppercase font-bold px-3 py-1.5 rounded text-white bg-emerald-600 transition-all";
    }
}

function setupJoypadButtons() {
    // Expose joint stepping to the global window context
    window.stepJointAngle = function(jointIdx, direction) {
        lastManualActionTime = Date.now();
        const stepSelect = document.getElementById("select_manual_step");
        const stepVal = stepSelect ? parseInt(stepSelect.value) || 5 : 5;
        const slider = joints[jointIdx];
        if (slider) {
            let newVal = parseFloat(slider.value) + (direction * stepVal);
            newVal = Math.max(0, Math.min(180, newVal));
            slider.value = newVal;
            if (jointLabels[jointIdx]) {
                jointLabels[jointIdx].innerText = `${newVal}°`;
            }
            sendServoCommand();
        }
    };

    window.loadPositionPresetCustom = function(angles) {
        lastManualActionTime = Date.now();
        angles.forEach((angle, idx) => {
            if (joints[idx]) {
                joints[idx].value = angle;
                if (jointLabels[idx]) {
                    jointLabels[idx].innerText = `${angle}°`;
                }
            }
        });
        return sendServoCommand();
    };

    // Quick grab macro button
    const btnQuickGrabB = document.getElementById("btn_quick_grab_b");
    if (btnQuickGrabB) {
        btnQuickGrabB.addEventListener("click", async () => {
            console.log("Static client: starting manual quick grab B sequence...");
            try {
                // Phase 1: Clear hover over B with claws opened
                await window.loadPositionPresetCustom([90, 110, 80, 90, 90, 20]);
                await new Promise(r => setTimeout(r, 1500));

                // Phase 2: Lower onto PICK_B with claws opened
                await window.loadPositionPresetCustom([90, 130, 60, 90, 90, 20]);
                await new Promise(r => setTimeout(r, 1500));

                // Phase 3: Servo grab onto object
                await window.loadPositionPresetCustom([90, 130, 60, 90, 90, 120]);
                await new Promise(r => setTimeout(r, 1000));

                // Trigger item spawn clear represent target picked up
                await triggerSpawnItem("None");

                // Phase 4: Lift hover back up with object
                await window.loadPositionPresetCustom([90, 110, 80, 90, 90, 120]);
                await new Promise(r => setTimeout(r, 1500));

                alert("✓ Direct Grab Completed: Object pick successful! Move base and open gripper to drop.");
            } catch (err) {
                console.error("Manual grab sequence failed:", err);
            }
        });
    }
}

// Read current slider inputs
function getCurrentAnglesFromSliders() {
    return joints.map(slider => slider ? parseFloat(slider.value) : 90);
}

// Send movement vector to APIs
let isSendingServoCommand = false;
let pendingServoValues = null;

async function sendServoCommand() {
    const currentAngles = getCurrentAnglesFromSliders();

    if (isSendingServoCommand) {
        pendingServoValues = currentAngles;
        return;
    }

    isSendingServoCommand = true;
    pendingServoValues = null;

    try {
        const res = await fetch(`${API_BASE}/move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ angles: currentAngles })
        });
        if (!res.ok) {
            const errData = await res.json();
            console.warn("Servo move failed:", errData.detail);
        }
    } catch (err) {
        console.error("Connection link offline:", err);
    } finally {
        isSendingServoCommand = false;
        if (pendingServoValues) {
            sendServoCommand();
        }
    }
}

// Fetch sorted counts statistics
async function fetchStats() {
    try {
        const res = await fetch(`${API_BASE}/get_counts`);
        if (!res.ok) return;
        const counts = await res.json();
        
        // Output Red & Blue counters safely
        const colors = ["red", "blue"];
        colors.forEach(col => {
            const el = document.getElementById(`stat_${col}`);
            if (el) {
                const key = col.charAt(0).toUpperCase() + col.slice(1);
                el.innerText = counts[key] !== undefined ? counts[key] : 0;
            }
        });
    } catch (err) {
        console.error("Failed to fetch stats:", err);
    }
}

// Pull saved calibration presets
async function fetchPositions() {
    try {
        const res = await fetch(`${API_BASE}/positions`);
        savedPositions = await res.json();
        console.log("Loaded Position presets:", savedPositions);
    } catch (err) {
        console.error("Failed to load position references:", err);
    }
}

// Preset Loader (called from inline helper buttons)
window.loadPositionPreset = function(presetKey) {
    const angles = savedPositions[presetKey] || savedPositions[presetKey.toUpperCase()];
    if (!angles) {
        alert(`Preset '${presetKey}' not found.`);
        return;
    }
    
    // Set sliders and trigger move
    angles.forEach((angle, idx) => {
        if (joints[idx]) {
            joints[idx].value = angle;
            if (jointLabels[idx]) {
                jointLabels[idx].innerText = `${angle}°`;
            }
        }
    });
    
    sendServoCommand();
};

// Continuous System Monitor Polling
function startStatusPolling() {
    if (pollingInterval) clearInterval(pollingInterval);
    
    pollingInterval = setInterval(async () => {
        try {
            const res = await fetch(`${API_BASE}/status`);
            if (!res.ok) throw new Error("API Offline");
            
            const data = await res.json();
            updateUIVisuals(data);
            fetchStats();
        } catch (err) {
            // Offline feedback
            statusDot.className = "w-2.5 h-2.5 rounded-full bg-red-650 animate-pulse";
            statusText.innerText = "Console Offline (SIMULATING)";
            detectedColorSpan.innerText = "N/A";
            detectedColorSpan.className = "font-bold text-gray-500 uppercase ml-1";
        }
    }, 1000);
}

function updateUIVisuals(status) {
    // Connection badge status
    if (status.estop_latched) {
        statusDot.className = "w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse";
        statusText.innerText = "EMERGENCY LATCH ACTIVE";
        statusText.className = "text-xs font-mono text-red-500 font-bold";
    } else if (status.serial_connected) {
        statusDot.className = "w-2.5 h-2.5 rounded-full bg-green-500";
        statusText.innerText = "ARDUINO USB ONLINE";
        statusText.className = "text-xs font-mono text-green-400";
    } else {
        statusDot.className = "w-2.5 h-2.5 rounded-full bg-yellow-500 animate-pulse";
        statusText.innerText = "ARDUINO OFFLINE (SIMULATING)";
        statusText.className = "text-xs font-mono text-yellow-400";
    }

    // Colors
    detectedColorSpan.innerText = status.last_detected_color || "None";
    const colorsMap = {
        "Red": "text-red-500",
        "Blue": "text-blue-500"
    };
    detectedColorSpan.className = `font-bold uppercase ml-1 ${colorsMap[status.last_detected_color] || "text-gray-500"}`;

    // Mode
    if (status.operation_mode) {
        syncOperationModeUI(status.operation_mode);
    }

    // Active sorting
    if (status.is_sorting) {
        if (btnStartSort) {
            btnStartSort.disabled = true;
            btnStartSort.className = "bg-green-800 text-green-300 font-semibold py-3 px-4 rounded-lg cursor-not-allowed opacity-50 flex flex-col items-center justify-center transition-all";
            btnStartSort.innerHTML = `<span class="text-xs tracking-wider animate-pulse flex items-center gap-1.5"><span class="w-1.5 h-1.5 bg-yellow-400 rounded-full inline-block"></span>SORTING...</span>`;
        }
    } else {
        if (btnStartSort) {
            btnStartSort.disabled = false;
            btnStartSort.className = "bg-white hover:bg-zinc-200 active:scale-95 text-black font-black uppercase tracking-wider py-3 px-4 rounded-lg shadow-lg flex flex-col items-center justify-center transition-all";
            btnStartSort.innerHTML = `<span class="text-sm font-bold">▶ Auto-Sort</span>`;
        }
    }

    // Synchronize manual control sliders and labels with real-time feedback angles if not recently controlled manually
    if (status.current_feedback_angles && (Date.now() - lastManualActionTime > 2500)) {
        status.current_feedback_angles.forEach((angle, idx) => {
            const slider = joints[idx];
            if (slider && document.activeElement !== slider) {
                slider.value = angle;
                if (jointLabels[idx]) {
                    jointLabels[idx].innerText = `${angle}°`;
                }
            }
        });
    }
}
