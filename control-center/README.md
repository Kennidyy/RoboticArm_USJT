# Robotic Control Center

Operational monitoring, diagnostics, control and observability for an ESP32-driven, two-servo robotic arm. The simulation adapter is available for opt-in testing.

## Run locally

Start the [A3 panel](../README.md) from the repository root. The WebSocket device and SQLite services provide the **Operação**, **Calibração**, **Telemetria** and **Diagnóstico** views inside the A3 interface.

The default mode is **DISABLED**. Set `DEVICE_MODE=ESP32` to connect to physical hardware. To run the virtual walkthrough below, set both `ENABLE_SIMULATION=1` and `DEVICE_MODE=SIMULATION`.

### Quality checks

```bash
npm run build
npm test
```

### Operator walkthrough

1. Confirm the `MODO SIMULAÇÃO` banner and green transport status.
2. Open **Diagnóstico** and trigger **Objeto detectado**.
3. Return to **Visão geral** to watch the 12-step automatic cycle and sensor telemetry.
4. The robot enters `WAITING_FOR_SENSOR_CLEAR`; trigger **Sensor livre** before another cycle can start.
5. In **Controle manual**, switch to manual mode and confirm a bounded servo command.
6. In **Calibração**, adjust the temporal filter separately from the ADC threshold and save a versioned profile.
7. In **Telemetria**, choose a historical range or export CSV/JSON.

## Repository map

```text
apps/web/             React/Vite operator interface
apps/server/          Node HTTP modular monolith and WebSocket gateway
packages/contracts/   Shared Zod schemas and TypeScript contracts
firmware/             PlatformIO ESP32 integration example
docs/                 Architecture, connection and operating guidance
```

## Safety boundary

This project has no physical emergency-stop circuit and therefore does not display a software control as an emergency stop. A network command is not a substitute for cutting actuator power. Servo angles shown in the UI are commanded/calculated positions, not measured mechanical positions. See [known limitations](docs/KNOWN-LIMITATIONS.md) before connecting hardware.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEVICE_MODE` | `DISABLED` | `ESP32` connects the hardware. `SIMULATION` requires explicit opt-in. |
| `ENABLE_SIMULATION` | `0` | Enables the pose simulator and permits the virtual device when set to `1`. |
| `ESP32_WS_ENDPOINT` | `ws://192.168.1.50:81` | Real device WebSocket endpoint |
| `DATA_PATH` | `data/robotic-control-center.sqlite` | Local SQLite database |
| `PORT` | `8080` | Backend HTTP/WebSocket port |

`Esp32WebSocketAdapter` implements connection/reconnection, schema normalization, acknowledgement timeouts and explicit offline snapshots without simulation fallback. Bench acceptance is still required before using `DEVICE_MODE=ESP32` with energized servos.
