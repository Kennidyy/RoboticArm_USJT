import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, RotateCcw, ShieldAlert, Unplug } from "./icons.js";
import { CalibrationProfileSchema, ConfigurationBundleSchema, defaultCalibration, type CalibrationProfile, type DeviceCommand, type ServoId, type Telemetry } from "@robotic/contracts";
import { api } from "./api.js";
import { Card, CommandBadge, Empty, EventIcon, Metric, StatusPill } from "./components.js";
import { DigitalTwin } from "./DigitalTwin.js";
import { MiniChart } from "./MiniChart.js";
import { useRobotStore } from "./store.js";
import { UsbMonitor, useUsbState } from "./UsbMonitor.js";

const showDigitalTwin = false;

type CommandInput = DeviceCommand extends infer Command ? Command extends DeviceCommand ? Omit<Command, "commandId" | "requestedAt" | "confirmDangerousMotion"> : never : never;
const stateLabels: Record<string, string> = { BOOTING: "INICIALIZANDO", IDLE: "PRONTO", RUNNING: "EM CICLO", WAITING_FOR_SENSOR_CLEAR: "AGUARDANDO SENSOR LIVRE", PAUSED: "PAUSADO", FAULT: "FALHA" };
const stateTone = (state?: string) => state === "FAULT" ? "red" as const : state === "RUNNING" || state === "IDLE" ? "green" as const : state?.includes("WAITING") || state === "BOOTING" ? "yellow" as const : "gray" as const;
const fmtDuration = (ms: number | null | undefined) => ms == null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
const timeFormatter = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const fmtTime = (iso?: string) => iso ? timeFormatter.format(new Date(iso)) : "—";

export function Operations() {
  const [page, setPage] = useState(() => location.hash.slice(1));
  const [environment, setEnvironment] = useState<string>();
  const usb = useUsbState();
  const { connection, telemetry, samples, events, commandResults, lastMessageAt, connect } = useRobotStore();
  useEffect(() => connect(), [connect]);
  useEffect(() => {
    const controller = new AbortController();
    async function loadEnvironment() {
      try {
        const response = await fetch("/health", { signal: controller.signal });
        if (response.ok) setEnvironment((await response.json()).environment);
      } catch { /* The existing connection state covers an unavailable server. */ }
    }
    void loadEnvironment();
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const updatePage = () => setPage(location.hash.slice(1));
    window.addEventListener("hashchange", updatePage);
    return () => window.removeEventListener("hashchange", updatePage);
  }, []);
  const operational = connection === "ONLINE" && telemetry?.deviceConnection === "ONLINE";
  const useUsb = usb !== null && (environment === "DISABLED" || usb.connection !== "DISCONNECTED");
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("a3:monitor-source", { detail: useUsb ? "USB" : "WebSocket" }));
  }, [useUsb]);

  if (useUsb && usb) return <UsbMonitor state={usb} page={page}/>;

  return <div className="operation-content">
    <div className="a3-bar section-title" role="status">
      <span>{telemetry?.environment === "SIMULATION" ? "Simulação" : telemetry ? "ESP32 físico" : "Aguardando dispositivo"}</span>
      <StatusPill tone={operational ? "green" : connection === "STALE" ? "yellow" : "gray"}>
        {operational ? "Conexão ativa" : connection === "STALE" ? "Telemetria desatualizada" : connection === "CONNECTING" ? "Conectando" : "Dispositivo indisponível"}
      </StatusPill>
    </div>
    {!operational && <p className="connection-banner"><Unplug /> Comandos de movimento bloqueados até a conexão retornar.</p>}
    {telemetry && page === "operacao" &&
      <Overview telemetry={telemetry} samples={samples} events={events} connection={connection} />}
    {telemetry && page === "controle-manual" &&
      <ManualControl telemetry={telemetry} connected={operational} results={commandResults} />}
    {telemetry && page === "calibracao" && <Calibration telemetry={telemetry} samples={samples} connected={operational} />}
    {page === "telemetria" && <HistoryPage live={samples} />}
    {page === "diagnostico" && <Diagnostics telemetry={telemetry} connection={connection} lastMessageAt={lastMessageAt} events={events} results={commandResults} />}
    {!telemetry && (page === "operacao" || page === "controle-manual" || page === "calibracao") &&
      <Card title="Aguardando telemetria"><Empty>Aguardando telemetria do dispositivo configurado.</Empty></Card>}
  </div>;
}

function Overview({ telemetry, samples, events, connection }: { telemetry: Telemetry; samples: Telemetry[]; events: ReturnType<typeof useRobotStore.getState>["events"]; connection: string }) {
  const [simPending, setSimPending] = useState(false);
  const chart = samples.slice(-120).map((s) => ({ time: fmtTime(s.timestamp), base: Number(s.servos.base.commandedAngle.toFixed(1)), arm: Number(s.servos.arm.commandedAngle.toFixed(1)) }));
  const sensorLabel = telemetry.sensor.filteredDetected == null ? "INDISPONÍVEL" : telemetry.sensor.filteredDetected ? "OBJETO DETECTADO" : "LIVRE";
  const toggleSimulatedObject = async (detected: boolean) => {
    setSimPending(true);
    try {
      await api.simulate({ type: "SET_OBJECT", detected });
    } finally {
      setSimPending(false);
    }
  };
  return <div className="dashboard-grid reference-dashboard">
    {telemetry.activeFault && <div className="fault-banner"><AlertTriangle /><div><strong>{telemetry.activeFault.code}</strong><span>{telemetry.activeFault.message}</span></div></div>}
    {telemetry.environment === "SIMULATION" && (
      <div className="sim-quick-bar">
        <div>
          <strong>Bancada virtual ativa</strong>
          <span className="muted"> · Acione o sensor IR para testar o ciclo automático sem sair desta tela.</span>
        </div>
        <div className="button-row">
          <button
            className="primary-button"
            disabled={simPending || Boolean(telemetry.sensor.filteredDetected)}
            onClick={() => void toggleSimulatedObject(true)}
          >
            Simular peça no sensor
          </button>
          <button
            className="secondary-button"
            disabled={simPending || !telemetry.sensor.filteredDetected}
            onClick={() => void toggleSimulatedObject(false)}
          >
            Liberar sensor
          </button>
        </div>
      </div>
    )}
    <div className="overview-top">
      <Card title="Resumo de status" className="overview-status">
        <div className="overview-metrics">
          <Metric label="Operação" value={<StatusPill tone={stateTone(telemetry.robotState)}>{stateLabels[telemetry.robotState]}</StatusPill>} note={`Modo ${telemetry.operatingMode === "AUTOMATIC" ? "automático" : "manual"}`} />
          <Metric label="Sensor infravermelho" value={sensorLabel} note={telemetry.sensor.analogRaw == null ? "Sem amostra" : `ADC ${telemetry.sensor.analogRaw} / 4095`} />
          <Metric label="Ciclos concluídos" value={telemetry.cycle.totalCount.toLocaleString("pt-BR")} note={`Último ciclo ${fmtDuration(telemetry.cycle.lastDurationMs)}`} />
          <Metric label="Conexão do dispositivo" value={telemetry.deviceConnection === "ONLINE" ? "ONLINE" : "OFFLINE"} note={`Telemetria ${fmtTime(telemetry.timestamp)}`} />
        </div>
        <div className="cycle-inline"><span>CICLO AUTOMÁTICO</span><strong>{telemetry.robotState === "RUNNING" ? `Etapa ${telemetry.cycle.activeStep}/12 · ${Math.round(telemetry.cycle.progress * 100)}%` : "Aguardando início"}</strong><div className="sequence-dots">{Array.from({ length: 12 }, (_, index) => <i key={index} className={index < (telemetry.cycle.activeStep ?? 0) ? "done" : index === (telemetry.cycle.activeStep ?? 0) ? "active" : ""} />)}</div></div>
      </Card>
      <Card title="Posições comandadas" className="overview-twin">
        {showDigitalTwin && <DigitalTwin telemetry={telemetry} />}
        <div className="angle-readouts"><ServoReadout name="Base" servo={telemetry.servos.base}/><ServoReadout name="Articulação" servo={telemetry.servos.arm}/></div>
      </Card>
    </div>
    <details className="card disclosure overview-signals">
      <summary>Sinais em tempo real <span className="muted">{connection === "ONLINE" ? "Ao vivo" : "Sem conexão"}</span></summary>
      <div className="signals-layout"><div className="signal-list">
        <div className="signal-row"><i className="signal-dot base"/><span>Servo da base · ângulo comandado</span><strong>{telemetry.servos.base.commandedAngle.toFixed(1)}°</strong></div>
        <div className="signal-row"><i className="signal-dot arm"/><span>Articulação · ângulo comandado</span><strong>{telemetry.servos.arm.commandedAngle.toFixed(1)}°</strong></div>
        <div className="signal-row"><i className="signal-dot sensor"/><span>Sensor IR · leitura ADC</span><strong>{telemetry.sensor.analogRaw ?? "—"}</strong></div>
        <div className="signal-note">Ângulos são comandos enviados; o braço não possui sensores de posição.</div>
      </div><div className="signals-chart"><MiniChart data={chart} series={[{ key:"base", label:"Base (°)", color:"#f3f3f3" },{ key:"arm", label:"Articulação (°)", color:"#aaa", dashed:true }]} min={0} max={180} height={230}/></div></div>
    </details>
    <details className="card disclosure overview-events">
      <summary>Atividade recente <span className="muted">{events.length} eventos</span></summary>
      <div className="event-list">{events.slice(0, 4).map((event) => <div className={`event ${event.severity.toLowerCase()}`} key={event.id}><EventIcon severity={event.severity}/><div><strong>{event.message}</strong><span>{event.category} · {event.code}</span></div><time>{fmtTime(event.timestamp)}</time></div>)}{events.length === 0 && <Empty>Os eventos do dispositivo aparecerão aqui.</Empty>}</div>
    </details>
  </div>;
}

function ServoReadout({ name, servo }: { name: string; servo: Telemetry["servos"]["base"] }) { const percentage = ((servo.commandedAngle - servo.calibratedMin) / (servo.calibratedMax - servo.calibratedMin)) * 100; return <div className="servo-row"><div><span>{name} · GPIO {servo.gpio}</span><strong>{servo.commandedAngle.toFixed(1)}°</strong></div><div className="servo-track"><i style={{ width: `${percentage}%` }}/><b style={{ left: `${percentage}%` }}/></div><small>Limite calibrado {servo.calibratedMin}° — {servo.calibratedMax}°</small></div>; }

function ManualControl({ telemetry, connected, results }: { telemetry: Telemetry; connected: boolean; results: ReturnType<typeof useRobotStore.getState>["commandResults"] }) {
  const [pending, setPending] = useState(false); const [message, setMessage] = useState("");
  const [armed, setArmed] = useState(false);
  const locked = !connected || telemetry.robotState === "RUNNING" || telemetry.robotState === "WAITING_FOR_SENSOR_CLEAR" || telemetry.robotState === "FAULT";
  useEffect(() => { if (locked || telemetry.operatingMode !== "MANUAL") setArmed(false); }, [locked, telemetry.operatingMode]);
  const command = async (payload: CommandInput) => {
    if (!armed && !window.confirm("Confirma o movimento? Verifique a área física do robô antes de continuar.")) return;
    setPending(true); setMessage("");
    try {
      const result = await api.command({ ...payload, commandId: crypto.randomUUID(), requestedAt: new Date().toISOString(), confirmDangerousMotion: true } as DeviceCommand);
      setMessage(result.status === "REJECTED" ? result.reason ?? "Comando rejeitado" : "Comando aceito pelo firmware/simulador. Movimento físico não foi comprovado.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha no comando");
    } finally {
      setPending(false);
    }
  };
  const setMode = async (mode: "AUTOMATIC" | "MANUAL") => { setPending(true); try { await api.command({ type: "SET_MODE", mode, commandId: crypto.randomUUID(), requestedAt: new Date().toISOString(), confirmDangerousMotion: true }); } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao alterar o modo"); } finally { setPending(false); } };
  return <div className="control-layout"><Card title="Modo de operação" className="manual-mode"><div className="interlock"><ShieldAlert/><div><strong>{locked ? "Movimento manual bloqueado" : armed ? "Controle manual armado" : "Controle disponível"}</strong><p>{!connected ? "Sem conexão validada." : telemetry.robotState === "RUNNING" ? "O ciclo automático está em execução." : telemetry.robotState === "FAULT" ? "Limpe a falha antes de movimentar." : telemetry.operatingMode !== "MANUAL" ? "Altere para modo manual." : armed ? "Movimentos serão enviados diretamente sem alerta repetitivo." : "Arme a bancada abaixo para ajustar os servos sem popups a cada movimento."}</p></div></div><div className="manual-arm-bar"><div className="segmented"><button className={telemetry.operatingMode === "AUTOMATIC" ? "active" : ""} disabled={!connected || pending || telemetry.robotState === "RUNNING"} onClick={() => void setMode("AUTOMATIC")}>Automático</button><button className={telemetry.operatingMode === "MANUAL" ? "active" : ""} disabled={!connected || pending || telemetry.robotState === "RUNNING"} onClick={() => void setMode("MANUAL")}>Manual</button></div><label className="hint"><input type="checkbox" checked={armed} disabled={locked || telemetry.operatingMode !== "MANUAL"} onChange={(e) => setArmed(e.target.checked)} /> Área física verificada (enviar comandos direto)</label></div></Card>
    <ServoControl id="base" label="Servo da base" telemetry={telemetry} disabled={locked || telemetry.operatingMode !== "MANUAL" || pending} onCommand={command}/>
    <ServoControl id="arm" label="Primeira articulação" telemetry={telemetry} disabled={locked || telemetry.operatingMode !== "MANUAL" || pending} onCommand={command}/>
    <Card title="Posição segura" eyebrow="PRESET"><p className="body-copy">Retorna as articulações aos ângulos seguros do perfil ativo em movimentos controlados.</p><button className="primary-button" disabled={locked || telemetry.operatingMode !== "MANUAL" || pending} onClick={() => void command({ type: "RETURN_TO_START", durationMs: 700 })}><RotateCcw/> Retornar ao início</button>{message && <div className="feedback">{message}</div>}</Card>
    <details className="card disclosure"><summary>Comandos recentes</summary><div className="command-list">{results.slice(0, 6).map((result, index) => <div key={`${result.commandId}-${result.status}-${index}`}><code>{result.commandId.slice(0, 8)}</code><CommandBadge status={result.status}/><time>{fmtTime(result.timestamp)}</time></div>)}{results.length === 0 && <Empty>Nenhum comando nesta sessão.</Empty>}</div></details>
  </div>;
}

function ServoControl({ id, label, telemetry, disabled, onCommand }: { id: ServoId; label: string; telemetry: Telemetry; disabled: boolean; onCommand: (command: CommandInput) => Promise<void> }) {
  const servo = telemetry.servos[id]; const [target, setTarget] = useState(Math.round(servo.commandedAngle)); const [duration, setDuration] = useState(500); const [easing, setEasing] = useState<"smootherstep" | "linear">("smootherstep");
  useEffect(() => setTarget((value) => Math.min(servo.calibratedMax, Math.max(servo.calibratedMin, value))), [servo.calibratedMin, servo.calibratedMax]);
  return <Card title={label} eyebrow={`GPIO ${servo.gpio}`} action={<StatusPill tone={servo.movementState === "MOVING" ? "green" : "gray"}>{servo.movementState === "MOVING" ? "MOVENDO" : "PARADO"}</StatusPill>}><div className="control-value"><span>Alvo comandado</span><strong>{target}°</strong></div><input className="range" type="range" min={servo.calibratedMin} max={servo.calibratedMax} value={target} disabled={disabled} onChange={(event) => setTarget(Number(event.target.value))}/><div className="range-labels"><span>{servo.calibratedMin}°</span><span>faixa calibrada</span><span>{servo.calibratedMax}°</span></div><div className="fine-controls"><button disabled={disabled || target <= servo.calibratedMin} onClick={() => setTarget(target - 1)}>−1°</button><button disabled={disabled || target >= servo.calibratedMax} onClick={() => setTarget(target + 1)}>+1°</button><label>Duração<input type="number" min="100" max="10000" step="100" value={duration} disabled={disabled} onChange={(e) => setDuration(Number(e.target.value))}/><small>ms</small></label><label>Easing<select value={easing} disabled={disabled} onChange={(e) => setEasing(e.target.value as typeof easing)}><option value="smootherstep">Smootherstep</option><option value="linear">Linear</option></select></label></div><button className="primary-button" disabled={disabled} onClick={() => void onCommand({ type: "MOVE_SERVO", servo: id, targetAngle: target, durationMs: duration, easing })}>Executar movimento</button><p className="data-disclaimer">PWM {servo.pulseMinUs}–{servo.pulseMaxUs} µs · Posição comandada atual {servo.commandedAngle.toFixed(1)}°</p></Card>;
}

function Calibration({ telemetry, samples, connected }: { telemetry: Telemetry; samples: Telemetry[]; connected: boolean }) {
  const [profile, setProfile] = useState<CalibrationProfile>(defaultCalibration); const [profiles, setProfiles] = useState<CalibrationProfile[]>([]); const [retentionHours, setRetentionHours] = useState(168); const [status, setStatus] = useState("");
  useEffect(() => { void Promise.all([api.calibrations(), api.configuration()]).then(([data, configuration]) => { setProfile(data.active); setProfiles(data.profiles); setRetentionHours(configuration.retentionHours); }).catch((error: Error) => setStatus(error.message)); }, []);
  const save = async () => { if (!window.confirm("Aplicar este perfil? Confirme que os limites foram avaliados em pequenos incrementos e sem interferência mecânica.")) return; try { const next = { ...profile, id: crypto.randomUUID(), name: `${profile.name.replace(/ \(.*\)$/, "")} (${new Date().toLocaleTimeString("pt-BR")})`, createdAt: new Date().toISOString() }; await Promise.all([api.saveCalibration(next), api.saveConfiguration(retentionHours)]); setProfile(next); setProfiles([next, ...profiles]); setStatus("Perfil e retenção validados, persistidos e aplicados."); } catch (error) { setStatus(error instanceof Error ? error.message : "Falha ao salvar"); } };
  const importProfile = async (file: File) => { try { const raw: unknown = JSON.parse(await file.text()); const bundle = ConfigurationBundleSchema.safeParse(raw); const imported = bundle.success ? bundle.data.calibration : CalibrationProfileSchema.parse(raw); setProfile(imported); if (bundle.success) setRetentionHours(bundle.data.retentionHours); setStatus("Configuração importada para pré-visualização. Salve para aplicar ao dispositivo."); } catch (error) { setStatus(error instanceof Error ? `Importação rejeitada: ${error.message}` : "Arquivo de configuração inválido"); } };
  const chart = samples.slice(-150).map((s) => ({ time: fmtTime(s.timestamp), analog: s.sensor.analogRaw, digital: s.sensor.digitalDetected == null ? null : s.sensor.digitalDetected ? 4095 : 0 }));
  const updateServo = (servo: ServoId, key: "minAngle" | "maxAngle" | "safeAngle" | "minPulseUs" | "maxPulseUs", value: number) => setProfile({ ...profile, [servo]: { ...profile[servo], [key]: value } });
  return <div className="calibration-layout"><div className="warning-panel"><AlertTriangle/><div><strong>Calibração exige supervisão física</strong><p>Use incrementos pequenos. Nunca busque batentes automaticamente. Ruído, vibração ou travamento não comprovam limite seguro; interrompa a alimentação em caso de comportamento anormal.</p></div></div>
    <Card title="Sinal e limiar" eyebrow="TCRT5000 · GPIO 34/35" className="cal-chart"><div className="sensor-live"><Metric label="ADC bruto" value={telemetry.sensor.analogRaw ?? "Indisponível"}/><Metric label="Entrada digital" value={telemetry.sensor.digitalDetected == null ? "INDISPONÍVEL" : telemetry.sensor.digitalDetected ? "ATIVA" : "INATIVA"}/><Metric label="Detecção filtrada" value={telemetry.sensor.filteredDetected == null ? "INDISPONÍVEL" : telemetry.sensor.filteredDetected ? "CONFIRMADA" : "LIVRE"}/></div><MiniChart data={chart} series={[{ key:"analog", label:"ADC bruto", color:"#f3f3f3" },{ key:"digital", label:"Entrada digital", color:"#aaa", dashed:true }]} min={0} max={4095} threshold={profile.detectionThreshold} height={260}/></Card>
    <Card title="Filtro e retenção" eyebrow="SENSIBILIDADE ≠ TEMPO"><div className="form-grid"><NumberField label="Limiar ADC" value={profile.detectionThreshold} min={0} max={4095} onChange={(value) => setProfile({ ...profile, detectionThreshold: value })}/><label className="field"><span>Polaridade</span><select value={profile.detectionAboveThreshold ? "above" : "below"} onChange={(e) => setProfile({ ...profile, detectionAboveThreshold: e.target.value === "above" })}><option value="below">Detecta abaixo do limiar</option><option value="above">Detecta acima do limiar</option></select></label><NumberField label="Confirmação de detecção" unit="ms" value={profile.detectionConfirmMs} min={0} max={2000} onChange={(value) => setProfile({ ...profile, detectionConfirmMs: value })}/><NumberField label="Confirmação de sensor livre" unit="ms" value={profile.clearConfirmMs} min={0} max={5000} onChange={(value) => setProfile({ ...profile, clearConfirmMs: value })}/><NumberField label="Amostragem persistida" unit="ms" value={profile.sampleIntervalMs} min={20} max={5000} onChange={(value) => setProfile({ ...profile, sampleIntervalMs: value })}/><NumberField label="Retenção histórica" unit="h" value={retentionHours} min={1} max={8760} onChange={setRetentionHours}/></div></Card>
    {(["base", "arm"] as ServoId[]).map((id) => <Card key={id} title={id === "base" ? "Limites da base" : "Limites da articulação"} eyebrow={`SERVO · GPIO ${telemetry.servos[id].gpio}`}><div className="form-grid"><NumberField label="Ângulo mínimo" unit="°" value={profile[id].minAngle} min={0} max={180} onChange={(v) => updateServo(id, "minAngle", v)}/><NumberField label="Ângulo máximo" unit="°" value={profile[id].maxAngle} min={0} max={180} onChange={(v) => updateServo(id, "maxAngle", v)}/><NumberField label="Posição segura" unit="°" value={profile[id].safeAngle} min={0} max={180} onChange={(v) => updateServo(id, "safeAngle", v)}/><NumberField label="Pulso mínimo" unit="µs" value={profile[id].minPulseUs} min={400} max={1500} onChange={(v) => updateServo(id, "minPulseUs", v)}/><NumberField label="Pulso máximo" unit="µs" value={profile[id].maxPulseUs} min={1500} max={2800} onChange={(v) => updateServo(id, "maxPulseUs", v)}/></div></Card>)}
    <Card title="Perfis persistidos" eyebrow="RESTAURAÇÃO"><div className="profile-list">{profiles.slice(0, 4).map((item) => <button key={item.id} onClick={() => setProfile(item)}><div><strong>{item.name}</strong><span>{new Date(item.createdAt).toLocaleString("pt-BR")}</span></div><span>Carregar</span></button>)}</div><div className="button-row"><button className="primary-button" disabled={!connected || telemetry.robotState === "RUNNING"} onClick={() => void save()}>Salvar novo perfil</button><label className="secondary-button file-button">Importar JSON<input type="file" accept="application/json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importProfile(file); }}/></label><a className="secondary-button" href="/api/configuration/export" download>Exportar JSON</a></div>{status && <div className="feedback">{status}</div>}</Card>
  </div>;
}

function NumberField({ label, unit, value, min, max, onChange }: { label: string; unit?: string; value: number; min: number; max: number; onChange: (value: number) => void }) { return <label className="field"><span>{label}</span><div><input type="number" value={value} min={min} max={max} onChange={(e) => onChange(Number(e.target.value))}/>{unit && <small>{unit}</small>}</div></label>; }

function HistoryPage({ live }: { live: Telemetry[] }) {
  const [data, setData] = useState<Telemetry[]>([]); const [range, setRange] = useState("1h"); const [paused, setPaused] = useState(false); const [error, setError] = useState("");
  useEffect(() => { void api.telemetry(range).then(setData).catch((e: Error) => setError(e.message)); }, [range]); const source = paused ? data : [...data, ...live].slice(-2000);
  const chart = source.map((s) => ({ time: fmtTime(s.timestamp), analog: s.sensor.analogRaw, base: Number(s.servos.base.commandedAngle.toFixed(1)), arm: Number(s.servos.arm.commandedAngle.toFixed(1)), cycle: s.cycle.lastDurationMs ? s.cycle.lastDurationMs / 1000 : null, rssi: s.wifiRssiDbm }));
  return <div className="history-layout"><div className="history-toolbar"><div className="segmented">{["15m", "1h", "6h", "24h"].map((value) => <button key={value} className={range === value ? "active" : ""} onClick={() => setRange(value)}>{value}</button>)}</div><button className="secondary-button" onClick={() => setPaused(!paused)}>{paused ? "Retomar atualização" : "Pausar gráfico"}</button><a className="secondary-button" href={`/api/telemetry?format=csv&limit=10000`} download><Download/> CSV</a><a className="secondary-button" href={`/api/telemetry?limit=10000`} download><Download/> JSON</a></div>{error && <div className="fault-banner">{error}</div>}
    <Card title="Sensor infravermelho" eyebrow="HISTÓRICO"><MiniChart data={chart} series={[{ key:"analog", label:"ADC bruto", color:"#f3f3f3", fill:true }]} min={0} max={4095} height={260}/></Card>
    <Card title="Comandos dos servos" eyebrow="NÃO É POSIÇÃO MEDIDA"><MiniChart data={chart} series={[{ key:"base", label:"Base °", color:"#f3f3f3" },{ key:"arm", label:"Articulação °", color:"#aaa", dashed:true }]} min={0} max={180} height={260}/></Card>
    <Card title="Qualidade da conexão" eyebrow="RSSI E INTERRUPÇÕES"><MiniChart data={chart} series={[{ key:"rssi", label:"RSSI dBm", color:"#f3f3f3" }]} min={-100} max={-20} height={220}/><p className="data-disclaimer">Em simulação, RSSI permanece indisponível em vez de receber um valor fictício.</p></Card>
  </div>;
}

function Diagnostics({ telemetry, connection, lastMessageAt, events, results }: { telemetry: Telemetry | null; connection: string; lastMessageAt: number | null; events: ReturnType<typeof useRobotStore.getState>["events"]; results: ReturnType<typeof useRobotStore.getState>["commandResults"] }) {
  const [simMessage, setSimMessage] = useState(""); const simulate = async (body: Parameters<typeof api.simulate>[0]) => { try { await api.simulate(body); setSimMessage("Cenário de simulação aceito."); } catch (e) { setSimMessage(e instanceof Error ? e.message : "Falha na simulação"); } };
  const clearFault = async () => { if (!window.confirm("Confirma a limpeza da falha? Verifique fisicamente a causa antes de rearmar o sistema.")) return; try { await api.command({ type:"CLEAR_FAULT", commandId:crypto.randomUUID(), requestedAt:new Date().toISOString(), confirmDangerousMotion:true }); setSimMessage("Solicitação de limpeza enviada e validada."); } catch (error) { setSimMessage(error instanceof Error ? error.message : "Falha ao limpar"); } };
  return <div className="diagnostics-layout"><Card title="Identidade e transporte" eyebrow="DISPOSITIVO"><div className="diagnostic-table"><Row label="Identificador" value={telemetry?.deviceId}/><Row label="Firmware" value={telemetry?.firmwareVersion}/><Row label="Ambiente" value={telemetry?.environment}/><Row label="Conexão do dispositivo" value={telemetry?.deviceConnection}/><Row label="Conexão frontend" value={connection}/><Row label="Última mensagem" value={lastMessageAt ? new Date(lastMessageAt).toLocaleString("pt-BR") : undefined}/><Row label="Uptime" value={telemetry ? fmtDuration(telemetry.uptimeMs) : undefined}/><Row label="Heap disponível" value={telemetry?.heapFreeBytes == null ? undefined : `${telemetry.heapFreeBytes.toLocaleString("pt-BR")} bytes`}/><Row label="Wi-Fi RSSI" value={telemetry?.wifiRssiDbm == null ? undefined : `${telemetry.wifiRssiDbm} dBm`}/></div></Card>
    <Card title="Entradas e estado" eyebrow="ÚLTIMO SNAPSHOT"><div className="diagnostic-table"><Row label="Estado do robô" value={telemetry?.robotState}/><Row label="ADC infravermelho" value={telemetry?.sensor.analogRaw?.toString()}/><Row label="Entrada digital" value={telemetry?.sensor.digitalDetected == null ? undefined : String(telemetry.sensor.digitalDetected)}/><Row label="Base comandada" value={telemetry ? `${telemetry.servos.base.commandedAngle.toFixed(1)}°` : undefined}/><Row label="Braço comandado" value={telemetry ? `${telemetry.servos.arm.commandedAngle.toFixed(1)}°` : undefined}/><Row label="Posição medida" value={undefined}/></div></Card>
    {telemetry?.environment === "SIMULATION" && <Card title="Injeção de cenários" eyebrow="SOMENTE SIMULAÇÃO" className="simulation-panel"><p className="body-copy">Exercite detecção, perda de conexão, rejeições e recuperação sem hardware físico.</p><div className="button-grid"><button onClick={() => void simulate({ type: "SET_OBJECT", detected: true })}>Objeto detectado</button><button onClick={() => void simulate({ type: "SET_OBJECT", detected: false })}>Sensor livre</button><button onClick={() => void simulate({ type: "DISCONNECT", durationMs: 4000 })}>Perder conexão (4 s)</button><button className="danger" onClick={() => void simulate({ type: "INJECT_FAULT", code: "INTERNAL_FAULT" })}>Injetar falha</button><button disabled={!telemetry.activeFault} onClick={() => void clearFault()}>Limpar falha verificada</button></div>{simMessage && <div className="feedback">{simMessage}</div>}</Card>}
    <Card title="Eventos de falha e aviso" eyebrow="DIAGNÓSTICO"><div className="event-list">{events.filter((event) => event.severity !== "INFO").map((event) => <div className={`event ${event.severity.toLowerCase()}`} key={event.id}><EventIcon severity={event.severity}/><div><strong>{event.message}</strong><span>{event.code}</span></div><time>{fmtTime(event.timestamp)}</time></div>)}{!events.some((event) => event.severity !== "INFO") && <Empty>Nenhum aviso ou falha nesta sessão.</Empty>}</div></Card>
    <Card title="Últimos acknowledgements" eyebrow="COMANDOS"><div className="command-list">{results.slice(0, 12).map((result, i) => <div key={`${result.commandId}-${i}`}><code>{result.commandId.slice(0, 12)}</code><CommandBadge status={result.status}/><span>{result.reason ?? "—"}</span></div>)}{results.length === 0 && <Empty>Nenhum acknowledgement recebido.</Empty>}</div></Card>
  </div>;
}
function Row({ label, value }: { label: string; value?: string | undefined }) { return <div><span>{label}</span>{value ? <strong>{value}</strong> : <em>Indisponível</em>}</div>; }
