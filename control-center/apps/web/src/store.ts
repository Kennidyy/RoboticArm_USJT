import { useSyncExternalStore } from "react";
import { ServerMessageSchema, type CommandResult, type SystemEvent, type Telemetry } from "@robotic/contracts";

type Connection = "CONNECTING" | "ONLINE" | "STALE" | "OFFLINE";
export type RobotStoreState = {
  connection: Connection; telemetry: Telemetry | null; samples: Telemetry[]; events: SystemEvent[]; commandResults: CommandResult[]; lastMessageAt: number | null;
  connect(): () => void; clearLiveData(): void;
};

let reconnectTimer: number | undefined; let staleTimer: number | undefined; let attempt = 0; let connecting = false;
const listeners = new Set<() => void>();
const wsUrl = import.meta.env.VITE_API_WS_URL ?? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
const emit = () => listeners.forEach((listener) => listener());
const update = (next: Partial<RobotStoreState> | ((state: RobotStoreState) => Partial<RobotStoreState>)) => { state = { ...state, ...(typeof next === "function" ? next(state) : next) }; emit(); };

const connect = () => {
  if (connecting) return () => undefined;
  connecting = true; if (reconnectTimer) window.clearTimeout(reconnectTimer); update({ connection: "CONNECTING" }); const socket = new WebSocket(wsUrl);
  const markLive = () => { window.clearTimeout(staleTimer); staleTimer = window.setTimeout(() => update({ connection: "STALE" }), 4000); };
  socket.onopen = () => { attempt = 0; connecting = false; };
  socket.onmessage = (raw) => {
    const parsed = ServerMessageSchema.safeParse(JSON.parse(String(raw.data))); if (!parsed.success) return;
    const message = parsed.data; update({ lastMessageAt: Date.now() });
    if (message.type === "SNAPSHOT" || message.type === "TELEMETRY") { markLive(); update((current) => ({ connection: "ONLINE", telemetry: message.data, samples: [...current.samples, message.data].slice(-600) })); }
    if (message.type === "EVENT") update((current) => ({ events: [message.data, ...current.events].slice(0, 100) }));
    if (message.type === "COMMAND_RESULT") update((current) => ({ commandResults: [message.data, ...current.commandResults].slice(0, 30) }));
  };
  socket.onclose = (event) => {
    connecting = false;
    window.clearTimeout(staleTimer);
    update({ connection: "OFFLINE" });
    if (event?.code !== 1008) reconnectTimer = window.setTimeout(connect, Math.min(10_000, 1000 * 2 ** attempt++));
  };
  socket.onerror = () => socket.close();
  return () => { connecting = false; window.clearTimeout(reconnectTimer); window.clearTimeout(staleTimer); socket.close(); };
};

let state: RobotStoreState = { connection: "OFFLINE", telemetry: null, samples: [], events: [], commandResults: [], lastMessageAt: null, connect, clearLiveData: () => update({ samples: [], events: [], commandResults: [] }) };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
export const useRobotStore = Object.assign(<T = RobotStoreState>(selector?: (state: RobotStoreState) => T): T => {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);
  return selector ? selector(snapshot) : snapshot as T;
}, { getState: () => state });
