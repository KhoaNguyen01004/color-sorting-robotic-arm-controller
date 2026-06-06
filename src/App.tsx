import { useState, useEffect, useRef, useCallback } from "react";
import { 
  Terminal, Cpu, Camera, Code, Play, RotateCcw, 
  Sliders, Copy, Check, Database, Shield, Zap, Eye, RotateCw
} from "lucide-react";

/**
 * Embedded Code Files for Quick Copying and Reference
 */
const ARDUINO_CODE = `The authoritative 6-axis firmware now lives in arduino_firmware.ino.

Runtime order: S0 Base, S1 Shoulder, S2 Elbow, S3 Wrist Pitch, S4 Wrist Roll, S5 Gripper.
Serial move payload: 12 binary bytes, one calibrated uint16 physical angle per channel.`;

const FASTAPI_BACKEND_CODE = `The authoritative 6-axis backend now lives in main.py.

/api/move accepts exactly 6 logical angles in this order:
[S0 base, S1 shoulder, S2 elbow, S3 wrist pitch, S4 wrist roll, S5 gripper].
The backend performs channel mapping, inversion, safety validation, and binary packet packing.`;

const STATIC_HTML_CODE = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>6-Axis Color Sorting Arm</title>
    <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen">
  <!-- Interactive mobile-first sorting dashboard layouts -->
</body>
</html>`;

const STATIC_JS_CODE = `// Connect sliders to FastAPI, poll '/status', trigger emergency stop pins via serial...`;

const REQUIREMENTS_TXT = `fastapi>=0.100.0
uvicorn>=0.22.0
pydantic>=2.0.0
pyserial>=3.5
numpy>=1.24.0
opencv-python>=4.7.0.0`;

const JOINT_MIN_LIMITS = [0, 0, 0, 0, 0, 25];
const JOINT_LIMITS = [360, 180, 270, 150, 180, 70];
const GRIPPER_OPEN_ANGLE = 25;
const GRIPPER_CLOSED_ANGLE = 70;
const DEFAULT_HOME_ANGLES = [180, 90, 135, 75, 90, GRIPPER_OPEN_ANGLE];

export default function App() {
  // Current angles: S0 base, S1 shoulder, S2 elbow, S3 wrist pitch, S4 wrist roll, S5 gripper.
  const [homeAngles, setHomeAngles] = useState<number[]>([...DEFAULT_HOME_ANGLES]);
  const [currentAngles, setCurrentAngles] = useState<number[]>([...DEFAULT_HOME_ANGLES]);
  const [targetAngles, setTargetAngles] = useState<number[]>([...DEFAULT_HOME_ANGLES]);
  const [manualStep, setManualStep] = useState<number>(5);
  
  // Custom calibrations dictionary
  const [calibrations, setCalibrations] = useState<Record<string, number[]>>({
    HOME: [...DEFAULT_HOME_ANGLES],
    HOVER_B: [180, 70, 120, 75, 90, GRIPPER_OPEN_ANGLE],
    PICK_B: [180, 50, 90, 75, 90, GRIPPER_CLOSED_ANGLE],
    HOVER_RED: [90, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    DROP_RED: [90, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE],
    HOVER_BLUE: [270, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    DROP_BLUE: [270, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE],
    HOVER_A: [90, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    DROP_A: [90, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE],
    HOVER_C: [270, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    DROP_C: [270, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE]
  });

  // Simulator operational state
  const [operationMode, setOperationMode] = useState<"testing" | "production">("testing");
  const [isSorting, setIsSorting] = useState<boolean>(false);
  const [sortingState, setSortingState] = useState<string>("IDLE");
  const [estopActive, setEstopActive] = useState<boolean>(false);
  const [simColor, setSimColor] = useState<string>("None");
  const [simItemPresent, setSimItemPresent] = useState<string>("Red"); 
  const [targetColor, setTargetColor] = useState<string>("Any");
  const [sortedCounts, setSortedCounts] = useState<Record<string, number>>({
    Red: 0,
    Blue: 0
  });
  const [logs, setLogs] = useState<string[]>([
    "INITIALIZED SERIAL LOOP @ 115200 BAUD",
    "CAMERA FEED INTERCONNECT OK",
    "ROBOTIC HARDWARE SIMULATOR COOPERATIVE",
    "SYSTEM READY FOR AUTO SORT OR TEACH CALIBRATION"
  ]);
  
  // Tab control
  const [activeTab, setActiveTab] = useState<"simulator" | "code_center">("simulator");
  const [activeCodeFile, setActiveCodeFile] = useState<"arduino" | "fastapi" | "html" | "js" | "req">("arduino");
  const [copied, setCopied] = useState<boolean>(false);

  // Active interpolation reference hooks
  const animationRef = useRef<number | null>(null);

  useEffect(() => {
    let isMounted = true;

    const loadHomeConfig = async () => {
      try {
        const res = await fetch("/api/config/home");
        if (!res.ok) return;

        const data = await res.json();
        if (!Array.isArray(data.home) || data.home.length !== 6) return;

        const nextHome = data.home.map((angle: unknown) => Number(angle));
        if (nextHome.some((angle: number) => !Number.isFinite(angle))) return;

        if (isMounted) {
          setHomeAngles(nextHome);
          setCurrentAngles(nextHome);
          setTargetAngles(nextHome);
          setCalibrations(prev => ({ ...prev, HOME: nextHome }));
        }
      } catch {
        // Keep the local fail-safe home when the backend is unavailable.
      }
    };

    loadHomeConfig();

    return () => {
      isMounted = false;
    };
  }, []);

  // Deep structural kinematic variables (Mechanical Link lengths in pixels)
  const L1 = 65; 
  const L2 = 55; 
  const L3 = 30; 

  // Keep a mutable reference of currentAngles for loop-isolated async polling 
  const currentAnglesRef = useRef<number[]>(currentAngles);
  useEffect(() => {
    currentAnglesRef.current = currentAngles;
  }, [currentAngles]);

  const targetAnglesRef = useRef<number[]>(targetAngles);
  useEffect(() => {
    targetAnglesRef.current = targetAngles;
  }, [targetAngles]);

  const setCommandTarget = useCallback((angles: number[]) => {
    const sourceAngles = angles.length === 6 ? angles : targetAnglesRef.current;
    const boundedAngles = sourceAngles.map((angle, idx) => {
      const minLimit = JOINT_MIN_LIMITS[idx] ?? 0;
      const limit = JOINT_LIMITS[idx] ?? 180;
      const numericAngle = Number(angle);
      const safeAngle = Number.isFinite(numericAngle) ? numericAngle : DEFAULT_HOME_ANGLES[idx];
      return Math.max(minLimit, Math.min(limit, safeAngle));
    });
    targetAnglesRef.current = boundedAngles;
    setTargetAngles(boundedAngles);
  }, []);

  // Wait for the robotic arm to reach close proximity of destination angles (prevents early grabs or early drop release)
  const waitForReach = async (target: number[], maxWaitMs: number = 3800) => {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      if (estopActive) break;
      const diffs = target.map((t, i) => Math.abs(t - currentAnglesRef.current[i]));
      const maxDiff = Math.max(...diffs);
      if (maxDiff < 1.0) {
        break; // Within 1 degree tolerance of target bounds
      }
      await sleep(100);
    }
    // Small settling delay to clear servo inertia
    await sleep(200);
  };

  // Synchronize target angles to the physical robotic arm backend
  const lastSentTimeRef = useRef<number>(0);
  const pendingThrottleTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pendingAnglesRef = useRef<number[] | null>(null);

  const syncAnglesToBackend = useCallback(async (angles: number[]) => {
    const now = Date.now();
    const limitMs = 35;
    const latestAngles = [...angles];

    if (now - lastSentTimeRef.current < limitMs) {
      pendingAnglesRef.current = latestAngles;
      if (pendingThrottleTimeoutRef.current) {
        clearTimeout(pendingThrottleTimeoutRef.current);
      }
      pendingThrottleTimeoutRef.current = setTimeout(() => {
        const queuedAngles = pendingAnglesRef.current;
        pendingAnglesRef.current = null;
        if (queuedAngles) {
          syncAnglesToBackend(queuedAngles);
        }
      }, limitMs - (now - lastSentTimeRef.current));
      return;
    }

    lastSentTimeRef.current = now;
    pendingAnglesRef.current = null;
    if (pendingThrottleTimeoutRef.current) {
      clearTimeout(pendingThrottleTimeoutRef.current);
      pendingThrottleTimeoutRef.current = null;
    }

    try {
      await fetch("/api/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ angles: latestAngles })
      });
    } catch (err) {
      // Gracefully ignore network errors if running locally without backend
    }
  }, []);

  const flushAnglesToBackend = useCallback((angles: number[]) => {
    pendingAnglesRef.current = null;
    if (pendingThrottleTimeoutRef.current) {
      clearTimeout(pendingThrottleTimeoutRef.current);
      pendingThrottleTimeoutRef.current = null;
    }
    lastSentTimeRef.current = 0;
    void syncAnglesToBackend(angles);
  }, [syncAnglesToBackend]);

  useEffect(() => {
    if (!estopActive) {
      syncAnglesToBackend(targetAngles);
    }
  }, [targetAngles, estopActive, syncAnglesToBackend]);

  const addLog = (text: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs(prev => [`[${timestamp}] ${text}`, ...prev.slice(0, 18)]);
  };

  const lastManualMoveRef = useRef<{ idx: number; direction: number } | null>(null);

  const handleEmergencyStop = async () => {
    setEstopActive(true);
    setIsSorting(false);
    setSortingState("IDLE");
    try {
      await fetch("/api/estop", { method: "POST" });
    } catch {
      // Keep local latch active if backend is offline.
    }
  };

  const handleResumeLatch = async () => {
    setEstopActive(false);
    try {
      await fetch("/api/resume", { method: "POST" });
    } catch {
      // Local simulator can still resume when backend is offline.
    }
  };

  const handleResetArm = () => {
    if (estopActive) {
      addLog("RESET ARM BLOCKED: Release E-STOP latch before homing.");
      return;
    }

    const resetAngles = [...(calibrations["HOME"] || homeAngles)];
    resetAngles[5] = GRIPPER_OPEN_ANGLE;
    setIsSorting(false);
    setSortingState("IDLE");
    lastManualMoveRef.current = null;
    setCommandTarget(resetAngles);
    flushAnglesToBackend(resetAngles);
    addLog(`RESET ARM: Returning to HOME [${resetAngles.join(", ")}]`);
  };

  // Move Joint Sliders helper
  const handleSliderChange = (idx: number, val: number, immediate: boolean = false) => {
    if (estopActive) return;

    const previousTarget = targetAnglesRef.current;
    const previousValue = previousTarget[idx];
    const boundedValue = Math.max(JOINT_MIN_LIMITS[idx] ?? 0, Math.min(JOINT_LIMITS[idx], val));
    const direction = Math.sign(boundedValue - previousValue);
    const lastMove = lastManualMoveRef.current;
    const isDirectionReversal = direction !== 0 && lastMove?.idx === idx && lastMove.direction !== direction;

    const newTarget = [...previousTarget];
    newTarget[idx] = boundedValue;
    targetAnglesRef.current = newTarget;
    setTargetAngles(newTarget);

    if (direction !== 0) {
      lastManualMoveRef.current = { idx, direction };
    }

    if (immediate || isDirectionReversal) {
      flushAnglesToBackend(newTarget);
    }

    addLog(`MANUAL CONTROL Joint ${idx} rotated to ${boundedValue}deg`);
  };

  // Preset Selection Loader
  const loadPreset = (presetKey: string) => {
    if (estopActive) return;
    const angles = calibrations[presetKey];
    if (angles) {
      setCommandTarget(angles);
      addLog(`PRESET VECTOR LOADED: ${presetKey} [${angles.join(", ")}]`);
    }
  };

  const saveCalibratedPreset = (key: string) => {
    setCalibrations(prev => ({
      ...prev,
      [key]: [...targetAngles]
    }));
    addLog(`CALIBRATION SAVED: Node '${key}' mapped to current vector [${targetAngles.join(", ")}]`);
  };

  // Smooth angle slider interpolation frame tracking loop
  useEffect(() => {
    let isMounted = true;

    const interpolateAngles = () => {
      let isDone = true;
      const latestTarget = targetAnglesRef.current;

      setCurrentAngles(prev => {
        const next = [...prev];
        for (let i = 0; i < 6; i++) {
          const delta = latestTarget[i] - next[i];
          if (Math.abs(delta) > 0.5) {
            next[i] += delta > 0 ? Math.min(delta, 1.8) : Math.max(delta, -1.8);
            isDone = false;
            break;
          } else {
            next[i] = latestTarget[i];
          }
        }
        return next;
      });

      if (isMounted && !isDone) {
        animationRef.current = requestAnimationFrame(interpolateAngles);
      }
    };

    animationRef.current = requestAnimationFrame(interpolateAngles);
    return () => {
      isMounted = false;
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [targetAngles]);

  // Collapsed mechanical sagging animation if Emergency Stop is pressed
  useEffect(() => {
    if (estopActive) {
      setCommandTarget([180, 150, 40, 20, 90, 10]);
      addLog("🛑 EMERGENCY HALT ACTIVE: DE-ENERGIZING ACTUATORS");
    } else {
      setCommandTarget(homeAngles);
      addLog("✓ SYSTEM ONLINE: RESET LATCH SUCCESSFUL");
    }
  }, [estopActive, homeAngles, setCommandTarget]);

  // Keyboard joystick controls for manual mode
  useEffect(() => {
    const activeManualKeyRef = { current: null as string | null };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (estopActive || isSorting || activeTab !== "simulator") return;
      
      const key = e.key.toLowerCase();
      const manualKeys = new Set(["j", "l", "i", "k", "w", "s", "a", "d", "q", "e", "z", "x"]);
      if (!manualKeys.has(key)) return;
      if (activeManualKeyRef.current && activeManualKeyRef.current !== key) return;
      activeManualKeyRef.current = key;

      const step = 4;
      let jointIdx: number | null = null;
      let nextValue: number | null = null;
      const currentTargets = targetAnglesRef.current;

      if (key === "j") {
        jointIdx = 0;
        nextValue = currentTargets[0] + step;
      } else if (key === "l") {
        jointIdx = 0;
        nextValue = currentTargets[0] - step;
      } else if (key === "i") {
        jointIdx = 1;
        nextValue = currentTargets[1] - step;
      } else if (key === "k") {
        jointIdx = 1;
        nextValue = currentTargets[1] + step;
      } else if (key === "w") {
        jointIdx = 2;
        nextValue = currentTargets[2] - step;
      } else if (key === "s") {
        jointIdx = 2;
        nextValue = currentTargets[2] + step;
      } else if (key === "a") {
        jointIdx = 3;
        nextValue = currentTargets[3] - step;
      } else if (key === "d") {
        jointIdx = 3;
        nextValue = currentTargets[3] + step;
      } else if (key === "q") {
        jointIdx = 4;
        nextValue = currentTargets[4] - step;
      } else if (key === "e") {
        jointIdx = 4;
        nextValue = currentTargets[4] + step;
      } else if (key === "z") {
        jointIdx = 5;
        nextValue = currentTargets[5] - step;
      } else if (key === "x") {
        jointIdx = 5;
        nextValue = currentTargets[5] + step;
      }

      if (jointIdx !== null && nextValue !== null) {
        handleSliderChange(jointIdx, nextValue);
        const nextTargets = targetAnglesRef.current;
        if (Math.round(nextTargets[0]) % 4 === 0 || jointIdx === 5) {
          addLog(`TACTILE MANUAL KEYBOARD CONTROL: S0-S5 set to [${nextTargets.map(Math.round).join(", ")}]`);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (activeManualKeyRef.current === e.key.toLowerCase()) {
        activeManualKeyRef.current = null;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [estopActive, isSorting, activeTab]);

  // Execute Simulated Color-Sorting Sequence Path
  const runAutoSortSequence = async () => {
    if (estopActive || isSorting) return;

    // ----------------------------------------------------
    // 1. OPERATION MODE FILTER VALIDATIONS
    // ----------------------------------------------------
    if (operationMode === "production") {
      if (simItemPresent === "None") {
        addLog("🛑 PRODUCTION ERROR: Camera feed reports empty Pickup Zone B! Please spawn an object first.");
        return;
      }
    }

    setIsSorting(true);

    // Prepare pickedColor
    let pickedColor = simItemPresent;
    if (operationMode === "testing") {
      // In Testing Mode, automatically spawn a target if B is empty or invalid
      if (pickedColor === "None" || (pickedColor !== "Red" && pickedColor !== "Blue")) {
        const validTestColors = ["Red", "Blue"];
        pickedColor = targetColor === "Any"
          ? validTestColors[Math.floor(Math.random() * validTestColors.length)]
          : targetColor;
        setSimItemPresent(pickedColor);
      }
    }

    setSimColor("Scanning...");
    addLog(`[${operationMode.toUpperCase()} MODE] AUTO-SORT STARTED [Filter: ${targetColor}]: Navigating to hover above Pickup Zone B...`);

    try {
      // 1. Move to HOVER_B with gripper open
      setSortingState("MOVING_TO_HOVER_B");
      const hoverBPos = calibrations["HOVER_B"] || [180, 70, 120, 75, 90, GRIPPER_OPEN_ANGLE];
      const hoverBOpen = [...hoverBPos];
      hoverBOpen[5] = GRIPPER_OPEN_ANGLE; // Ensure gripper is open during hover descent
      setCommandTarget(hoverBOpen);
      await waitForReach(hoverBOpen);

      // 2. Scan box with camera
      setSortingState("WAITING_CAMERA");
      addLog(`CLASSIFICATION: Computer vision tracking scanner operating...`);
      await sleep(1200);
      setSimColor(pickedColor);
      addLog(`CLASSIFICATION COMPLETED: Object on conveyor identified as ${pickedColor.toUpperCase()} [99.7%]`);
      await sleep(700);

      // RESTRICT OPERATION: Only sort red and blue objects!
      if (pickedColor !== "Red" && pickedColor !== "Blue") {
        addLog(`⚠️ BYPASS SEQUENCE: Classified color [${pickedColor.toUpperCase()}] is unsupported (Red/Blue only). Safe-abort homing.`);
        setSortingState("HOMING");
        const homePos = calibrations["HOME"] || homeAngles;
        setCommandTarget(homePos);
        await waitForReach(homePos);
        return;
      }

      // TARGET FILTER COMPLIANCE: Must match active filter if not "Any"
      if (targetColor !== "Any" && pickedColor !== targetColor) {
        addLog(`⚠️ FILTER UNMATCHED: Found ${pickedColor}_BLOCK, but filter is set to ${targetColor}. Safe-abort homing.`);
        setSortingState("HOMING");
        const homePos = calibrations["HOME"] || homeAngles;
        setCommandTarget(homePos);
        await waitForReach(homePos);
        return;
      }

      let grabConfirmed = false;
      let graspRetries = 0;
      const maxGraspRetries = 2;

      while (!grabConfirmed && graspRetries <= maxGraspRetries) {
        if (estopActive) return;

        // 3. Lower gripper over box (keep claws open to avoid pushing the block)
        setSortingState("PICKING");
        addLog(`MANEUVER: Moving arm to PICK_B. Open gripper claws... (Attempt ${graspRetries + 1})`);
        const pickBPos = calibrations["PICK_B"] || [180, 50, 90, 75, 90, GRIPPER_CLOSED_ANGLE];
        const openPick = [...pickBPos];
        openPick[5] = GRIPPER_OPEN_ANGLE; // Force open gripper while landing
        setCommandTarget(openPick);
        await waitForReach(openPick);

        // 4. Snap gripper claws close (Gripper -> 120 deg)
        addLog(`GRIPPER CLAMPED: Energizing claw servo S5 onto ${pickedColor} unit...`);
        const closedPick = [...pickBPos];
        closedPick[5] = GRIPPER_CLOSED_ANGLE; // Force clamp closed
        setCommandTarget(closedPick);
        await sleep(1200); // Allow physical friction clamp to engage

        // 5. Raise hover back with object safety (keep gripper clamped)
        setSortingState("RAISING");
        addLog(`MANEUVER: Lifting block back up to hover range HOVER_B...`);
        const hoverWithBlock = [...hoverBPos];
        hoverWithBlock[5] = GRIPPER_CLOSED_ANGLE; // Keep gripper closed around block
        setCommandTarget(hoverWithBlock);
        await waitForReach(hoverWithBlock);

        // 6. Camera Vision Grab Success Check!
        setSortingState("CV_VERIFYING_GRAB");
        addLog("CV DIAGNOSTICS: Inspecting Pickup Zone B with camera to verify grasp success...");
        await sleep(1000);

        // Simulation check: successful grab removes block from conveyor (set present to None)
        // We simulate a tiny 5% slip chance on retry, or 100% success for clean simulation
        const isSlipped = Math.random() < 0.05 && graspRetries < maxGraspRetries;
        if (!isSlipped) {
          grabConfirmed = true;
          setSimItemPresent("None"); // Block is no longer on conveyor! Secured in gripper.
          addLog("✓ CV VERIFICATION PASSED: Pickup conveyor is empty. Target item is secured.");
        } else {
          graspRetries++;
          addLog("⚠️ CV VERIFICATION FAILED: Object slipped or remains detected at Pick-up B receptor! Initiating re-grip sequence...");
          // Raise gripper open before retry
          const hoverClearOpen = [...hoverBPos];
          hoverClearOpen[5] = GRIPPER_OPEN_ANGLE;
          setCommandTarget(hoverClearOpen);
          await waitForReach(hoverClearOpen);
        }
      }

      if (!grabConfirmed) {
        addLog("🛑 GRAB UNRECOVERABLE: Could not secure item after multiple retry maneuvers. Safe-abort homing.");
        setSortingState("HOMING");
        const homePos = calibrations["HOME"] || homeAngles;
        setCommandTarget(homePos);
        await waitForReach(homePos);
        return;
      }

      // 7. Rotate to color chute hover dynamically (keep gripper clamped)
      setSortingState("MOVING_TO_CHUTE");
      const hoverPresetName = pickedColor === "Red" ? "HOVER_RED" : "HOVER_BLUE";
      const dropPresetName = pickedColor === "Red" ? "DROP_RED" : "DROP_BLUE";
      
      const hoverPreset = calibrations[hoverPresetName] || (pickedColor === "Red" ? [90, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE] : [270, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE]);
      const dropPreset = calibrations[dropPresetName] || (pickedColor === "Red" ? [90, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE] : [270, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE]);
      
      addLog(`MANEUVER: Steering rotary joints to drop station [${hoverPresetName}] at angle ${hoverPreset[0]}°...`);
      const destHover = [...hoverPreset];
      destHover[5] = GRIPPER_CLOSED_ANGLE; // Keep block clamped
      setCommandTarget(destHover);
      await waitForReach(destHover);

      // 8. Lower into drop point (keep block clamped until fully descended)
      setSortingState("DROPPING");
      addLog(`DISCHARGE POINT: Placing item inside dump tray...`);
      const destDrop = [...dropPreset];
      destDrop[5] = GRIPPER_CLOSED_ANGLE; // Keep clamped while lowering
      setCommandTarget(destDrop);
      await waitForReach(destDrop);

      // 9. Open claws to discharge object
      setSortingState("RELEASING");
      addLog(`GRIPPER RELIEVED: De-energized claws. Object discharged.`);
      const releaseClaw = [...dropPreset];
      releaseClaw[5] = GRIPPER_OPEN_ANGLE; // Open claw
      setCommandTarget(releaseClaw);
      await sleep(1000);
      
      // Update counts state
      setSortedCounts(prev => ({
        ...prev,
        [pickedColor]: (prev[pickedColor] || 0) + 1
      }));
      addLog(`✓ AUTO-SORT SUCCESS: ${pickedColor.toUpperCase()} sorting completed. Count refreshed.`);

      // 10. Lift back to hover point with open claws
      addLog(`MANEUVER: Retreating to hover clear...`);
      const returnHover = [...hoverPreset];
      returnHover[5] = GRIPPER_OPEN_ANGLE; // Open claws
      setCommandTarget(returnHover);
      await waitForReach(returnHover);

      // 11. Back to Home positioning coordinates (claws standard open)
      setSortingState("HOMING");
      addLog(`Homing: Returning safely to start alignment...`);
      const homePosVal = calibrations["HOME"] || homeAngles;
      const homeOpen = [...homePosVal];
      homeOpen[5] = GRIPPER_OPEN_ANGLE;
      setCommandTarget(homeOpen);
      await waitForReach(homeOpen);

    } catch (err) {
      console.error(err);
    } finally {
      setIsSorting(false);
      setSortingState("IDLE");
      setSimColor("None");

      // Auto-reseed a target if we are in Testing Mode
      if (operationMode === "testing") {
        const validTestColors = ["Red", "Blue"];
        const nextSimColor = targetColor === "Any" 
          ? validTestColors[Math.floor(Math.random() * validTestColors.length)] 
          : targetColor;
        setSimItemPresent(nextSimColor);
      }
    }
  };

  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // -------------------------------------------------------------------------
  // Dynamic Kinematics Calculations for Dual-View Live Stream Monitor
  // -------------------------------------------------------------------------
  // --- VIEW 1: TOP-DOWN RADIAL MONITOR ---
  const cx_top = 150;
  const cy_top = 190;
  const r_base_deg = currentAngles[0]; // Base angle in Z-rotation (0 to 360)
  const theta_top_rad = (r_base_deg * Math.PI) / 180; // Standard layout: 90 is straight up, 0 is right, 180 is left

  // The top-down view is an azimuth monitor: only S0 changes the left/right
  // heading here. Pitch joints are shown in the side profile to avoid making
  // wrist/shoulder/elbow controls look like base rotation controls.
  const proj1 = L1 * 0.62;
  const proj2 = L2 * 0.82;
  const proj3 = L3 * 0.78;
  const proj_effector = 15; // length of wrist/effector stem

  // Top-down node positions for the six-axis arm azimuth monitor.
  const x1_top = cx_top + proj1 * Math.cos(theta_top_rad);
  const y1_top = cy_top - proj1 * Math.sin(theta_top_rad);

  const x2_top = x1_top + proj2 * Math.cos(theta_top_rad);
  const y2_top = y1_top - proj2 * Math.sin(theta_top_rad);

  const x3_top = x2_top + proj3 * Math.cos(theta_top_rad);
  const y3_top = y2_top - proj3 * Math.sin(theta_top_rad);

  // S4 wrist roll rotates the claws around the gripper's forward axis only.
  const roll_top_rad = ((currentAngles[4] - 90) * Math.PI) / 180;
  const x4_top = x3_top + proj_effector * Math.cos(theta_top_rad);
  const y4_top = y3_top - proj_effector * Math.sin(theta_top_rad);

  // Claw fingers projection (Top-Down view showing high-contrast grabbers)
  const gripperCloseFactor = currentAngles[5] / JOINT_LIMITS[5];
  const gripperOpenFactor = 1 - gripperCloseFactor;
  const clawWidthTop = 10 + gripperOpenFactor * 9;
  const cx_left_top = x4_top + clawWidthTop * Math.cos(theta_top_rad + Math.PI / 2 + roll_top_rad);
  const cy_left_top = y4_top - clawWidthTop * Math.sin(theta_top_rad + Math.PI / 2 + roll_top_rad);
  const cx_right_top = x4_top + clawWidthTop * Math.cos(theta_top_rad - Math.PI / 2 + roll_top_rad);
  const cy_right_top = y4_top - clawWidthTop * Math.sin(theta_top_rad - Math.PI / 2 + roll_top_rad);

  // Claw fingers extending forward from bases
  const L_finger_top = 10;
  const fx_left_top = cx_left_top + L_finger_top * Math.cos(theta_top_rad + roll_top_rad - 0.2 - gripperCloseFactor * 0.2);
  const fy_left_top = cy_left_top - L_finger_top * Math.sin(theta_top_rad + roll_top_rad - 0.2 - gripperCloseFactor * 0.2);

  const fx_right_top = cx_right_top + L_finger_top * Math.cos(theta_top_rad + roll_top_rad + 0.2 + gripperCloseFactor * 0.2);
  const fy_right_top = cy_right_top - L_finger_top * Math.sin(theta_top_rad + roll_top_rad + 0.2 + gripperCloseFactor * 0.2);


  // --- VIEW 2: ELEVATION INTERCEPT MONITOR (Side Profile) ---
  const x0_side = 440;
  const y0_side = 140; // Base raised (80px above ground of 215) to completely resolve underground clipping

  const r1_side = ((90 - currentAngles[1]) * Math.PI) / 180;
  const x1_side = x0_side + L1 * Math.cos(r1_side);
  const y1_side = Math.min(210, y0_side - L1 * Math.sin(r1_side)); // absolute clamp at 210 to stay above ground 215

  const r2_side = r1_side + ((90 - currentAngles[2]) * Math.PI) / 180;
  const x2_side = x1_side + L2 * Math.cos(r2_side);
  const y2_side = Math.min(210, y1_side - L2 * Math.sin(r2_side));

  const r3_side = r2_side + ((75 - currentAngles[3]) * Math.PI) / 180;
  const x3_side = x2_side + L3 * Math.cos(r3_side);
  const y3_side = Math.min(210, y2_side - L3 * Math.sin(r3_side));

  // S3 is wrist pitch. S4 roll is isolated to the claw geometry so it cannot
  // bend or distort the side-profile pitch chain.
  const r4_side = r3_side;
  const L_claw_stem = 15;
  const x4_side = x3_side + L_claw_stem * Math.cos(r4_side);
  const y4_side = Math.min(210, y3_side - L_claw_stem * Math.sin(r4_side));

  const clawWidthSide = 5 + gripperOpenFactor * 7;
  const rollFactor = Math.cos((currentAngles[4] * Math.PI) / 180); // roll affects claw visibility overlap

  const cx_left_side = x4_side + clawWidthSide * rollFactor * Math.cos(r4_side + Math.PI / 2);
  const cy_left_side = Math.min(210, y4_side - clawWidthSide * rollFactor * Math.sin(r4_side + Math.PI / 2));

  const cx_right_side = x4_side + clawWidthSide * rollFactor * Math.cos(r4_side - Math.PI / 2);
  const cy_right_side = Math.min(210, y4_side - clawWidthSide * rollFactor * Math.sin(r4_side - Math.PI / 2));

  const L_finger_side = 10;
  const fx_left_side = cx_left_side + L_finger_side * Math.cos(r4_side - 0.2 - gripperCloseFactor * 0.1);
  const fy_left_side = Math.min(210, cy_left_side - L_finger_side * Math.sin(r4_side - 0.2 - gripperCloseFactor * 0.1));

  const fx_right_side = cx_right_side + L_finger_side * Math.cos(r4_side + 0.2 + gripperCloseFactor * 0.1);
  const fy_right_side = Math.min(210, cy_right_side - L_finger_side * Math.sin(r4_side + 0.2 + gripperCloseFactor * 0.1));

  return (
    <div className="bg-[#050505] text-[#e0e0e0] w-full min-h-screen flex flex-col font-mono selection:bg-red-650 selection:text-white">
      
      {/* Immersive UI Global Header / Status Bar */}
      <header className="h-16 border-b border-[#222] bg-[#0a0a0b] flex items-center justify-between px-6 shrink-0">
        <div className="flex items-center gap-4">
          <div className={`w-3 h-3 rounded-full transition-all duration-300 ${
            estopActive ? 'bg-[#ef4444] shadow-[0_0_8px_#ef4444]' : 'bg-[#10b981] shadow-[0_0_8px_#10b981]'
          }`} />
          <h1 className="text-sm md:text-base font-bold tracking-widest text-white flex items-center gap-2">
            CHROMA-SORT <span className="font-light opacity-50 text-xs">v2.4.0</span>
          </h1>
          <div className="hidden sm:flex items-center bg-neutral-900 border border-neutral-800 rounded px-2 py-0.5 text-[10px] text-neutral-400">
            {isSorting ? `AUTO ACTIVE: ${sortingState}` : "STATE: IDLE MONITOR"}
          </div>
        </div>

        {/* Global Tab Toggle */}
        <div className="flex items-center bg-[#111] border border-[#222] rounded p-0.5">
          <button 
            onClick={() => setActiveTab("simulator")}
            className={`px-3 py-1 text-xs font-bold uppercase transition-all flex items-center gap-1.5 ${
              activeTab === "simulator" 
                ? "bg-red-600 text-white" 
                : "text-[#666] hover:text-white"
            }`}
          >
            <Eye className="w-3 h-3" />
            Simulator
          </button>
          <button 
            onClick={() => setActiveTab("code_center")}
            className={`px-3 py-1 text-xs font-bold uppercase transition-all flex items-center gap-1.5 ${
              activeTab === "code_center" 
                ? "bg-blue-600 text-white" 
                : "text-[#666] hover:text-white"
            }`}
          >
            <Code className="w-3 h-3" />
            Deploy Codes
          </button>
        </div>

        {/* Global diagnostics panel */}
        <div className="hidden lg:flex gap-6 text-[10px] uppercase tracking-tighter">
          <div className="flex flex-col">
            <span className="text-[#666]">Hardware Link</span>
            <span className={`${estopActive ? 'text-[#ef4444]' : 'text-[#10b981]'}`}>
              {estopActive ? "LINK SEVERED (E-STOP)" : "Uno / PCA9685 Online (COM3)"}
            </span>
          </div>
          <div className="flex flex-col border-l border-[#222] pl-6">
            <span className="text-[#666]">Vision Latency</span>
            <span className="text-white">12ms @ 61 FPS</span>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        
        {activeTab === "simulator" ? (
          <>
            {/* Left Pane: Live Feed & Vision Diagnostics */}
            <section className="w-full lg:w-[60%] p-6 flex flex-col gap-4 border-r border-[#222] bg-[#080808] overflow-y-auto">
              
              <div className="relative flex-1 bg-black rounded-lg border border-[#333] overflow-hidden min-h-[300px] shadow-inner flex flex-col justify-between">
                
                {/* SVG Kinematic Twin Canvas */}
                <div className="absolute inset-0 p-4">
                  <svg className="w-full h-full" viewBox="0 0 600 240">
                    
                    {/* Grid Background */}
                    <defs>
                      <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                        <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#111" strokeWidth="1"/>
                      </pattern>
                    </defs>
                    <rect width="100%" height="100%" fill="url(#grid)" />

                    {/* Left view dividing line */}
                    <line x1="300" y1="10" x2="300" y2="230" stroke="#222" strokeWidth="1.5" strokeDasharray="3 3" />

                    {/* ========================================================= */}
                    {/* LEFT PANEL: TOP-DOWN RADIAL MONITOR (X-Y Plane)          */}
                    {/* ========================================================= */}
                    <text x="15" y="22" fill="#888" fontSize="8" fontWeight="bold" letterSpacing="0.05em">VIEW 1 // TOP-DOWN RADIAL MONITOR (X-Y)</text>

                    {/* Guide Circles for extension radius */}
                    <circle cx={cx_top} cy={cy_top} r="65" fill="none" stroke="#222" strokeWidth="0.5" strokeDasharray="2 2" />
                    <circle cx={cx_top} cy={cy_top} r="95" fill="none" stroke="#222" strokeWidth="0.5" strokeDasharray="2 2" />
                    <circle cx={cx_top} cy={cy_top} r="125" fill="none" stroke="#222" strokeWidth="0.5" />

                    {/* Direction rays */}
                    <line x1={cx_top} y1={cy_top} x2={cx_top + 130 * Math.cos(45 * Math.PI / 180)} y2={cy_top - 130 * Math.sin(45 * Math.PI / 180)} stroke="#1a1a1a" strokeWidth="0.5" />
                    <line x1={cx_top} y1={cy_top} x2={cx_top + 130 * Math.cos(90 * Math.PI / 180)} y2={cy_top - 130 * Math.sin(90 * Math.PI / 180)} stroke="#1a1a1a" strokeWidth="0.5" strokeDasharray="1 3" />
                    <line x1={cx_top} y1={cy_top} x2={cx_top + 130 * Math.cos(135 * Math.PI / 180)} y2={cy_top - 130 * Math.sin(135 * Math.PI / 180)} stroke="#1a1a1a" strokeWidth="0.5" />

                    {/* Chutes representation in top-down view */}
                    {/* RED Chute (45 degrees) */}
                    <circle cx="217" cy="128" r="10" fill="#ef4444" fillOpacity="0.04" stroke="#ef4444" strokeWidth="1" strokeDasharray="2 2" />
                    <text x="227" y="130" fill="#ef4444" fontSize="7" fontWeight="bold">CHUTE_A [RED]</text>

                    {/* BLUE Chute (135 degrees) */}
                    <circle cx="83" cy="128" r="10" fill="#3b82f6" fillOpacity="0.04" stroke="#3b82f6" strokeWidth="1" strokeDasharray="2 2" />
                    <text x="33" y="130" fill="#3b82f6" fontSize="7" fontWeight="bold" textAnchor="end">CHUTE_C [BLUE]</text>

                    {/* Non-conforming dummy visual targets for Top Downs */}
                    <circle cx="193" cy="110" r="7" fill="#f97316" fillOpacity="0.03" stroke="#f97316" strokeWidth="0.5" strokeDasharray="2 1" />
                    <circle cx="165" cy="101" r="7" fill="#eab308" fillOpacity="0.03" stroke="#eab308" strokeWidth="0.5" strokeDasharray="2 1" />
                    <circle cx="134" cy="101" r="7" fill="#22c55e" fillOpacity="0.03" stroke="#22c55e" strokeWidth="0.5" strokeDasharray="2 1" />
                    <circle cx="105" cy="110" r="7" fill="#a855f7" fillOpacity="0.03" stroke="#a855f7" strokeWidth="0.5" strokeDasharray="2 1" />

                    {/* Pickup Target Area B in Top-down view */}
                    <rect x="130" y="85" width="40" height="20" fill="#10b981" fillOpacity="0.04" stroke="#10b981" strokeWidth="1.2" />
                    <text x="150" y="79" fill="#10b981" fontSize="7" fontWeight="bold" textAnchor="middle">PICKUP_B (90°)</text>

                    {/* Camera placed at the base of the arm pointing to B */}
                    <path d="M 143 200 L 157 200 L 154 190 L 146 190 Z" fill="#22d3ee" stroke="#0891b2" strokeWidth="1" />
                    <circle cx="150" cy="193" r="2.5" fill="#1e1b4b" stroke="#22d3ee" strokeWidth="1" />
                    <text x="150" y="211" fill="#22d3ee" fontSize="6.5" textAnchor="middle" fontWeight="bold">BASE_CAM</text>

                    {/* Camera field of view frustum pointing to B */}
                    <polygon points="150,190 125,90 175,90" fill="#22d3ee" fillOpacity="0.03" stroke="#22d3ee" strokeWidth="1" strokeDasharray="2 3" strokeOpacity="0.2" />

                    {/* Simulated object box in top-down view (Pickup Zone B) */}
                    {simItemPresent !== "None" && (
                      <rect 
                        x="144" 
                        y="89" 
                        width="12" 
                        height="12" 
                        className="animate-pulse"
                        fill={
                          simItemPresent === "Red" ? "#ef4444" :
                          simItemPresent === "Orange" ? "#f97316" :
                          simItemPresent === "Yellow" ? "#eab308" :
                          simItemPresent === "Green" ? "#22c55e" :
                          simItemPresent === "Blue" ? "#3b82f6" :
                          "#a855f7"
                        } 
                        stroke="#ffffff" 
                        strokeWidth="1" 
                        rx="1"
                      />
                    )}

                    {/* Top-Down Arm Render */}
                    <circle cx={cx_top} cy={cy_top} r="6" fill="#111" stroke="#333" strokeWidth="2" />
                    
                    {/* Shadow profile lines for heavy multi-segment mechanical aesthetic */}
                    <line x1={cx_top} y1={cy_top} x2={x1_top} y2={y1_top} stroke="#111" strokeWidth="5" strokeLinecap="round" opacity="0.6" />
                    <line x1={x1_top} y1={y1_top} x2={x2_top} y2={y2_top} stroke="#111" strokeWidth="4" strokeLinecap="round" opacity="0.6" />
                    <line x1={x2_top} y1={y2_top} x2={x3_top} y2={y3_top} stroke="#111" strokeWidth="3.5" strokeLinecap="round" opacity="0.6" />
                    <line x1={x3_top} y1={y3_top} x2={x4_top} y2={y4_top} stroke="#111" strokeWidth="3" strokeLinecap="round" opacity="0.6" />

                    {/* Active linkages color-coded specifically for each DOFs */}
                    <line x1={cx_top} y1={cy_top} x2={x1_top} y2={y1_top} stroke="#ef4444" strokeWidth="3.5" strokeLinecap="round" title="Link 1: Shoulder elevation linkage" />
                    <line x1={x1_top} y1={y1_top} x2={x2_top} y2={y2_top} stroke="#3b82f6" strokeWidth="2.8" strokeLinecap="round" title="Link 2: Elbow elevation linkage" />
                    <line x1={x2_top} y1={y2_top} x2={x3_top} y2={y3_top} stroke="#eab308" strokeWidth="2.2" strokeLinecap="round" title="Link 3: Wrist/tool mount linkage" />
                    <line x1={x3_top} y1={y3_top} x2={x4_top} y2={y4_top} stroke="#ec4899" strokeWidth="1.8" strokeLinecap="round" title="Link 4: Wrist roll effector stem" />

                    {/* Highly visible rotary joints pivots */}
                    <circle cx={x1_top} cy={y1_top} r="3" fill="#111" stroke="#ef4444" strokeWidth="1" />
                    <circle cx={x2_top} cy={y2_top} r="2.5" fill="#111" stroke="#3b82f6" strokeWidth="1" />
                    <circle cx={x3_top} cy={y3_top} r="2" fill="#111" stroke="#eab308" strokeWidth="1" />
                    <circle cx={x4_top} cy={y4_top} r="1.5" fill="#111" stroke="#ec4899" strokeWidth="1" />

                    {/* Handheld block on top-down view (Pickup / Sort status tracking) */}
                    {isSorting && sortingState !== "IDLE" && sortingState !== "MOVING_TO_HOVER_B" && sortingState !== "WAITING_CAMERA" && sortingState !== "PICKING" && sortingState !== "RELEASING" && (
                      <rect 
                        x={x4_top - 6} 
                        y={y4_top - 6} 
                        width="12" 
                        height="12" 
                        fill={
                          simColor === "Red" ? "#ef4444" :
                          simColor === "Orange" ? "#f97316" :
                          simColor === "Yellow" ? "#eab308" :
                          simColor === "Green" ? "#22c55e" :
                          simColor === "Blue" ? "#3b82f6" :
                          simColor === "Purple" ? "#a855f7" : "#3b82f6"
                        } 
                        stroke="#ffffff" 
                        strokeWidth="1" 
                        rx="1"
                      />
                    )}

                    {/* Claws top down grabber assembly */}
                    <line x1={x4_top} y1={y4_top} x2={cx_left_top} y2={cy_left_top} stroke="#ec4899" strokeWidth="1.8" />
                    <line x1={cx_left_top} y1={cy_left_top} x2={fx_left_top} y2={fy_left_top} stroke="#ec4899" strokeWidth="1.5" />
                    <circle cx={fx_left_top} cy={fy_left_top} r="1.5" fill="#fff" />

                    <line x1={x4_top} y1={y4_top} x2={cx_right_top} y2={cy_right_top} stroke="#ec4899" strokeWidth="1.8" />
                    <line x1={cx_right_top} y1={cy_right_top} x2={fx_right_top} y2={fy_right_top} stroke="#ec4899" strokeWidth="1.5" />
                    <circle cx={fx_right_top} cy={fy_right_top} r="1.5" fill="#fff" />


                    {/* ========================================================= */}
                    {/* RIGHT PANEL: ELEVATION INTERCEPT MONITOR (Side Profile)   */}
                    {/* ========================================================= */}
                    <text x="315" y="22" fill="#888" fontSize="8" fontWeight="bold" letterSpacing="0.05em">VIEW 2 // ELEVATION PROFILER (Z-R)</text>

                    {/* Ground line - moved down to 215 to expand total elevation workspace */}
                    <line x1="310" y1="215" x2="590" y2="215" stroke="#222" strokeWidth="3" />
                    <line x1="310" y1="215" x2="590" y2="215" stroke="#333" strokeWidth="1" strokeDasharray="3 3" />

                    {/* Dump Chute profiling representation sitting flat on ground */}
                    <rect x="315" y="175" width="40" height="40" fill="#ef4444" fillOpacity="0.04" stroke="#ef4444" strokeWidth="1.2" strokeDasharray="2 2" />
                    <text x="335" y="198" fill="#ef4444" fontSize="7" fontWeight="bold" textAnchor="middle">CHUTE_A</text>
                    
                    <rect x="360" y="175" width="40" height="40" fill="#3b82f6" fillOpacity="0.04" stroke="#3b82f6" strokeWidth="1.2" strokeDasharray="2 2" />
                    <text x="380" y="198" fill="#3b82f6" fontSize="7" fontWeight="bold" textAnchor="middle">CHUTE_C</text>

                    {/* Pickup Target Area B in Side View - sitting flat on ground */}
                    <rect x="520" y="205" width="50" height="10" fill="#10b981" fillOpacity="0.04" stroke="#10b981" strokeWidth="1.5" />
                    <text x="545" y="199" fill="#10b981" fontSize="7" textAnchor="middle">[PICKUP_B]</text>

                    {/* Camera placed at the base of the arm pointing to B */}
                    <path d="M 445 210 L 455 210 L 459 200 L 449 200 Z" fill="#22d3ee" stroke="#0891b2" strokeWidth="1" />
                    <circle cx="454" cy="205" r="2.5" fill="#1e1b4b" stroke="#22d3ee" strokeWidth="1" />
                    <text x="432" y="195" fill="#22d3ee" fontSize="6" fontWeight="bold">BASE_CAM</text>

                    {/* Side-view FOV indicator Laser line directly aimed at Pickup B */}
                    <line x1="454" y1="205" x2="545" y2="210" stroke="#22d3ee" strokeWidth="1.2" strokeDasharray="3 3" strokeOpacity="0.3" className="animate-pulse" />

                    {/* Target Object Box representation sitting flat on pickup plate */}
                    {simItemPresent !== "None" && (
                      <rect 
                        x="539" 
                        y="193" 
                        width="12" 
                        height="12" 
                        className="animate-pulse"
                        fill={
                          simItemPresent === "Red" ? "#ef4444" :
                          simItemPresent === "Orange" ? "#f97316" :
                          simItemPresent === "Yellow" ? "#eab308" :
                          simItemPresent === "Green" ? "#22c55e" :
                          simItemPresent === "Blue" ? "#3b82f6" :
                          "#a855f7"
                        } 
                        stroke="#ffffff" 
                        strokeWidth="1" 
                        rx="1"
                      />
                    )}

                    {/* Pedestal solid mounting column - supports the joints above ground level */}
                    <rect x={x0_side - 8} y={y0_side} width="16" height={215 - y0_side} fill="#27272a" stroke="#111" strokeWidth="1.2" />
                    <circle cx={x0_side} cy={y0_side} r="8" fill="#18181b" stroke="#3f3f46" strokeWidth="2" />

                    {/* Side Profile Arm segments representation */}
                    <line x1={x0_side} y1={y0_side} x2={x1_side} y2={y1_side} stroke="#ef4444" strokeWidth="5.0" strokeLinecap="round" />
                    <line x1={x0_side} y1={y0_side} x2={x1_side} y2={y1_side} stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.3" />
                    <circle cx={x1_side} cy={y1_side} r="4.5" fill="#111" stroke="#ef4444" strokeWidth="1.5" />

                    <line x1={x1_side} y1={y1_side} x2={x2_side} y2={y2_side} stroke="#3b82f6" strokeWidth="4.0" strokeLinecap="round" />
                    <circle cx={x2_side} cy={y2_side} r="4" fill="#111" stroke="#3b82f6" strokeWidth="1.5" />

                    <line x1={x2_side} y1={y2_side} x2={x3_side} y2={y3_side} stroke="#eab308" strokeWidth="3.2" strokeLinecap="round" />
                    <circle cx={x3_side} cy={y3_side} r="3" fill="#111" stroke="#eab308" strokeWidth="1.2" />

                    <line x1={x3_side} y1={y3_side} x2={x4_side} y2={y4_side} stroke="#ec4899" strokeWidth="2.2" strokeLinecap="round" />
                    <circle cx={x4_side} cy={y4_side} r="2" fill="#111" stroke="#ec4899" strokeWidth="1" />

                    {/* Item attachments if sorting sequence has holded item in side view */}
                    {isSorting && sortingState !== "IDLE" && sortingState !== "MOVING_TO_HOVER_B" && sortingState !== "WAITING_CAMERA" && sortingState !== "PICKING" && sortingState !== "RELEASING" && (
                      <rect 
                        x={x4_side - 6} 
                        y={y4_side + 4} 
                        width="12" 
                        height="12" 
                        fill={
                          simColor === "Red" ? "#ef4444" :
                          simColor === "Orange" ? "#f97316" :
                          simColor === "Yellow" ? "#eab308" :
                          simColor === "Green" ? "#22c55e" :
                          simColor === "Blue" ? "#3b82f6" :
                          simColor === "Purple" ? "#a855f7" : "#3b82f6"
                        } 
                        stroke="#ffffff" 
                        strokeWidth="1" 
                        rx="1"
                      />
                    )}

                    {/* Claws fingers side view grabbers */}
                    <line x1={x4_side} y1={y4_side} x2={cx_left_side} y2={cy_left_side} stroke="#ec4899" strokeWidth="2" />
                    <line x1={cx_left_side} y1={cy_left_side} x2={fx_left_side} y2={fy_left_side} stroke="#ec4899" strokeWidth="1.5" />
                    <circle cx={fx_left_side} cy={fy_left_side} r="1.5" fill="#fff" />

                    <line x1={x4_side} y1={y4_side} x2={cx_right_side} y2={cy_right_side} stroke="#ec4899" strokeWidth="2" />
                    <line x1={cx_right_side} y1={cy_right_side} x2={fx_right_side} y2={fy_right_side} stroke="#ec4899" strokeWidth="1.5" />
                    <circle cx={fx_right_side} cy={fy_right_side} r="1.5" fill="#fff" />

                    {/* Base center pivot indicator */}
                    <circle cx={x0_side} cy={y0_side} r="2.5" fill="#fff" />
                  </svg>
                </div>

                {/* Overlaid bounding box graphics mimicking computer vision segmentation */}
                <div className="absolute top-4 left-4 pointer-events-none select-none">
                  {simItemPresent !== "None" ? (
                    <div className={`border-2 p-1 text-[10px] font-bold rounded shadow-lg backdrop-blur-sm ${
                      simItemPresent === "Red" ? "border-red-500 bg-red-500/10 text-red-500" :
                      simItemPresent === "Orange" ? "border-orange-500 bg-orange-500/10 text-orange-500" :
                      simItemPresent === "Yellow" ? "border-yellow-400 bg-yellow-400/10 text-yellow-500" :
                      simItemPresent === "Green" ? "border-green-500 bg-green-500/10 text-green-500" :
                      simItemPresent === "Blue" ? "border-blue-500 bg-blue-500/10 text-blue-500" :
                      "border-purple-500 bg-purple-500/10 text-purple-500"
                    }`}>
                      CV: {simItemPresent}_Block [98.4%]
                    </div>
                  ) : (
                    <div className="border border-[#333] px-2 py-1 bg-black/60 backdrop-blur-sm text-[10px] text-[#666]">
                      CV: SCANNING AREA...
                    </div>
                  )}
                </div>

                {/* Axis indicators */}
                <div className="absolute top-4 right-4 text-[9px] font-mono text-white/30 bg-black/60 px-2 py-1 pointer-events-none select-none text-right">
                  MATLAB ORIENTATION<br />
                  TOP END: [{Math.round(x3_top)}, {Math.round(y3_top)}]<br />
                  SIDE END: [{Math.round(x3_side)}, {Math.round(y3_side)}]
                </div>

                {/* Cam overlay watermarks */}
                <div className="mt-auto p-4 flex items-center justify-between bg-[#0a0a0b]/80 border-t border-[#222] text-[10px] font-mono text-white/40 pointer-events-none select-none">
                  <span>CAMERA_STATION // LIVE_CV_STREAM (DUAL-VIEW)</span>
                  <span>LATENCY: 14ms // RGB_BOUNDS // BASE-AIMED</span>
                </div>
              </div>

              {/* Tactile Joint-By-Joint Controller */}
              <div className="bg-[#111]/30 border border-[#222] p-4 rounded space-y-4">
                <div className="flex items-center justify-between border-b border-[#222] pb-2">
                  <div className="text-[10px] uppercase font-bold tracking-[0.15em] text-[#888] flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse"></span>
                    TACTILE JOINT CONTROL DECK (MANUAL OVERRIDES)
                  </div>
                  <span className="text-[8px] font-mono text-[#10b981] animate-pulse">KEYS: JL IK WS AD QE ZX</span>
                </div>

                {/* Step Selector Panel */}
                <div className="flex items-center justify-between bg-black/40 border border-[#222] p-2 rounded">
                  <span className="text-[9px] uppercase tracking-wider text-[#aaa] font-bold">Step Resolution:</span>
                  <div className="flex gap-1 bg-neutral-950 p-0.5 rounded border border-neutral-900">
                    {[1, 5, 10, 15, 30].map(stepVal => (
                      <button
                        key={stepVal}
                        type="button"
                        onClick={() => {
                          setManualStep(stepVal);
                          addLog(`MANUAL STEP: Incremental rotation resolution set to ±${stepVal}°`);
                        }}
                        className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded transition-all ${
                          manualStep === stepVal
                            ? "bg-blue-600 text-white"
                            : "text-neutral-500 hover:text-neutral-300"
                        }`}
                      >
                        {stepVal}°
                      </button>
                    ))}
                  </div>
                </div>

                {/* Independent Joint Buttons Grid */}
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { key: "S0: BASE", idx: 0, color: "text-blue-400", primaryLabel: "LEFT", secondaryLabel: "RIGHT", primaryDelta: 1, secondaryDelta: -1, primaryTitle: "Rotate base left in top view", secondaryTitle: "Rotate base right in top view" },
                    { key: "S1: SHOULDER", idx: 1, color: "text-emerald-400", primaryLabel: "UP", secondaryLabel: "DOWN", primaryDelta: -1, secondaryDelta: 1, primaryTitle: "Raise shoulder in side view", secondaryTitle: "Lower shoulder in side view" },
                    { key: "S2: ELBOW", idx: 2, color: "text-purple-400", primaryLabel: "UP", secondaryLabel: "DOWN", primaryDelta: -1, secondaryDelta: 1, primaryTitle: "Raise elbow in side view", secondaryTitle: "Lower elbow in side view" },
                    { key: "S3: WRIST PITCH", idx: 3, color: "text-amber-400", primaryLabel: "UP", secondaryLabel: "DOWN", primaryDelta: -1, secondaryDelta: 1, primaryTitle: "Raise wrist pitch in side view", secondaryTitle: "Lower wrist pitch in side view" },
                    { key: "S4: WRIST ROLL", idx: 4, color: "text-rose-400", primaryLabel: "ROLL -", secondaryLabel: "ROLL +", primaryDelta: -1, secondaryDelta: 1, primaryTitle: "Decrease wrist roll", secondaryTitle: "Increase wrist roll" },
                    { key: "S5: GRIPPER", idx: 5, color: "text-red-400", primaryLabel: "OPEN", secondaryLabel: "CLAMP", primaryDelta: -1, secondaryDelta: 1, primaryTitle: "Open claw gripper incrementally", secondaryTitle: "Clamp claw gripper incrementally" }
                  ].map(joint => (
                    <div key={joint.idx} className="bg-black/60 rounded border border-[#222] p-2 flex flex-col justify-between gap-2">
                       <div className="flex justify-between items-center">
                        <span className={`text-[9px] font-bold tracking-wider font-mono uppercase bg-neutral-900 px-1.5 py-0.5 rounded ${joint.color}`}>
                          {joint.key}
                        </span>
                        <span className="text-[10px] font-mono font-bold text-white bg-neutral-950 px-1.5 py-0.5 rounded border border-[#222]">
                          {Math.round(targetAngles[joint.idx])}deg
                        </span>
                      </div>
                      
                      {/* Tactile visual-direction touch panels */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const cur = targetAnglesRef.current[joint.idx];
                            const next = cur + (joint.primaryDelta * manualStep);
                            handleSliderChange(joint.idx, next);
                          }}
                          disabled={estopActive || isSorting}
                          className="bg-neutral-900 hover:bg-neutral-800 active:bg-blue-600 active:text-white border border-neutral-800 hover:border-neutral-705 disabled:opacity-30 text-[#aaa] font-bold py-1.5 rounded text-[9px] font-mono flex items-center justify-center gap-1 select-none transition-all cursor-pointer h-[38px]"
                          title={joint.primaryTitle}
                        >
                          <span className="text-[10px]">&lt;</span> {joint.primaryLabel}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const cur = targetAnglesRef.current[joint.idx];
                            const next = cur + (joint.secondaryDelta * manualStep);
                            handleSliderChange(joint.idx, next);
                          }}
                          disabled={estopActive || isSorting}
                          className="bg-neutral-900 hover:bg-neutral-800 active:bg-blue-600 active:text-white border border-neutral-800 hover:border-neutral-705 disabled:opacity-30 text-[#aaa] font-bold py-1.5 rounded text-[9px] font-mono flex items-center justify-center gap-1 select-none transition-all cursor-pointer h-[38px]"
                          title={joint.secondaryTitle}
                        >
                          {joint.secondaryLabel} <span className="text-[10px]">&gt;</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Gripper Actions and quick macro */}
                <div className="grid grid-cols-3 gap-2 border-t border-[#222] pt-3">
                  <button
                    onClick={() => handleSliderChange(5, GRIPPER_OPEN_ANGLE)}
                    disabled={estopActive || isSorting}
                    className="bg-neutral-900 hover:bg-neutral-800 border border-[#222] text-[9px] uppercase font-bold py-1.5 px-2 rounded text-neutral-300 transition-colors disabled:opacity-30"
                  >
                    Open Claws
                  </button>
                  <button
                    onClick={() => handleSliderChange(5, GRIPPER_CLOSED_ANGLE)}
                    disabled={estopActive || isSorting}
                    className="bg-[#2a0f0f] border border-red-950/60 hover:bg-[#3d1616] text-[9px] uppercase font-bold py-1.5 px-2 rounded text-red-400 transition-colors disabled:opacity-30"
                  >
                    Clamp Claws
                  </button>
                  <button
                    onClick={async () => {
                      if (estopActive || isSorting) return;
                      setIsSorting(true);
                      addLog("MANUAL MACRO: Direct picking sequence on Target B starting...");
                      setSortingState("PICKING");
                      
                      // Phase 1: Go to HOVER_B coordinates with claws open
                      const hoverOpen = [...calibrations["HOVER_B"]];
                      hoverOpen[5] = GRIPPER_OPEN_ANGLE;
                      setCommandTarget(hoverOpen);
                      await sleep(1500);

                      // Phase 2: Lower onto PICK_B coordinates with claws open
                      const pickOpen = [...calibrations["PICK_B"]];
                      pickOpen[5] = GRIPPER_OPEN_ANGLE;
                      setCommandTarget(pickOpen);
                      await sleep(1500);

                      // Phase 3: Clamp closed!
                      const pickClosed = [...calibrations["PICK_B"]];
                      pickClosed[5] = GRIPPER_CLOSED_ANGLE;
                      setCommandTarget(pickClosed);
                      await sleep(1000);
                      
                      setSimItemPresent("None");

                      // Phase 4: Raise back to safe HOVER_B while holding the item
                      const hoverClosed = [...calibrations["HOVER_B"]];
                      hoverClosed[5] = GRIPPER_CLOSED_ANGLE;
                      setCommandTarget(hoverClosed);
                      await sleep(1500);

                      setIsSorting(false);
                      setSortingState("IDLE");
                      addLog("MANUAL MACRO COMPLETED: Block clamped. Move rotary position and press 'Open Claws' to drop!");
                    }}
                    disabled={isSorting || estopActive}
                    className="bg-[#0f1d14] border border-green-950/60 hover:bg-[#162e1e] text-[8px] leading-tight uppercase font-black py-1 px-1 rounded text-green-400 align-middle disabled:opacity-30 transition-colors"
                  >
                    QUICK GRAB B
                  </button>
                </div>
              </div>

              {/* Quick Telemetry / Telemetry blocks */}
              <div className="h-24 grid grid-cols-3 gap-4 shrink-0">
                <div className="bg-[#111] rounded border border-[#222] p-3 flex flex-col justify-center">
                  <span className="text-[10px] text-[#666] uppercase">Current Position</span>
                  <span className="text-sm md:text-base font-mono text-white truncate">
                    {isSorting ? sortingState : "HOME_REST"}
                  </span>
                </div>
                <div className="bg-[#111] rounded border border-[#222] p-3 flex flex-col justify-center">
                  <span className="text-[10px] text-[#666] uppercase">Last Action</span>
                  <span className="text-sm md:text-base font-mono text-[#3b82f6] truncate">
                    {isSorting ? `SORT_${simColor}` : "READY"}
                  </span>
                </div>
                <div className="bg-[#111] rounded border border-[#222] p-3 flex flex-col justify-center border-l-4 border-l-green-500">
                  <span className="text-[10px] text-[#666] uppercase">Total Sorted Items</span>
                  <span className="text-sm md:text-base font-mono text-white">
                    {Object.values(sortedCounts).reduce((a, b) => (a as number) + (b as number), 0) as number} <span className="text-xs text-[#666]">UNITS</span>
                  </span>
                </div>
              </div>
            </section>

            {/* Right Pane: Controls & Calibration */}
            <section className="w-full lg:w-[40%] flex flex-col bg-[#0a0a0b] overflow-y-auto border-l border-[#222]">
              
              {/* Core Operational buttons and Estop button */}
              <div className="p-6 space-y-4 border-b border-[#222]">
                <button 
                  onClick={handleEmergencyStop}
                  className="w-full h-16 bg-[#ef4444] hover:bg-red-500 text-white font-black text-sm md:text-base tracking-[0.2em] rounded shadow-[0_0_20px_rgba(239,68,68,0.3)] transition-all flex items-center justify-center gap-4 active:scale-[0.98]"
                >
                  <div className="w-4 h-4 bg-white rounded-sm animate-pulse"></div> EMERGENCY STOP
                </button>

                {/* Operation Mode Latch */}
                <div className="bg-[#111] border border-[#222] p-2.5 rounded flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold tracking-widest text-neutral-400">OPERATION MODE</span>
                  <div className="flex gap-1 bg-black p-0.5 rounded border border-[#222]">
                    <button
                      onClick={() => {
                        setOperationMode("testing");
                        addLog("MODE TRIGGER: Testing Mode active (CV Bypass Enabled).");
                      }}
                      className={`text-[9px] uppercase font-bold px-3 py-1 rounded transition-all ${
                        operationMode === "testing"
                          ? "bg-amber-600 text-white shadow-md animate-pulse"
                          : "text-neutral-500 hover:text-neutral-300"
                      }`}
                    >
                      Testing
                    </button>
                    <button
                      onClick={() => {
                        setOperationMode("production");
                        addLog("MODE TRIGGER: Production Mode active (CV Scan Enforced).");
                      }}
                      className={`text-[9px] uppercase font-bold px-3 py-1 rounded transition-all ${
                        operationMode === "production"
                          ? "bg-green-600 text-white shadow-md"
                          : "text-neutral-500 hover:text-neutral-300"
                      }`}
                    >
                      Production
                    </button>
                  </div>
                </div>

                {/* Conveyor workstation spawning controllers */}
                <div className="bg-[#111] border border-[#222] p-3 rounded space-y-2">
                  <div className="flex justify-between items-center text-[10px] uppercase font-bold tracking-wider text-neutral-400">
                    <span>CONVEYOR B Station SPAWNER</span>
                    <span className={`px-1.5 py-0.5 text-[8px] font-mono rounded ${
                      simItemPresent !== "None" ? "bg-green-950 text-green-400" : "bg-neutral-900 text-neutral-500"
                    }`}>
                      {simItemPresent !== "None" ? `${simItemPresent.toUpperCase()}_BLOCK` : "EMPTY"}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      onClick={() => {
                        setSimItemPresent("Red");
                        addLog("CONVEYOR: Spawned RED_BLOCK on Pickup B sensor threshold");
                      }}
                      className="bg-[#1a0f0f] hover:bg-[#2b1616] border border-red-950/60 text-red-400 text-[8px] font-bold py-1 px-0.5 rounded uppercase font-mono"
                    >
                      Red Unit
                    </button>
                    <button
                      onClick={() => {
                        setSimItemPresent("Blue");
                        addLog("CONVEYOR: Spawned BLUE_BLOCK on Pickup B sensor threshold");
                      }}
                      className="bg-[#0f141f] hover:bg-[#162136] border border-blue-950/60 text-blue-400 text-[8px] font-bold py-1 px-0.5 rounded uppercase font-mono"
                    >
                      Blue Unit
                    </button>
                    <button
                      onClick={() => {
                        const randomOther = ["Yellow", "Orange", "Green", "Purple"][Math.floor(Math.random() * 4)];
                        setSimItemPresent(randomOther);
                        addLog(`CONVEYOR: Spawned ${randomOther.toUpperCase()} (Other Unsupported Color) on Pickup B`);
                      }}
                      className="bg-[#1a1811] hover:bg-[#2e2a1b] border border-stone-900 text-amber-500 text-[8px] font-bold py-1 px-0.5 rounded uppercase font-mono"
                      title="Unsupported other block color"
                    >
                      Other Block
                    </button>
                    <button
                      onClick={() => {
                        setSimItemPresent("None");
                        addLog("CONVEYOR: Cleared Pickup station area");
                      }}
                      className="bg-neutral-900 hover:bg-neutral-800 border border-[#222] text-neutral-400 text-[8px] font-bold py-1 px-0.5 rounded uppercase font-mono"
                    >
                      Clear Zone
                    </button>
                  </div>
                </div>
                
                {/* Target Color Selector & Stats Reset */}
                <div className="grid grid-cols-2 gap-4 animate-fadeIn">
                  <div className="flex flex-col">
                    <label className="text-[9px] uppercase tracking-wider text-[#666] font-bold mb-1">Target Color Filter</label>
                    <select 
                      value={targetColor}
                      onChange={(e) => setTargetColor(e.target.value)}
                      className="bg-[#111] border border-[#333] text-[11px] py-1.5 px-2 text-white outline-none rounded focus:border-[#3b82f6]"
                    >
                      <option value="Any">Sort Red & Blue</option>
                      <option value="Red">Red Only</option>
                      <option value="Blue">Blue Only</option>
                    </select>
                  </div>
                  
                  <div className="flex flex-col justify-end">
                    <button 
                      onClick={() => {
                        setSortedCounts({ Red: 0, Blue: 0 });
                        addLog("STATISTICS: Color counters reset.");
                      }}
                      className="h-9 text-[9px] uppercase font-bold text-red-400 border border-red-950/40 hover:border-red-900 bg-red-950/20 rounded active:scale-[0.98] transition-colors"
                    >
                      Reset stats
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <button 
                    onClick={runAutoSortSequence}
                    disabled={isSorting || estopActive}
                    className="h-12 bg-white text-black font-bold uppercase tracking-widest text-[10px] rounded hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSorting ? "Sorting..." : "Start Auto-Sort"}
                  </button>
                  <button
                    onClick={handleResetArm}
                    disabled={estopActive}
                    className="h-12 border border-blue-900/60 text-blue-300 bg-blue-950/20 font-bold uppercase tracking-widest text-[10px] rounded hover:bg-blue-900/40 hover:text-white transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                    title="Return the arm to HOME position"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Arm
                  </button>
                  <button 
                    onClick={handleResumeLatch}
                    disabled={!estopActive}
                    className="h-12 border border-[#333] text-[#999] font-bold uppercase tracking-widest text-[10px] rounded hover:bg-white hover:text-black transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Reset Latch
                  </button>
                </div>
              </div>

              {/* Color Sorting Stats Grid for Simulator */}
              <div className="px-6 py-4 border-b border-[#222]">
                <div className="text-[10px] uppercase tracking-[0.2em] text-[#666] font-bold mb-2.5">Production Color counters</div>
                <div className="grid grid-cols-2 gap-4">
                  {[
                    { color: "Red", bg: "bg-red-500" },
                    { color: "Blue", bg: "bg-blue-500" }
                  ].map(stat => (
                    <div className="bg-[#111] border border-[#222] p-3 rounded text-center flex items-center justify-between" key={stat.color}>
                      <div className="flex items-center gap-2">
                        <div className={`w-3 h-3 rounded-full ${stat.bg}`}></div>
                        <span className="text-[10px] text-white block font-mono font-bold uppercase">{stat.color}</span>
                      </div>
                      <span className="text-xl font-bold text-white font-mono">{sortedCounts[stat.color] || 0}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Calibration Slider controllers section */}
              <div className="flex-1 p-6 flex flex-col gap-6">
                
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#222] pb-3">
                  <h2 className="text-xs uppercase tracking-[0.2em] text-[#666] font-bold">Manual Calibration</h2>
                  
                  <div className="flex items-center gap-1.5 self-start sm:self-center">
                    <select 
                      id="save-nodes-select"
                      className="bg-[#111] border border-[#333] text-[9px] py-1.5 px-2 text-white outline-none rounded"
                      defaultValue="PICK_B"
                    >
                      <option value="HOME">HOME_REST</option>
                      <option value="HOVER_B">POSITION_B (HOVER)</option>
                      <option value="PICK_B">POSITION_B (PICK)</option>
                      <option value="HOVER_RED">HOVER_RED</option>
                      <option value="DROP_RED">DROP_RED</option>
                      <option value="HOVER_BLUE">HOVER_BLUE</option>
                      <option value="DROP_BLUE">DROP_BLUE</option>
                    </select>
                    <button 
                      onClick={() => {
                        const val = (document.getElementById("save-nodes-select") as HTMLSelectElement).value;
                        saveCalibratedPreset(val);
                      }}
                      className="bg-[#3b82f6] text-[10px] text-white font-bold px-2 py-1.5 uppercase hover:bg-blue-500 transition-all"
                    >
                      Save
                    </button>
                  </div>
                   {/* Preloads preset vector chips */}
                <div className="flex flex-wrap gap-1.5">
                  {Object.keys(calibrations).map(key => (
                    <button
                      key={key}
                      onClick={() => loadPreset(key)}
                      className="text-[9px] font-mono bg-[#111] border border-[#222] hover:border-[#444] px-2 py-1 uppercase text-neutral-400 hover:text-white rounded"
                    >
                      {key}
                    </button>
                  ))}
                </div>

                {/* Dynamic sliders styling */}
                <div className="grid grid-cols-2 gap-x-6 gap-y-4 pt-4 border-t border-[#222]">
                  {[
                    { key: "S0: BASE", valIdx: 0, accent: "accent-[#3b82f6]" },
                    { key: "S1: SHOULDER", valIdx: 1, accent: "accent-[#3b82f6]" },
                    { key: "S2: ELBOW", valIdx: 2, accent: "accent-[#3b82f6]" },
                    { key: "S3: WRIST PITCH", valIdx: 3, accent: "accent-[#f59e0b]" },
                    { key: "S4: WRIST ROLL", valIdx: 4, accent: "accent-[#3b82f6]" },
                    { key: "S5: GRIPPER", valIdx: 5, accent: "accent-[#ef4444]" }
                  ].map(joint => (
                    <div className="space-y-1" key={joint.key}>
                      <div className="flex justify-between text-[10px] font-mono">
                        <span className="text-[#999]">{joint.key}</span>
                        <span className="text-white bg-[#111] px-1 rounded font-bold">
                          {Math.round(currentAngles[joint.valIdx])}°
                        </span>
                      </div>
                      <input 
                        type="range" 
                        min="0"
                        max={JOINT_LIMITS[joint.valIdx]}
                        value={targetAngles[joint.valIdx]}
                        onChange={(e) => handleSliderChange(joint.valIdx, parseInt(e.target.value))}
                        disabled={estopActive || isSorting}
                        className={`w-full h-1 bg-[#222] rounded-lg appearance-none cursor-pointer ${joint.accent}`}
                      />
                    </div>
                  ))}
                </div>
                </div>

                {/* Live Output Logs / terminal display at bottom of panel */}
                <div className="mt-auto">
                  <div className="text-[10px] uppercase text-[#666] mb-2 tracking-widest flex items-center gap-1.5">
                    <Terminal className="w-3 h-3 text-[#10b981]" />
                    SYSTEM TERMINAL MONITOR
                  </div>
                  <div className="bg-black border border-[#222] h-28 p-3 font-mono text-[9px] overflow-y-auto flex flex-col gap-1 style-scrollbar">
                    {logs.map((log, idx) => (
                      <div 
                        key={idx} 
                        className={
                          log.includes("🛑") ? "text-[#ef4444] font-bold" :
                          log.includes("CV:") ? "text-[#3b82f6]" :
                          log.includes("✓") ? "text-[#10b981]" : "text-white"
                        }
                      >
                        {log}
                      </div>
                    ))}
                  </div>
                </div>

              </div>
            </section>
          </>
        ) : (
          
          /* Deployment Export Center Panel tab content */
          <div className="flex-1 p-6 bg-[#080808] flex flex-col gap-6 overflow-y-auto">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-[#111] border border-[#222] p-4 rounded">
              <div>
                <h3 className="text-sm font-bold uppercase text-white flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-purple-400" />
                  PHYSICAL DEPLOYMENT CENTER
                </h3>
                <p className="text-[11px] text-[#666] mt-1">
                  Copy and run these tested source codes directly to sync with your Arduino and Laptop setups.
                </p>
              </div>

              {/* Action trigger button */}
              <button
                onClick={() => {
                  const codes = {
                    arduino: ARDUINO_CODE,
                    fastapi: FASTAPI_BACKEND_CODE,
                    html: STATIC_HTML_CODE,
                    js: STATIC_JS_CODE,
                    req: REQUIREMENTS_TXT
                  };
                  handleCopyCode(codes[activeCodeFile]);
                }}
                className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-4 py-2 uppercase text-xs transition-all active:scale-95"
              >
                {copied ? "Copied!" : "Copy Active Script"}
              </button>
            </div>

            {/* Sub file tab menus */}
            <div className="flex flex-wrap gap-2">
              {[
                { file: "arduino", label: "arduino_firmware.ino", color: "text-[#3b82f6]" },
                { file: "fastapi", label: "main.py (FastAPI)", color: "text-amber-500" },
                { file: "html", label: "index.html (HTML5)", color: "text-rose-500" },
                { file: "js", label: "app.js (UI Controller)", color: "text-emerald-500" },
                { file: "req", label: "requirements.txt", color: "text-neutral-400" }
              ].map(item => (
                <button
                  key={item.file}
                  onClick={() => setActiveCodeFile(item.file as any)}
                  className={`px-3 py-1.5 rounded text-xs font-mono transition-all border ${
                    activeCodeFile === item.file 
                      ? "bg-[#111] text-white border-blue-500/80 shadow-inner font-semibold" 
                      : "text-neutral-400 hover:text-white border-[#222]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Structured Pre-calculated source outputs panel */}
            <div className="bg-black border border-[#222] rounded-lg p-5 font-mono text-[10px] text-zinc-300 overflow-auto leading-relaxed max-h-[360px] relative select-text">
              <pre>
                <code>
                  {activeCodeFile === "arduino" && ARDUINO_CODE}
                  {activeCodeFile === "fastapi" && FASTAPI_BACKEND_CODE}
                  {activeCodeFile === "html" && STATIC_HTML_CODE}
                  {activeCodeFile === "js" && STATIC_JS_CODE}
                  {activeCodeFile === "req" && REQUIREMENTS_TXT}
                </code>
              </pre>
            </div>

            <div className="bg-[#111] border border-[#222] p-4 rounded text-xs space-y-2">
              <span className="font-bold uppercase text-white tracking-widest flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-blue-400" />
                Physical Host Set Up Procedures:
              </span>
              <ul className="list-decimal pl-5 text-neutral-400 space-y-1.5">
                <li>Load <code className="text-white font-mono bg-black px-1.5 py-0.5 rounded">arduino_firmware.ino</code> on your Arduino Uno with Adafruit PWM Shield.</li>
                <li>Verify your python host running <code className="text-white font-mono bg-black px-1.5 py-0.5" >pip install -r requirements.txt</code> handles serial accesses.</li>
                <li>Host locally by running <code className="text-white font-mono bg-black px-1.5 py-0.5 rounded font-bold" >python main.py</code> of FastAPI engine port.</li>
              </ul>
            </div>
          </div>
        )}

      </main>

      {/* Bottom Bar Footer */}
      <footer className="h-8 border-t border-[#222] bg-black flex items-center px-4 justify-between shrink-0">
        <div className="flex gap-4 text-[9px] text-[#555] uppercase tracking-widest">
          <span>Session Buffer: Active</span>
          <span>Simulation Thread: Stable</span>
        </div>
        <div className="text-[9px] text-[#555]">INTERNAL USE ONLY // HARDWARE CONTROL SYSTEM</div>
      </footer>

    </div>
  );
}
