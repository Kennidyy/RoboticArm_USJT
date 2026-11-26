import { describe, expect, it } from "vitest";
import { DeviceCommandSchema, ServoCalibrationSchema, defaultCalibration } from "./index.js";

describe("safety contracts", () => {
  it("rejects invalid calibration ranges", () => {
    expect(ServoCalibrationSchema.safeParse({ ...defaultCalibration.base, minAngle: 90, maxAngle: 20 }).success).toBe(false);
  });
  it("requires explicit dangerous-motion confirmation", () => {
    expect(DeviceCommandSchema.safeParse({ type: "RETURN_TO_START", commandId: crypto.randomUUID(), requestedAt: new Date().toISOString(), durationMs: 500 }).success).toBe(false);
  });
});
