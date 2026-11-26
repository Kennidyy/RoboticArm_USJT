import { SCHEMA_VERSION, type CalibrationProfile, type CommandResult, type DeviceCommand, type ServoId, type SystemEvent, type Telemetry } from "@robotic/contracts";
import type { DeviceAdapter } from "../domain.js";

type Listener<T> = (value: T) => void;
type Motion = { servo: ServoId; from: number; to: number; startedAt: number; durationMs: number; commandId?: string; easing: "smootherstep" | "linear" };
type CycleStep = { kind: "move"; servo: ServoId; target: number; durationMs: number } | { kind: "pause"; durationMs: number };

const cycle: CycleStep[] = [
  { kind: "move", servo: "base", target: 180, durationMs: 500 }, { kind: "pause", durationMs: 200 },
  { kind: "move", servo: "arm", target: 180, durationMs: 500 }, { kind: "pause", durationMs: 200 },
  { kind: "move", servo: "arm", target: 20, durationMs: 500 }, { kind: "pause", durationMs: 200 },
  { kind: "move", servo: "base", target: 0, durationMs: 500 }, { kind: "pause", durationMs: 200 },
  { kind: "move", servo: "arm", target: 180, durationMs: 500 }, { kind: "pause", durationMs: 200 },
  { kind: "move", servo: "arm", target: 20, durationMs: 500 }, { kind: "pause", durationMs: 500 },
];

export class SimulatedDeviceAdapter implements DeviceAdapter {
  readonly environment = "SIMULATION" as const;
  #telemetryListeners = new Set<Listener<Telemetry>>(); #eventListeners = new Set<Listener<SystemEvent>>(); #resultListeners = new Set<Listener<CommandResult>>();
  #timer?: NodeJS.Timeout; #startedAt = Date.now(); #sequence = 0; #eventSequence = 0; #connected = false;
  #state: Telemetry["robotState"] = "BOOTING"; #mode: Telemetry["operatingMode"] = "AUTOMATIC";
  #analog = 3000; #object = false; #filtered = false; #candidateSince: number | null = null; #clearSince: number | null = null;
  #base = 0; #arm = 20; #motion: Motion | null = null; #step = -1; #stepStarted = 0; #cycleStarted = 0; #count = 0; #lastDuration: number | null = null;
  #fault: Telemetry["activeFault"] = null; #calibration: CalibrationProfile; #lastMotionCommandAt = 0; #queuedHome: { durationMs: number; commandId: string } | null = null;

  constructor(calibration: CalibrationProfile) { this.#calibration = calibration; }
  async connect(): Promise<void> {
    if (this.#connected) return; this.#connected = true; this.#startedAt = Date.now(); this.#state = "BOOTING";
    this.#emitEvent("INFO", "DEVICE", "DEVICE_CONNECTED", "Simulated device connected");
    setTimeout(() => { if (this.#connected && this.#state === "BOOTING") { this.#state = "IDLE"; this.#emitEvent("INFO", "DEVICE", "STATE_CHANGED", "Device is idle"); } }, 350);
    this.#timer = setInterval(() => this.#tick(), 20);
  }
  async disconnect(): Promise<void> { this.#connected = false; if (this.#timer) clearInterval(this.#timer); this.#emitEvent("WARNING", "CONNECTION", "DEVICE_DISCONNECTED", "Simulated device disconnected"); this.#sequence++; const value = this.snapshot(); for (const listener of this.#telemetryListeners) listener(value); }
  snapshot(): Telemetry {
    const c = this.#calibration;
    return {
      timestamp: new Date().toISOString(), sequence: this.#sequence, environment: "SIMULATION", deviceConnection: this.#connected ? "ONLINE" : "OFFLINE", deviceId: "rcc-sim-001", firmwareVersion: `sim-${SCHEMA_VERSION}`,
      robotState: this.#state, operatingMode: this.#mode, uptimeMs: Date.now() - this.#startedAt, heapFreeBytes: null, wifiRssiDbm: null,
      sensor: { analogRaw: Math.round(this.#analog), digitalDetected: this.#object, filteredDetected: this.#filtered },
      servos: {
        base: { gpio: 13, targetAngle: this.#motion?.servo === "base" ? this.#motion.to : this.#base, commandedAngle: this.#base, calibratedMin: c.base.minAngle, calibratedMax: c.base.maxAngle, pulseMinUs: c.base.minPulseUs, pulseMaxUs: c.base.maxPulseUs, movementDurationMs: this.#motion?.servo === "base" ? this.#motion.durationMs : 0, movementState: this.#motion?.servo === "base" ? "MOVING" : "IDLE", controlMode: this.#mode },
        arm: { gpio: 12, targetAngle: this.#motion?.servo === "arm" ? this.#motion.to : this.#arm, commandedAngle: this.#arm, calibratedMin: c.arm.minAngle, calibratedMax: c.arm.maxAngle, pulseMinUs: c.arm.minPulseUs, pulseMaxUs: c.arm.maxPulseUs, movementDurationMs: this.#motion?.servo === "arm" ? this.#motion.durationMs : 0, movementState: this.#motion?.servo === "arm" ? "MOVING" : "IDLE", controlMode: this.#mode },
      },
      cycle: { progress: this.#state === "RUNNING" ? Math.max(0, (this.#step + this.#stepProgress()) / cycle.length) : 0, activeStep: this.#state === "RUNNING" ? this.#step + 1 : null, totalCount: this.#count, lastDurationMs: this.#lastDuration }, activeFault: this.#fault,
    };
  }
  async execute(command: DeviceCommand): Promise<CommandResult> {
    const reject = (reason: string): CommandResult => this.#emitResult(command.commandId, "REJECTED", reason);
    if (!this.#connected) return reject("Device is disconnected");
    if (this.#state === "FAULT" && command.type !== "CLEAR_FAULT") return reject("Clear the active fault before issuing commands");
    if (command.type === "CLEAR_FAULT") { this.#fault = null; this.#state = "IDLE"; this.#emitEvent("INFO", "DEVICE", "FAULT_CLEARED", "Fault cleared by operator"); return this.#emitResult(command.commandId, "COMPLETED"); }
    if (this.#state === "RUNNING" || this.#motion) return reject("A motion sequence is already running");
    if (command.type === "SET_MODE") { this.#mode = command.mode; this.#emitEvent("INFO", "DEVICE", "MODE_CHANGED", `Mode changed to ${command.mode}`); return this.#emitResult(command.commandId, "COMPLETED"); }
    if (this.#mode !== "MANUAL") return reject("Manual motion requires MANUAL mode");
    if (Date.now() - this.#lastMotionCommandAt < 250) return reject("Motion command rate limit exceeded");
    this.#lastMotionCommandAt = Date.now();
    const accepted = this.#emitResult(command.commandId, "ACCEPTED");
    if (command.type === "MOVE_SERVO") {
      const limits = this.#calibration[command.servo];
      if (command.targetAngle < limits.minAngle || command.targetAngle > limits.maxAngle) return reject(`Target outside calibrated ${limits.minAngle}–${limits.maxAngle}° range`);
      this.#startMotion(command.servo, command.targetAngle, command.durationMs, command.commandId, command.easing); return accepted;
    }
    this.#queuedHome = { durationMs: command.durationMs, commandId: command.commandId };
    this.#startMotion("base", this.#calibration.base.safeAngle, command.durationMs, undefined, "smootherstep");
    this.#emitResult(command.commandId, "EXECUTING");
    return accepted;
  }
  async updateCalibration(profile: CalibrationProfile): Promise<void> { if (this.#state === "RUNNING" || this.#motion) throw new Error("Cannot calibrate during motion"); this.#calibration = profile; this.#emitEvent("INFO", "SYSTEM", "CALIBRATION_APPLIED", `Calibration profile ${profile.name} applied`); }
  onTelemetry(listener: Listener<Telemetry>): () => void { this.#telemetryListeners.add(listener); return () => this.#telemetryListeners.delete(listener); }
  onEvent(listener: Listener<SystemEvent>): () => void { this.#eventListeners.add(listener); return () => this.#eventListeners.delete(listener); }
  onCommandResult(listener: Listener<CommandResult>): () => void { this.#resultListeners.add(listener); return () => this.#resultListeners.delete(listener); }
  setObject(detected: boolean): void { this.#object = detected; this.#analog = detected ? 900 : 3000; this.#candidateSince = null; this.#clearSince = null; }
  setAnalog(value: number): void { this.#analog = value; this.#object = this.#calibration.detectionAboveThreshold ? value >= this.#calibration.detectionThreshold : value <= this.#calibration.detectionThreshold; }
  injectFault(code: string): void { this.#fault = { code, message: `Injected simulation fault: ${code}`, occurredAt: new Date().toISOString() }; this.#state = "FAULT"; this.#motion = null; this.#emitEvent("FAULT", "DEVICE", code, this.#fault.message); }

  #tick(): void {
    if (!this.#connected) return; const now = Date.now(); this.#updateSensor(now); this.#updateMotion(now); this.#updateCycle(now);
    this.#sequence++; const value = this.snapshot(); for (const listener of this.#telemetryListeners) listener(value);
  }
  #updateSensor(now: number): void {
    const detected = this.#object;
    if (detected && !this.#filtered) { this.#candidateSince ??= now; if (now - this.#candidateSince >= this.#calibration.detectionConfirmMs) { this.#filtered = true; this.#emitEvent("INFO", "SENSOR", "OBJECT_DETECTED", "Infrared detection confirmed"); if (this.#state === "IDLE" && this.#mode === "AUTOMATIC") this.#startCycle(now); } }
    if (!detected) { this.#candidateSince = null; if (this.#filtered) { this.#clearSince ??= now; if (now - this.#clearSince >= this.#calibration.clearConfirmMs) { this.#filtered = false; this.#clearSince = null; this.#emitEvent("INFO", "SENSOR", "SENSOR_CLEAR", "Infrared sensor clear confirmed"); if (this.#state === "WAITING_FOR_SENSOR_CLEAR") this.#state = "IDLE"; } } }
  }
  #startCycle(now: number): void { this.#state = "RUNNING"; this.#step = 0; this.#stepStarted = now; this.#cycleStarted = now; this.#emitEvent("INFO", "MOTION", "CYCLE_STARTED", "Automatic cycle started"); this.#beginStep(now); }
  #beginStep(now: number): void { const step = cycle[this.#step]; if (!step) return; this.#stepStarted = now; if (step.kind === "move") this.#startMotion(step.servo, this.#clampCycleTarget(step.servo, step.target), step.durationMs, undefined, "smootherstep"); }
  #updateCycle(now: number): void {
    if (this.#state !== "RUNNING") return; const step = cycle[this.#step]; if (!step) return;
    const done = step.kind === "move" ? !this.#motion : now - this.#stepStarted >= step.durationMs;
    if (!done) return; this.#step++; if (this.#step >= cycle.length) { this.#lastDuration = now - this.#cycleStarted; this.#count++; this.#state = "WAITING_FOR_SENSOR_CLEAR"; this.#emitEvent("INFO", "MOTION", "CYCLE_COMPLETED", `Automatic cycle ${this.#count} completed`); return; } this.#beginStep(now);
  }
  #startMotion(servo: ServoId, to: number, durationMs: number, commandId: string | undefined, easing: "smootherstep" | "linear"): void { this.#motion = { servo, from: servo === "base" ? this.#base : this.#arm, to, startedAt: Date.now(), durationMs, ...(commandId ? { commandId } : {}), easing }; if (commandId) this.#emitResult(commandId, "EXECUTING"); }
  #updateMotion(now: number): void {
    const motion = this.#motion; if (!motion) return; const raw = Math.min(1, (now - motion.startedAt) / motion.durationMs); const t = motion.easing === "linear" ? raw : raw * raw * raw * (raw * (raw * 6 - 15) + 10); const value = motion.from + (motion.to - motion.from) * t;
    if (motion.servo === "base") this.#base = value; else this.#arm = value;
    if (raw >= 1) {
      this.#motion = null;
      if (motion.commandId) this.#emitResult(motion.commandId, "COMPLETED");
      else if (this.#queuedHome && this.#state !== "RUNNING") { const queued = this.#queuedHome; this.#queuedHome = null; this.#startMotion("arm", this.#calibration.arm.safeAngle, queued.durationMs, queued.commandId, "smootherstep"); }
    }
  }
  #stepProgress(): number { const step = cycle[this.#step]; if (!step) return 0; return Math.min(1, (Date.now() - this.#stepStarted) / step.durationMs); }
  #clampCycleTarget(servo: ServoId, target: number): number { const limits = this.#calibration[servo]; return Math.min(limits.maxAngle, Math.max(limits.minAngle, target)); }
  #emitEvent(severity: SystemEvent["severity"], category: SystemEvent["category"], code: string, message: string): void { const event: SystemEvent = { id: crypto.randomUUID(), sequence: ++this.#eventSequence, timestamp: new Date().toISOString(), severity, category, code, message }; for (const listener of this.#eventListeners) listener(event); }
  #emitResult(commandId: string, status: CommandResult["status"], reason?: string): CommandResult { const result: CommandResult = { commandId, status, timestamp: new Date().toISOString(), ...(reason ? { reason } : {}) }; for (const listener of this.#resultListeners) listener(result); return result; }
}
