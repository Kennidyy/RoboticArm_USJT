import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CalibrationProfileSchema, EventSchema, TelemetrySchema, defaultCalibration, type CalibrationProfile, type SystemEvent, type Telemetry } from "@robotic/contracts";
import type { TelemetryRepository } from "../domain.js";

export class SqliteTelemetryRepository implements TelemetryRepository {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS telemetry (sequence INTEGER PRIMARY KEY, timestamp TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS telemetry_timestamp_idx ON telemetry(timestamp);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, sequence INTEGER NOT NULL, timestamp TEXT NOT NULL, severity TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS calibration_profiles (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT OR IGNORE INTO settings(key,value) VALUES('retentionHours','168');
    `);
    const profiles = this.listCalibrations();
    if (profiles.length === 0) this.saveCalibration(defaultCalibration);
    else {
      const active = this.getCalibration();
      // Keep the built-in profile aligned with the explicitly supplied hardware
      // sketch. User-created profiles have unique IDs and are never overwritten.
      if (active.id === "factory-safe" && active.createdAt === new Date(0).toISOString()) this.saveCalibration(defaultCalibration);
    }
  }

  saveTelemetry(value: Telemetry): void {
    this.#db.prepare("INSERT OR REPLACE INTO telemetry(sequence,timestamp,payload) VALUES(?,?,?)").run(value.sequence, value.timestamp, JSON.stringify(value));
  }
  saveEvent(value: SystemEvent): void {
    this.#db.prepare("INSERT OR REPLACE INTO events(id,sequence,timestamp,severity,payload) VALUES(?,?,?,?,?)").run(value.id, value.sequence, value.timestamp, value.severity, JSON.stringify(value));
  }
  queryTelemetry(from?: string, to?: string, limit = 2000): Telemetry[] {
    const clauses: string[] = []; const values: (string | number)[] = [];
    if (from) { clauses.push("timestamp >= ?"); values.push(from); }
    if (to) { clauses.push("timestamp <= ?"); values.push(to); }
    values.push(Math.min(limit, 10000));
    const rows = this.#db.prepare(`SELECT payload FROM telemetry ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""} ORDER BY sequence DESC LIMIT ?`).all(...values) as { payload: string }[];
    return rows.reverse().map((row) => TelemetrySchema.parse(JSON.parse(row.payload)));
  }
  queryEvents(limit = 100): SystemEvent[] {
    const rows = this.#db.prepare("SELECT payload FROM events ORDER BY sequence DESC LIMIT ?").all(Math.min(limit, 1000)) as { payload: string }[];
    return rows.map((row) => EventSchema.parse(JSON.parse(row.payload)));
  }
  saveCalibration(value: CalibrationProfile): void {
    const parsed = CalibrationProfileSchema.parse(value);
    this.#db.exec("BEGIN");
    try {
      this.#db.prepare("UPDATE calibration_profiles SET active=0").run();
      this.#db.prepare("INSERT OR REPLACE INTO calibration_profiles(id,created_at,active,payload) VALUES(?,?,1,?)").run(parsed.id, parsed.createdAt, JSON.stringify(parsed));
      this.#db.exec("COMMIT");
    } catch (error) { this.#db.exec("ROLLBACK"); throw error; }
  }
  getCalibration(): CalibrationProfile {
    const row = this.#db.prepare("SELECT payload FROM calibration_profiles WHERE active=1 LIMIT 1").get() as { payload: string } | undefined;
    return row ? CalibrationProfileSchema.parse(JSON.parse(row.payload)) : defaultCalibration;
  }
  listCalibrations(): CalibrationProfile[] {
    return (this.#db.prepare("SELECT payload FROM calibration_profiles ORDER BY created_at DESC").all() as { payload: string }[]).map((row) => CalibrationProfileSchema.parse(JSON.parse(row.payload)));
  }
  getRetentionHours(): number { const row = this.#db.prepare("SELECT value FROM settings WHERE key='retentionHours'").get() as { value: string } | undefined; return Number(row?.value ?? 168); }
  saveRetentionHours(value: number): void { this.#db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('retentionHours',?)").run(String(value)); }
  pruneTelemetry(before: string): number { const result = this.#db.prepare("DELETE FROM telemetry WHERE timestamp < ?").run(before) as { changes?: number }; return result.changes ?? 0; }
}
