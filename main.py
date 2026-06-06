import os
import sys
import time
import json
import math
import cv2
import numpy as np
import threading
import asyncio
from typing import List, Dict, Tuple, Optional
from pydantic import BaseModel
from fastapi import FastAPI, Response, BackgroundTasks, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

# Setup FastAPI App
app = FastAPI(
    title="Color-Sorting Robotic Arm Controller",
    description="Full-Stack Backend controlling color classification, path sequences, and Serial output. Supports simulated webcams if none exist."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# -------------------------------------------------------------------------
# Configuration & Positional Calibration Storage
# -------------------------------------------------------------------------
CONFIG_FILE = "position_calibrations.json"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
REACT_DIST_DIR = os.path.join(BASE_DIR, "frontend", "dist")

JOINT_CONFIG = {
    "base_yaw": {
        "index": 0,
        "channel": 0,
        "invert": False,
        "neutral_offset": 0.0,
        "min_limit": 0.0,
        "max_limit": 360.0,
        "min_pulse": 500,
        "max_pulse": 2500,
    },
    "shoulder_pitch": {
        "index": 1,
        "channel": 1,
        "invert": True,
        "neutral_offset": 0.0,
        "min_limit": 0.0,
        "max_limit": 180.0,
        "min_pulse": 500,
        "max_pulse": 2500,
    },
    "elbow_pitch": {
        "index": 2,
        "channel": 2,
        "invert": False,
        "neutral_offset": 0.0,
        "min_limit": 0.0,
        "max_limit": 270.0,
        "min_pulse": 500,
        "max_pulse": 2500,
    },
    "wrist_pitch": {
        "index": 3,
        "channel": 3,
        "invert": False,
        "neutral_offset": 0.0,
        "min_limit": 0.0,
        "max_limit": 150.0,
        "min_pulse": 500,
        "max_pulse": 2500,
    },
    "wrist_roll": {
        "index": 4,
        "channel": 4,
        "invert": False,
        "neutral_offset": 0.0,
        "min_limit": 0.0,
        "max_limit": 180.0,
        "min_pulse": 500,
        "max_pulse": 2500,
    },
    "gripper": {
        "index": 5,
        "channel": 5,
        "invert": False,
        "neutral_offset": 0.0,
        "min_limit": 25.0,
        "max_limit": 70.0,
        "min_pulse": 500,
        "max_pulse": 2500,
    },
}

JOINTS_BY_INDEX = sorted(JOINT_CONFIG.values(), key=lambda cfg: cfg["index"])
GRIPPER_OPEN_ANGLE = 25
GRIPPER_CLOSED_ANGLE = 70
CANONICAL_HOME = [180, 90, 135, 75, 90, GRIPPER_OPEN_ANGLE]

DEFAULT_POSITIONS = {
    "HOME": CANONICAL_HOME,                   # Logical home position, gripper open
    "HOVER_B": [180, 70, 120, 75, 90, GRIPPER_OPEN_ANGLE],     # Physical shoulder 110 after inversion
    "PICK_B": [180, 50, 90, 75, 90, GRIPPER_CLOSED_ANGLE],      # Physical shoulder 130 after inversion
    "HOVER_A": [90, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    "DROP_A": [90, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE],
    "HOVER_C": [270, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    "DROP_C": [270, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE],
    "HOVER_RED": [90, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    "DROP_RED": [90, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE],
    "HOVER_BLUE": [270, 70, 120, 75, 90, GRIPPER_CLOSED_ANGLE],
    "DROP_BLUE": [270, 50, 98, 75, 90, GRIPPER_OPEN_ANGLE]
}

positions = dict(DEFAULT_POSITIONS)

def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))

def _logical_to_physical_angle(logical_angle: float, cfg: Dict[str, float | int | bool]) -> float:
    calibrated = float(logical_angle) + float(cfg["neutral_offset"])
    if bool(cfg["invert"]):
        calibrated = float(cfg["max_limit"]) - calibrated
    return _clamp(calibrated, float(cfg["min_limit"]), float(cfg["max_limit"]))

def _physical_to_logical_angle(physical_angle: float, cfg: Dict[str, float | int | bool]) -> float:
    logical = float(cfg["max_limit"]) - float(physical_angle) if bool(cfg["invert"]) else float(physical_angle)
    logical -= float(cfg["neutral_offset"])
    return _clamp(logical, float(cfg["min_limit"]), float(cfg["max_limit"]))

def pack_logical_angles(logical_angles: List[float]) -> bytes:
    if len(logical_angles) != 6:
        raise ValueError("Robotic arm command must contain exactly 6 logical joint angles.")

    payload_words = [0] * 6
    for cfg in JOINTS_BY_INDEX:
        idx = int(cfg["index"])
        channel = int(cfg["channel"])
        raw = float(logical_angles[idx])

        if not math.isfinite(raw):
            raise ValueError(f"Joint S{idx} angle must be a finite number.")

        min_limit = float(cfg["min_limit"])
        max_limit = float(cfg["max_limit"])
        if raw < min_limit or raw > max_limit:
            raise ValueError(f"Joint S{idx} angle {raw:.1f} outside safe logical limits [{min_limit:.1f}, {max_limit:.1f}].")

        physical = _logical_to_physical_angle(raw, cfg)
        payload_words[channel] = int(round(physical))

    payload = bytearray()
    for angle in payload_words:
        payload.extend(int(angle).to_bytes(2, byteorder="little", signed=False))
    return bytes(payload)

def logical_to_physical_angles(logical_angles: List[float]) -> List[float]:
    if len(logical_angles) != 6:
        raise ValueError("Robotic arm command must contain exactly 6 logical joint angles.")

    physical_angles = [0.0] * 6
    for cfg in JOINTS_BY_INDEX:
        idx = int(cfg["index"])
        channel = int(cfg["channel"])
        physical_angles[channel] = round(_logical_to_physical_angle(float(logical_angles[idx]), cfg), 1)
    return physical_angles

def unpack_physical_feedback(physical_angles: List[float]) -> List[float]:
    if len(physical_angles) != 6:
        return [180.0, 90.0, 135.0, 75.0, 90.0, float(GRIPPER_OPEN_ANGLE)]

    logical = [0.0] * 6
    for cfg in JOINTS_BY_INDEX:
        idx = int(cfg["index"])
        channel = int(cfg["channel"])
        logical[idx] = round(_physical_to_logical_angle(float(physical_angles[channel]), cfg), 1)
    return logical

def load_calibrations():
    global positions
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r") as f:
                saved = json.load(f)
                # Overwrite defaults with saved positions
                for k, v in saved.items():
                    if isinstance(v, list) and len(v) == 6:
                        positions[k] = v
            print("[INFO] Saved position calibrations loaded successfully.")
        except Exception as e:
            print(f"[WARNING] Error loading calibrations, reverting to defaults. Err: {e}")

def save_calibrations_to_file():
    try:
        with open(CONFIG_FILE, "w") as f:
            json.dump(positions, f, indent=4)
        print("[INFO] Position calibrations persisted to file.")
    except Exception as e:
        print(f"[ERROR] Failed to save calibrations. Err: {e}")

load_calibrations()

# -------------------------------------------------------------------------
# D-H (Denavit-Hartenberg) Kinematics Engine for the six-axis arm
# -------------------------------------------------------------------------
class RoboticArmKinematics:
    def __init__(self, L1: float = 12.0, L2: float = 10.0, L3: float = 10.0, L4: float = 8.0):
        """
        Robotic Arm Kinematics Engine for the six-axis articulated arm.
        
        Default link lengths in cm:
        L1 = 12.0 # Height from base center to shoulder joint (Base height/column)
        L2 = 10.0 # Length of upper arm (Shoulder to Elbow joint)
        L3 = 10.0 # Length of forearm (Elbow to wrist/tool mount)
        L4 = 8.0  # Length of wrist/hand segment (tool mount to end-effector tip)
        
        Denavit-Hartenberg (D-H) Parameter assignments of the structural joints:
        - Link 1 (Base Yaw):      theta_1 = q0 (0-360 deg), d1 = L1, a1 = 0,  alpha_1 = 90 deg
        - Link 2 (Shoulder Pitch): theta_2 = q1 (0-180 deg), d2 = 0,  a2 = L2, alpha_2 = 0 deg
        - Link 3 (Elbow Pitch):    theta_3 = q2 (0-270 deg), d3 = 0,  a3 = L3, alpha_3 = 0 deg
        - Link 4 (Wrist Pitch):    theta_4 = q3 (0-150 deg), d4 = 0, a4 = L4, alpha_4 = 90 deg
        - Link 5 (Wrist Roll):     theta_5 = q4 (0-180 deg), d5 = 0,  a5 = 0,  alpha_5 = 0 deg
        - Link 6 (Gripper):        q5 is the claw actuator (0-90 deg), not part of IK position solving
        """
        self.L1 = L1
        self.L2 = L2
        self.L3 = L3
        self.L4 = L4
        
        # Soft limits mirror the logical API envelopes in JOINT_CONFIG.
        self.soft_limits = {
            0: (0.0, 360.0), # S0: Base Yaw
            1: (0.0, 180.0), # S1: Shoulder Pitch
            2: (0.0, 270.0), # S2: Elbow Pitch
            3: (0.0, 150.0), # S3: Wrist Pitch
            4: (0.0, 180.0), # S4: Wrist Roll
            5: (25.0, 70.0)  # S5: Gripper Claws
        }

    def calculate_ik(self, target_x: float, target_y: float, target_z: float, target_pitch: float = -90.0) -> List[float]:
        """
        Calculates Inverse Kinematics (IK) for the pitch/yaw chain to place the end-effector tip at
        the 3D Cartesian coordinates (X, Y, Z) under a targeted orientation pitch.
        
        Enforces a strictly vertical/top-down approach (target_pitch = -90 degrees) by default.
        
        Returns:
            List[float]: A list of 5 solved servo angles [q0, q1, q2, q3, q4].
        """
        # 1. Solve Base Yaw (S0)
        # In physical frame, Base sits at XY origin. Base yaw rotation is standard polar angle in the flat plane.
        if abs(target_x) < 1e-4 and abs(target_y) < 1e-4:
            q0 = 90.0 # Singularity at base, keep default center
        else:
            theta_0 = math.atan2(target_y, target_x) # Radians
            q0 = math.degrees(theta_0)
            
            # Map negative outputs under atan2 back to safe positive servo coordinates [0, 360]
            if q0 < 0:
                q0 += 360.0

        # Helper clamping function to guard trigonometric ranges
        def safe_clamp(val: float) -> float:
            return max(-1.0, min(1.0, val))

        # 2. Planar Projection on Arm's Radial Plane
        r = math.sqrt(target_x**2 + target_y**2)
        
        # Target Pitch relative to the ground floor:
        # -90 degrees is straight downward vertical approach, crucial for pick-and-place
        pitch_rad = math.radians(target_pitch)
        
        # Wrist position in planar projection (R-Z coordinates):
        # Subtract the vertical contribution of the hand link (L4)
        r_w = r - self.L4 * math.cos(pitch_rad)
        z_w = target_z - self.L4 * math.sin(pitch_rad)
        
        # Align with original physical shoulder joint axis by subtracting vertical pedestal base offset (L1)
        r_ws = r_w
        z_ws = z_w - self.L1
        
        # Vector distance between shoulder center and the target wrist point
        d_sq = r_ws**2 + z_ws**2
        d = math.sqrt(d_sq)
        
        if d > (self.L2 + self.L3) or d < abs(self.L2 - self.L3):
            raise ValueError(
                f"Coordinates ({target_x:.2f}, {target_y:.2f}, {target_z:.2f}) are geographically unreachable. "
                f"Total distance to wrist {d:.2f} cm exceeds physical reach limits [{abs(self.L2 - self.L3):.2f}, {self.L2 + self.L3:.2f}] cm."
            )

        # Law of Cosines to solve the interior angles of the arm's 2R planar triangle:
        # Interior shoulder angle alpha between L2 link and line-of-sight d
        cos_alpha = (self.L2**2 + d_sq - self.L3**2) / (2.0 * self.L2 * d)
        alpha = math.acos(safe_clamp(cos_alpha))
        
        # Interior elbow angle beta between upper arm L2 and forearm L3
        cos_beta = (self.L2**2 + self.L3**2 - d_sq) / (2.0 * self.L2 * self.L3)
        beta = math.acos(safe_clamp(cos_beta))
        
        # Projection polar angle to wrist joint from shoulder center
        gamma = math.atan2(z_ws, r_ws)
        
        solutions = []
        
        # Stance A: Elbow-Up stance (standard pick and place posture)
        phi_1_up = gamma + alpha
        phi_2_up = phi_1_up - (math.pi - beta)
        
        # Convert absolute links elevation angles to servo coordinates mapping:
        # S1 (Shoulder) and S2 (Elbow) are mapped, where 90 deg corresponds to horizontal alignment,
        # 0 deg is vertical alignment, etc.
        q1_up = 90.0 - math.degrees(phi_1_up)
        q2_up = 90.0 - math.degrees(phi_2_up - phi_1_up)
        # Virtual wrist/tool pitch orientation relative to the ground floor orientation target:
        q3_up = 90.0 - math.degrees(pitch_rad - phi_2_up)
        
        solutions.append((q0, q1_up, q2_up, q3_up, 90.0))  # S4 (Wrist Roll) defaults to 90
        
        # Stance B: Elbow-Down stance
        phi_1_down = gamma - alpha
        phi_2_down = phi_1_down + (math.pi - beta)
        
        q1_down = 90.0 - math.degrees(phi_1_down)
        q2_down = 90.0 - math.degrees(phi_2_down - phi_1_down)
        q3_down = 90.0 - math.degrees(pitch_rad - phi_2_down)
        
        solutions.append((q0, q1_down, q2_down, q3_down, 90.0))

        # Check soft limits for each solver output
        valid_solutions = []
        for sol in solutions:
            is_valid = True
            for i, angle in enumerate(sol):
                # Ensure values stay comfortably within defined physical soft limits limits
                lim_min, lim_max = self.soft_limits[i]
                if not (lim_min - 0.05 <= angle <= lim_max + 0.05):
                    is_valid = False
                    break
            if is_valid:
                valid_solutions.append(sol)

        if not valid_solutions:
            # Descriptive feedback for out-of-bounds joint limits
            detailed_errors = []
            for j, sol in enumerate(solutions):
                violations = [f"Joint S{idx}: {v:.1f}deg (limits {self.soft_limits[idx]})"
                              for idx, v in enumerate(sol) if not (self.soft_limits[idx][0] <= v <= self.soft_limits[idx][1])]
                detailed_errors.append(f"Stance {['UP', 'DOWN'][j]} -> " + ", ".join(violations))
            raise ValueError("Target coordinate is reachable but requires angles that violate physical soft limits. " + " | ".join(detailed_errors))

        # Return primary solution (prefer Elbow-Up for ground clearance, else Elbow-Down)
        return [round(x, 2) for x in valid_solutions[0]]

# Instantiate global kinematics engine (default links in cm)
kinematics_engine = RoboticArmKinematics(L1=12.0, L2=10.0, L3=10.0, L4=8.0)

# -------------------------------------------------------------------------
# Robust Serial Connection with Auto-Reconnection & Non-Blocking Writes
# -------------------------------------------------------------------------
class ArduinoSerialController:
    def __init__(self, baudrate=115200):
        self.baudrate = baudrate
        configured_ports = os.environ.get("ROBOT_SERIAL_PORTS", "").strip()
        self.configured_ports = [p.strip() for p in configured_ports.split(",") if p.strip()]
        self.fallback_ports = [
            "/dev/ttyUSB0", "/dev/ttyUSB1", "/dev/ttyACM0", "/dev/ttyACM1",
            "COM3", "COM4", "COM5", "COM6"
        ]
        self.serial_conn = None
        self.running = True
        self.connected = False
        self.current_feedback = [180.0, 90.0, 135.0, 75.0, 90.0, float(GRIPPER_OPEN_ANGLE)]
        self.current_physical_feedback = [180.0, 90.0, 135.0, 75.0, 90.0, float(GRIPPER_OPEN_ANGLE)]
        self.last_command_sent = ""
        self.last_payload = []
        
        # Start a background daemon thread for connection management
        self.conn_thread = threading.Thread(target=self._connection_manager, daemon=True)
        self.conn_thread.start()

    def _connection_manager(self):
        # Imports serial inside the thread to handle missing library gracefully in mock environments
        try:
            import serial
        except ImportError:
            print("[WARNING] pyserial is not installed. Robotic commands will run in SIMULATED serial mode.")
            return

        while self.running:
            if not self.serial_conn or not self.serial_conn.is_open:
                self.connected = False
                for port in self._candidate_serial_ports(serial):
                    try:
                        print(f"[SERIAL] Attempting to connect to Arduino on {port}...")
                        candidate = serial.Serial(port, self.baudrate, timeout=1.0)
                        if not self._verify_firmware_handshake(candidate):
                            candidate.close()
                            print(f"[SERIAL] Ignoring {port}: no robotic-arm firmware handshake received.")
                            continue

                        self.serial_conn = candidate
                        self.connected = True
                        print(f"[SERIAL] Successfully connected to robotic-arm firmware on {port}!")
                        
                        # Start reader thread
                        reader = threading.Thread(target=self._serial_reader, daemon=True)
                        reader.start()
                        break
                    except Exception:
                        continue
                
                if not self.connected:
                    time.sleep(5)  # Retry connection loop every 5 seconds
            else:
                time.sleep(2)

    def _candidate_serial_ports(self, serial_module) -> List[str]:
        if self.configured_ports:
            return self.configured_ports

        discovered_ports = []
        ignored_ports = set()
        try:
            from serial.tools import list_ports
            for port_info in list_ports.comports():
                description = str(port_info.description or "")
                discovered_ports.append(port_info.device)
                print(f"[SERIAL] Detected serial port {port_info.device}: {description}")
                if "bluetooth" in description.lower():
                    ignored_ports.add(port_info.device)
                    print(f"[SERIAL] Skipping {port_info.device}: Bluetooth serial port is not the wired Arduino controller.")
        except Exception as exc:
            print(f"[SERIAL] Could not enumerate serial ports automatically: {exc}")

        ports = []
        for port in discovered_ports + self.fallback_ports:
            if port not in ignored_ports and port not in ports:
                ports.append(port)
        return ports

    def _verify_firmware_handshake(self, serial_conn) -> bool:
        deadline = time.time() + 3.0
        while time.time() < deadline:
            try:
                line = serial_conn.readline().decode("utf-8", errors="ignore").strip()
            except Exception:
                return False

            if not line:
                continue

            if line == "SYSTEM_READY" or line.startswith("CUR:"):
                return True

            print(f"[SERIAL PROBE] Non-arm response ignored: {line}")

        return False

    def _serial_reader(self):
        while self.serial_conn and self.serial_conn.is_open and self.running:
            try:
                line = self.serial_conn.readline().decode('utf-8', errors='ignore').strip()
                if line.startswith("CUR:"):
                    # Parse joint feedback: "CUR:90.0,91.0,89.5..."
                    angles_str = line[4:].split(',')
                    if len(angles_str) == 6:
                        self.current_physical_feedback = [float(x) for x in angles_str]
                        self.current_feedback = unpack_physical_feedback(self.current_physical_feedback)
                elif line:
                    print(f"[ARDUINO MSG] {line}")
            except Exception as e:
                print(f"[SERIAL READER ERR] {e}")
                self.serial_conn.close()
                self.connected = False
                break

    def send_move(self, angles: List[int | float]):
        logical_angles = [float(a) for a in angles]
        payload = pack_logical_angles(logical_angles)
        self.last_payload = list(payload)
        self.last_command_sent = "BIN:" + ",".join(str(v) for v in self.last_payload)
        self._write_cmd(payload)
        if not self.connected:
            self.current_feedback = logical_angles
            self.current_physical_feedback = logical_to_physical_angles(logical_angles)

    def send_estop(self):
        self.last_command_sent = "CTRL:ESTOP"
        self._write_cmd(bytes([255]))

    def send_resume(self):
        self.last_command_sent = "CTRL:RESUME"
        self._write_cmd(bytes([254]))

    def _write_cmd(self, cmd: str | bytes):
        if isinstance(cmd, bytes):
            printable = "BIN:" + ",".join(str(v) for v in cmd)
        else:
            printable = cmd.strip()
            self.last_command_sent = printable

        print(f"[SERIAL OUT] Sending: {printable}")
        if self.connected and self.serial_conn and self.serial_conn.is_open:
            try:
                if isinstance(cmd, bytes):
                    self.serial_conn.write(cmd)
                else:
                    self.serial_conn.write(cmd.encode('utf-8'))
                self.serial_conn.flush()
            except Exception as e:
                print(f"[SERIAL WRITE ERR] {e}")
                self.connected = False
        else:
            # Simulated echo for local logs and UI preview
            print("[SIMULATED ARDUINO EVENT] Sent command successfully to simulated hardware.")

    def close(self):
        self.running = False
        if self.serial_conn and self.serial_conn.is_open:
            self.serial_conn.close()

arduino = ArduinoSerialController()

# Active operation mode: 'testing' or 'production'
operation_mode = "testing"

# Simulated conveyor workstation object: 'Red', 'Blue', 'Yellow', or 'None'
simulated_conveyor_item = "None"

# Thread-safe color stats counter
sorted_counts = {
    "Red": 0,
    "Blue": 0
}
sorted_counts_lock = threading.Lock()

# -------------------------------------------------------------------------
# Thread-safe OpenCV Color Detection and Fallback Streamer
# -------------------------------------------------------------------------
class CameraVisionEngine:
    def __init__(self):
        self.cap = None
        self._init_camera()
        
        # Thread-safe color detection ranges supporting Red, Orange, Yellow, Green, Blue, and Purple
        self.color_hsv_ranges = {
            "Red": [
                ((0, 100, 100), (10, 255, 255)),
                ((165, 100, 100), (180, 255, 255))
            ],
            "Orange": [
                ((10, 100, 100), (25, 255, 255))
            ],
            "Yellow": [
                ((25, 100, 100), (35, 255, 255))
            ],
            "Green": [
                ((35, 100, 100), (85, 255, 255))
            ],
            "Blue": [
                ((90, 100, 100), (135, 255, 255))
            ],
            "Purple": [
                ((135, 100, 100), (165, 255, 255))
            ]
        }
        self.color_bgr = {
            "Red": (40, 40, 255),
            "Orange": (30, 140, 255),
            "Yellow": (30, 240, 240),
            "Green": (40, 220, 40),
            "Blue": (255, 100, 40),
            "Purple": (220, 40, 220),
            "None": (120, 120, 120)
        }

        # Tracking fields
        self.last_detected_color = "None"
        self.detected_x = 0
        self.detected_y = 0
        self.is_sorting = False

    def _init_camera(self):
        try:
            # Try multiple backends on Windows to avoid MSMF grabFrame failures.
            def _try_open(index: int = 0, api_preference=None):
                try:
                    if api_preference is None:
                        cap = cv2.VideoCapture(index)
                    else:
                        cap = cv2.VideoCapture(index, api_preference)
                except Exception:
                    return None

                if cap is None:
                    return None

                if cap.isOpened():
                    # Warm up camera buffer
                    for _ in range(3):
                        try:
                            cap.read()
                        except Exception:
                            break
                    print(f"[INFO] Camera opened (api={api_preference})")
                    return cap

                try:
                    cap.release()
                except Exception:
                    pass
                return None

            # Prefer DirectShow (CAP_DSHOW) on Windows, then MSMF, then default
            backends = [getattr(cv2, 'CAP_DSHOW', None), getattr(cv2, 'CAP_MSMF', None), None]
            self.cap = None
            for b in backends:
                self.cap = _try_open(0, b)
                if self.cap:
                    break

            if not self.cap:
                print("[WARNING] Hardware camera 0 not detected or failed to open. Initializing software computer vision simulator...")
                self.cap = None
        except Exception as e:
            print(f"[WARNING] Camera initialization failed: {e}. Initiating software simulation instead.")
            self.cap = None

    def get_frame(self) -> bytes:
        frame = None
        if self.cap and self.cap.isOpened():
            ret, frame = self.cap.read()
            if not ret:
                frame = None
                
        if frame is None:
            # Generates a high-fidelity live digital-twin visual simulator
            frame = self._generate_simulated_camera_feed()

        # HSV Analysis & Bounding Box drawing
        frame = self._process_computer_vision(frame)

        # Convert back to high quality JPEG
        ret, jpeg = cv2.imencode('.jpg', frame)
        return jpeg.tobytes()

    def _generate_simulated_camera_feed(self) -> np.ndarray:
        # Generate a matte-grey assembly conveyor-belt grid
        canvas = np.zeros((480, 640, 3), dtype=np.uint8) + 32
        
        # Draw physical workbench background grid
        for i in range(0, 640, 40):
            cv2.line(canvas, (i, 0), (i, 480), (45, 45, 45), 1)
        for j in range(0, 480, 40):
            cv2.line(canvas, (0, j), (640, j), (45, 45, 45), 1)

        # Draw Robotic Base Pivot Position reference marker
        cv2.circle(canvas, (320, 440), 40, (100, 100, 100), -1)
        cv2.circle(canvas, (320, 440), 45, (160, 160, 160), 2)
        cv2.putText(canvas, "ROBOT BASE (HOME)", (250, 470), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (180, 180, 180), 1)

        # Draw Sorting Destinations (Conveyors B, A, C)
        # Drop point A (Red) on left
        cv2.rectangle(canvas, (40, 240), (160, 360), (30, 30, 150), 2)
        cv2.putText(canvas, "ZONE A (RED OUT)", (45, 270), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (50, 50, 250), 1)

        # Pickup point B (Target) in center
        cv2.rectangle(canvas, (260, 80), (380, 200), (30, 150, 30), 2)
        cv2.putText(canvas, "ZONE B (PICKUP)", (270, 110), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (50, 250, 50), 1)

        # Drop point C (Blue) on right
        cv2.rectangle(canvas, (480, 240), (600, 360), (150, 30, 30), 2)
        cv2.putText(canvas, "ZONE C (BLUE OUT)", (485, 270), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (250, 50, 50), 1)

        # Use the interactive simulated_conveyor_item global state
        selected_sim_color = simulated_conveyor_item
        
        if selected_sim_color != "None":
            # Draw colored cubic box in the center of pickup zone (X: 320, Y: 140)
            bgr = self.color_bgr.get(selected_sim_color, (120, 120, 120))
            cv2.rectangle(canvas, (300, 120), (340, 160), bgr, -1)
            cv2.rectangle(canvas, (300, 120), (340, 160), (255, 255, 255), 2)
        else:
            # conveyor is empty
            cv2.putText(canvas, "[WAITING FOR ITEM]", (268, 145), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (100, 100, 100), 1)

        # Draw current robotic state overlay
        state_text = f"AUTO SORT: {'RUNNING' if self.is_sorting else 'IDLE'}"
        color_ind = (0, 255, 255) if self.is_sorting else (150, 150, 150)
        cv2.putText(canvas, state_text, (20, 35), cv2.FONT_HERSHEY_SIMPLEX, 0.6, color_ind, 2)
        
        serial_status = f"SERIAL STATE: {'CONNECTED' if arduino.connected else 'OFFLINE (SIMULATION)'}"
        serial_color = (0, 255, 0) if arduino.connected else (0, 140, 255)
        cv2.putText(canvas, serial_status, (20, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.5, serial_color, 1)

        return canvas

    def _process_computer_vision(self, frame: np.ndarray) -> np.ndarray:
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        
        detected_color = "None"
        center_x, center_y = 0, 0
        max_contour_area = 200 # Minimum area size threshold
        best_box = None
        box_color = (120, 120, 120)

        # Scan all configured range entries
        for col_name, ranges in self.color_hsv_ranges.items():
            for r_min, r_max in ranges:
                lower = np.array(r_min, dtype=np.uint8)
                upper = np.array(r_max, dtype=np.uint8)
                mask = cv2.inRange(hsv, lower, upper)
                contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                for c in contours:
                    area = cv2.contourArea(c)
                    if area > max_contour_area:
                        max_contour_area = area
                        detected_color = col_name
                        x, y, w, h = cv2.boundingRect(c)
                        best_box = (x, y, w, h)
                        box_color = self.color_bgr[col_name]

        # Draw detected box and labels
        self.last_detected_color = detected_color
        if best_box:
            x, y, w, h = best_box
            center_x = x + w // 2
            center_y = y + h // 2
            self.detected_x = center_x
            self.detected_y = center_y

            # Draw bounding box and crosshair target
            cv2.rectangle(frame, (x, y), (x + w, y + h), box_color, 2)
            cv2.drawMarker(frame, (center_x, center_y), box_color, markerType=cv2.MARKER_CROSS, markerSize=15, thickness=2)
            
            # Label
            label = f"DETECTED: {detected_color} [Area: {int(max_contour_area)}]"
            cv2.putText(frame, label, (x, y - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.45, box_color, 2)
        else:
            self.detected_x = 0
            self.detected_y = 0

        return frame

camera_engine = CameraVisionEngine()

# -------------------------------------------------------------------------
# Automate Color Sorting Thread Loop State Management
# -------------------------------------------------------------------------
sorting_task = None
estop_active = False
current_sequence_state = "HOME"

async def execute_sort_sequence(detected_color: str = "Any"):
    global estop_active, operation_mode, current_sequence_state
    print(f"[SORT-SEQUENCE] [{operation_mode.upper()} MODE] Asynchronous sort executor initiated targeting: {detected_color}...")
    camera_engine.is_sorting = True
    current_sequence_state = "HOME"
    
    try:
        # State HOME: Camera detects Red/Blue at point B
        if estop_active:
            print("[SORT-SEQUENCE] E-STOP is active! Halted.")
            return

        # Position arm at HOVER_B to allow camera inspection
        print("[STATE] HOME: Checking for color units on pickup area B...")
        arduino.send_move(positions["HOVER_B"])
        await asyncio.sleep(1.8)

        # Scan loop parameters
        scan_retries = 35
        detected_col = "None"
        
        if operation_mode == "production":
            print(f"[SORT-SEQUENCE] [PRODUCTION] Watching camera stream for target color: {detected_color}...")
            for _ in range(scan_retries):
                if estop_active:
                    print("[SORT-SEQUENCE] E-STOP triggered during scanning.")
                    return
                await asyncio.sleep(0.15)
                detected_col = camera_engine.last_detected_color
                # In production, we only pick up Red or Blue
                if detected_col != "None" and detected_col in ["Red", "Blue"]:
                    if detected_color == "Any" or detected_col.upper() == detected_color.upper():
                        print(f"[SORT-SEQUENCE] [PRODUCTION] Visual detection confirmed object: {detected_col}")
                        break
        else:
            # TESTING MODE: Bypass physical camera check entirely
            print(f"[SORT-SEQUENCE] [TESTING] Bypassing camera scan. Resolving target virtual model.")
            await asyncio.sleep(1.0)
            if estop_active: return
            if detected_color == "Any" or detected_color.upper() == "ANY":
                import random
                # Testing mode defaults to random or simple conveyor state
                detected_col = random.choice(["Red", "Blue"])
            else:
                detected_col = detected_color
            print(f"[SORT-SEQUENCE] [TESTING] Target resolved as {detected_col} (BYPASS CV).")

        if detected_col == "None" or detected_col not in ["Red", "Blue"] or (detected_color != "Any" and detected_col.upper() != detected_color.upper()):
            print(f"[SORT-SEQUENCE] Color match timeout or incorrect item (detected: {detected_col}, targeted: {detected_color}). Arm returning HOME.")
            arduino.send_move(positions["HOME"])
            return

        # State HOVER_B: Move Base to B, arm elevated, Gripper OPEN.
        if estop_active: return
        current_sequence_state = "HOVER_B"
        print(f"[STATE] HOVER_B: Positioning base to B slot alignment, elevated arm height, open gripper.")
        hover_b_open = list(positions["HOVER_B"])
        hover_b_open[5] = positions["HOME"][5] # Gripper Open S4
        arduino.send_move(hover_b_open)
        await asyncio.sleep(1.5)

        # State PICK_B: Lower Shoulder/Elbow to object level.
        if estop_active: return
        current_sequence_state = "PICK_B"
        print(f"[STATE] PICK_B: Lowering links to object level at pickup point B, gripper stays open.")
        pick_b_open = list(positions["PICK_B"])
        pick_b_open[5] = positions["HOME"][5] # Force open claws on landing
        arduino.send_move(pick_b_open)
        await asyncio.sleep(1.5)

        # State GRASP: Close Gripper (add a 0.5s delay).
        if estop_active: return
        current_sequence_state = "GRASP"
        print(f"[STATE] GRASP: Reaching full clamp around object.")
        pick_b_closed = list(positions["PICK_B"])
        pick_b_closed[5] = positions["PICK_B"][5] # S5 closed angle
        arduino.send_move(pick_b_closed)
        await asyncio.sleep(0.5) # Exactly 0.5s delay as specified

        # State LIFT_B: Raise arm back to HOVER_B height.
        if estop_active: return
        current_sequence_state = "LIFT_B"
        print(f"[STATE] LIFT_B: Raising block safely to HOVER_B clearing height (gripper clamped).")
        hover_b_closed = list(positions["HOVER_B"])
        hover_b_closed[5] = positions["PICK_B"][5] # Gripper stays closed
        arduino.send_move(hover_b_closed)
        await asyncio.sleep(1.5)

        # Select route configurations (Red to Point A/RED, Blue to Point C/BLUE)
        col_upper = detected_col.upper()
        if col_upper == "RED":
            hover_key = "HOVER_RED"
            drop_key = "DROP_RED"
        elif col_upper == "BLUE":
            hover_key = "HOVER_BLUE"
            drop_key = "DROP_BLUE"
        else:
            hover_key = "HOVER_RED"
            drop_key = "DROP_RED"

        # State HOVER_RED / HOVER_BLUE: Rotate Base to RED/BLUE, arm remains elevated.
        if estop_active: return
        current_sequence_state = f"HOVER_{'RED' if col_upper == 'RED' else 'BLUE'}"
        print(f"[STATE] {current_sequence_state}: Rotating base to destination {detected_col} elevated hover point.")
        hover_dest_closed = list(positions[hover_key])
        hover_dest_closed[5] = positions["PICK_B"][5] # Gripper stays closed
        arduino.send_move(hover_dest_closed)
        await asyncio.sleep(1.5)

        # State DROP_RED / DROP_BLUE: Lower arm to drop-off height.
        if estop_active: return
        current_sequence_state = f"DROP_{'RED' if col_upper == 'RED' else 'BLUE'}"
        print(f"[STATE] {current_sequence_state}: Descending block down into drop bracket height.")
        drop_dest_closed = list(positions[drop_key])
        drop_dest_closed[5] = positions["PICK_B"][5] # Keep closed around item
        arduino.send_move(drop_dest_closed)
        await asyncio.sleep(1.5)

        # Thread-safe increment of sorted counts
        with sorted_counts_lock:
            if detected_col in sorted_counts:
                sorted_counts[detected_col] += 1
            else:
                sorted_counts[detected_col] = 1

        # State RELEASE: Open Gripper (add a 0.5s delay).
        if estop_active: return
        current_sequence_state = "RELEASE"
        print(f"[STATE] RELEASE: Opening claws to release sorted block inside drop area.")
        drop_dest_open = list(positions[drop_key])
        drop_dest_open[5] = positions["HOME"][5] # Open claws
        arduino.send_move(drop_dest_open)
        await asyncio.sleep(0.5) # Exactly 0.5s delay as specified

        # State LIFT_RED / LIFT_BLUE: Raise arm back to HOVER_RED/HOVER_BLUE height (Gripper open).
        if estop_active: return
        current_sequence_state = f"LIFT_{'RED' if col_upper == 'RED' else 'BLUE'}"
        print(f"[STATE] {current_sequence_state}: Raising arm back to elevated hover level with open claws.")
        hover_dest_open = list(positions[hover_key])
        hover_dest_open[5] = positions["HOME"][5] # Keep S5 open
        arduino.send_move(hover_dest_open)
        await asyncio.sleep(1.5)

        # State RETURN_HOME: Move back to HOME.
        if estop_active: return
        current_sequence_state = "RETURN_HOME"
        print("[STATE] RETURN_HOME: Back to start alignments (HOME).")
        arduino.send_move(positions["HOME"])
        await asyncio.sleep(1.8)

    except Exception as e:
        print(f"[SORT-SEQUENCE CRITICAL ERR] {e}")
    finally:
        camera_engine.is_sorting = False
        current_sequence_state = "HOME"

# -------------------------------------------------------------------------
# API Schema Models
# -------------------------------------------------------------------------
class JointAngleConfig(BaseModel):
    angles: List[float] # Array of exactly 6 joint indices

class PositionSaveConfig(BaseModel):
    name: str # e.g. "PICK_B"
    angles: List[float]

class StartSortConfig(BaseModel):
    target_color: Optional[str] = "Any"

class XYZMoveConfig(BaseModel):
    x: float
    y: float
    z: float
    pitch: Optional[float] = -90.0 # Vertical approach by default (-90 deg)
    roll: Optional[float] = 90.0   # Wrist roll defaults to centered (90 deg)
    gripper: Optional[float] = None # Optional S5 gripper angle override

# -------------------------------------------------------------------------
# FastAPI Endpoints
# -------------------------------------------------------------------------
@app.get("/api/status")
def get_status():
    return {
        "serial_connected": arduino.connected,
        "is_sorting": camera_engine.is_sorting,
        "current_state": current_sequence_state,
        "last_detected_color": camera_engine.last_detected_color,
        "last_command_sent": arduino.last_command_sent,
        "last_physical_payload": arduino.last_payload,
        "current_feedback_angles": arduino.current_feedback,
        "current_physical_feedback_angles": arduino.current_physical_feedback,
        "estop_latched": estop_active,
        "operation_mode": operation_mode
    }

@app.get("/api/config/home")
def get_home_config():
    return {
        "home": CANONICAL_HOME,
        "positions": {"HOME": positions["HOME"]},
        "joint_config": JOINT_CONFIG,
    }

@app.post("/api/set_mode")
def set_mode(mode: str):
    global operation_mode
    m = mode.strip().lower()
    if m not in ["testing", "production"]:
        raise HTTPException(status_code=422, detail="Invalid mode value. Choices are 'testing' or 'production'")
    operation_mode = m
    print(f"[MODE CHANGED] FastAPI environment set mode to: {operation_mode.upper()}")
    return {"status": "SUCCESS", "current_mode": operation_mode}

@app.post("/api/spawn_item")
def spawn_item(color: str):
    global simulated_conveyor_item
    c = color.strip().capitalize()
    if c not in ["Red", "Blue", "Yellow", "Orange", "Green", "Purple", "None"]:
         raise HTTPException(status_code=422, detail="Invalid color selection")
    simulated_conveyor_item = c
    # Feed simulation CV classifications
    camera_engine.last_detected_color = c
    print(f"[CV-SIMULATION] Manual override spawned: {c}")
    return {"status": "SUCCESS", "simulated_conveyor_item": c}

@app.post("/api/move")
def move_robot(config: JointAngleConfig):
    global estop_active
    if estop_active:
        raise HTTPException(status_code=400, detail="Emergency Stop is active. Reset interface before ordering joints.")
    
    if len(config.angles) != 6:
        raise HTTPException(status_code=422, detail="Incorrect payload payload bounds. Robotic arm has exactly 6 servos.")

    try:
        arduino.send_move(config.angles)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err))

    return {
        "status": "SUCCESS",
        "logical_angles": config.angles,
        "physical_payload": arduino.last_payload,
    }

@app.post("/api/move_to_xyz")
def move_to_xyz(config: XYZMoveConfig):
    global estop_active
    if estop_active:
        raise HTTPException(status_code=400, detail="Emergency Stop is active. Reset interface before executing coordinate commands.")
    
    try:
        # Use custom kinematics engine to convert 3D Cartesian coordinates to joint angles
        solved_angles = kinematics_engine.calculate_ik(
            target_x=config.x,
            target_y=config.y,
            target_z=config.z,
            target_pitch=config.pitch
        )
        
        # Determine gripper angle (S5) to append for the full six-axis command.
        gripper_val = config.gripper
        if gripper_val is None:
            # S5 starts at index 5 of feedback loop
            gripper_val = arduino.current_feedback[5]
            
        # Six-axis order: base, shoulder, elbow, wrist pitch, wrist roll, gripper.
        full_angles = list(solved_angles)
        if config.roll is not None:
            full_angles[4] = config.roll
        full_angles.append(gripper_val)
            
        # Ensure values are rounded cleanly for serial transport
        full_angles = [round(float(a), 1) for a in full_angles]
        
        # Send positions to Arduino controller
        arduino.send_move(full_angles)
        
        return {
            "status": "SUCCESS",
            "coordinates": {"x": config.x, "y": config.y, "z": config.z},
            "solved_angles": solved_angles,
            "transmitted_angles": full_angles
        }
    except ValueError as val_err:
        raise HTTPException(status_code=400, detail=str(val_err))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Kinematics engine internal error: {str(e)}")

@app.get("/api/get_counts")
def get_counts():
    with sorted_counts_lock:
        return sorted_counts

@app.post("/api/reset_counts")
def reset_counts():
    with sorted_counts_lock:
        for col in sorted_counts:
            sorted_counts[col] = 0
    return {"status": "SUCCESS", "counts": sorted_counts}

@app.post("/api/start_sort")
async def start_sort(config: Optional[StartSortConfig] = None):
    global estop_active, sorting_task
    if estop_active:
        raise HTTPException(status_code=400, detail="Emergency Stop latched. Cannot initiate sort operations.")
    if camera_engine.is_sorting:
        raise HTTPException(status_code=409, detail="A sorting loop is already active. Standby.")

    # Reset any estop state
    estop_active = False
    
    # Target color selection
    target_color = config.target_color if (config and config.target_color) else "Any"
    
    # Trigger non-blocking async task in the event loop
    sorting_task = asyncio.create_task(execute_sort_sequence(target_color))
    
    return {"status": "SORTING_SEQUENCE_INITIATED", "details": f"Conveyor loop initiated for target color {target_color}."}

@app.post("/api/estop")
def force_estop():
    global estop_active
    estop_active = True
    arduino.send_estop()
    print("[EMERGENCY STOP] HALT command broadcasted to system. De-energizing motors immediately.")
    return {"status": "ESTOP_TRIGGERED", "details": "A immediate disable broadcasted. All movement schedules halted."}

@app.post("/api/resume")
def resume_estop():
    global estop_active
    estop_active = False
    arduino.send_resume()
    print("[EMERGENCY RESET] Re-enabling arm operations.")
    return {"status": "ESTOP_RELEASED", "details": "Motors online, awaiting movement targets."}

@app.get("/api/positions")
def get_positions():
    return positions

@app.post("/api/save_position")
def save_position(config: PositionSaveConfig):
    if len(config.angles) != 6:
        raise HTTPException(status_code=422, detail="Invalid coordinates. Expected exactly 6 logical angles for S0-S5.")

    try:
        pack_logical_angles(config.angles)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err))
    
    name = config.name.strip().upper()
    if name not in positions:
        # Allow custom calibration slot creations too!
        positions[name] = config.angles
    else:
        positions[name] = config.angles
        
    save_calibrations_to_file()
    return {"status": "CALIBRATION_SAVED", "name": name, "assigned_angles": config.angles}

# Yields continuous MJPEG frames for live web streaming
def generate_mjpeg():
    while True:
        frame_bytes = camera_engine.get_frame()
        # Build multipart response boundaries
        yield (b'--frame\r\n'
               b'Content-Type: image/jpeg\r\n'
               b'Content-Length: ' + str(len(frame_bytes)).encode() + b'\r\n\r\n' +
               frame_bytes + b'\r\n')
        # Rate limit Stream to ~25fps to conserve resources
        time.sleep(0.04)

@app.get("/video_feed")
def get_video_feed():
    from fastapi.responses import StreamingResponse
    return StreamingResponse(
        generate_mjpeg(),
        media_type="multipart/x-mixed-replace; boundary=frame"
    )

def _react_index_path() -> str:
    return os.path.join(REACT_DIST_DIR, "index.html")

if os.path.isdir(os.path.join(REACT_DIST_DIR, "assets")):
    app.mount("/assets", StaticFiles(directory=os.path.join(REACT_DIST_DIR, "assets")), name="react-assets")

@app.get("/", include_in_schema=False)
def serve_react_index():
    index_path = _react_index_path()
    if not os.path.exists(index_path):
        raise HTTPException(
            status_code=503,
            detail="React production build not found. Run `npm run build` and ensure output exists at frontend/dist/.",
        )
    return FileResponse(index_path)

@app.get("/{full_path:path}", include_in_schema=False)
def serve_react_spa(full_path: str):
    index_path = _react_index_path()
    requested_path = os.path.normpath(os.path.join(REACT_DIST_DIR, full_path))

    if not requested_path.startswith(REACT_DIST_DIR):
        raise HTTPException(status_code=404, detail="Asset not found")

    if os.path.isfile(requested_path):
        return FileResponse(requested_path)

    if os.path.exists(index_path):
        return FileResponse(index_path)

    raise HTTPException(
        status_code=503,
        detail="React production build not found. Run `npm run build` and ensure output exists at frontend/dist/.",
    )

if __name__ == "__main__":
    import uvicorn
    # Bind to port 8000 for standard local FastAPI app servers
    uvicorn.run(app, host="0.0.0.0", port=8000)
