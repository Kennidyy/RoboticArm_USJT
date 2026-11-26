import { z } from "zod";
import { WebSocket } from "ws";
import { robotStates, type CalibrationProfile, type CommandResult, type DeviceCommand, type ServoTelemetry, type SystemEvent, type Telemetry } from "@robotic/contracts";
import type { DeviceAdapter } from "../domain.js";

type Listener<T> = (value: T) => void;
const FirmwareTelemetrySchema = z.object({
  type: z.literal("TELEMETRY"), sequence: z.number().int().nonnegative(),
  data: z.object({
    deviceId: z.string(), firmwareVersion: z.string(), robotState: z.enum(robotStates), operatingMode: z.enum(["AUTOMATIC", "MANUAL"]),
    uptimeMs: z.number().nonnegative(), heapFreeBytes: z.number().int().nonnegative().nullable(), wifiRssiDbm: z.number().int().min(-120).max(0).nullable(),
    sensor: z.object({ analogRaw: z.number().int().min(0).max(4095), digitalDetected: z.boolean(), filteredDetected: z.boolean() }),
    servos: z.object({
      base: z.object({ gpio:z.number().int(), targetAngle:z.number(), commandedAngle:z.number(), calibratedMin:z.number(), calibratedMax:z.number(), pulseMinUs:z.number().int(), pulseMaxUs:z.number().int(), movementDurationMs:z.number().int().nonnegative(), moving:z.boolean() }),
      arm: z.object({ gpio:z.number().int(), targetAngle:z.number(), commandedAngle:z.number(), calibratedMin:z.number(), calibratedMax:z.number(), pulseMinUs:z.number().int(), pulseMaxUs:z.number().int(), movementDurationMs:z.number().int().nonnegative(), moving:z.boolean() }),
    }),
    cycle: z.object({ activeStep: z.number().int(), totalCount: z.number().int().nonnegative(), lastDurationMs: z.number().int().nonnegative() }),
  }),
});
const FirmwareEventSchema = z.object({ type: z.literal("EVENT"), sequence: z.number().int().nonnegative(), data: z.object({ severity: z.enum(["INFO", "WARNING", "FAULT"]), category: z.enum(["DEVICE", "SENSOR", "MOTION", "CONNECTION", "SYSTEM"]), code: z.string(), message: z.string() }) });
const FirmwareResultSchema = z.object({ type: z.literal("COMMAND_RESULT"), data: z.object({ commandId: z.string().uuid(), status: z.enum(["ACCEPTED", "EXECUTING", "COMPLETED", "FAILED", "REJECTED"]), reason: z.string().optional() }) });

/** Real Wi-Fi adapter. It normalizes firmware uptime-based messages into server timestamps and never falls back to simulation. */
export class Esp32WebSocketAdapter implements DeviceAdapter {
  readonly environment = "ESP32" as const;
  #socket: WebSocket | null = null; #intentionalClose = false; #reconnectAttempt = 0; #reconnectTimer?: NodeJS.Timeout; #staleTimer?: NodeJS.Timeout;
  #telemetryListeners = new Set<Listener<Telemetry>>(); #eventListeners = new Set<Listener<SystemEvent>>(); #resultListeners = new Set<Listener<CommandResult>>();
  #calibration: CalibrationProfile; #last: Telemetry; #eventSequence = 0; #pending = new Map<string, NodeJS.Timeout>();

  constructor(private readonly endpoint: string, calibration: CalibrationProfile) {
    this.#calibration = calibration;
    this.#last = this.#offlineSnapshot();
  }
  async connect(): Promise<void> {
    if (this.#socket?.readyState === 1) return;
    this.#intentionalClose = false;
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(this.endpoint); this.#socket = socket;
      const timeout = setTimeout(() => { socket.close(); reject(new Error(`ESP32 connection timeout: ${this.endpoint}`)); }, 5000);
      socket.once("open", () => { clearTimeout(timeout); this.#reconnectAttempt = 0; this.#last = { ...this.#last, timestamp:new Date().toISOString(), deviceConnection:"ONLINE" }; this.#emitTelemetry(this.#last); this.#emitEvent("INFO", "CONNECTION", "DEVICE_CONNECTED", "ESP32 WebSocket connected"); resolve(); });
      socket.on("message", (raw) => this.#handleMessage(raw.toString()));
      socket.on("close", () => { clearTimeout(timeout); this.#handleClose(); });
      socket.once("error", (error) => { clearTimeout(timeout); reject(error); });
    });
  }
  async disconnect(): Promise<void> {
    this.#intentionalClose = true; clearTimeout(this.#reconnectTimer); clearTimeout(this.#staleTimer); this.#socket?.close(); this.#socket = null; this.#markOffline();
  }
  snapshot(): Telemetry { return this.#last; }
  async execute(command: DeviceCommand): Promise<CommandResult> {
    if (this.#socket?.readyState !== 1 || this.#last.deviceConnection !== "ONLINE") return this.#emitResult(command.commandId, "REJECTED", "ESP32 device is disconnected");
    if (this.#last.robotState === "RUNNING" && command.type !== "CLEAR_FAULT") return this.#emitResult(command.commandId, "REJECTED", "Automatic cycle is running");
    if (command.type === "MOVE_SERVO") { const limits = this.#calibration[command.servo]; if (command.targetAngle < limits.minAngle || command.targetAngle > limits.maxAngle) return this.#emitResult(command.commandId, "REJECTED", "Target outside backend calibrated limits"); }
    this.#socket.send(JSON.stringify(command));
    const timer = setTimeout(() => { this.#pending.delete(command.commandId); this.#emitResult(command.commandId, "FAILED", "Firmware acknowledgement timeout"); }, 10_000); this.#pending.set(command.commandId, timer);
    return this.#emitResult(command.commandId, "REQUESTED");
  }
  async updateCalibration(profile: CalibrationProfile): Promise<void> {
    if (this.#last.robotState === "RUNNING") throw new Error("Cannot calibrate while the device is running");
    throw new Error(`Firmware ${this.#last.firmwareVersion} does not support transactional remote calibration; backend profile was not applied`);
  }
  onTelemetry(listener: Listener<Telemetry>): () => void { this.#telemetryListeners.add(listener); return () => this.#telemetryListeners.delete(listener); }
  onEvent(listener: Listener<SystemEvent>): () => void { this.#eventListeners.add(listener); return () => this.#eventListeners.delete(listener); }
  onCommandResult(listener: Listener<CommandResult>): () => void { this.#resultListeners.add(listener); return () => this.#resultListeners.delete(listener); }

  #handleMessage(raw: string): void {
    let value: unknown; try { value = JSON.parse(raw); } catch { this.#emitEvent("WARNING", "CONNECTION", "INVALID_DEVICE_JSON", "ESP32 sent invalid JSON"); return; }
    const telemetry = FirmwareTelemetrySchema.safeParse(value);
    if (telemetry.success) { this.#normalizeTelemetry(telemetry.data); this.#armStaleTimeout(); return; }
    const event = FirmwareEventSchema.safeParse(value);
    if (event.success) { this.#emitEvent(event.data.data.severity, event.data.data.category, event.data.data.code, event.data.data.message, event.data.sequence); return; }
    const result = FirmwareResultSchema.safeParse(value);
    if (result.success) { const data = result.data.data; if (["COMPLETED", "FAILED", "REJECTED"].includes(data.status)) { clearTimeout(this.#pending.get(data.commandId)); this.#pending.delete(data.commandId); } this.#emitResult(data.commandId, data.status, data.reason); return; }
    this.#emitEvent("WARNING", "CONNECTION", "INVALID_DEVICE_MESSAGE", "ESP32 message failed schema validation");
  }
  #normalizeTelemetry(message: z.infer<typeof FirmwareTelemetrySchema>): void {
    const data = message.data; const activeStep = data.cycle.activeStep > 0 ? data.cycle.activeStep : null;
    const servo = (id: "base" | "arm"): ServoTelemetry => { const value = data.servos[id]; return { gpio:value.gpio, targetAngle:value.targetAngle, commandedAngle:value.commandedAngle, calibratedMin:value.calibratedMin, calibratedMax:value.calibratedMax, pulseMinUs:value.pulseMinUs, pulseMaxUs:value.pulseMaxUs, movementDurationMs:value.movementDurationMs, movementState:value.moving ? "MOVING" : "IDLE", controlMode:data.operatingMode }; };
    this.#last = { timestamp:new Date().toISOString(), sequence:message.sequence, environment:"ESP32", deviceConnection:"ONLINE", deviceId:data.deviceId, firmwareVersion:data.firmwareVersion, robotState:data.robotState, operatingMode:data.operatingMode, uptimeMs:data.uptimeMs, heapFreeBytes:data.heapFreeBytes, wifiRssiDbm:data.wifiRssiDbm, sensor:data.sensor, servos:{ base:servo("base"), arm:servo("arm") }, cycle:{ progress:data.robotState === "RUNNING" && activeStep ? activeStep / 12 : 0, activeStep, totalCount:data.cycle.totalCount, lastDurationMs:data.cycle.lastDurationMs || null }, activeFault:data.robotState === "FAULT" ? { code:"FIRMWARE_FAULT", message:"Firmware reported FAULT; inspect accompanying events", occurredAt:new Date().toISOString() } : null };
    this.#emitTelemetry(this.#last);
  }
  #offlineSnapshot(): Telemetry { const servo = (id: "base" | "arm", angle: number): ServoTelemetry => { const limits = this.#calibration[id]; return { gpio:id === "base" ? 13 : 12, targetAngle:angle, commandedAngle:angle, calibratedMin:limits.minAngle, calibratedMax:limits.maxAngle, pulseMinUs:limits.minPulseUs, pulseMaxUs:limits.maxPulseUs, movementDurationMs:0, movementState:"IDLE", controlMode:"AUTOMATIC" }; }; return { timestamp:new Date().toISOString(), sequence:0, environment:"ESP32", deviceConnection:"OFFLINE", deviceId:"unavailable", firmwareVersion:"unavailable", robotState:"BOOTING", operatingMode:"AUTOMATIC", uptimeMs:0, heapFreeBytes:null, wifiRssiDbm:null, sensor:{ analogRaw:null, digitalDetected:null, filteredDetected:null }, servos:{ base:servo("base",this.#calibration.base.safeAngle), arm:servo("arm",this.#calibration.arm.safeAngle) }, cycle:{ progress:0, activeStep:null, totalCount:0, lastDurationMs:null }, activeFault:null }; }
  #handleClose(): void { this.#socket = null; this.#markOffline(); for (const [id,timer] of this.#pending) { clearTimeout(timer); this.#emitResult(id,"FAILED","Device disconnected before completion"); } this.#pending.clear(); if (!this.#intentionalClose) { const delay = Math.min(10_000, 1000 * 2 ** this.#reconnectAttempt++); this.#reconnectTimer = setTimeout(() => void this.connect().catch(() => undefined), delay); } }
  #markOffline(): void { if (this.#last.deviceConnection === "OFFLINE") return; this.#last = { ...this.#last, timestamp:new Date().toISOString(), deviceConnection:"OFFLINE" }; this.#emitTelemetry(this.#last); this.#emitEvent("WARNING","CONNECTION","DEVICE_DISCONNECTED","ESP32 telemetry connection lost"); }
  #armStaleTimeout(): void { clearTimeout(this.#staleTimer); this.#staleTimer = setTimeout(() => { this.#emitEvent("WARNING","CONNECTION","DEVICE_TELEMETRY_TIMEOUT","ESP32 telemetry timed out"); this.#socket?.close(); }, 3000); }
  #emitTelemetry(value: Telemetry): void { for (const listener of this.#telemetryListeners) listener(value); }
  #emitEvent(severity:SystemEvent["severity"],category:SystemEvent["category"],code:string,message:string,sequence?:number): void { const event:SystemEvent={ id:crypto.randomUUID(), sequence:sequence ?? ++this.#eventSequence, timestamp:new Date().toISOString(), severity, category, code, message }; for (const listener of this.#eventListeners) listener(event); }
  #emitResult(commandId:string,status:CommandResult["status"],reason?:string): CommandResult { const result:CommandResult={ commandId,status,timestamp:new Date().toISOString(),...(reason?{reason}:{}) }; for (const listener of this.#resultListeners) listener(result); return result; }
}
