# Color Sorting Robotic Arm Controller

A 6-axis robotic arm controller for an Arduino Uno R3 + Sensor Shield V5 servo arm. The project includes:

- A FastAPI backend that owns the canonical joint model, hardware/simulation mode, serial packet protocol, CV state, and sort state machine.
- A React/Vite frontend for manual control, local simulation, live state display, and starting the sort process.
- Arduino firmware for direct servo control through Sensor Shield V5 pins.

The current system is designed so the frontend and backend use the same joint order, limits, HOME pose, and movement payload.

## Current Joint Order

All commands use this exact order:

```text
[S0, S1, S2, S3, S4, S5]
```

| Joint | Function | Logical range | Arduino pin |
| --- | --- | --- | --- |
| S0 | Base yaw | 0..360 deg | D3 |
| S1 | Shoulder pitch | 0..180 deg | D5 |
| S2 | Elbow pitch | 0..270 deg | D6 |
| S3 | Wrist pitch | 0..150 deg | D9 |
| S4 | Wrist roll | 0..180 deg | D10 |
| S5 | Gripper | 25..70 deg | D11 |

Canonical HOME:

```text
[90, 45, 45, 75, 90, 25]
```

## Sorting Algorithm

The backend runs the sorting state machine. The frontend starts it through `/api/start_sort` and then follows backend `last_logical_angles`.

Starting position:

```text
S0 = 90
S1 = 45
S2 = 45
S3 = 75
S4 = 90
S5 = 25
```

Grab phase:

```text
S2 -> 135
S1 -> 60
S3 -> 100
S5 -> 70
```

Lift phase:

```text
S1 -> 30
```

Move phase:

```text
RED  -> S0 = 45
BLUE -> S0 = 135
```

Drop off phase:

```text
S1 -> 60
S5 -> 25
Return HOME
```

## Vision State

The backend owns these shared CV variables:

```text
cv_target_detected
cv_target_color
cv_target_angle_offset
cv_grip_secured
```

In local simulation, the frontend updates these through `/api/cv/simulate` when you click `Red Block` or `Blue Block`.

In hardware mode, the backend starts a simple camera worker. It can be replaced later with a stronger CV model without changing the movement API.

## Hardware Wiring

Use an Arduino Uno R3 with an Arduino Sensor Shield V5.

| Joint | Servo | Sensor Shield pin |
| --- | --- | --- |
| S0 | Base yaw | D3 |
| S1 | Shoulder pitch | D5 |
| S2 | Elbow pitch | D6 |
| S3 | Wrist pitch | D9 |
| S4 | Wrist roll | D10 |
| S5 | Gripper | D11 |

Servo wiring:

| Servo wire | Connect to |
| --- | --- |
| Brown/Black | GND |
| Red | Servo VCC |
| Orange/Yellow/White | Signal |

Important power note:

- Do not power six servos from Arduino USB.
- Use an external 5V-6V servo supply with enough current.
- Connect external supply GND and Arduino GND together.

## Arduino Firmware

Firmware path:

```text
arduino_firmware/arduino_firmware.ino
```

Upload settings:

- Board: `Arduino Uno`
- Baud: `115200`
- Expected firmware handshake:

```text
SYSTEM_READY
```

Close Arduino Serial Monitor before starting the Python backend, otherwise the backend cannot open the COM port.

## Backend Setup

Create or activate the Python virtual environment:

```powershell
cd color-sorting-robotic-arm-controller
.\venv\Scripts\activate
pip install -r requirements.txt
```

Run local simulation mode:

```powershell
$env:ROBOT_SIMULATION="1"
python main.py
```

Run hardware mode:

```powershell
$env:ROBOT_SIMULATION="0"
python main.py
```

The backend runs at:

```text
http://localhost:8000
```

If port 8000 is already in use:

```powershell
netstat -ano | Select-String ':8000'
Stop-Process -Id <PID> -Force
```

## Frontend Setup

Install Node dependencies:

```powershell
npm install
```

Start the Vite dev server:

```powershell
npm run dev
```

Open:

```text
http://localhost:3000/
```

Build production assets:

```powershell
npm run build
```

The backend serves production assets from:

```text
frontend/dist/
```

## Manual Controls

Keyboard controls are character-only to avoid browser scroll problems.

| Key | Joint | Action |
| --- | --- | --- |
| J / L | S0 | Base left/right |
| I / K | S1 | Shoulder up/down |
| W / S | S2 | Elbow up/down |
| A / D | S3 | Wrist pitch up/down |
| Q / E | S4 | Wrist roll left/right |
| Z / X | S5 | Gripper open/close |

Manual control behavior:

- One key press sends one movement.
- Keyboard auto-repeat is ignored.
- Slider movement is debounced before sending to the backend.
- Recent manual targets are not overwritten by status polling.

## API Summary

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/config` | Joint config, HOME, and named poses |
| GET | `/api/config/home` | Canonical HOME pose |
| GET | `/api/status` | Backend, serial, CV, sort, and last command state |
| POST | `/api/move` | Move to six logical joint angles |
| POST | `/api/reset` | Clear CV/sort state and return HOME |
| POST | `/api/estop` | Emergency stop |
| POST | `/api/resume` | Release emergency stop |
| POST | `/api/simulation` | Toggle local simulation mode |
| GET | `/api/cv` | Current CV shared state |
| POST | `/api/cv/simulate` | Set simulated CV target/grip state |
| POST | `/api/start_sort` | Start backend sorting state machine |

## Recommended Test Flow

1. Upload Arduino firmware.
2. Run backend in simulation mode.
3. Run frontend.
4. Click `Reset Home`.
5. Test each manual joint.
6. Click `Red Block`, then `Start Sort`.
7. Repeat with `Blue Block`.
8. If simulation is correct, switch backend to hardware mode.
9. Use external servo power.
10. Test one servo at a time before connecting the full arm.

## Safety

- Keep one hand near servo power during first hardware tests.
- Start in simulation mode before using hardware.
- Use `E-Stop` if a joint binds, buzzes, or moves unexpectedly.
- Do not widen servo limits until the mechanical range is verified.
- The gripper range is intentionally limited to `25..70` to reduce binding risk.
