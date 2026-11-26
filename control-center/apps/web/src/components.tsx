import type { ReactNode } from "react";
import { AlertTriangle, Check, Clock3, Info, XCircle } from "./icons.js";

export function Card({ title, eyebrow, action, className = "", children }: { title: string; eyebrow?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`card ${className}`}><header className="card-header"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>{action}</header>{children}</section>;
}
export function StatusPill({ tone, children }: { tone: "green" | "yellow" | "red" | "gray" | "blue"; children: ReactNode }) { return <span className={`status-pill ${tone}`}><i />{children}</span>; }
export function Metric({ label, value, unit, note }: { label: string; value: ReactNode; unit?: string | undefined; note?: string | undefined }) { return <div className="metric"><span>{label}</span><strong>{value}<small>{unit}</small></strong>{note && <em>{note}</em>}</div>; }
export function EventIcon({ severity }: { severity: "INFO" | "WARNING" | "FAULT" }) { return severity === "FAULT" ? <XCircle /> : severity === "WARNING" ? <AlertTriangle /> : <Info />; }
export function Empty({ icon = <Clock3 />, children }: { icon?: ReactNode; children: ReactNode }) { return <div className="empty">{icon}<p>{children}</p></div>; }
export function CommandBadge({ status }: { status: string }) { const ok = status === "COMPLETED"; const bad = status === "FAILED" || status === "REJECTED"; return <span className={`command-badge ${ok ? "ok" : bad ? "bad" : "pending"}`}>{ok ? <Check /> : bad ? <XCircle /> : <Clock3 />}{status}</span>; }
