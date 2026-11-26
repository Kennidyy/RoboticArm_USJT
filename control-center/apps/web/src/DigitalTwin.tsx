import type { Telemetry } from "@robotic/contracts";

export function DigitalTwin({ telemetry }: { telemetry: Telemetry }) {
  const base = telemetry.servos.base.commandedAngle;
  const arm = telemetry.servos.arm.commandedAngle;
  const radians = ((arm - 90) * Math.PI) / 180;
  const distalRadians = radians + Math.PI / 2;
  const elbow = { x: 130 + Math.cos(radians) * 82, y: 117 + Math.sin(radians) * 82 };
  const wrist = {
    x: elbow.x + Math.cos(distalRadians) * 54,
    y: elbow.y + Math.sin(distalRadians) * 54,
  };
  const distalDegrees = (distalRadians * 180) / Math.PI;

  return (
    <div className="twin">
      <div className="twin-label">VISUALIZAÇÃO DO COMANDO · DISTAL E GARRA ILUSTRATIVOS</div>
      <svg
        viewBox="0 0 300 240"
        role="img"
        aria-label={`Braço comandado: base ${base.toFixed(0)} graus, articulação ${arm.toFixed(0)} graus, com segmento distal e garra ilustrativos`}
      >
        <defs>
          <linearGradient id="armMetal" x1="0" x2="1">
            <stop stopColor="#41dca5" />
            <stop offset="1" stopColor="#147c62" />
          </linearGradient>
          <filter id="glow">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <ellipse cx="130" cy="202" rx="72" ry="15" fill="#07100f" stroke="#26332f" />
        <path d="M82 194h96l-15-28H97z" fill="#18221f" stroke="#40534d" />
        <g style={{ transform: `rotate(${(base - 90) * 0.2}deg)`, transformOrigin: "130px 165px" }}>
          <rect x="112" y="107" width="36" height="62" rx="10" fill="#222e2a" stroke="#52665f" />

          <line x1="130" y1="117" x2={elbow.x} y2={elbow.y} stroke="url(#armMetal)" strokeWidth="22" strokeLinecap="round" />
          <line x1="130" y1="117" x2={elbow.x} y2={elbow.y} stroke="#b8ecd7" strokeOpacity="0.45" strokeWidth="2" strokeLinecap="round" />
          <circle cx="130" cy="117" r="15" fill="#0c1513" stroke="#48e3ad" strokeWidth="3" filter="url(#glow)" />
          <circle cx={elbow.x} cy={elbow.y} r="11" fill="#14211d" stroke="#48e3ad" strokeWidth="3" />
          <circle cx={elbow.x} cy={elbow.y} r="4" fill="#8af0ca" />

          <line x1={elbow.x} y1={elbow.y} x2={wrist.x} y2={wrist.y} stroke="url(#armMetal)" strokeWidth="15" strokeLinecap="round" />
          <line x1={elbow.x} y1={elbow.y} x2={wrist.x} y2={wrist.y} stroke="#b8ecd7" strokeOpacity="0.48" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx={wrist.x} cy={wrist.y} r="8" fill="#14211d" stroke="#48e3ad" strokeWidth="2.5" />
          <circle cx={wrist.x} cy={wrist.y} r="3" fill="#8af0ca" />

          <g transform={`translate(${wrist.x} ${wrist.y}) rotate(${distalDegrees})`}>
            <rect x="-5" y="-7" width="15" height="14" rx="4" fill="#182d26" stroke="#48e3ad" strokeWidth="2" />
            <path d="M8 -4 L20 -9 M8 4 L20 9" fill="none" stroke="#41dca5" strokeWidth="3" strokeLinecap="round" />
            <path d="M12 -5.7 L20 -9 M12 5.7 L20 9" fill="none" stroke="#b8ecd7" strokeOpacity="0.5" strokeWidth="1" strokeLinecap="round" />
            <circle cx="20" cy="-9" r="1.8" fill="#8af0ca" />
            <circle cx="20" cy="9" r="1.8" fill="#8af0ca" />
          </g>
        </g>

        <path d="M58 211h144" stroke="#344640" strokeDasharray="3 5" />
        <text x="218" y="202" fill="#8da29b" fontSize="9">BASE {base.toFixed(0)}°</text>
        <text x="218" y="215" fill="#8da29b" fontSize="9">BRAÇO {arm.toFixed(0)}°</text>
        <text x="218" y="228" fill="#8da29b" fontSize="8">DISTAL + GARRA · VISUAL</text>
      </svg>
    </div>
  );
}
