# Architecture

## Shape

The platform is a modular monolith with one Node HTTP process, one React application and a shared schema package. The transport uses the platform HTTP server plus the small `ws` library; this removes framework/plugin complexity while keeping the same validated route and adapter boundaries.

```text
React presentation
  │ HTTP queries + persistent WebSocket
  ▼
Node HTTP transport ── application orchestration
  │                         │
  │                         ├── SQLite telemetry/configuration repository
  │                         └── event and command publication
  ▼
DeviceAdapter contract
  ├── SimulatedDeviceAdapter (operational)
  └── Esp32WebSocketAdapter (fail-closed integration seam)
          │ WebSocket, schema 1.0
          ▼
      ESP32 firmware state machine (authoritative execution state)
```

## Boundaries

- **Domain:** device states, commands, calibration and adapter/repository ports in `apps/server/src/domain.ts`.
- **Application:** transport-independent wiring and command orchestration in `apps/server/src/app.ts`.
- **Infrastructure:** simulator, SQLite and ESP32 adapters in `apps/server/src/infrastructure`.
- **Transport:** Node HTTP and WebSocket schemas validated against `@robotic/contracts`, with structured JSON logs.
- **Presentation:** React components consume typed snapshots; GPIO, calibration and hardware capabilities come from telemetry rather than being invented in components.

The shared contracts distinguish the real environment (`ESP32`) from `SIMULATION`, and expose `commandedAngle` rather than a misleading current/measured angle.

## Primary device protocol

WebSocket is the primary ESP32 transport. It supports one persistent, ordered channel for telemetry, command acknowledgements, state transitions and heartbeats with lower ceremony than repeated HTTP polling. HTTP can be added later behind `DeviceAdapter` without changing frontend components.

Every backend-to-frontend message has:

- `schemaVersion` (`1.0`)
- a monotonic transport `sequence`
- `sentAt` timestamp
- a discriminated `type`
- schema-validated `data` where applicable

ESP32 messages use firmware uptime because an embedded wall clock cannot be assumed. The backend adapter is responsible for adding receipt timestamps and normalizing them into server contracts.

## Command lifecycle

`REQUESTED → ACCEPTED → EXECUTING → COMPLETED` is the successful path. `REJECTED` means validation/interlock failure before execution; `FAILED` means an accepted command could not finish. Delivery or acceptance does not prove mechanical completion. With the present hardware, `COMPLETED` only means the firmware finished issuing the PWM trajectory.

The backend validates all external commands. The firmware independently enforces mode, state, calibrated limits, duration and rate limits. Manual commands are blocked while the automatic cycle is active. Conflicting commands cannot execute concurrently.

## Automatic cycle and sensor gate

The non-blocking state machine is:

```text
BOOTING → IDLE → RUNNING → WAITING_FOR_SENSOR_CLEAR → IDLE
                     └──────────────→ FAULT
```

A threshold crossing is sensitivity; `detectionConfirmMs` and `clearConfirmMs` are temporal filtering. Detection starts a cycle only from `IDLE` in automatic mode. No detection can retrigger during `RUNNING`. After completion, the sensor must remain clear for the configured confirmation time.

The requested 12-step order and 500/200/500 ms timing are preserved. The historical automatic arm-down command is passed to `ESP32Servo` as 190° exactly as supplied; the library may clamp it internally. Telemetry therefore labels it as a commanded value, never measured mechanical position. Interactive manual commands retain the 20–180° validation boundary.

## Persistence and retention

SQLite stores sampled telemetry, events, retention settings and immutable calibration profile versions. WAL mode makes local reads coexist with streaming writes. The persisted sampling interval is configurable from 20–5000 ms; telemetry retention is configurable from 1–8760 hours and pruned hourly. Query responses are capped at 10,000 rows.

## Network failure behavior

- The firmware continues its autonomous state machine without the browser or backend.
- The UI marks telemetry stale after four seconds and then offline when the socket closes.
- New motion commands are blocked unless the UI has a current validated snapshot.
- Reconnection uses exponential backoff capped at ten seconds and requires a new snapshot before controls become usable.
- Selecting real hardware never activates the simulator as a fallback.
- Reconnection does not replay or resume a motion command automatically.
