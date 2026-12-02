import { useEffect, useState } from "react";
import { Card, Empty, Metric, StatusPill } from "./components.js";
import { MiniChart } from "./MiniChart.js";

type UsbMotor = { id: string; name: string; pin: number; min: number; max: number };
type UsbSample = { timestamp: number; angles: number[]; moving: boolean; draftCount: number; presetCount: number };
export type UsbState = {
  connection: "ONLINE" | "CONNECTING" | "FLASHING" | "DISCONNECTED";
  motors: UsbMotor[]; latest: UsbSample | null; samples: UsbSample[];
  notice: { text: string; error: boolean };
  colorReading?: {label: string; rgb: number[] | null; note: string};
  color?: { valid: boolean; stable: boolean; calibrated: boolean; present: boolean; raw: number[]; rgb: number[]; mode: string; fault: string; timestamp: number } | null;
};

export function useUsbState() {
  const [state, setState] = useState<UsbState | null>(null);
  useEffect(() => {
    const receive = (event: Event) => setState((event as CustomEvent<UsbState>).detail);
    window.addEventListener("a3:usb-state", receive);
    window.dispatchEvent(new Event("a3:usb-request"));
    return () => window.removeEventListener("a3:usb-state", receive);
  }, []);
  return state;
}

const time = (value: number) => new Date(value).toLocaleTimeString("pt-BR");
const seriesColors = ["#f3f3f3", "#a3a3a3", "#d4d4d4", "#737373"];

function exportSamples(state: UsbState, samples: UsbSample[], format: "csv" | "json") {
  const records = samples.map(sample => ({ timestamp: new Date(sample.timestamp).toISOString(),
    ...Object.fromEntries(state.motors.map((motor, index) => [motor.id, sample.angles[index]])),
    moving: sample.moving, draftCount: sample.draftCount, presetCount: sample.presetCount }));
  const content = format === "json" ? JSON.stringify(records, null, 2) :
    [Object.keys(records[0] ?? {}).join(","), ...records.map(record => Object.values(record).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([content], { type: format === "json" ? "application/json" : "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `telemetria-usb.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function UsbMonitor({ state, page }: { state: UsbState; page: string }) {
  const [frozen, setFrozen] = useState<UsbSample[] | null>(null);
  const [range, setRange] = useState(15);
  const online = state.connection === "ONLINE";
  const latest = state.latest;
  const status = online ? "Conexão ativa" : state.connection === "CONNECTING" ? "Conectando" : state.connection === "FLASHING" ? "Gravando firmware" : "Desconectado";
  const source = frozen ?? state.samples;
  const end = frozen?.at(-1)?.timestamp ?? Date.now();
  const samples = source.filter(sample => sample.timestamp >= end - range * 60_000);
  const chart = samples.map(sample => ({ time: time(sample.timestamp), ...Object.fromEntries(state.motors.map((motor, index) => [motor.id, sample.angles[index]])) }));
  return <div className="operation-content">
    <div className="a3-bar section-title"><span>ESP32 físico · USB · 4 atuadores</span><StatusPill tone={online ? "green" : state.connection === "DISCONNECTED" ? "gray" : "yellow"}>{status}</StatusPill></div>
    {!online && <p className="connection-banner">{latest ? "Conexão interrompida. Os dados anteriores são históricos." : "Aguardando telemetria USB."} <a href="#controle-usb">Conectar ESP32</a></p>}
    {(page === "operacao" || page === "telemetria") && <div className="history-layout">
      <Card title="Estado dos atuadores"><div className="overview-metrics">
        {state.motors.map((motor, index) => <Metric key={motor.id} label={motor.name} value={online && latest ? `${latest.angles[index]}°` : "—"} note={`GPIO ${motor.pin} · Ângulo comandado`} />)}
        <Metric label="Movimento" value={online && latest ? latest.moving ? "Em andamento" : "Parado" : "—"} />
        <Metric label="Preset salvo" value={online && latest ? latest.presetCount : "—"} note={online && latest ? `${latest.draftCount} posições no rascunho` : undefined} />
      </div></Card>
      {state.color && <Card title="Sensor de cor"><div className="overview-metrics"><Metric label="Leitura" value={online && state.color.valid ? state.color.stable ? "Estável" : "Estabilizando" : "Indisponível"}/><Metric label="Cor do sensor" value={<>{state.colorReading?.rgb && <span aria-hidden="true" className="usb-color-chip" style={{backgroundColor: `rgb(${state.colorReading.rgb.join(",")})`}}/>}{state.colorReading?.label ?? "Aguardando leitura"}</>} note={state.colorReading?.note}/><Metric label="Presença" value={online && state.color.valid && state.color.calibrated ? state.color.present ? "Detectada" : "Vazio" : "—"}/></div><a href="#sensor-cor">Abrir sensor de cor</a></Card>}
      {page === "operacao" && <Card title="Controle da bancada"><div className="button-row"><a className="secondary-button" href="#controle-manual">Controle manual</a><a className="secondary-button" href="#telemetria">Ver telemetria</a><a className="secondary-button" href="#diagnostico">Diagnóstico</a></div><p className="data-disclaimer">Último STATUS confirmado: {online && latest ? new Date(latest.timestamp).toLocaleString("pt-BR") : "—"}.</p></Card>}
      {page === "telemetria" && <>
      <div className="history-toolbar"><div className="segmented">{[15, 60].map(minutes => <button key={minutes} className={range === minutes ? "active" : ""} onClick={() => setRange(minutes)}>{minutes === 60 ? "1h" : "15m"}</button>)}</div>
        <button className="secondary-button" onClick={() => setFrozen(frozen ? null : state.samples)}>{frozen ? "Retomar atualização" : "Pausar gráfico"}</button>
        <button className="secondary-button" disabled={!samples.length} onClick={() => exportSamples(state, samples, "csv")}>CSV</button>
        <button className="secondary-button" disabled={!samples.length} onClick={() => exportSamples(state, samples, "json")}>JSON</button></div>
      <Card title="Ângulos comandados" eyebrow={`${samples.length} AMOSTRAS`}>
        {samples.length ? <MiniChart data={chart} series={state.motors.map((motor, index) => ({ key: motor.id, label: `${motor.name} (°)`, color: seriesColors[index] ?? "#aaa", dashed: index % 2 === 1 }))} min={0} max={180} height={260}/> : <Empty>Aguardando a primeira resposta do firmware.</Empty>}
        <p className="data-disclaimer">Histórico desta sessão, até 3.600 amostras. Exporte para guardar os dados. Os ângulos são referências comandadas, sem medição de posição física.</p>
      </Card>
      </>}
    </div>}
    {page === "controle-manual" && <Card title="Controle manual USB"><a href="#controle-usb">Abrir controles dos quatro atuadores</a></Card>}
    {page === "calibracao" && <div className="diagnostics-layout">
      {state.motors.map((motor, index) => <Card key={motor.id} title={motor.name} eyebrow={`GPIO ${motor.pin}`}><div className="overview-metrics"><Metric label="Limite mínimo" value={`${motor.min}°`}/><Metric label="Limite máximo" value={`${motor.max}°`}/><Metric label="Ângulo comandado" value={online && latest ? `${latest.angles[index]}°` : "—"}/></div></Card>)}
      <Card title="Perfil USB"><p className="body-copy">Limites definidos no firmware dos quatro atuadores. A alteração desses limites exige revisão do firmware e validação mecânica. Para ajustar as posições dentro dos limites, use o <a href="#controle-usb">Controle USB</a>.</p></Card>
    </div>}
    {page === "diagnostico" && <div className="diagnostics-layout">
      <Card title="Identidade e transporte"><div className="diagnostic-table">
        <div><span>Transporte</span><strong>Web Serial · CH9102</strong></div><div><span>Baud rate</span><strong>115200</strong></div>
        <div><span>Conexão</span><strong>{status}</strong></div><div><span>Último STATUS confirmado</span><strong>{latest ? new Date(latest.timestamp).toLocaleString("pt-BR") : "—"}</strong></div>
      </div></Card>
      <Card title="Estado do firmware"><div className="diagnostic-table"><div><span>Movimento</span><strong>{online && latest ? latest.moving ? "Em andamento" : "Parado" : "—"}</strong></div><div><span>Rascunho</span><strong>{online && latest ? latest.draftCount : "—"}</strong></div><div><span>Preset salvo</span><strong>{online && latest ? latest.presetCount : "—"}</strong></div></div></Card>
      <Card title="Última mensagem USB"><p className={state.notice.error ? "fault-banner" : "body-copy"}>{state.notice.text || "Nenhuma mensagem recebida."}</p></Card>
      <Card title="Capacidades do firmware"><p className="body-copy">Sensor IR, RSSI, heap, uptime e posição física não são disponibilizados pelo protocolo USB atual. Consulte a leitura óptica e as falhas em Sensor de cor.</p></Card>
    </div>}
  </div>;
}
