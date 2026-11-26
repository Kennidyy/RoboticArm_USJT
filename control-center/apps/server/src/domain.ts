import type { CalibrationProfile, CommandResult, DeviceCommand, SystemEvent, Telemetry } from "@robotic/contracts";

export interface DeviceAdapter {
  readonly environment: "SIMULATION" | "ESP32";
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  snapshot(): Telemetry;
  execute(command: DeviceCommand): Promise<CommandResult>;
  updateCalibration(profile: CalibrationProfile): Promise<void>;
  onTelemetry(listener: (telemetry: Telemetry) => void): () => void;
  onEvent(listener: (event: SystemEvent) => void): () => void;
  onCommandResult(listener: (result: CommandResult) => void): () => void;
}

export interface TelemetryRepository {
  saveTelemetry(value: Telemetry): void;
  saveEvent(value: SystemEvent): void;
  queryTelemetry(from?: string, to?: string, limit?: number): Telemetry[];
  queryEvents(limit?: number): SystemEvent[];
  saveCalibration(value: CalibrationProfile): void;
  getCalibration(): CalibrationProfile;
  listCalibrations(): CalibrationProfile[];
  getRetentionHours(): number;
  saveRetentionHours(value: number): void;
  pruneTelemetry(before: string): number;
}

export class DomainError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) { super(message); }
}
