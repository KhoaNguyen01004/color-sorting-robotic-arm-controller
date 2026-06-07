from __future__ import annotations

import asyncio
import os
import struct
import threading
import time
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

try:
    import serial
    from serial.tools import list_ports
except Exception:  # pragma: no cover - pyserial is optional in local simulation
    serial = None
    list_ports = None

try:
    import cv2
    import numpy as np
except Exception:  # pragma: no cover - camera feed is noncritical
    cv2 = None
    np = None


ROOT = Path(__file__).resolve().parent
DIST_DIR = ROOT / "frontend" / "dist"

BAUD_RATE = 115200
PACKET_JOINTS = 6
PACKET_BYTES = PACKET_JOINTS * 2
CMD_ESTOP = bytes([255])
CMD_RESUME = bytes([254])


@dataclass(frozen=True)
class JointConfig:
    index: int
    key: str
    label: str
    channel: int
    pin: int
    invert: bool
    neutral_offset: float
    min_limit: float
    max_limit: float
    min_pulse: int
    max_pulse: int


JOINTS: list[JointConfig] = [
    JointConfig(0, "S0", "Base yaw", 0, 3, False, 0, 0, 360, 500, 2500),
    JointConfig(1, "S1", "Shoulder pitch", 1, 5, False, 0, 0, 180, 500, 2500),
    JointConfig(2, "S2", "Elbow pitch", 2, 6, False, 0, 0, 270, 500, 2500),
    JointConfig(3, "S3", "Wrist pitch", 3, 9, False, 0, 0, 150, 500, 2500),
    JointConfig(4, "S4", "Wrist roll", 4, 10, False, 0, 0, 180, 500, 2500),
    JointConfig(5, "S5", "Gripper", 5, 11, False, 0, 25, 70, 500, 2500),
]

HOME = [90, 45, 45, 75, 90, 25]
STRAIGHT_WRIST_PITCH = 75
STRAIGHT_ELBOW = 90

POSES: dict[str, list[float]] = {
    "HOME": HOME,
    "GRAB_S2": [90, 45, 135, 75, 90, 25],
    "GRAB_S1": [90, 60, 135, 75, 90, 25],
    "GRAB_S3": [90, 60, 135, 100, 90, 25],
    "GRAB_CLOSE": [90, 60, 135, 100, 90, 70],
    "LIFT": [90, 30, 135, 100, 90, 70],
    "RED_TRAVEL": [45, 30, 135, 100, 90, 70],
    "BLUE_TRAVEL": [135, 30, 135, 100, 90, 70],
    "RED_DROP": [45, 60, 135, 100, 90, 70],
    "BLUE_DROP": [135, 60, 135, 100, 90, 70],
    "RED_RELEASE": [45, 60, 135, 100, 90, 25],
    "BLUE_RELEASE": [135, 60, 135, 100, 90, 25],
}

COLOR_BIN_ANGLES = {
    "RED": 45,
    "BLUE": 135,
    "GREEN": 90,
}

SCAN_MIN_BASE_ANGLE = 45
SCAN_MAX_BASE_ANGLE = 135
SCAN_STEP_DEGREES = 2
SCAN_STEP_DELAY_SECONDS = 0.35

STATE_DELAYS = {
    "HOME": 1.4,
    "ALIGN_APPROACH": 1.2,
    "GRAB_STEP": 1.4,
    "GRAB": 1.4,
    "GRIP_FAILED_OPEN": 1.0,
    "ELEVATE": 2.2,
    "TRAVEL": 3.0,
    "DESCEND": 2.4,
    "RELEASE": 1.2,
    "RESET": 3.0,
}

cv_lock = threading.Lock()
cv_target_detected = False
cv_target_color = "NONE"
cv_target_angle_offset = 0.0
cv_grip_secured = False
cv_worker_started = False

sort_lock = threading.Lock()
is_sorting = False
current_sort_state = "STATE_0_HOME"
locked_sort_color = "NONE"


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def validate_logical_angles(angles: list[float]) -> list[float]:
    if len(angles) != PACKET_JOINTS:
        raise HTTPException(status_code=422, detail="Expected exactly 6 joint angles.")

    validated: list[float] = []
    for raw, cfg in zip(angles, JOINTS):
        try:
            value = float(raw)
        except Exception:
            raise HTTPException(status_code=422, detail=f"{cfg.key} is not numeric.")
        if value < cfg.min_limit or value > cfg.max_limit:
            raise HTTPException(
                status_code=422,
                detail=f"{cfg.key} out of range: {value} not in {cfg.min_limit}..{cfg.max_limit}.",
            )
        validated.append(round(value, 2))
    return validated


def logical_to_physical(logical: list[float]) -> list[int]:
    physical: list[int] = []
    for value, cfg in zip(logical, JOINTS):
        adjusted = value + cfg.neutral_offset
        if cfg.invert:
            adjusted = cfg.max_limit - (adjusted - cfg.min_limit)
        adjusted = clamp(adjusted, cfg.min_limit, cfg.max_limit)
        physical.append(int(round(adjusted)))
    return physical


def pack_payload(physical: list[int]) -> bytes:
    return struct.pack("<6H", *physical)


class MoveRequest(BaseModel):
    angles: list[float] = Field(min_length=6, max_length=6)
    source: str | None = None
    key: str | None = None
    joint: str | None = None
    action: str | None = None
    before_angle: float | None = None
    after_angle: float | None = None


class SimulationRequest(BaseModel):
    enabled: bool


class SortRequest(BaseModel):
    color: Literal["AUTO", "RED", "BLUE", "GREEN", "Red", "Blue", "Green"] = "AUTO"


class SortEventRequest(BaseModel):
    event: str
    state: str | None = None
    color: str | None = None
    action: str | None = None
    message: str | None = None
    angles: list[float] | None = None


class CvSimulationRequest(BaseModel):
    target_detected: bool = True
    target_color: Literal["NONE", "RED", "BLUE", "GREEN", "Red", "Blue", "Green"] = "RED"
    target_angle_offset: float = 0.0
    grip_secured: bool = False


class SerialController:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.connection: Any = None
        self.active_port: str | None = None
        self.simulation = os.getenv("ROBOT_SIMULATION", "0") == "1"
        self.estop = False
        self.last_logical = list(HOME)
        self.last_physical = logical_to_physical(list(HOME))
        self.last_payload = list(pack_payload(self.last_physical))
        self.last_event = "BOOT"
        self.feedback = list(HOME)

    @property
    def connected(self) -> bool:
        return bool(self.connection and getattr(self.connection, "is_open", False))

    def set_simulation(self, enabled: bool) -> None:
        with self.lock:
            self.simulation = enabled
            if enabled:
                self._close_locked()
                self.last_event = "SIMULATION_ENABLED"
            else:
                self.last_event = "SIMULATION_DISABLED"

    def connect(self) -> None:
        if self.simulation or serial is None or list_ports is None:
            return
        with self.lock:
            if self.connected:
                return
            candidates = self._ports()
            for port in candidates:
                try:
                    print(f"[SERIAL] Trying {port}", flush=True)
                    conn = serial.Serial(port, BAUD_RATE, timeout=0.25, write_timeout=0.5)
                    time.sleep(1.8)
                    conn.reset_input_buffer()
                    deadline = time.time() + 2.0
                    handshake = ""
                    while time.time() < deadline:
                        line = conn.readline().decode(errors="ignore").strip()
                        if line:
                            handshake = line
                            print(f"[SERIAL] {port} -> {line}", flush=True)
                            if "SYSTEM_READY" in line or line.startswith("CUR:"):
                                self.connection = conn
                                self.active_port = port
                                self.last_event = "CONNECTED"
                                print(f"[SERIAL] Connected to robotic-arm firmware on {port}", flush=True)
                                return
                    print(f"[SERIAL] Ignoring {port}: no firmware handshake ({handshake or 'silent'}).", flush=True)
                    conn.close()
                except Exception as exc:
                    print(f"[SERIAL] {port} unavailable: {exc}", flush=True)
            self.last_event = "NO_SERIAL_CONTROLLER"

    def _ports(self) -> list[str]:
        ports: list[str] = []
        for item in list_ports.comports():
            desc = f"{item.description or ''} {item.manufacturer or ''}".lower()
            print(f"[SERIAL] Detected {item.device}: {item.description}", flush=True)
            if "bluetooth" in desc:
                continue
            ports.append(item.device)
        for port in ["COM3", "COM4", "COM5", "COM6", "/dev/ttyUSB0", "/dev/ttyACM0"]:
            if port not in ports:
                ports.append(port)
        return ports

    def send_move(self, logical_angles: list[float], source: str = "api", action: str = "MOVE") -> dict[str, Any]:
        if self.estop:
            raise HTTPException(status_code=400, detail="E-stop is active. Resume before moving.")

        logical = validate_logical_angles(logical_angles)
        physical = logical_to_physical(logical)
        payload = pack_payload(physical)

        if not self.simulation and not self.connected:
            self.connect()

        with self.lock:
            self.last_logical = logical
            self.last_physical = physical
            self.last_payload = list(payload)
            self.feedback = logical

            if self.simulation:
                mode = "LOCAL_SIMULATION"
                self.last_event = f"SIM_MOVE:{action}"
            else:
                if self.connected:
                    try:
                        self.connection.write(payload)
                        self.connection.flush()
                        self.last_event = f"SERIAL_MOVE:{action}"
                        mode = f"ARDUINO:{self.active_port}"
                    except Exception as exc:
                        self._close_locked()
                        self.last_event = f"SERIAL_WRITE_FAILED:{exc}"
                        mode = "SERIAL_WRITE_FAILED"
                else:
                    mode = "NO_SERIAL"
                    self.last_event = "MOVE_NOT_SENT_NO_SERIAL"

        print(
            f"[MOVE] mode={mode} source={source} action={action} "
            f"logical={logical} physical={physical} payload={list(payload)}",
            flush=True,
        )
        return {
            "status": "SUCCESS" if mode != "SERIAL_WRITE_FAILED" else "ERROR",
            "mode": mode,
            "logical": logical,
            "physical": physical,
            "payload": list(payload),
        }

    def estop_now(self) -> None:
        with self.lock:
            self.estop = True
            if self.connected:
                try:
                    self.connection.write(CMD_ESTOP)
                    self.connection.flush()
                except Exception:
                    self._close_locked()
            self.last_event = "ESTOP"
        print("[ESTOP] Latched", flush=True)

    def resume(self) -> None:
        with self.lock:
            self.estop = False
            if self.connected:
                try:
                    self.connection.write(CMD_RESUME)
                    self.connection.flush()
                except Exception:
                    self._close_locked()
            self.last_event = "RESUME"
        print("[ESTOP] Released", flush=True)

    def _close_locked(self) -> None:
        if self.connection:
            try:
                self.connection.close()
            except Exception:
                pass
        self.connection = None
        self.active_port = None


controller = SerialController()


def normalize_color(color: str) -> str:
    upper = color.upper()
    return upper if upper in {"RED", "BLUE", "GREEN"} else "NONE"


def get_cv_snapshot() -> dict[str, Any]:
    with cv_lock:
        return {
            "cv_target_detected": cv_target_detected,
            "cv_target_color": cv_target_color,
            "cv_target_angle_offset": cv_target_angle_offset,
            "cv_grip_secured": cv_grip_secured,
        }


def update_cv_state(
    *,
    target_detected: bool | None = None,
    target_color: str | None = None,
    target_angle_offset: float | None = None,
    grip_secured: bool | None = None,
) -> None:
    global cv_target_detected, cv_target_color, cv_target_angle_offset, cv_grip_secured
    with cv_lock:
        if target_detected is not None:
            cv_target_detected = bool(target_detected)
        if target_color is not None:
            cv_target_color = normalize_color(target_color)
        if target_angle_offset is not None:
            cv_target_angle_offset = float(target_angle_offset)
        if grip_secured is not None:
            cv_grip_secured = bool(grip_secured)


def camera_worker() -> None:
    """Best-effort base camera worker.

    In simulation mode, the UI controls CV variables through /api/cv/simulate.
    In hardware mode, this worker performs simple HSV blob detection and updates
    the shared CV fields. This is intentionally conservative and easy to replace
    with a better model later.
    """
    global cv_worker_started
    if cv_worker_started:
        return
    cv_worker_started = True

    if controller.simulation or cv2 is None or np is None:
        print("[CV] Camera worker in simulation/manual-CV mode.", flush=True)
        return

    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("[CV] Camera not available. CV state must be simulated/manual.", flush=True)
        return

    print("[CV] Camera worker started.", flush=True)
    color_ranges = {
        "RED": [((0, 80, 80), (10, 255, 255)), ((170, 80, 80), (180, 255, 255))],
        "BLUE": [((95, 70, 70), (130, 255, 255))],
        "GREEN": [((40, 60, 60), (85, 255, 255))],
    }

    while True:
        ok, frame = cap.read()
        if not ok:
            time.sleep(0.1)
            continue
        height, width = frame.shape[:2]
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        best_color = "NONE"
        best_area = 0
        best_center_x = width / 2

        for color, ranges in color_ranges.items():
            mask = None
            for low, high in ranges:
                partial = cv2.inRange(hsv, np.array(low), np.array(high))
                mask = partial if mask is None else cv2.bitwise_or(mask, partial)
            contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            for contour in contours:
                area = cv2.contourArea(contour)
                if area > best_area:
                    moments = cv2.moments(contour)
                    if moments["m00"] == 0:
                        continue
                    best_area = area
                    best_color = color
                    best_center_x = moments["m10"] / moments["m00"]

        detected = best_area > 450
        # Approximate +/-30 degree horizontal camera field of view.
        offset = ((best_center_x - (width / 2)) / (width / 2)) * 30.0 if detected else 0.0
        grip_roi_y = int(height * 0.55)
        grip_secured = detected and abs(offset) < 6.0 and best_center_x > width * 0.25 and best_center_x < width * 0.75
        update_cv_state(
            target_detected=detected,
            target_color=best_color if detected else "NONE",
            target_angle_offset=offset,
            grip_secured=grip_secured,
        )
        time.sleep(0.05)


@asynccontextmanager
async def lifespan(_: FastAPI):
    if controller.simulation:
        print("[BOOT] ROBOT_SIMULATION=1, serial disabled.", flush=True)
    else:
        threading.Thread(target=controller.connect, daemon=True).start()
    threading.Thread(target=camera_worker, daemon=True).start()
    print("[BOOT] FastAPI ready on http://0.0.0.0:8000", flush=True)
    yield


app = FastAPI(title="Robotic Arm Controller", lifespan=lifespan)


@app.get("/api/config")
def get_config() -> dict[str, Any]:
    return {
        "joint_order": [joint.key for joint in JOINTS],
        "joints": [asdict(joint) for joint in JOINTS],
        "home": HOME,
        "poses": POSES,
    }


@app.get("/api/config/home")
def get_home() -> dict[str, list[float]]:
    return {"home": HOME}


@app.get("/api/status")
def get_status() -> dict[str, Any]:
    with sort_lock:
        sort_snapshot = {
            "is_sorting": is_sorting,
            "sort_state": current_sort_state,
            "locked_sort_color": locked_sort_color,
        }
    return {
        "backend_online": True,
        "simulation_mode": controller.simulation,
        "serial_connected": controller.connected,
        "active_serial_port": controller.active_port,
        "estop_latched": controller.estop,
        "last_event": controller.last_event,
        "last_logical_angles": controller.last_logical,
        "last_physical_angles": controller.last_physical,
        "last_payload": controller.last_payload,
        "current_feedback_angles": controller.feedback,
        **sort_snapshot,
        **get_cv_snapshot(),
    }


@app.post("/api/simulation")
def set_simulation(req: SimulationRequest) -> dict[str, Any]:
    controller.set_simulation(req.enabled)
    if not req.enabled:
        threading.Thread(target=controller.connect, daemon=True).start()
    return get_status()


@app.post("/api/move")
def move(req: MoveRequest) -> dict[str, Any]:
    action = req.action or "MOVE"
    source = req.source or "unknown"
    return controller.send_move(req.angles, source=source, action=action)


@app.post("/api/estop")
def estop() -> dict[str, str]:
    controller.estop_now()
    return {"status": "ESTOP"}


@app.post("/api/resume")
def resume() -> dict[str, str]:
    controller.resume()
    return {"status": "RESUMED"}


@app.post("/api/reset")
def reset() -> dict[str, Any]:
    set_sort_state("STATE_0_HOME", "NONE")
    update_cv_state(target_detected=False, target_color="NONE", target_angle_offset=0.0, grip_secured=False)
    return controller.send_move(HOME, source="api", action="RESET_HOME")


@app.get("/api/positions")
def positions() -> dict[str, list[float]]:
    return POSES


@app.get("/api/cv")
def get_cv() -> dict[str, Any]:
    return get_cv_snapshot()


@app.post("/api/cv/simulate")
def simulate_cv(req: CvSimulationRequest) -> dict[str, Any]:
    update_cv_state(
        target_detected=req.target_detected,
        target_color=req.target_color,
        target_angle_offset=req.target_angle_offset,
        grip_secured=req.grip_secured,
    )
    print(f"[CV SIM] {get_cv_snapshot()}", flush=True)
    return get_cv_snapshot()


@app.post("/api/sort_event")
def sort_event(req: SortEventRequest) -> dict[str, str]:
    print(
        f"[SORT] event={req.event} state={req.state or '-'} color={req.color or '-'} "
        f"action={req.action or '-'} angles={req.angles or '-'} message={req.message or '-'}",
        flush=True,
    )
    return {"status": "LOGGED"}


def set_sort_state(state: str, color: str | None = None) -> None:
    global current_sort_state, locked_sort_color
    with sort_lock:
        current_sort_state = state
        if color is not None:
            locked_sort_color = color
    print(f"[SORT STATE] {state} color={color or locked_sort_color}", flush=True)


async def state_move(state: str, pose: list[float], delay_s: float) -> None:
    set_sort_state(state)
    controller.send_move(pose, source="state-machine", action=state)
    await asyncio.sleep(delay_s)


async def run_backend_sort(requested_color: str = "AUTO") -> None:
    global is_sorting, locked_sort_color, current_sort_state
    scan_direction = 1
    current_pose = list(HOME)

    with sort_lock:
        if is_sorting:
            print("[SORT] Start ignored: state machine already running.", flush=True)
            return
        is_sorting = True
        locked_sort_color = "NONE"
        current_sort_state = "STATE_0_HOME"

    try:
        while not controller.estop:
            # State 0: HOME
            current_pose = list(HOME)
            await state_move("STATE_0_HOME", current_pose, STATE_DELAYS["HOME"])
            update_cv_state(grip_secured=False)

            # State 1: scan until the base-mounted camera sees a valid target.
            set_sort_state("STATE_1_SCAN_AND_DETECT")
            while not controller.estop:
                cv = get_cv_snapshot()
                color = normalize_color(str(cv["cv_target_color"]))
                if requested_color.upper() in {"RED", "BLUE", "GREEN"}:
                    color = requested_color.upper()
                    if controller.simulation:
                        update_cv_state(target_detected=True, target_color=color)
                        cv = get_cv_snapshot()

                if cv["cv_target_detected"] and color != "NONE":
                    set_sort_state("STATE_1_SCAN_AND_DETECT", color)
                    break

                current_pose[0] += scan_direction * SCAN_STEP_DEGREES
                if current_pose[0] >= SCAN_MAX_BASE_ANGLE or current_pose[0] <= SCAN_MIN_BASE_ANGLE:
                    scan_direction *= -1
                current_pose[0] = clamp(current_pose[0], SCAN_MIN_BASE_ANGLE, SCAN_MAX_BASE_ANGLE)
                controller.send_move(current_pose, source="state-machine", action="STATE_1_SCAN_SWEEP")
                await asyncio.sleep(SCAN_STEP_DELAY_SECONDS)

            if controller.estop:
                return

            cv = get_cv_snapshot()
            locked_color = normalize_color(str(cv["cv_target_color"]))
            if requested_color.upper() in {"RED", "BLUE", "GREEN"}:
                locked_color = requested_color.upper()
            set_sort_state("STATE_2_ALIGN_AND_APPROACH", locked_color)

            # State 2: optional base micro-adjust from the base-mounted camera.
            offset = float(cv["cv_target_angle_offset"])
            current_pose[0] = clamp(current_pose[0] + offset, JOINTS[0].min_limit, JOINTS[0].max_limit)
            await state_move("STATE_2_ALIGN_AND_APPROACH", current_pose, STATE_DELAYS["ALIGN_APPROACH"])

            # Grab phase: S2 -> 135, S1 -> 60, S3 -> 100, S5 -> 70.
            current_pose[2] = 135
            await state_move("STATE_3_GRAB_S2_TO_135", current_pose, STATE_DELAYS["GRAB_STEP"])
            current_pose[1] = 60
            await state_move("STATE_3_GRAB_S1_TO_60", current_pose, STATE_DELAYS["GRAB_STEP"])
            current_pose[3] = 100
            await state_move("STATE_3_GRAB_S3_TO_100", current_pose, STATE_DELAYS["GRAB_STEP"])
            current_pose[5] = 70
            await state_move("STATE_3_GRAB_OBJECT", current_pose, STATE_DELAYS["GRAB"])

            if controller.simulation and cv["cv_target_detected"]:
                update_cv_state(grip_secured=True)

            # State 4: verify grip with camera.
            set_sort_state("STATE_4_VERIFY_GRIP", locked_color)
            cv = get_cv_snapshot()
            if not cv["cv_grip_secured"]:
                print("[SORT] Grip verification failed. Opening gripper and retrying from HOME.", flush=True)
                current_pose[5] = 25
                await state_move("STATE_4_GRIP_FAILED_OPEN", current_pose, STATE_DELAYS["GRIP_FAILED_OPEN"])
                continue

            # Lift phase: S1 -> 30.
            current_pose[1] = 30
            await state_move("STATE_5_LIFT_S1_TO_30", current_pose, STATE_DELAYS["ELEVATE"])

            # Move phase: S0 -> color bin.
            bin_angle = COLOR_BIN_ANGLES.get(locked_color, 90)
            current_pose[0] = bin_angle
            await state_move("STATE_5_MOVE_TO_BIN", current_pose, STATE_DELAYS["TRAVEL"])

            # Drop off phase: S1 -> 60.
            current_pose[1] = 60
            await state_move("STATE_6_DROP_S1_TO_60", current_pose, STATE_DELAYS["DESCEND"])

            # Release phase: S5 -> 25.
            current_pose[5] = 25
            await state_move("STATE_7_RELEASE_OBJECT", current_pose, STATE_DELAYS["RELEASE"])

            # State 8: clear and reset.
            await state_move("STATE_8_CLEAR_AND_RESET", list(HOME), STATE_DELAYS["RESET"])
            update_cv_state(target_detected=False, target_color="NONE", target_angle_offset=0.0, grip_secured=False)
            set_sort_state("STATE_0_HOME", "NONE")
            return
    finally:
        with sort_lock:
            is_sorting = False


@app.post("/api/start_sort")
async def start_sort(req: SortRequest) -> dict[str, str]:
    requested = req.color.upper()
    asyncio.create_task(run_backend_sort(requested))
    return {"status": "STARTED", "color": requested}


def generated_camera_frames():
    while True:
        if cv2 is None or np is None:
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n\r\n"
            time.sleep(1)
            continue
        frame = np.zeros((240, 360, 3), dtype=np.uint8)
        cv2.putText(frame, "LOCAL SIM CAMERA", (35, 95), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 220, 255), 2)
        cv2.putText(frame, time.strftime("%H:%M:%S"), (120, 140), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        ok, encoded = cv2.imencode(".jpg", frame)
        if ok:
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + encoded.tobytes() + b"\r\n"
        time.sleep(0.1)


@app.get("/video_feed")
def video_feed() -> StreamingResponse:
    return StreamingResponse(generated_camera_frames(), media_type="multipart/x-mixed-replace; boundary=frame")


if DIST_DIR.exists():
    app.mount("/assets", StaticFiles(directory=DIST_DIR / "assets"), name="assets")


@app.get("/{path_name:path}")
def serve_spa(path_name: str) -> Response:
    requested = DIST_DIR / path_name
    if path_name and requested.exists() and requested.is_file():
        return FileResponse(requested)
    index = DIST_DIR / "index.html"
    if index.exists():
        return FileResponse(index)
    return Response(
        "React production build not found. Run `npm run build` or use `npm run dev` on port 3000.",
        media_type="text/plain",
        status_code=200,
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000, access_log=False)
