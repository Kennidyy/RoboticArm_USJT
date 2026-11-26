import { CalibrationProfileSchema, CommandResultSchema, DeviceCommandSchema, EventSchema, SimulationActionSchema, SystemConfigurationSchema, TelemetrySchema, type CalibrationProfile, type DeviceCommand, type SimulationAction, type SystemEvent, type Telemetry } from "@robotic/contracts";

const base = import.meta.env.VITE_API_HTTP_URL ?? "";
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { "content-type": "application/json", ...init?.headers }, signal: AbortSignal.timeout(5000) });
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(typeof body === "object" && body && "message" in body ? String(body.message) : `Request failed (${response.status})`);
  return body as T;
}
export const api = {
  command: async (command: DeviceCommand) => CommandResultSchema.parse(await request("/api/commands", { method: "POST", body: JSON.stringify(DeviceCommandSchema.parse(command)) })),
  simulate: async (action: SimulationAction) => request<{ accepted: true }>("/api/simulation", { method: "POST", body: JSON.stringify(SimulationActionSchema.parse(action)) }),
  events: async () => EventSchema.array().parse(await request("/api/events?limit=100")) as SystemEvent[],
  telemetry: async (range = "1h") => {
    const from = new Date(Date.now() - ({ "15m": 900_000, "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000 }[range] ?? 3_600_000)).toISOString();
    return TelemetrySchema.array().parse(await request(`/api/telemetry?from=${encodeURIComponent(from)}&limit=5000`)) as Telemetry[];
  },
  calibrations: async () => request<{ active: CalibrationProfile; profiles: CalibrationProfile[] }>("/api/calibrations"),
  saveCalibration: async (profile: CalibrationProfile) => CalibrationProfileSchema.parse(await request("/api/calibrations", { method: "PUT", body: JSON.stringify(profile) })),
  configuration: async () => SystemConfigurationSchema.parse(await request("/api/configuration")),
  saveConfiguration: async (retentionHours: number) => SystemConfigurationSchema.parse(await request("/api/configuration", { method:"PUT", body:JSON.stringify({ retentionHours }) })),
};
