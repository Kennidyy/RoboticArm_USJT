# ESP32 integration

## Wiring contract

| Function | Hardware | GPIO |
| --- | --- | --- |
| Base servo PWM | SG90 | 13 |
| First articulation PWM | SG90 | 12 |
| Infrared analog | TCRT5000/LM393 AO | 34 |
| Infrared digital | TCRT5000/LM393 DO | 35 |

Power servos from a regulated external 5 V supply. Join its ground to ESP32 ground. Do not power both SG90 servos from the ESP32 regulator. This software does not verify supply voltage or current.

## Build and connect

1. Install PlatformIO.
2. Copy `firmware/include/secrets.example.h` to `firmware/include/secrets.h` and set Wi-Fi credentials.
3. Review physical clearance and set conservative ranges in `firmware/src/main.cpp`.
4. Build and upload:

   ```bash
   cd firmware
   pio run
   pio run --target upload
   pio device monitor
   ```

5. Confirm the ESP32 IP on the serial monitor and set `ESP32_WS_ENDPOINT=ws://<device-ip>:81`.
6. Run the hardware acceptance checklist below, then start the backend with `DEVICE_MODE=ESP32`.

## WSL2 and the CH9102 USB serial adapter

Windows may show the board as `USB-Enhanced-SERIAL CH9102 (COM5)` while no `/dev/ttyUSB*` device exists inside WSL. In that case, identify the board's `BUSID` from an elevated Windows PowerShell and share it once:

```powershell
usbipd list
usbipd bind --busid <BUSID>
```

Keep the WSL distribution running, then attach it from a normal Windows PowerShell:

```powershell
usbipd attach --wsl --busid <BUSID>
```

Back in WSL, verify `lsusb`, `dmesg | tail` and `/dev/ttyUSB0` or `/dev/ttyACM0`. Attachment is not persistent across unplug/reboot. While attached to WSL, the COM port is unavailable to Windows applications. Detach with `usbipd detach --busid <BUSID>` when finished.

The reference firmware runs a WebSocket server on port 81. It executes sensor filtering and the automatic cycle independently, even when no backend or browser is connected.

## Device message envelope

Device messages use JSON and `schemaVersion: "1.0"`. Telemetry and event sequence values are monotonic for one boot. Example:

```json
{
  "type": "TELEMETRY",
  "schemaVersion": "1.0",
  "sequence": 42,
  "data": {
    "deviceId": "robot-arm-esp32-001",
    "robotState": "IDLE",
    "operatingMode": "AUTOMATIC",
    "uptimeMs": 15320,
    "heapFreeBytes": 201744,
    "wifiRssiDbm": -57,
    "sensor": { "analogRaw": 2850, "digitalDetected": false, "filteredDetected": false },
    "servos": { "base": { "commandedAngle": 0 }, "arm": { "commandedAngle": 20 } }
  }
}
```

Commands carry a UUID, request time and explicit operator confirmation. The firmware still validates the values independently:

```json
{
  "type": "MOVE_SERVO",
  "commandId": "ef85a9a8-1cad-4f21-9300-7881256b0873",
  "requestedAt": "2026-10-17T17:00:00.000Z",
  "confirmDangerousMotion": true,
  "servo": "base",
  "targetAngle": 45,
  "durationMs": 500,
  "easing": "smootherstep"
}
```

## Acceptance checklist

- Test with servo horns disconnected first.
- Verify GPIOs, common ground and regulated external supply with power off.
- Establish safe limits using small, supervised increments; never search for stops automatically.
- Confirm the digital sensor polarity and characterize analog noise.
- Verify only one cycle occurs while an object remains present.
- Disconnect Wi-Fi during every state and confirm autonomous behavior.
- Verify no command is replayed after reconnection or reboot.
- Add a physical power-cut emergency stop before operating near people or valuable equipment.
