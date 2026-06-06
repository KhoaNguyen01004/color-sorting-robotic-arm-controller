# Changelog

## 2026-06-06

- Added backend joint calibration matrix with channel mapping, inversion, neutral offsets, logical limits, and pulse envelopes.
- Changed `/api/move` to accept logical UI angles and emit calibrated 12-byte physical servo payloads.
- Added `/api/config/home` so the frontend can load canonical home angles from the backend.
- Replaced legacy `static/` serving with React production SPA serving from `frontend/dist/`.
- Updated Arduino firmware to consume binary 12-byte move packets and use explicit per-channel microsecond pulse bounds.
- Updated React home initialization to fetch backend home config and removed hardcoded `[90, 80, 100, 90, 90, 20]`.
- Decoupled wrist roll from the side-profile arm pitch model so S4 only affects gripper roll/visibility.
- Fixed manual control reversal behavior by removing stale target reads, coalescing queued move commands to the latest target, flushing reversed directions immediately, and making visual interpolation read the latest target frame.
- Corrected manual control button and keyboard direction mapping so visual LEFT/RIGHT and UP/DOWN actions are symmetric and return to the original target after equal opposite clicks.
- Replaced arrow-key manual controls with character-only bindings to avoid page scrolling: `J/L`, `I/K`, `W/S`, `A/D`, `Q/E`, and `Z/X`.
- Isolated the top-down monitor to base azimuth only so pitch controls no longer appear to combine with base left/right movement in the UI.
- Corrected runtime control to the actual six-axis arm order: `S0 base`, `S1 shoulder`, `S2 elbow`, `S3 wrist pitch`, `S4 wrist roll`, `S5 gripper`.
- Restored wrist-pitch controls, changed backend/firmware packets to exactly 6 joints using uint16 angle words, and added a keyboard lock so only one manual movement key is active at a time.
- Updated firmware and UI interpolation to advance only one servo at a time, even when a full target pose is commanded.
- Added serial firmware handshake validation so random Windows COM ports are not marked as robotic-arm connections unless they emit `SYSTEM_READY` or `CUR:` feedback.
- Added dynamic serial-port enumeration so Windows Arduino ports outside `COM3`-`COM6` are detected and logged before fallback scanning.
- Replaced PCA9685 firmware with Arduino Uno Sensor Shield V5 direct-servo firmware on pins `D3`, `D5`, `D6`, `D9`, `D10`, and `D11`.
- Skipped auto-detected Bluetooth COM ports during backend serial scanning to avoid treating Windows Bluetooth links as wired Arduino candidates.
- Added conservative gripper safety calibration so S5 is clamped to `25..70` degrees instead of driving to full-open `0` degrees.
- Added a `Reset Arm` UI action that stops active UI sorting state, returns the robot to canonical HOME, opens the gripper to the safe calibrated angle, and flushes the command immediately.
- Added `HUONG_DAN_KET_NOI_VA_VAN_HANH.md` with step-by-step Vietnamese instructions for wiring, firmware upload, backend/frontend startup, operation, reset, and troubleshooting.
