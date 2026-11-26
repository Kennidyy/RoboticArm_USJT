import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultCalibration, type CommandResult, type Telemetry } from "@robotic/contracts";
import { SimulatedDeviceAdapter } from "./simulator.js";

describe("SimulatedDeviceAdapter", () => {
  afterEach(() => vi.useRealTimers());
  it("rejects manual motion while automatic mode is active", async () => {
    const device = new SimulatedDeviceAdapter(defaultCalibration); await device.connect();
    const result = await device.execute({ type: "MOVE_SERVO", commandId: crypto.randomUUID(), requestedAt: new Date().toISOString(), confirmDangerousMotion: true, servo: "base", targetAngle: 90, durationMs: 500, easing: "smootherstep" });
    expect(result.status).toBe("REJECTED"); await device.disconnect();
  });
  it("runs exactly one cycle per detection until sensor clear", async () => {
    vi.useFakeTimers(); const device = new SimulatedDeviceAdapter({ ...defaultCalibration, detectionConfirmMs: 0, clearConfirmMs: 0 }); const samples: Telemetry[] = [];
    device.onTelemetry((value) => samples.push(value)); await device.connect(); await vi.advanceTimersByTimeAsync(400); device.setObject(true); await vi.advanceTimersByTimeAsync(4800);
    expect(device.snapshot().cycle.totalCount).toBe(1); expect(device.snapshot().robotState).toBe("WAITING_FOR_SENSOR_CLEAR");
    await vi.advanceTimersByTimeAsync(1000); expect(device.snapshot().cycle.totalCount).toBe(1); device.setObject(false); await vi.advanceTimersByTimeAsync(40); expect(device.snapshot().robotState).toBe("IDLE"); await device.disconnect(); expect(samples.length).toBeGreaterThan(0);
  });
  it("publishes accepted executing and completed acknowledgement stages", async () => {
    vi.useFakeTimers(); const device = new SimulatedDeviceAdapter(defaultCalibration); const results: CommandResult[] = []; device.onCommandResult((value) => results.push(value)); await device.connect(); await vi.advanceTimersByTimeAsync(400);
    await device.execute({ type: "SET_MODE", commandId: crypto.randomUUID(), requestedAt: new Date().toISOString(), confirmDangerousMotion: true, mode: "MANUAL" }); const id = crypto.randomUUID();
    await device.execute({ type: "MOVE_SERVO", commandId: id, requestedAt: new Date().toISOString(), confirmDangerousMotion: true, servo: "base", targetAngle: 45, durationMs: 200, easing: "smootherstep" }); await vi.advanceTimersByTimeAsync(250);
    expect(results.filter((result) => result.commandId === id).map((result) => result.status)).toEqual(["ACCEPTED", "EXECUTING", "COMPLETED"]); await device.disconnect();
  });
});
