import { z } from "zod";

export const SCHEMA_VERSION = "1.0" as const;
export const robotStates = ["BOOTING", "IDLE", "RUNNING", "WAITING_FOR_SENSOR_CLEAR", "PAUSED", "FAULT"] as const;
export const connectionStates = ["CONNECTING", "ONLINE", "STALE", "OFFLINE"] as const;
export const commandStatuses = ["REQUESTED", "ACCEPTED", "EXECUTING", "COMPLETED", "FAILED", "REJECTED"] as const;

export const ServoIdSchema = z.enum(["base", "arm"]);
export type ServoId = z.infer<typeof ServoIdSchema>;
export const EasingSchema = z.enum(["smootherstep", "linear"]);

export const ServoCalibrationSchema = z.object({
  minAngle: z.number().int().min(0).max(180),
  maxAngle: z.number().int().min(0).max(180),
  safeAngle: z.number().int().min(0).max(180),
  minPulseUs: z.number().int().min(400).max(1500),
  maxPulseUs: z.number().int().min(1500).max(2800),
}).superRefine((value, context) => {
  if (value.minAngle >= value.maxAngle) context.addIssue({ code: z.ZodIssueCode.custom, message: "minAngle must be lower than maxAngle" });
  if (value.safeAngle < value.minAngle || value.safeAngle > value.maxAngle) context.addIssue({ code: z.ZodIssueCode.custom, message: "safeAngle must be within calibrated limits" });
  if (value.minPulseUs >= value.maxPulseUs) context.addIssue({ code: z.ZodIssueCode.custom, message: "minPulseUs must be lower than maxPulseUs" });
});
export type ServoCalibration = z.infer<typeof ServoCalibrationSchema>;

export const CalibrationProfileSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  createdAt: z.string().datetime(),
  detectionThreshold: z.number().int().min(0).max(4095),
  detectionAboveThreshold: z.boolean(),
  detectionConfirmMs: z.number().int().min(0).max(2000),
  clearConfirmMs: z.number().int().min(0).max(5000),
  sampleIntervalMs: z.number().int().min(20).max(5000),
  base: ServoCalibrationSchema,
  arm: ServoCalibrationSchema,
});
export type CalibrationProfile = z.infer<typeof CalibrationProfileSchema>;

export const SystemConfigurationSchema = z.object({ retentionHours: z.number().int().min(1).max(8760) });
export type SystemConfiguration = z.infer<typeof SystemConfigurationSchema>;
export const ConfigurationBundleSchema = z.object({ schemaVersion: z.literal(SCHEMA_VERSION), calibration: CalibrationProfileSchema, retentionHours: z.number().int().min(1).max(8760) });
export type ConfigurationBundle = z.infer<typeof ConfigurationBundleSchema>;

export const ServoTelemetrySchema = z.object({
  gpio: z.number().int(),
  targetAngle: z.number(),
  commandedAngle: z.number(),
  calibratedMin: z.number(),
  calibratedMax: z.number(),
  pulseMinUs: z.number(),
  pulseMaxUs: z.number(),
  movementDurationMs: z.number().int(),
  movementState: z.enum(["IDLE", "MOVING"]),
  controlMode: z.enum(["AUTOMATIC", "MANUAL"]),
});
export type ServoTelemetry = z.infer<typeof ServoTelemetrySchema>;

export const TelemetrySchema = z.object({
  timestamp: z.string().datetime(),
  sequence: z.number().int().nonnegative(),
  environment: z.enum(["SIMULATION", "ESP32"]),
  deviceConnection: z.enum(["ONLINE", "OFFLINE"]),
  deviceId: z.string(),
  firmwareVersion: z.string(),
  robotState: z.enum(robotStates),
  operatingMode: z.enum(["AUTOMATIC", "MANUAL"]),
  uptimeMs: z.number().nonnegative(),
  heapFreeBytes: z.number().int().nonnegative().nullable(),
  wifiRssiDbm: z.number().int().max(0).min(-120).nullable(),
  sensor: z.object({ analogRaw: z.number().int().min(0).max(4095).nullable(), digitalDetected: z.boolean().nullable(), filteredDetected: z.boolean().nullable() }),
  servos: z.object({ base: ServoTelemetrySchema, arm: ServoTelemetrySchema }),
  cycle: z.object({ progress: z.number().min(0).max(1), activeStep: z.number().int().min(0).max(12).nullable(), totalCount: z.number().int().nonnegative(), lastDurationMs: z.number().int().nonnegative().nullable() }),
  activeFault: z.object({ code: z.string(), message: z.string(), occurredAt: z.string().datetime() }).nullable(),
});
export type Telemetry = z.infer<typeof TelemetrySchema>;

const CommandBaseSchema = z.object({ commandId: z.string().uuid(), requestedAt: z.string().datetime(), confirmDangerousMotion: z.literal(true) });
export const DeviceCommandSchema = z.discriminatedUnion("type", [
  CommandBaseSchema.extend({ type: z.literal("MOVE_SERVO"), servo: ServoIdSchema, targetAngle: z.number().int(), durationMs: z.number().int().min(100).max(10000), easing: EasingSchema }),
  CommandBaseSchema.extend({ type: z.literal("RETURN_TO_START"), durationMs: z.number().int().min(100).max(10000) }),
  CommandBaseSchema.extend({ type: z.literal("SET_MODE"), mode: z.enum(["AUTOMATIC", "MANUAL"]) }),
  CommandBaseSchema.extend({ type: z.literal("CLEAR_FAULT") }),
]);
export type DeviceCommand = z.infer<typeof DeviceCommandSchema>;

export const CommandResultSchema = z.object({
  commandId: z.string().uuid(),
  status: z.enum(commandStatuses),
  timestamp: z.string().datetime(),
  reason: z.string().optional(),
});
export type CommandResult = z.infer<typeof CommandResultSchema>;

export const EventSchema = z.object({
  id: z.string(), sequence: z.number().int().nonnegative(), timestamp: z.string().datetime(),
  severity: z.enum(["INFO", "WARNING", "FAULT"]), category: z.enum(["DEVICE", "SENSOR", "MOTION", "CONNECTION", "SYSTEM"]),
  code: z.string(), message: z.string(), metadata: z.record(z.string(), z.unknown()).optional(),
});
export type SystemEvent = z.infer<typeof EventSchema>;

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SNAPSHOT"), schemaVersion: z.literal(SCHEMA_VERSION), sequence: z.number(), sentAt: z.string().datetime(), data: TelemetrySchema }),
  z.object({ type: z.literal("TELEMETRY"), schemaVersion: z.literal(SCHEMA_VERSION), sequence: z.number(), sentAt: z.string().datetime(), data: TelemetrySchema }),
  z.object({ type: z.literal("EVENT"), schemaVersion: z.literal(SCHEMA_VERSION), sequence: z.number(), sentAt: z.string().datetime(), data: EventSchema }),
  z.object({ type: z.literal("COMMAND_RESULT"), schemaVersion: z.literal(SCHEMA_VERSION), sequence: z.number(), sentAt: z.string().datetime(), data: CommandResultSchema }),
  z.object({ type: z.literal("HEARTBEAT"), schemaVersion: z.literal(SCHEMA_VERSION), sequence: z.number(), sentAt: z.string().datetime() }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

export const SimulationActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SET_OBJECT"), detected: z.boolean() }),
  z.object({ type: z.literal("SET_ANALOG"), value: z.number().int().min(0).max(4095) }),
  z.object({ type: z.literal("DISCONNECT"), durationMs: z.number().int().min(500).max(30000) }),
  z.object({ type: z.literal("INJECT_FAULT"), code: z.enum(["SERVO_COMMAND_REJECTED", "SENSOR_INVALID", "INTERNAL_FAULT"]) }),
]);
export type SimulationAction = z.infer<typeof SimulationActionSchema>;

export const defaultCalibration: CalibrationProfile = {
  id: "factory-safe", name: "Safe defaults (unverified)", createdAt: new Date(0).toISOString(),
  detectionThreshold: 1800, detectionAboveThreshold: false, detectionConfirmMs: 30, clearConfirmMs: 200, sampleIntervalMs: 100,
  base: { minAngle: 0, maxAngle: 180, safeAngle: 0, minPulseUs: 1000, maxPulseUs: 2000 },
  arm: { minAngle: 20, maxAngle: 180, safeAngle: 20, minPulseUs: 1000, maxPulseUs: 2000 },
};
