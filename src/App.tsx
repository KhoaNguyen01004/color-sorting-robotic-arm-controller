import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Home,
  PauseCircle,
  Play,
  RotateCcw,
  Wifi,
  WifiOff,
} from "lucide-react";

type JointConfig = {
  index: number;
  key: string;
  label: string;
  pin: number;
  min_limit: number;
  max_limit: number;
};

type ConfigPayload = {
  joints: JointConfig[];
  home: number[];
  poses: Record<string, number[]>;
};

type StatusPayload = {
  backend_online: boolean;
  simulation_mode: boolean;
  serial_connected: boolean;
  active_serial_port: string | null;
  estop_latched: boolean;
  last_event: string;
  last_logical_angles: number[];
  last_physical_angles: number[];
  is_sorting: boolean;
  sort_state: string;
  locked_sort_color: string;
  cv_target_detected: boolean;
  cv_target_color: string;
  cv_target_angle_offset: number;
  cv_grip_secured: boolean;
};

type BlockColor = "Red" | "Blue";
type PickupBlock = BlockColor | "None";
type DroppedBlock = {color: BlockColor; target: BlockColor} | null;

const FALLBACK_JOINTS: JointConfig[] = [
  {index: 0, key: "S0", label: "Base yaw", pin: 3, min_limit: 0, max_limit: 360},
  {index: 1, key: "S1", label: "Shoulder pitch", pin: 5, min_limit: 0, max_limit: 180},
  {index: 2, key: "S2", label: "Elbow pitch", pin: 6, min_limit: 0, max_limit: 270},
  {index: 3, key: "S3", label: "Wrist pitch", pin: 9, min_limit: 0, max_limit: 150},
  {index: 4, key: "S4", label: "Wrist roll", pin: 10, min_limit: 0, max_limit: 180},
  {index: 5, key: "S5", label: "Gripper", pin: 11, min_limit: 25, max_limit: 70},
];

const FALLBACK_HOME = [90, 45, 45, 75, 90, 25];
const STRAIGHT_WRIST_PITCH = 75;
const STRAIGHT_ELBOW = 90;
const VISUAL_DEGREES_PER_FRAME = 0.45;
const FALLBACK_POSES: Record<string, number[]> = {
  HOME: FALLBACK_HOME,
  GRAB_S2: [90, 45, 135, STRAIGHT_WRIST_PITCH, 90, 25],
  GRAB_S1: [90, 60, 135, STRAIGHT_WRIST_PITCH, 90, 25],
  GRAB_S3: [90, 60, 135, 100, 90, 25],
  GRAB_CLOSE: [90, 60, 135, 100, 90, 70],
  LIFT: [90, 30, 135, 100, 90, 70],
  RED_TRAVEL: [45, 30, 135, 100, 90, 70],
  BLUE_TRAVEL: [135, 30, 135, 100, 90, 70],
  RED_DROP: [45, 60, 135, 100, 90, 70],
  BLUE_DROP: [135, 60, 135, 100, 90, 70],
  RED_RELEASE: [45, 60, 135, 100, 90, 25],
  BLUE_RELEASE: [135, 60, 135, 100, 90, 25],
};

const KEY_BINDINGS: Record<string, {joint: number; delta: number; label: string}> = {
  j: {joint: 0, delta: 5, label: "Base left"},
  l: {joint: 0, delta: -5, label: "Base right"},
  i: {joint: 1, delta: -5, label: "Shoulder up"},
  k: {joint: 1, delta: 5, label: "Shoulder down"},
  w: {joint: 2, delta: -5, label: "Elbow up"},
  s: {joint: 2, delta: 5, label: "Elbow down"},
  a: {joint: 3, delta: -5, label: "Wrist up"},
  d: {joint: 3, delta: 5, label: "Wrist down"},
  q: {joint: 4, delta: -5, label: "Roll left"},
  e: {joint: 4, delta: 5, label: "Roll right"},
  z: {joint: 5, delta: -5, label: "Open gripper"},
  x: {joint: 5, delta: 5, label: "Close gripper"},
};

const colorClass: Record<BlockColor, string> = {
  Red: "#ef4444",
  Blue: "#3b82f6",
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function sameAngles(a: number[], b: number[]) {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.5);
}

function sleep(ms: number) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function normalizeAngles(angles: number[], joints: JointConfig[]) {
  return joints.map((joint, index) => clamp(Number(angles[index] ?? 0), joint.min_limit, joint.max_limit));
}

export default function App() {
  const [joints, setJoints] = useState<JointConfig[]>(FALLBACK_JOINTS);
  const [poses, setPoses] = useState<Record<string, number[]>>(FALLBACK_POSES);
  const [home, setHome] = useState<number[]>(FALLBACK_HOME);
  const [currentAngles, setCurrentAngles] = useState<number[]>(FALLBACK_HOME);
  const [targetAngles, setTargetAngles] = useState<number[]>(FALLBACK_HOME);
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [pickupBlock, setPickupBlock] = useState<PickupBlock>("None");
  const [carriedBlock, setCarriedBlock] = useState<PickupBlock>("None");
  const [droppedBlock, setDroppedBlock] = useState<DroppedBlock>(null);
  const [isSorting, setIsSorting] = useState(false);
  const [sortState, setSortState] = useState("IDLE");
  const [logs, setLogs] = useState<string[]>(["Controller ready."]);

  const currentRef = useRef(currentAngles);
  const targetRef = useRef(targetAngles);
  const estopRef = useRef(false);
  const activeKeyRef = useRef<string | null>(null);
  const lastLocalMoveAtRef = useRef(0);
  const sliderCommitTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    currentRef.current = currentAngles;
  }, [currentAngles]);

  useEffect(() => {
    targetRef.current = targetAngles;
  }, [targetAngles]);

  useEffect(() => {
    estopRef.current = Boolean(status?.estop_latched);
  }, [status?.estop_latched]);

  useEffect(() => {
    const color = status?.locked_sort_color === "BLUE" ? "Blue" : status?.locked_sort_color === "RED" ? "Red" : null;
    const state = status?.sort_state || "";
    if (!status?.is_sorting) {
      setCarriedBlock("None");
      return;
    }
    if (!color) return;

    if (
      state === "STATE_3_GRAB_OBJECT" ||
      state === "STATE_4_VERIFY_GRIP" ||
      state === "STATE_5_LIFT_S1_TO_30" ||
      state === "STATE_5_MOVE_TO_BIN" ||
      state === "STATE_6_DROP_S1_TO_60"
    ) {
      setPickupBlock("None");
      setCarriedBlock(color);
    }
    if (state === "STATE_7_RELEASE_OBJECT" || state === "STATE_8_CLEAR_AND_RESET") {
      setCarriedBlock("None");
      setDroppedBlock({color, target: color});
    }
    if (state === "STATE_0_HOME" && !status?.is_sorting) {
      setCarriedBlock("None");
    }
  }, [status?.is_sorting, status?.locked_sort_color, status?.sort_state]);

  const log = useCallback((message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs(previous => [`[${timestamp}] ${message}`, ...previous].slice(0, 24));
  }, []);

  useEffect(() => {
    let mounted = true;
    fetch("/api/config")
      .then(response => response.json())
      .then((data: ConfigPayload) => {
        if (!mounted) return;
        const nextJoints = data.joints?.length === 6 ? data.joints : FALLBACK_JOINTS;
        const nextHome = data.home?.length === 6 ? data.home : FALLBACK_HOME;
        setJoints(nextJoints);
        setPoses(data.poses || FALLBACK_POSES);
        setHome(nextHome);
        setCurrentAngles(nextHome);
        setTargetAngles(nextHome);
        log("Loaded backend joint configuration.");
      })
      .catch(() => log("Backend config unavailable. Using local fallback."));
    return () => {
      mounted = false;
    };
  }, [log]);

  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
        const response = await fetch("/api/status");
        const data = await response.json();
        if (mounted) {
          setStatus(data);
          setSortState(data.sort_state || "IDLE");
          setIsSorting(Boolean(data.is_sorting));
          const localMoveInProgress = Date.now() - lastLocalMoveAtRef.current < 900;
          if (Array.isArray(data.last_logical_angles) && data.last_logical_angles.length === 6 && (data.is_sorting || !localMoveInProgress)) {
            const backendAngles = normalizeAngles(data.last_logical_angles, joints);
            targetRef.current = backendAngles;
            setTargetAngles(backendAngles);
          }
        }
      } catch {
        if (mounted) setStatus(null);
      }
    };
    void poll();
    const id = window.setInterval(poll, 250);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [joints]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setCurrentAngles(previous => {
        const target = targetRef.current;
        const next = [...previous];
        for (let index = 0; index < next.length; index += 1) {
          const diff = target[index] - next[index];
          if (Math.abs(diff) > 0.25) {
            next[index] += Math.sign(diff) * Math.min(Math.abs(diff), VISUAL_DEGREES_PER_FRAME);
            return next;
          }
          next[index] = target[index];
        }
        return next;
      });
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    return () => {
      if (sliderCommitTimeoutRef.current !== null) {
        window.clearTimeout(sliderCommitTimeoutRef.current);
      }
    };
  }, []);

  const postMove = useCallback(async (angles: number[], action: string, source = "frontend") => {
    const safe = normalizeAngles(angles, joints);
    if (source === "manual" || source === "slider" || source === "frontend") {
      lastLocalMoveAtRef.current = Date.now();
    }
    targetRef.current = safe;
    setTargetAngles(safe);
    log(`${action}: OUT [${safe.map(Math.round).join(", ")}]`);

    try {
      const response = await fetch("/api/move", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({angles: safe, source, action, joint: "ALL"}),
      });
      if (!response.ok) {
        log(`${action}: backend rejected command (${response.status}).`);
      }
    } catch {
      log(`${action}: backend offline, UI simulation only.`);
    }
  }, [joints, log]);

  const waitForVisualReach = useCallback(async (angles: number[], timeoutMs = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (estopRef.current) break;
      if (sameAngles(currentRef.current, angles)) break;
      await sleep(50);
    }
    await sleep(250);
  }, []);

  const commandPose = useCallback(async (name: string, override?: number[]) => {
    const next = override || poses[name];
    if (!next) {
      log(`Missing pose ${name}.`);
      return;
    }
    setSortState(name);
    await postMove(next, name, "sort-sequence");
    await waitForVisualReach(normalizeAngles(next, joints));
  }, [joints, log, poses, postMove, waitForVisualReach]);

  const moveJoint = useCallback((jointIndex: number, delta: number, label: string) => {
    if (isSorting || status?.estop_latched) return;
    const next = [...targetRef.current];
    const joint = joints[jointIndex];
    next[jointIndex] = clamp(next[jointIndex] + delta, joint.min_limit, joint.max_limit);
    void postMove(next, `MANUAL ${joint.key} ${label}`, "manual");
  }, [isSorting, joints, postMove, status?.estop_latched]);

  const handleSliderPreview = useCallback((jointIndex: number, value: number) => {
    if (isSorting || status?.estop_latched) return;
    const joint = joints[jointIndex];
    const next = [...targetRef.current];
    next[jointIndex] = clamp(value, joint.min_limit, joint.max_limit);
    lastLocalMoveAtRef.current = Date.now();
    targetRef.current = next;
    setTargetAngles(next);

    if (sliderCommitTimeoutRef.current !== null) {
      window.clearTimeout(sliderCommitTimeoutRef.current);
    }
    sliderCommitTimeoutRef.current = window.setTimeout(() => {
      sliderCommitTimeoutRef.current = null;
      void postMove(next, `SLIDER ${joint.key}`, "slider");
    }, 220);
  }, [isSorting, joints, postMove, status?.estop_latched]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const binding = KEY_BINDINGS[event.key.toLowerCase()];
      if (!binding) return;
      event.preventDefault();
      if (event.repeat) return;
      if (activeKeyRef.current && activeKeyRef.current !== event.key.toLowerCase()) return;
      activeKeyRef.current = event.key.toLowerCase();
      moveJoint(binding.joint, binding.delta, binding.label);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (activeKeyRef.current === event.key.toLowerCase()) {
        activeKeyRef.current = null;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [moveJoint]);

  const resetArm = useCallback(async () => {
    setIsSorting(false);
    setSortState("RESET");
    setPickupBlock("None");
    setCarriedBlock("None");
    setDroppedBlock(null);
    try {
      const response = await fetch("/api/reset", {method: "POST"});
      if (!response.ok) {
        await postMove(home, "RESET_HOME", "frontend");
      }
    } catch {
      await postMove(home, "RESET_HOME", "frontend");
    }
    targetRef.current = home;
    setTargetAngles(home);
    await waitForVisualReach(home);
    setSortState("IDLE");
  }, [home, postMove, waitForVisualReach]);

  const runSort = useCallback(async () => {
    if (isSorting || status?.estop_latched) return;
    if (pickupBlock === "None") {
      log("Sort blocked: no block at pickup.");
      return;
    }

    const color = pickupBlock;
    setDroppedBlock(null);
    setCarriedBlock("None");
    setIsSorting(true);
    log(`BACKEND SORT START ${color}`);

    try {
      await fetch("/api/cv/simulate", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
          target_detected: true,
          target_color: color.toUpperCase(),
          target_angle_offset: 0,
          grip_secured: false
        }),
      });
      const response = await fetch("/api/start_sort", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({color: color.toUpperCase()}),
      });
      if (!response.ok) {
        log(`Backend sort rejected (${response.status}).`);
        setIsSorting(false);
      }
    } catch {
      log("Backend sort failed to start.");
      setIsSorting(false);
    }
  }, [isSorting, log, pickupBlock, status?.estop_latched]);

  const setSimulationMode = async (enabled: boolean) => {
    try {
      const response = await fetch("/api/simulation", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({enabled}),
      });
      const data = await response.json();
      setStatus(data);
      log(`Control target: ${enabled ? "local simulation" : "Arduino hardware"}.`);
    } catch {
      log("Could not change simulation mode because backend is offline.");
    }
  };

  const estop = async () => {
    await fetch("/api/estop", {method: "POST"}).catch(() => undefined);
    setStatus(previous => previous ? {...previous, estop_latched: true} : previous);
    log("E-STOP latched.");
  };

  const resume = async () => {
    await fetch("/api/resume", {method: "POST"}).catch(() => undefined);
    setStatus(previous => previous ? {...previous, estop_latched: false} : previous);
    log("E-STOP released.");
  };

  const geometry = useMemo(() => {
    const baseDeg = currentAngles[0];
    const baseRad = (baseDeg * Math.PI) / 180;
    const topBase = {x: 160, y: 185};
    const reach = 95;
    const topGrip = {
      x: topBase.x + reach * Math.cos(baseRad),
      y: topBase.y - reach * Math.sin(baseRad),
    };
    const rollRad = ((currentAngles[4] - 90) * Math.PI) / 180;

    const sideBase = {x: 65, y: 178};
    const upperArm = 70;
    const forearm = 62;
    const wristLink = 44;
    const toolStem = 18;
    const shoulderAngle = ((90 - currentAngles[1]) * Math.PI) / 180;
    const elbowAngle = shoulderAngle + ((90 - currentAngles[2]) * Math.PI) / 180;
    const wristAngle = elbowAngle + ((STRAIGHT_WRIST_PITCH - currentAngles[3]) * Math.PI) / 180;
    const shoulder = {
      x: sideBase.x + upperArm * Math.cos(shoulderAngle),
      y: sideBase.y - upperArm * Math.sin(shoulderAngle),
    };
    const elbow = {
      x: shoulder.x + forearm * Math.cos(elbowAngle),
      y: shoulder.y - forearm * Math.sin(elbowAngle),
    };
    const wrist = {
      x: elbow.x + wristLink * Math.cos(wristAngle),
      y: elbow.y - wristLink * Math.sin(wristAngle),
    };
    const sideGrip = {
      x: wrist.x + toolStem * Math.cos(wristAngle),
      y: wrist.y - toolStem * Math.sin(wristAngle),
    };
    const gripperSpread = 17 - ((currentAngles[5] - 25) / 45) * 10;
    const fingerLength = 22;
    const sideFingerLeftBase = {
      x: sideGrip.x + gripperSpread * Math.cos(wristAngle + Math.PI / 2),
      y: sideGrip.y - gripperSpread * Math.sin(wristAngle + Math.PI / 2),
    };
    const sideFingerRightBase = {
      x: sideGrip.x + gripperSpread * Math.cos(wristAngle - Math.PI / 2),
      y: sideGrip.y - gripperSpread * Math.sin(wristAngle - Math.PI / 2),
    };
    const sideFingerLeftTip = {
      x: sideFingerLeftBase.x + fingerLength * Math.cos(wristAngle),
      y: sideFingerLeftBase.y - fingerLength * Math.sin(wristAngle),
    };
    const sideFingerRightTip = {
      x: sideFingerRightBase.x + fingerLength * Math.cos(wristAngle),
      y: sideFingerRightBase.y - fingerLength * Math.sin(wristAngle),
    };
    const carriedSideBlock = {
      x: sideGrip.x + (fingerLength + 5) * Math.cos(wristAngle),
      y: sideGrip.y - (fingerLength + 5) * Math.sin(wristAngle),
    };
    return {
      topBase,
      topGrip,
      rollRad,
      sideBase,
      shoulder,
      elbow,
      wrist,
      sideGrip,
      sideFingerLeftBase,
      sideFingerRightBase,
      sideFingerLeftTip,
      sideFingerRightTip,
      carriedSideBlock,
      gripperSpread
    };
  }, [currentAngles]);

  const backendText = !status
    ? "BACKEND OFFLINE"
    : status.simulation_mode
      ? "LOCAL SIMULATION"
      : status.serial_connected
        ? `ARDUINO ${status.active_serial_port || ""}`
        : "NO ARDUINO";

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 font-sans">
      <header className="border-b border-neutral-800 bg-neutral-900 px-5 py-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-wide">Robotic Arm Controller</h1>
            <p className="text-sm text-neutral-400">Single source of truth: frontend vector equals backend vector.</p>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <span className={`inline-flex items-center gap-2 rounded border px-3 py-2 ${
              status ? "border-emerald-800 text-emerald-300" : "border-red-900 text-red-300"
            }`}>
              {status ? <Wifi size={16} /> : <WifiOff size={16} />}
              {backendText}
            </span>
            <button onClick={() => setSimulationMode(!(status?.simulation_mode ?? true))} className="rounded border border-neutral-700 px-3 py-2 hover:bg-neutral-800">
              {status?.simulation_mode ? "Use Hardware" : "Use Simulation"}
            </button>
            <button onClick={resume} className="rounded border border-emerald-800 px-3 py-2 text-emerald-300 hover:bg-emerald-950">
              Resume
            </button>
            <button onClick={estop} className="rounded bg-red-600 px-3 py-2 font-semibold text-white hover:bg-red-500">
              E-Stop
            </button>
          </div>
        </div>
      </header>

      <section className="grid gap-4 p-4 xl:grid-cols-[1.25fr_0.75fr]">
        <div className="grid gap-4">
          <section className="rounded border border-neutral-800 bg-neutral-900 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-300">Live Twin</h2>
              <span className="text-xs text-neutral-500">State: {sortState}</span>
            </div>
            <svg viewBox="0 0 720 260" className="h-[360px] w-full rounded bg-black">
              <defs>
                <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#171717" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="720" height="260" fill="url(#grid)" />
              <line x1="350" y1="18" x2="350" y2="242" stroke="#262626" strokeWidth="2" strokeDasharray="4 4" />

              <text x="22" y="28" fill="#a3a3a3" fontSize="12" fontWeight="700">TOP VIEW: BASE SORT LOCATION</text>
              <circle cx="160" cy="185" r="95" fill="none" stroke="#262626" />
              <line x1="160" y1="185" x2="227" y2="118" stroke="#27272a" />
              <line x1="160" y1="185" x2="160" y2="90" stroke="#27272a" />
              <line x1="160" y1="185" x2="93" y2="118" stroke="#27272a" />

              <circle cx="227" cy="118" r="13" fill="rgba(239,68,68,0.12)" stroke="#ef4444" />
              <text x="244" y="123" fill="#ef4444" fontSize="11" fontWeight="700">RED</text>
              <circle cx="93" cy="118" r="13" fill="rgba(59,130,246,0.12)" stroke="#3b82f6" />
              <text x="54" y="123" fill="#3b82f6" fontSize="11" fontWeight="700">BLUE</text>
              <rect x="148" y="84" width="24" height="24" fill="rgba(16,185,129,0.10)" stroke="#10b981" />
              <text x="135" y="76" fill="#10b981" fontSize="11" fontWeight="700">PICKUP</text>

              {pickupBlock !== "None" && <rect x="154" y="90" width="12" height="12" fill={colorClass[pickupBlock]} stroke="#fff" />}
              {droppedBlock && (
                <rect
                  x={droppedBlock.target === "Red" ? 221 : 87}
                  y="112"
                  width="12"
                  height="12"
                  fill={colorClass[droppedBlock.color]}
                  stroke="#fff"
                />
              )}

              <line x1={geometry.topBase.x} y1={geometry.topBase.y} x2={geometry.topGrip.x} y2={geometry.topGrip.y} stroke="#f59e0b" strokeWidth="7" strokeLinecap="round" />
              <circle cx={geometry.topBase.x} cy={geometry.topBase.y} r="9" fill="#111827" stroke="#f59e0b" strokeWidth="2" />
              <circle cx={geometry.topGrip.x} cy={geometry.topGrip.y} r="6" fill="#111827" stroke="#ec4899" strokeWidth="2" />
              <line
                x1={geometry.topGrip.x - geometry.gripperSpread * Math.cos(geometry.rollRad)}
                y1={geometry.topGrip.y - geometry.gripperSpread * Math.sin(geometry.rollRad)}
                x2={geometry.topGrip.x + geometry.gripperSpread * Math.cos(geometry.rollRad)}
                y2={geometry.topGrip.y + geometry.gripperSpread * Math.sin(geometry.rollRad)}
                stroke="#ec4899"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <line
                x1={geometry.topGrip.x - 13 * Math.cos(geometry.rollRad + Math.PI / 2)}
                y1={geometry.topGrip.y - 13 * Math.sin(geometry.rollRad + Math.PI / 2)}
                x2={geometry.topGrip.x + 13 * Math.cos(geometry.rollRad + Math.PI / 2)}
                y2={geometry.topGrip.y + 13 * Math.sin(geometry.rollRad + Math.PI / 2)}
                stroke="#f472b6"
                strokeWidth="2"
                strokeLinecap="round"
              />
              {carriedBlock !== "None" && <rect x={geometry.topGrip.x - 6} y={geometry.topGrip.y - 6} width="12" height="12" fill={colorClass[carriedBlock]} stroke="#fff" />}

              <text x="382" y="28" fill="#a3a3a3" fontSize="12" fontWeight="700">SIDE VIEW: HEIGHT / GRAB / RELEASE</text>
              <line x1="382" y1="226" x2="690" y2="226" stroke="#404040" strokeWidth="3" />
              <rect x="224" y="213" width="30" height="12" fill="rgba(16,185,129,0.10)" stroke="#10b981" transform="translate(365 0)" />
              <text x="584" y="207" fill="#10b981" fontSize="11" fontWeight="700">PICKUP HEIGHT</text>
              <rect x="430" y="205" width="48" height="20" fill="rgba(239,68,68,0.10)" stroke="#ef4444" />
              <rect x="490" y="205" width="48" height="20" fill="rgba(59,130,246,0.10)" stroke="#3b82f6" />

              <line x1={geometry.sideBase.x + 350} y1={geometry.sideBase.y} x2={geometry.shoulder.x + 350} y2={geometry.shoulder.y} stroke="#ef4444" strokeWidth="7" strokeLinecap="round" />
              <line x1={geometry.shoulder.x + 350} y1={geometry.shoulder.y} x2={geometry.elbow.x + 350} y2={geometry.elbow.y} stroke="#3b82f6" strokeWidth="6" strokeLinecap="round" />
              <line x1={geometry.elbow.x + 350} y1={geometry.elbow.y} x2={geometry.wrist.x + 350} y2={geometry.wrist.y} stroke="#eab308" strokeWidth="5" strokeLinecap="round" />
              <line x1={geometry.wrist.x + 350} y1={geometry.wrist.y} x2={geometry.sideGrip.x + 350} y2={geometry.sideGrip.y} stroke="#ec4899" strokeWidth="4" strokeLinecap="round" />
              <circle cx={geometry.sideBase.x + 350} cy={geometry.sideBase.y} r="9" fill="#111827" stroke="#ef4444" strokeWidth="2" />
              <circle cx={geometry.shoulder.x + 350} cy={geometry.shoulder.y} r="7" fill="#111827" stroke="#3b82f6" strokeWidth="2" />
              <circle cx={geometry.elbow.x + 350} cy={geometry.elbow.y} r="6" fill="#111827" stroke="#eab308" strokeWidth="2" />
              <circle cx={geometry.wrist.x + 350} cy={geometry.wrist.y} r="5" fill="#111827" stroke="#ec4899" strokeWidth="2" />
              <line
                x1={geometry.sideFingerLeftBase.x + 350}
                y1={geometry.sideFingerLeftBase.y}
                x2={geometry.sideFingerLeftTip.x + 350}
                y2={geometry.sideFingerLeftTip.y}
                stroke="#ec4899"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <line
                x1={geometry.sideFingerRightBase.x + 350}
                y1={geometry.sideFingerRightBase.y}
                x2={geometry.sideFingerRightTip.x + 350}
                y2={geometry.sideFingerRightTip.y}
                stroke="#ec4899"
                strokeWidth="3"
                strokeLinecap="round"
              />
              {carriedBlock !== "None" && (
                <rect
                  x={geometry.carriedSideBlock.x + 344}
                  y={geometry.carriedSideBlock.y - 6}
                  width="12"
                  height="12"
                  fill={colorClass[carriedBlock]}
                  stroke="#fff"
                />
              )}
            </svg>
          </section>

          <section className="rounded border border-neutral-800 bg-neutral-900 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-300">Joint Controls</h2>
              <span className="text-xs text-neutral-500">Keys: J/L I/K W/S A/D Q/E Z/X</span>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              {joints.map(joint => (
                <div key={joint.key} className="rounded border border-neutral-800 bg-neutral-950 p-3">
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span className="font-semibold">{joint.key} {joint.label}</span>
                    <span className="font-mono text-amber-300">{Math.round(targetAngles[joint.index])} deg</span>
                  </div>
                  <input
                    type="range"
                    min={joint.min_limit}
                    max={joint.max_limit}
                    value={targetAngles[joint.index]}
                    onChange={event => {
                      handleSliderPreview(joint.index, Number(event.target.value));
                    }}
                    className="w-full"
                    disabled={isSorting || status?.estop_latched}
                  />
                  <div className="mt-2 flex justify-between text-xs text-neutral-500">
                    <span>Pin D{joint.pin}</span>
                    <span>{joint.min_limit}..{joint.max_limit}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <aside className="grid content-start gap-4">
          <section className="rounded border border-neutral-800 bg-neutral-900 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-neutral-300">Sort Sequence</h2>
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => {
                  setPickupBlock("Red");
                  setDroppedBlock(null);
                  void fetch("/api/cv/simulate", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({target_detected: true, target_color: "RED", target_angle_offset: 0, grip_secured: false}),
                  });
                }}
                className="rounded border border-red-900 bg-red-950 px-3 py-2 text-sm text-red-200"
              >
                Red Block
              </button>
              <button
                onClick={() => {
                  setPickupBlock("Blue");
                  setDroppedBlock(null);
                  void fetch("/api/cv/simulate", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({target_detected: true, target_color: "BLUE", target_angle_offset: 0, grip_secured: false}),
                  });
                }}
                className="rounded border border-blue-900 bg-blue-950 px-3 py-2 text-sm text-blue-200"
              >
                Blue Block
              </button>
              <button
                onClick={() => {
                  setPickupBlock("None");
                  setDroppedBlock(null);
                  void fetch("/api/cv/simulate", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({target_detected: false, target_color: "NONE", target_angle_offset: 0, grip_secured: false}),
                  });
                }}
                className="rounded border border-neutral-700 px-3 py-2 text-sm"
              >
                Clear
              </button>
            </div>
            <div className="mt-4 grid gap-2">
              <button onClick={runSort} disabled={isSorting || pickupBlock === "None" || status?.estop_latched} className="flex items-center justify-center gap-2 rounded bg-white px-4 py-3 font-semibold text-black disabled:opacity-40">
                <Play size={18} /> Start Sort
              </button>
              <button onClick={resetArm} disabled={status?.estop_latched} className="flex items-center justify-center gap-2 rounded border border-neutral-700 px-4 py-3 hover:bg-neutral-800">
                <Home size={18} /> Reset Home
              </button>
            </div>
            <div className="mt-4 rounded bg-neutral-950 p-3 text-sm text-neutral-300">
              <div>Pickup: <span className="font-semibold">{pickupBlock}</span></div>
              <div>Carried: <span className="font-semibold">{carriedBlock}</span></div>
              <div>Dropped: <span className="font-semibold">{droppedBlock ? `${droppedBlock.color} tray` : "None"}</span></div>
              <div className="mt-3 border-t border-neutral-800 pt-3">
                <div>CV target: <span className="font-semibold">{status?.cv_target_detected ? status.cv_target_color : "NONE"}</span></div>
                <div>CV offset: <span className="font-mono">{Math.round(status?.cv_target_angle_offset ?? 0)} deg</span></div>
                <div>CV grip: <span className="font-semibold">{status?.cv_grip_secured ? "SECURED" : "OPEN/EMPTY"}</span></div>
                <div>Backend state: <span className="font-mono text-xs">{status?.sort_state || sortState}</span></div>
              </div>
            </div>
          </section>

          <section className="rounded border border-neutral-800 bg-neutral-900 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-neutral-300">Manual Step Buttons</h2>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <StepButton label="J Base left" icon={<ArrowLeft size={16} />} onClick={() => moveJoint(0, 5, "Base left")} />
              <StepButton label="L Base right" icon={<ArrowRight size={16} />} onClick={() => moveJoint(0, -5, "Base right")} />
              <StepButton label="I Shoulder up" icon={<ArrowUp size={16} />} onClick={() => moveJoint(1, -5, "Shoulder up")} />
              <StepButton label="K Shoulder down" icon={<ArrowDown size={16} />} onClick={() => moveJoint(1, 5, "Shoulder down")} />
              <StepButton label="W Elbow up" icon={<ArrowUp size={16} />} onClick={() => moveJoint(2, -5, "Elbow up")} />
              <StepButton label="S Elbow down" icon={<ArrowDown size={16} />} onClick={() => moveJoint(2, 5, "Elbow down")} />
              <StepButton label="A Wrist up" icon={<ArrowUp size={16} />} onClick={() => moveJoint(3, -5, "Wrist up")} />
              <StepButton label="D Wrist down" icon={<ArrowDown size={16} />} onClick={() => moveJoint(3, 5, "Wrist down")} />
              <StepButton label="Q Roll left" icon={<RotateCcw size={16} />} onClick={() => moveJoint(4, -5, "Roll left")} />
              <StepButton label="E Roll right" icon={<RotateCwIcon />} onClick={() => moveJoint(4, 5, "Roll right")} />
              <StepButton label="Z Open" icon={<PauseCircle size={16} />} onClick={() => moveJoint(5, -5, "Open")} />
              <StepButton label="X Close" icon={<PauseCircle size={16} />} onClick={() => moveJoint(5, 5, "Close")} />
            </div>
          </section>

          <section className="rounded border border-neutral-800 bg-neutral-900 p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-neutral-300">
              <AlertTriangle size={16} /> Logs
            </div>
            <div className="h-72 overflow-auto rounded bg-black p-3 font-mono text-xs text-neutral-300">
              {logs.map((entry, index) => <div key={`${entry}-${index}`} className="mb-1">{entry}</div>)}
            </div>
          </section>
        </aside>
      </section>
    </main>
  );
}

function StepButton({label, icon, onClick}: {label: string; icon: ReactNode; onClick: () => void}) {
  return (
    <button onClick={onClick} className="flex items-center justify-center gap-2 rounded border border-neutral-700 px-3 py-2 hover:bg-neutral-800">
      {icon}
      {label}
    </button>
  );
}

function RotateCwIcon() {
  return <RotateCcw size={16} className="scale-x-[-1]" />;
}
