# Known limitations and roadmap

## Current, explicit limitations

- There is no servo position feedback. All angles and the digital twin represent commands/calculated trajectories, not physical joint position.
- There are no voltage, current, temperature, overload or obstruction sensors. The platform does not infer those conditions.
- No physical status LEDs are present.
- A software emergency-stop control is intentionally absent because the supplied firmware and hardware have no independently verified stop mechanism or physical emergency-stop circuit.
- The historical `ARM_DOWN=190` automatic-cycle command is sent to `ESP32Servo` exactly as supplied. The library may clamp it, so `190°` is a requested command and not evidence of a physical 190° position. Manual commands remain limited to the configured 20–180° safety range.
- `PAUSED` is part of the forward-compatible contract but is not exposed because pause/resume is not implemented safely.
- The simulator models commanded motion and protocol behavior; it does not model torque, inertia, collision, power integrity or sensor optics.
- SQLite retention is enforced hourly and configurable from 1–8760 hours. Very high-rate, multi-year deployments still need external storage sizing and backup policy.
- The real `Esp32WebSocketAdapter` is implemented and fails closed, but has not been bench-tested against the physical ESP32; authentication and secure network policy remain deployment work.
- The firmware example implements the core automatic cycle and bounded manual servo command. Remote calibration persistence, return-to-start composition, OTA update and secure transport remain future integration work.

## Hardware roadmap

1. Add a physical, normally closed emergency-stop circuit that removes actuator power independently of software.
2. Add current and voltage sensing on the servo rail, with isolated and calibrated acquisition.
3. Add real joint feedback (encoder/potentiometer) before presenting measured position or following-error diagnostics.
4. Characterize each mechanism's safe angular range under load and create a signed calibration profile.
5. Add end-effector/object feedback if cycle success must mean more than command completion.
6. Add enclosure, strain relief, fusing and grounding appropriate to the operating environment.

## Software roadmap

1. Add hardware-in-the-loop protocol conformance tests for the real adapter and firmware.
2. Add authentication and TLS or a trusted isolated control network before leaving a bench LAN.
3. Add database backup, storage-capacity alerts and audit-user identity.
4. Import a GLB model and configure joint pivots/calibration offsets.
5. Add firmware configuration transactions with rollback and flash persistence.
6. Introduce hardware-in-the-loop tests for disconnects, brownout/restart and rejected commands.
