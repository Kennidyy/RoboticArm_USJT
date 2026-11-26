import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { CalibrationProfileSchema, DeviceCommandSchema, SCHEMA_VERSION, SimulationActionSchema, SystemConfigurationSchema, type CommandResult, type ServerMessage, type SystemEvent, type Telemetry } from "@robotic/contracts";
import type { DeviceAdapter, TelemetryRepository } from "./domain.js";
import { SimulatedDeviceAdapter } from "./infrastructure/simulator.js";

const deviceUnavailable = { code: "DEVICE_DISABLED", message: "Configure um ESP32 para operar o braço." };
const allowedOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const webRoot = fileURLToPath(new URL("../../web/dist", import.meta.url));
const jsonLog = (level: "info" | "error", message: string, details: Record<string, unknown> = {}) => process.stdout.write(`${JSON.stringify({ level, time: new Date().toISOString(), message, ...details })}\n`);

export interface ServerApp {
  listen(options: { host: string; port: number } | { path: string }): Promise<number | undefined>;
  close(): Promise<void>;
  log: { error(details: Record<string, unknown>, message: string): void };
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { const buffer = Buffer.from(chunk); size += buffer.length; if (size > 64_000) throw new Error("Request body exceeds 64 KB"); chunks.push(buffer); }
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

type PanelHandler = (request: IncomingMessage, response: ServerResponse) => Promise<boolean>;

export async function buildApp(device: DeviceAdapter | undefined, repository: TelemetryRepository, panel?: PanelHandler): Promise<ServerApp> {
  const clients = new Set<WebSocket>(); let transportSequence = 0; let lastStoredAt = 0; let heartbeat: NodeJS.Timeout; let retentionTimer: NodeJS.Timeout;
  const envelope = (type: ServerMessage["type"], data?: Telemetry | SystemEvent | CommandResult): ServerMessage => ({ type, schemaVersion: SCHEMA_VERSION, sequence: ++transportSequence, sentAt: new Date().toISOString(), ...(data ? { data } : {}) } as ServerMessage);
  const broadcast = (type: ServerMessage["type"], data?: Telemetry | SystemEvent | CommandResult) => { const payload = JSON.stringify(envelope(type, data)); for (const client of clients) if (client.readyState === 1) client.send(payload); };

  device?.onTelemetry((telemetry) => { if (Date.now() - lastStoredAt >= repository.getCalibration().sampleIntervalMs) { repository.saveTelemetry(telemetry); lastStoredAt = Date.now(); } broadcast("TELEMETRY", telemetry); });
  device?.onEvent((event) => { repository.saveEvent(event); broadcast("EVENT", event); });
  device?.onCommandResult((result) => broadcast("COMMAND_RESULT", result));

  const server: Server = createServer(async (request, response) => {
    const startedAt = Date.now(); const origin = request.headers.origin;
    if (origin && allowedOrigin.test(origin)) { response.setHeader("access-control-allow-origin", origin); response.setHeader("vary", "origin"); }
    response.setHeader("access-control-allow-methods", "GET,POST,PUT,OPTIONS"); response.setHeader("access-control-allow-headers", "content-type");
    if (request.method === "OPTIONS") { response.writeHead(origin && !allowedOrigin.test(origin) ? 403 : 204); response.end(); return; }
    const url = new URL(request.url ?? "/", "http://localhost");
    try {
      if (panel && await panel(request, response)) return;
      if (request.method === "GET" && url.pathname === "/health") return sendJson(response, 200, { status: "ok", environment: device?.environment ?? "DISABLED", schemaVersion: SCHEMA_VERSION });
      if (request.method === "GET" && url.pathname === "/api/snapshot") return device ? sendJson(response, 200, device.snapshot()) : sendJson(response, 503, deviceUnavailable);
      if (request.method === "GET" && url.pathname === "/api/events") return sendJson(response, 200, repository.queryEvents(Number(url.searchParams.get("limit") ?? 100)));
      if (request.method === "GET" && url.pathname === "/api/telemetry") {
        const data = repository.queryTelemetry(url.searchParams.get("from") ?? undefined, url.searchParams.get("to") ?? undefined, Number(url.searchParams.get("limit") ?? 2000));
        if (url.searchParams.get("format") === "csv") {
          const header = "timestamp,sequence,robotState,analogRaw,digitalDetected,filteredDetected,baseCommandedDeg,armCommandedDeg,cycleCount,wifiRssiDbm\n";
          const rows = data.map((item) => [item.timestamp, item.sequence, item.robotState, item.sensor.analogRaw ?? "", item.sensor.digitalDetected ?? "", item.sensor.filteredDetected ?? "", item.servos.base.commandedAngle.toFixed(2), item.servos.arm.commandedAngle.toFixed(2), item.cycle.totalCount, item.wifiRssiDbm ?? ""].join(",")).join("\n");
          response.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=robotic-telemetry.csv" }); response.end(header + rows); return;
        }
        return sendJson(response, 200, data);
      }
      if (request.method === "POST" && url.pathname === "/api/commands") {
        if (!device) return sendJson(response, 503, deviceUnavailable);
        const parsed = DeviceCommandSchema.safeParse(await readJson(request)); if (!parsed.success) return sendJson(response, 400, { code: "INVALID_COMMAND", message: "Command validation failed", issues: parsed.error.issues });
        const result = await device.execute(parsed.data); return sendJson(response, result.status === "REJECTED" ? 409 : 202, result);
      }
      if (request.method === "GET" && url.pathname === "/api/calibrations") return sendJson(response, 200, { active: repository.getCalibration(), profiles: repository.listCalibrations() });
      if (request.method === "PUT" && url.pathname === "/api/calibrations") {
        if (!device) return sendJson(response, 503, deviceUnavailable);
        const parsed = CalibrationProfileSchema.safeParse(await readJson(request)); if (!parsed.success) return sendJson(response, 400, { code: "INVALID_CALIBRATION", message: "Calibration validation failed", issues: parsed.error.issues });
        await device.updateCalibration(parsed.data); repository.saveCalibration(parsed.data); return sendJson(response, 200, parsed.data);
      }
      if (request.method === "GET" && url.pathname === "/api/configuration") return sendJson(response, 200, { retentionHours: repository.getRetentionHours() });
      if (request.method === "PUT" && url.pathname === "/api/configuration") { const parsed = SystemConfigurationSchema.safeParse(await readJson(request)); if (!parsed.success) return sendJson(response, 400, { code:"INVALID_CONFIGURATION", issues:parsed.error.issues }); repository.saveRetentionHours(parsed.data.retentionHours); return sendJson(response, 200, parsed.data); }
      if (request.method === "GET" && url.pathname === "/api/configuration/export") { response.setHeader("content-disposition", "attachment; filename=robotic-control-center-config.json"); return sendJson(response, 200, { schemaVersion:SCHEMA_VERSION, calibration:repository.getCalibration(), retentionHours:repository.getRetentionHours() }); }
      if (request.method === "POST" && url.pathname === "/api/simulation") {
        if (!(device instanceof SimulatedDeviceAdapter)) return sendJson(response, 404, { code: "NOT_SIMULATION", message: "A simulação está desativada." });
        const parsed = SimulationActionSchema.safeParse(await readJson(request)); if (!parsed.success) return sendJson(response, 400, { code: "INVALID_SIMULATION_ACTION", issues: parsed.error.issues });
        if (parsed.data.type === "SET_OBJECT") device.setObject(parsed.data.detected);
        if (parsed.data.type === "SET_ANALOG") device.setAnalog(parsed.data.value);
        if (parsed.data.type === "INJECT_FAULT") device.injectFault(parsed.data.code);
        if (parsed.data.type === "DISCONNECT") { const duration = parsed.data.durationMs; await device.disconnect(); setTimeout(() => void device.connect(), duration); }
        return sendJson(response, 202, { accepted: true });
      }
      if (request.method === "GET" && url.pathname === "/operacao/assets/operations.js") {
        const bundle = readFileSync(resolve(webRoot, "operations.js"));
        response.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" });
        response.end(bundle);
        return;
      }
      sendJson(response, 404, { code: "NOT_FOUND", message: "Route not found" });
    } catch (error) {
      jsonLog("error", "request failed", { method: request.method, path: url.pathname, error: error instanceof Error ? error.message : String(error) });
      if (!response.headersSent) sendJson(response, 500, { code: "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Internal error" });
    } finally { jsonLog("info", "request completed", { method: request.method, path: url.pathname, durationMs: Date.now() - startedAt }); }
  });

  const ws = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") { socket.destroy(); return; }
    ws.handleUpgrade(request, socket, head, (client) => ws.emit("connection", client, request));
  });
  ws.on("connection", (client) => {
    if (!device) return client.close(1008, "Device disabled");
    clients.add(client); client.send(JSON.stringify(envelope("SNAPSHOT", device.snapshot())));
    client.on("message", async (raw) => { try { await device.execute(DeviceCommandSchema.parse(JSON.parse(raw.toString()))); } catch (error) { broadcast("COMMAND_RESULT", { commandId: crypto.randomUUID(), status: "REJECTED", timestamp: new Date().toISOString(), reason: error instanceof Error ? error.message : "Invalid command" }); } });
    client.on("close", () => clients.delete(client));
  });
  heartbeat = setInterval(() => broadcast("HEARTBEAT"), 5000);
  const prune = () => repository.pruneTelemetry(new Date(Date.now() - repository.getRetentionHours() * 3_600_000).toISOString()); prune(); retentionTimer = setInterval(prune, 3_600_000);

  return {
    listen: (options) => new Promise((resolve, reject) => { server.once("error", reject); const ready = () => { server.off("error", reject); const address = server.address(); const port = typeof address === "object" ? address?.port : undefined; jsonLog("info", "server listening", { ...options, ...(port === undefined ? {} : { port }), environment: device?.environment ?? "DISABLED" }); resolve(port); }; if ("path" in options) server.listen(options.path, ready); else server.listen(options.port, options.host, ready); }),
    close: () => new Promise((resolve, reject) => { clearInterval(heartbeat); clearInterval(retentionTimer); for (const client of clients) client.close(); ws.close(); void device?.disconnect(); if (!server.listening) { resolve(); return; } server.close((error) => error ? reject(error) : resolve()); }),
    log: { error: (details, message) => jsonLog("error", message, details) },
  };
}
