import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { ServerMessageSchema, defaultCalibration, type ServerMessage } from "@robotic/contracts";
import { buildApp, type ServerApp } from "./app.js";
import { SimulatedDeviceAdapter } from "./infrastructure/simulator.js";
import { SqliteTelemetryRepository } from "./infrastructure/sqlite-repository.js";

const runningApps: ServerApp[] = [];
afterEach(async () => { await Promise.all(runningApps.splice(0).map((app) => app.close())); });

function httpJson(port: number, path: string, method = "GET", body?: unknown): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method, headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {} }, (response) => {
      const chunks: Buffer[] = []; response.on("data", (chunk) => chunks.push(Buffer.from(chunk))); response.on("end", () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    req.on("error", reject); if (payload) req.write(payload); req.end();
  });
}

describe("HTTP and WebSocket integration", () => {
  it("streams a validated snapshot and starts a simulated cycle through real transports", async () => {
    const repository = new SqliteTelemetryRepository(":memory:");
    const device = new SimulatedDeviceAdapter({ ...defaultCalibration, detectionConfirmMs: 0 });
    const app = await buildApp(device, repository);
    runningApps.push(app);
    await device.connect();
    const port = (await app.listen({ host: "127.0.0.1", port: 0 }))!;
    expect((await httpJson(port, "/health")).body).toMatchObject({ status: "ok", environment: "SIMULATION" });
    const messages: ServerMessage[] = [];
    const websocket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    try {
      websocket.on("message", (raw) => { const parsed = ServerMessageSchema.safeParse(JSON.parse(raw.toString())); if (parsed.success) messages.push(parsed.data); });
      await new Promise<void>((resolve, reject) => { websocket.once("open", resolve); websocket.once("error", reject); });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(messages.some((message) => message.type === "SNAPSHOT")).toBe(true);
      expect((await httpJson(port, "/api/simulation", "POST", { type: "SET_OBJECT", detected: true })).status).toBe(202);
      await new Promise((resolve) => setTimeout(resolve, 160));
      const snapshot = await httpJson(port, "/api/snapshot");
      expect(snapshot.body).toMatchObject({ robotState: "RUNNING", environment: "SIMULATION" });
      expect(messages.some((message) => message.type === "EVENT" && message.data.code === "CYCLE_STARTED")).toBe(true);
      expect(repository.queryTelemetry(undefined, undefined, 10).length).toBeGreaterThan(0);
    } finally {
      websocket.close();
    }
  });
});
