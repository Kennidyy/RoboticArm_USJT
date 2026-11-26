type Point = Record<string, string | number | null>;
type Series = { key: string; label: string; color: string; dashed?: boolean; fill?: boolean };

export function MiniChart({ data, series, min, max, threshold, height = 240 }: { data: Point[]; series: Series[]; min: number; max: number; threshold?: number; height?: number }) {
  const width = 800; const pad = { left: 46, right: 16, top: 14, bottom: 28 }; const innerWidth = width - pad.left - pad.right; const innerHeight = height - pad.top - pad.bottom;
  const x = (index: number) => pad.left + (data.length <= 1 ? 0 : (index / (data.length - 1)) * innerWidth);
  const y = (value: number) => pad.top + innerHeight - ((Math.max(min, Math.min(max, value)) - min) / (max - min)) * innerHeight;
  const path = (key: string) => data.reduce((result, point, index) => typeof point[key] === "number" ? `${result}${result ? " L" : "M"}${x(index).toFixed(1)},${y(point[key] as number).toFixed(1)}` : result, "");
  const ticks = [max, min + (max - min) / 2, min];
  return <div className="mini-chart" style={{ height }}><svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`Gráfico com ${data.length} amostras`}>
    {ticks.map((tick) => <g key={tick}><line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="grid-line"/><text x={pad.left - 8} y={y(tick) + 3} textAnchor="end">{Math.round(tick)}</text></g>)}
    {threshold !== undefined && <g><line x1={pad.left} x2={width - pad.right} y1={y(threshold)} y2={y(threshold)} className="threshold-line"/><text x={width - pad.right - 4} y={y(threshold) - 5} textAnchor="end" className="threshold-label">LIMIAR {threshold}</text></g>}
    {series.map((item) => { const line = path(item.key); const fillPath = item.fill && line ? `${line} L${x(data.length - 1)},${y(min)} L${x(0)},${y(min)} Z` : ""; return <g key={item.key}>{fillPath && <path d={fillPath} fill={item.color} opacity=".12"/>}<path d={line} fill="none" stroke={item.color} strokeWidth="2" strokeDasharray={item.dashed ? "6 4" : undefined} vectorEffect="non-scaling-stroke"/></g>; })}
    <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="axis-line"/>
    <text x={pad.left} y={height - 8}>{String(data[0]?.time ?? "")}</text><text x={width - pad.right} y={height - 8} textAnchor="end">{String(data[data.length - 1]?.time ?? "")}</text>
  </svg><div className="mini-chart-legend">{series.map((item) => <span key={item.key}><i className={item.dashed ? "dashed" : undefined} style={{ color: item.color }}/>{item.label}</span>)}</div></div>;
}
