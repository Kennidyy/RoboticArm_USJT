import { resolve } from "node:path";
import { buildApp } from "./app.js";
import { Esp32WebSocketAdapter } from "./infrastructure/esp32.js";
import { SimulatedDeviceAdapter } from "./infrastructure/simulator.js";
import { SqliteTelemetryRepository } from "./infrastructure/sqlite-repository.js";

export async function startControlCenter(panel?: Parameters<typeof buildApp>[2]) {
  const port = Number(process.env.PORT ?? 8080);
  const repository = new SqliteTelemetryRepository(resolve(process.env.DATA_PATH ?? "data/robotic-control-center.sqlite"));
  const mode = process.env.DEVICE_MODE;
  const device = mode === "ESP32"
    ? new Esp32WebSocketAdapter(process.env.ESP32_WS_ENDPOINT ?? "ws://192.168.4.1:81", repository.getCalibration())
    : mode === "SIMULATION" && process.env.ENABLE_SIMULATION === "1"
      ? new SimulatedDeviceAdapter(repository.getCalibration())
      : undefined;
  const app = await buildApp(device, repository, panel);

  try { await device?.connect(); } catch (error) { app.log.error({ err: error }, "device connection failed; server remains available without fallback"); }
  const host = "127.0.0.1";
  try {
    return await app.listen({ host, port });
  } catch (error) {
    if (!panel || process.env.PORT || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    return app.listen({ host, port: 0 });
  }
}
