import { describe, expect, it } from "vitest";
import { defaultCalibration } from "@robotic/contracts";
import { Esp32WebSocketAdapter } from "./esp32.js";

describe("Esp32WebSocketAdapter", () => {
  it("starts offline and never falls back to simulated telemetry", () => {
    const adapter = new Esp32WebSocketAdapter("ws://127.0.0.1:81", defaultCalibration);
    expect(adapter.environment).toBe("ESP32");
    expect(adapter.snapshot()).toMatchObject({ environment:"ESP32", deviceConnection:"OFFLINE", deviceId:"unavailable", sensor:{ analogRaw:null } });
  });
  it("rejects commands while the physical device is disconnected", async () => {
    const adapter = new Esp32WebSocketAdapter("ws://127.0.0.1:81", defaultCalibration);
    const result = await adapter.execute({ type:"MOVE_SERVO", commandId:crypto.randomUUID(), requestedAt:new Date().toISOString(), confirmDangerousMotion:true, servo:"base", targetAngle:45, durationMs:500, easing:"smootherstep" });
    expect(result.status).toBe("REJECTED"); expect(result.reason).toMatch(/disconnected/);
  });
});
