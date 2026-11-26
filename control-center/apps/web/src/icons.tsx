import type { SVGProps } from "react";

type Props = SVGProps<SVGSVGElement>;
const Icon = ({ children, ...props }: Props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{children}</svg>;
const make = (path: React.ReactNode) => (props: Props) => <Icon {...props}>{path}</Icon>;
const circle = <><circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/></>;
const panel = <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 13h7M7 17h4"/></>;

export const Activity = make(<><path d="M3 12h4l2-7 4 14 2-7h6"/></>);
export const AlertTriangle = make(<><path d="M12 3 2.8 20h18.4L12 3Z"/><path d="M12 9v5M12 17h.01"/></>);
export const Bot = make(<><rect x="5" y="7" width="14" height="12" rx="3"/><path d="M12 3v4M8 12h.01M16 12h.01M9 16h6"/></>);
export const ChartNoAxesCombined = make(<><path d="M4 20V4M4 20h16"/><path d="m7 16 4-5 3 2 5-7"/></>);
export const ChevronLeft = make(<path d="m15 18-6-6 6-6"/>);
export const CircleGauge = make(<><circle cx="12" cy="12" r="9"/><path d="m12 12 4-4M7 17h10"/></>);
export const Cpu = make(panel); export const Database = make(panel); export const Gauge = make(circle); export const History = make(circle); export const Radio = make(circle); export const Settings2 = make(panel); export const Wifi = make(circle);
export const Download = make(<><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"/></>);
export const Menu = make(<path d="M4 7h16M4 12h16M4 17h16"/>);
export const Moon = make(<path d="M20 15.5A8 8 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z"/>);
export const Sun = make(<><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/></>);
export const Unplug = make(<><path d="m7 7 10 10M9 4l3 3M4 9l3 3M15 12l3 3M12 15l3 3M8 16l-2 2"/></>);
export const WifiOff = make(<><path d="m3 3 18 18M8.5 8.5A9 9 0 0 1 20 9M5 9a9 9 0 0 1 1.5-1.4M8.5 13a5 5 0 0 1 6.8.8M12 19h.01"/></>);
export const Wrench = make(<><path d="M14 7a5 5 0 0 0-7 7L3 18l3 3 4-4a5 5 0 0 0 7-7l-3 3-3-3 3-3Z"/></>);
export const ShieldAlert = make(<><path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6l-7-3Z"/><path d="M12 8v5M12 16h.01"/></>);
export const RotateCcw = make(<><path d="M4 8V4m0 0h4M4 4l4 4a7 7 0 1 1-1 9"/></>);
export const SlidersHorizontal = make(<><path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6"/></>);
export const Check = make(<path d="m5 12 4 4L19 6"/>);
export const Clock3 = make(circle);
export const Info = make(<><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/></>);
export const XCircle = make(<><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></>);
