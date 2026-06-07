# Changelog

## 2026-06-08

- Updated backend sorting to the requested phase algorithm: grab `S2 -> 135`, `S1 -> 60`, `S3 -> 100`, `S5 -> 70`; lift `S1 -> 30`; move `S0 -> 45/135` for red/blue; drop `S1 -> 60`, `S5 -> 25`; return HOME.
- Updated frontend fallback pose names and visual carried-block state mapping to match the new backend sort state names.
- Corrected startup/reset behavior so the UI starts with no object, does not show a carried block unless the backend is actively sorting, and `/api/reset` clears CV/sort flags as well as returning HOME.
- Smoothed manual control by ignoring keyboard auto-repeat, debouncing slider backend writes, and preventing status polling from overwriting recent local manual targets.
- Rewrote `README.md` and `HUONG_DAN_KET_NOI_VA_VAN_HANH.md` for GitHub upload with current wiring, setup, simulation/hardware workflow, API summary, HOME pose, controls, CV state, and sorting algorithm.
- Aligned Arduino firmware boot pose with the canonical HOME `[90, 45, 45, 75, 90, 25]`.
- Expanded `.gitignore` so local Python environments, Python caches, and generated frontend build output stay out of GitHub.

### Additional fixes (2026-06-08)

- Fixed LaTeX/KaTeX rendering issues in the project thesis file and documentation: corrected malformed math, matrices and symbols so equations render cleanly.
- Replaced a malformed servo bullet list with a clear servo-to-pin table and added an estimated link-lengths table (S0→S1, S1→S2, S2→S3, S3→S4, S4→S5 open/closed) in `SUON_Y_TIEU_LUAN_ROBOTICS_fixed.md`.
- Added `SUON_Y_TIEU_LUAN_ROBOTICS_fixed.md` containing the cleaned thesis content (math fixes, D-H matrix, forward kinematics, and hardware detail updates).

## 2026-06-07

- Rebuilt the control stack from scratch around a single canonical joint model shared by backend and frontend.
- Replaced the old overlapping React state machines with one deterministic movement pipeline: UI target vector -> `/api/move` -> backend validation/calibration -> 12-byte Arduino packet.
- Replaced the chaotic auto-sort simulator with an explicit sequence: pickup hover, pickup low open, clamp, lift, red/blue hover, drop low, release, retreat, home.
- Simplified backend serial handling with one simulation/hardware mode switch, firmware handshake validation, clear `[MOVE]` logs, `/api/config`, `/api/status`, `/api/reset`, `/api/start_sort`, and React production SPA serving.
- Kept the Arduino firmware protocol aligned with the rebuilt backend: six uint16 little-endian physical servo angles on pins `D3`, `D5`, `D6`, `D9`, `D10`, and `D11`.
- Replaced deprecated FastAPI startup `on_event` usage with a lifespan handler.
- Kept S3 wrist pitch at the straight neutral angle in all automatic sort poses and made pickup/drop height come from S1/S2 instead of curling the wrist.
- Replaced the frontend side-view telescoping approximation with fixed-length articulated links for S1/S2/S3, added a visible S4 roll indicator, and changed auto-sort poses to keep S2/S3 straight instead of curling inward.
- Fixed the side-view gripper rendering so S5 fingers and the carried block follow the S3 wrist-pitch direction instead of always hanging downward.
- Added backend shared CV state (`cv_target_detected`, `cv_target_color`, `cv_target_angle_offset`, `cv_grip_secured`), a base-camera worker/simulation endpoint, and replaced sorting with the specified `STATE_0_HOME` through `STATE_8_CLEAR_AND_RESET` state machine.
- Updated the frontend Start Sort flow to seed simulated CV targets, call the backend state machine, follow backend `last_logical_angles`, and display live CV/state-machine status.
- Updated canonical HOME/start pose to `[90, 45, 45, 75, 90, 25]` per the physical arm's correct starting position.
- Slowed frontend simulation interpolation and backend state-machine delays to better match physical servo speed, changed scan sweep to the new HOME-centered `45..135` base range, and aligned named pickup/drop poses with the current sorting state machine.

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
- Added backend/UI local simulation mode with `/api/simulation`, `/api/status` polling, live hardware target status, and a `CONTROL TARGET` switch for testing mappings before sending commands to Arduino.
- Added explicit backend `[API MOVE]` logging, simulation camera skip, startup boot logging, and frontend move-failure logs so local testing shows whether commands actually reach FastAPI.
- Reduced local-test log noise by disabling Uvicorn access logs and preventing duplicate frontend `/api/move` posts when a joint is already at its limit or the target pose has not changed.
- Changed canonical HOME/start pose to `[90, 60, 120, 75, 90, 25]` so the arm points straight ahead and starts lifted above the ground.
- Added detailed keyboard-control logs showing the pressed key, target joint, direction, before/after angle, and full output vector.
- Sent frontend move metadata to the backend so `[API MOVE]` logs include source, pressed key/button, joint, action, and before/after angle.
- Fixed auto-sort simulation so the object only attaches to the gripper after clamp, releases at drop, and pickup/drop presets align with the visual stations: B=`90`, Red=`45`, Blue=`135`.
- Routed every frontend auto-sort movement phase through the backend move API with explicit sort metadata, added terminal `[SORT EVENT]` logging, and added a final HOME fallback when a sort exits before normal homing.
- Corrected auto-sort pickup/drop pose geometry so `PICK_B` and `DROP_*` actually move the visual gripper downward toward the drawn block/tray instead of upward, and scaled the top-down reach to match the pickup/chute station radius.
- Deepened the visual pickup/drop poses, added pickup/drop contact pauses, and added persistent dropped-block markers so objects transfer only after clamp/release instead of disappearing from the pickup or gripper.
