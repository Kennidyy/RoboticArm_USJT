import { parseColorStatus, colorLocked } from './color-sensor.mjs';
import { mountSorting } from './sorting-ui.mjs';
import { HOME_POSE, LIMITS, signature, occupancy, sensorColorReading } from './sorting-domain.mjs';
import { colorBin, detectColorComponents } from './vision.mjs';

const motors = [
  { id: 'B', name: 'Base', pin: 13, min: 0, max: 180 },
  { id: 'A1', name: 'Articulação 1', pin: 12, min: 15, max: 180 },
  { id: 'A2', name: 'Articulação 2', pin: 14, min: 0, max: 180 },
  { id: 'G', name: 'Garra', pin: 27, min: LIMITS[3][0], max: LIMITS[3][1], minLabel: 'Aberta', maxLabel: 'Fechada' },
];
const maxPoses = 32;
const sliderIntervalMs = 50;
const esp32Usb = { usbVendorId: 0x1a86, usbProductId: 0x55d4 };
const serialIds = { connection: 'usb-connection', add: 'usb-add', run: 'usb-run' };
const byId = id => document.getElementById(serialIds[id] ?? id);
const buttons = Object.fromEntries(
  ['connect', 'home', 'add', 'reset', 'save', 'run', 'loop', 'stop', 'clear'].map((id) => [id, byId(id)]),
);
const joystickSettings = byId('joystick-settings');
const headerStop = byId('usb-stop-header');
const posePattern = /\bB=(\d+) A1=(\d+) A2=(\d+) G=(\d+)$/;
const statusPattern = /^Movimento: (em andamento|parado) \| Rascunho: (\d+) \| Preset salvo: (\d+)$/;
const encoder = new TextEncoder();
let session;
let sortPending = false;
let connecting = false;
let flashing = false;
let usbSamples = [];
let usbLatest = null;
let publishedConnection = '';
let sortingConfig = {revision: -1, config: {colors: [], sectors: []}};
let usbNotice = { text: '', error: false };
const flashButton = byId('flash-firmware');
const joystick = { pad: null, mapping: null, calibration: null, armed: false, moved: false };
const joystickAxes = [0, 1, 3, 2];
const joystickDeadZone = 0.18;
const calibrationSteps = [
  'Empurre o analógico esquerdo para a direita.',
  'Empurre o analógico esquerdo para baixo.',
  'Empurre o analógico direito para baixo.',
  'Empurre o analógico direito para a direita.',
];

const controls = motors.map((motor, index) => {
  const card = document.createElement('div');
  card.className = 'motor card';
  const minLabel = motor.minLabel ? `${motor.minLabel} · ` : '';
  const maxLabel = motor.maxLabel ? `${motor.maxLabel} · ` : '';
  card.innerHTML = `
    <div class="motor-heading"><div><label for="motor-${motor.id}">${motor.name}</label><small>GPIO ${motor.pin}</small></div><output aria-hidden="true">—</output></div>
    <input id="motor-${motor.id}" type="range" min="${motor.min}" max="${motor.max}" value="${HOME_POSE[index]}" disabled>
    <div class="range-labels"><span>${minLabel}${motor.min}°</span><span>${maxLabel}${motor.max}°</span></div>
    <div class="motor-steps" role="group" aria-label="Ajuste fino de ${motor.name}">
      <button type="button" data-step="-5" disabled>-5°</button>
      <button type="button" data-step="-1" disabled>-1°</button>
      <button type="button" data-step="1" disabled>+1°</button>
      <button type="button" data-step="5" disabled>+5°</button>
    </div>`;
  const slider = card.querySelector('input');
  const angle = card.querySelector('output');
  const stepButtons = [...card.querySelectorAll('.motor-steps button')];
  const applyTargetAngle = (nextAngle) => {
    const active = session;
    if (!active?.ready || active.closing || active.playback || active.action || active.stopping || sortPending || active.sortTransition || colorLocked(active.color)) return;
    const clamped = Math.min(motor.max, Math.max(motor.min, nextAngle));
    queueTarget(active, index, clamped);
    scheduleTargets(active);
    render();
  };
  slider.addEventListener('input', () => applyTargetAngle(Number(slider.value)));
  for (const btn of stepButtons) {
    btn.addEventListener('click', () => {
      const active = session;
      if (!active?.ready) return;
      const current = active.targets[index]?.angle ?? active.angles[index];
      applyTargetAngle(current + Number(btn.dataset.step));
    });
  }
  byId('motors').append(card);
  return { slider, angle, stepButtons, min: motor.min, max: motor.max };
});

function usbConnectionState() {
  return flashing ? 'FLASHING' : session?.closing ? 'DISCONNECTED' : session?.ready ? 'ONLINE' : session || connecting ? 'CONNECTING' : 'DISCONNECTED';
}

function publishUsbState() {
  const connection = usbConnectionState();
  publishedConnection = connection;
  const color = connection === 'ONLINE' ? session.color ?? null : null;
  window.dispatchEvent(new CustomEvent('a3:usb-state', { detail: {
    connection, motors, latest: usbLatest, samples: usbSamples, notice: usbNotice,
    color, colorReading: sensorColorReading(color, sortingConfig.config.colors, session?.lastPieceRgb, Date.now(), session?.lastPieceRaw),
    sessionId: session?.sortSessionId ?? null, stopping: Boolean(session?.stopping),
    colorBusy: Boolean(session?.action || session?.moving || session?.playback || session?.stopping || session?.targets.some(Boolean)),
  } }));
}

window.addEventListener('a3:usb-request', publishUsbState);

function recordUsbStatus(active) {
  const timestamp = Date.now();
  usbLatest = {
    timestamp, angles: [...active.angles], moving: active.moving,
    draftCount: active.draftCount, presetCount: active.presetCount,
  };
  // Keep one sample per second, with a bounded in-memory history.
  if (!usbSamples.length || timestamp - usbSamples[usbSamples.length - 1].timestamp >= 1000) {
    usbSamples = [...usbSamples, usbLatest].slice(-3600);
  }
  publishUsbState();
}

function message(text, error = false) {
  const feedback = byId('feedback');
  feedback.textContent = text;
  feedback.dataset.error = String(error);
  if (usbNotice.text !== text || usbNotice.error !== error) {
    usbNotice = { text, error };
    publishUsbState();
  }
}

function render() {
  const active = session;
  const ready = !!active?.ready && !active.closing;
  const auto = sortPending || active?.sortTransition || colorLocked(active?.color);
  const busy = auto || !!active?.action || !!active?.playback || !!active?.moving || !!active?.stopping || active?.targets.some((target) => target !== null);
  const badge = byId('connection');
  badge.textContent = flashing ? 'Gravando firmware…' : ready ? 'ESP32 conectado' : active || connecting ? 'Conectando…' : 'Desconectado';
  badge.dataset.online = String(ready);
  if (publishedConnection !== usbConnectionState()) publishUsbState();
  window.dispatchEvent(new Event('a3:statuschange'));
  buttons.connect.textContent = ready ? 'Desconectar' : 'Conectar ESP32';
  buttons.connect.disabled = flashing || connecting || !!active?.closing;
  flashButton.disabled = flashing || connecting || !!active;
  buttons.home.disabled = !ready || auto || !!active?.playback || !!active?.action || !!active?.stopping;
  buttons.add.disabled = !ready || busy || active.draftCount >= maxPoses;
  buttons.reset.disabled = !ready || busy || active.draftCount === 0;
  buttons.save.disabled = !ready || busy || active.draftCount === 0;
  buttons.run.disabled = !ready || busy || active.presetCount === 0;
  buttons.loop.disabled = buttons.run.disabled;
  buttons.stop.disabled = !active?.writer || !!active.closing;
  buttons.clear.disabled = !ready || auto || busy;
  headerStop.hidden = buttons.stop.disabled || !byId('control-panel').hidden;

  controls.forEach(({ slider, angle, stepButtons, min, max }, index) => {
    const locked = !ready || auto || !!active?.playback || !!active?.action || !!active?.stopping;
    slider.disabled = locked;
    if (!ready) {
      for (const btn of stepButtons) btn.disabled = true;
      return;
    }
    const numValue = active.targets[index]?.angle ?? active.angles[index];
    const value = String(numValue);
    if (slider.value !== value) slider.value = value;
    angle.value = `${value}°`;
    for (const btn of stepButtons) {
      const step = Number(btn.dataset.step);
      btn.disabled = locked || (step < 0 ? numValue <= min : numValue >= max);
    }
  });
  if (!ready) controls.forEach((control) => { control.angle.value = '—'; });
  byId('draft').textContent = `${ready ? active.draftCount : '—'} / ${maxPoses}`;
  const mode = active?.playback === 'LOOP' ? 'Em loop' : 'Executando uma vez';
  byId('motion').textContent = !ready ? 'Aguardando conexão' : active.playback
    ? `${mode} · posição ${active.step} de ${active.presetCount}`
    : busy ? 'Aguardando o braço' : 'Braço parado';
  for (const item of byId('positions').children) {
    if (active?.playback && Number(item.dataset.step) === active.step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  }
}

function showPreset(positions) {
  const list = byId('positions');
  list.replaceChildren(...positions.map((pose, index) => {
    const item = document.createElement('li');
    item.dataset.step = index + 1;
    const stepNum = document.createElement('span');
    stepNum.className = 'step-index';
    stepNum.textContent = `#${index + 1}`;
    const chips = document.createElement('div');
    chips.className = 'pose-chips';
    pose.forEach((angle, motor) => {
      const chip = document.createElement('span');
      chip.className = 'pose-chip';
      chip.textContent = `${motors[motor].id} ${angle}°`;
      chips.append(chip);
    });
    item.append(stepNum, chips);
    return item;
  }));
  byId('saved-count').textContent = session?.ready ? `(${positions.length})` : '';
  byId('empty').hidden = positions.length > 0;
  byId('empty').textContent = session?.ready ? 'Nenhum preset salvo.' : 'Conecte o ESP32 para consultar o preset.';
}

async function write(active, text) {
  try {
    await active.writer.write(encoder.encode(text));
    return true;
  } catch {
    if (active === session && !active.closing) void disconnect('A comunicação por USB foi interrompida.');
    return false;
  }
}

function queueTarget(active, index, angle) {
  const target = { angle };
  active.targets[index] = target;
  active.pendingTargets.set(index, target);
}

function scheduleTargets(active) {
  if (active.closing || active.stopping || sortPending || active.sortTransition || colorLocked(active.color) || active.sendingTargets || active.targetTimer !== null || !active.pendingTargets.size) return;
  const delay = Math.max(0, active.nextTargetAt - performance.now());
  if (delay === 0) {
    void sendTargets(active);
  } else {
    active.targetTimer = setTimeout(() => {
      active.targetTimer = null;
      void sendTargets(active);
    }, delay);
  }
}

async function sendTargets(active) {
  const commands = [...active.pendingTargets].map(([index, target]) => `${motors[index].id} ${target.angle}\n`).join('');
  active.pendingTargets.clear();
  active.sendingTargets = true;
  active.nextTargetAt = performance.now() + sliderIntervalMs;
  await write(active, commands);
  active.sendingTargets = false;
  scheduleTargets(active);
}

function cancelTargets(active) {
  clearTimeout(active.targetTimer);
  active.targetTimer = null;
  active.pendingTargets.clear();
}

function refresh(active, list = false) {
  if (active.request || active.closing) return;
  const sentTargets = active.sendingTargets || active.pendingTargets.size ? [] : [...active.targets];
  active.request = { list, receivedStatus: false, poses: [], sentTargets, sentAt: performance.now() };
  void write(active, list ? 'STATUS\nLIST\n' : 'STATUS\n');
}

function completeRequest(active) {
  const request = active.request;
  if (!request?.receivedStatus || !request.pose || (request.list && request.poses.length !== active.presetCount)) return;
  active.request = null;
  if (request.action && active.action === request.action) active.action = null;
  if (!active.ready && !request.list) return;
  const first = !active.ready;
  active.ready = true;
  active.lastStatusRequestAt = request.sentAt;
  active.lastStatusPose = [...request.pose];
  recordUsbStatus(active);
  if (request.list) showPreset(request.poses);
  if (first) message('ESP32 conectado. Ajuste os motores e adicione as posições na ordem desejada.');
  render();
}

async function captureCurrentPose() {
  const active = session;
  const startedAt = performance.now();
  const deadline = startedAt + 5000;
  while (performance.now() < deadline) {
    if (!active?.ready || active !== session || active.closing || active.stopping ||
        active.action || active.playback || sortPending || active.sortTransition || colorLocked(active.color)) {
      throw new Error('Conecte o ESP32 e mantenha o braço em modo manual para capturar.');
    }
    if (active.lastStatusRequestAt > startedAt && active.color?.sortProtocol === 1 &&
        Date.now() - active.color.timestamp < 1500 && !active.moving &&
        !active.sendingTargets && !active.pendingTargets.size && !active.targets.some(Boolean)) {
      return [...active.lastStatusPose];
    }
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('Não foi possível confirmar uma pose atual com o braço parado. Aguarde e tente novamente.');
}

function onLine(active, line) {
  if (active !== session || active.closing) return;
  if (/^SORT_(ACK|EVENT) /.test(line)) {
    window.dispatchEvent(new CustomEvent('a3:sort-line', {detail: {line, sessionId: active.sortSessionId}}));
    return;
  }
  if (line.startsWith('COLOR ')) {
    active.sortSessionId ??= crypto.randomUUID();
    const data = parseColorStatus(line);
    if (data) {
      active.color = { ...data, timestamp: Date.now() };
      if (!data.sorting || data.sortTesting) { active.lastPieceRgb = null; active.lastPieceRaw = null; }
      else if (data.ticket > 0 && ['AWAIT_VISION','RUNNING'].includes(data.mode)) {
        active.lastPieceRgb = data.ticketRgb;
        active.lastPieceRaw = data.ticketRaw;
      }
      if (colorLocked(data)) {
        active.sortTransition = false;
        cancelTargets(active);
        active.targets.fill(null);
        joystick.armed = joystick.moved = false;
      }
    }
    return;
  }
  if (/^COLOR_(ACK|EVENT|ROUTE|POSE) /.test(line)) {
    window.dispatchEvent(new CustomEvent('a3:color-line', { detail: line }));
    return;
  }
  if (!active.ready && (/^Base: \d+$/.test(line) || line === 'Modo manual e LOOP ativados.')) {
    void disconnect('O ESP32 respondeu com o sketch antigo. Use Instalar firmware e conecte novamente.');
    return;
  }
  const pose = line.match(posePattern)?.slice(1).map(Number);
  const status = line.match(statusPattern);
  const progress = line.match(/^(LOOP|RUN) \| Posicao (\d+) de (\d+)$/);
  if (line.startsWith('Angulos comandados:') && pose) {
    if (!pose.every((angle, i) => angle >= motors[i].min && angle <= motors[i].max)) return;
    active.angles = pose;
    if (active.request) active.request.pose = pose;
  } else if (status) {
    active.moving = status[1] === 'em andamento';
    active.draftCount = Number(status[2]);
    active.presetCount = Number(status[3]);
    if (!active.moving) {
      active.targets = active.targets.map((target, i) =>
        target === active.request?.sentTargets[i] && target?.angle === active.angles[i] ? null : target);
    }
    if (active.request) active.request.receivedStatus = true;
    // Mesmo um preset vazio tem uma resposta propria de LIST.
    if (!active.request?.list || active.presetCount > 0) completeRequest(active);
  } else if (progress) {
    active.playback = progress[1];
    active.step = Number(progress[2]);
  } else if (/^\d+\./.test(line) && pose && active.request?.list) {
    active.request.poses.push(pose);
    completeRequest(active);
  } else if (line === 'Nenhum preset salvo.' && active.request?.list) {
    completeRequest(active);
  } else if (/^(RUN|LOOP) iniciado\./.test(line)) {
    active.playback = line.startsWith('RUN') ? 'RUN' : 'LOOP';
    active.step = 1;
    message(active.playback === 'RUN' ? 'Executando o preset uma vez.' : 'Repetindo o preset em loop.');
  } else if (/^(Movimento interrompido|Execucao concluida)\./.test(line)) {
    active.playback = null;
    active.targets.fill(null);
    active.moving = false;
    if (line.startsWith('Movimento')) {
      active.stopping = false;
      active.sortTransition = false;
      active.stopAcknowledged?.();
    }
    message(line.startsWith('Movimento') ? 'Movimento interrompido.' : 'Execução concluída.');
  } else if (/^Posicao \d+ gravada:/.test(line)) {
    message(`Posição ${line.match(/\d+/)[0]} adicionada ao rascunho.`);
  } else if (line.startsWith('Preset salvo com')) {
    message('Preset gravado na memória do ESP32.');
  } else if (line.startsWith('Rascunho limpo.')) {
    message('Rascunho limpo. O preset salvo continua disponível.');
  } else if (line.startsWith('Preset e rascunho apagados')) {
    active.draftCount = 0;
    active.presetCount = 0;
    active.playback = null;
    active.moving = false;
    active.stopping = false;
    showPreset([]);
    message('Preset salvo e rascunho apagados da memória do ESP32.');
  } else if (line.startsWith('Falha ao apagar preset')) {
    active.stopping = false;
    message(line, true);
  } else if (/^(Falha|Aguarde|Use |Servos indisponiveis|Nenhum preset salvo|Comando invalido|Rascunho cheio)/.test(line)) {
    if (line.startsWith('Use ') || line.startsWith('Servos')) active.targets.fill(null);
    message(line, true);
  }
  render();
}

async function read(active) {
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (active === session) {
      const { value, done } = await active.reader.read();
      if (done) break;
      const lines = (buffer + decoder.decode(value, { stream: true })).split('\n');
      buffer = lines.pop().slice(-1024);
      for (const line of lines) onLine(active, line.trim());
    }
  } catch {
    // O encerramento libera as travas e informa a perda da conexão.
  } finally {
    active.reader.releaseLock();
    if (active === session && !active.closing) void disconnect('A comunicação por USB foi interrompida.');
  }
}

async function disconnect(reason) {
  const active = session;
  if (!active || active.closing) return;
  active.closing = true;
  joystick.armed = false;
  joystick.moved = false;
  cancelTargets(active);
  clearInterval(active.timer);
  render();
  let stopped = false;
  if (!reason) {
    let timeout;
    const acknowledged = new Promise((resolve) => {
      active.stopAcknowledged = () => resolve(true);
      timeout = setTimeout(() => resolve(false), 700);
    });
    void write(active, 'STOP\n');
    stopped = await acknowledged;
    clearTimeout(timeout);
  }
  await active.reader.cancel().catch(() => {});
  await active.reading;
  active.writer.releaseLock();
  await active.port.close().catch(() => {});
  session = null;
  connecting = false;
  showPreset([]);
  const notice = reason ?? (stopped ? 'ESP32 desconectado.' : 'ESP32 desconectado. A parada não foi confirmada.');
  message(notice, !!reason || !stopped);
  render();
}

async function connect(selectedPort) {
  if (flashing || connecting) return;
  if (session) return disconnect();
  if (!navigator.serial) {
    message('Abra o painel no Microsoft Edge ou no Chrome para conectar via USB.', true);
    return;
  }
  connecting = true;
  render();
  let port;
  try {
    port = selectedPort ?? await navigator.serial.requestPort({ filters: [esp32Usb] });
    await port.open({ baudRate: 115200, flowControl: 'none' });
    // CH9102 usa DTR e RTS para controlar BOOT e EN do ESP32.
    // Libera ambos para manter o firmware em execução normal.
    await port.setSignals({ dataTerminalReady: false, requestToSend: false });
    const active = {
      port, reader: port.readable.getReader(), writer: port.writable.getWriter(),
      angles: [...HOME_POSE], targets: motors.map(() => null),
      pendingTargets: new Map(), targetTimer: null, sendingTargets: false, nextTargetAt: 0, stopping: false,
      draftCount: 0, presetCount: 0, step: 0,
      ready: false, moving: false, playback: null, action: null, request: null,
    };
    session = active;
    usbLatest = null;
    usbSamples = [];
    active.reading = read(active);
    const startedAt = performance.now();
    active.timer = setInterval(() => {
      const now = performance.now();
      const elapsed = now - startedAt;
      if (!active.ready && elapsed > 10000) {
        void disconnect('A USB abriu, mas não recebeu STATUS e LIST do ESP32. Confira a porta CH9102 e reconecte. Use Instalar firmware somente se a placa estiver vazia ou com firmware incompatível.');
      } else if (active.ready && active.request && now - active.request.sentAt > 2500) {
        void disconnect('O ESP32 deixou de responder durante a conexão. Confira o cabo USB e conecte novamente.');
      } else if (!active.ready && active.request && now - active.request.sentAt > 1500) {
        active.request = null;
      } else if (elapsed > 1000 && !active.action) {
        refresh(active, !active.ready);
      }
    }, 200);
    message('Consultando o ESP32…');
  } catch (error) {
    await port?.close().catch(() => {});
    message(error.name === 'NotFoundError' ? 'Selecione o adaptador USB CH9102 do ESP32. Se ele não aparecer, confira o cabo USB.' : 'Não foi possível abrir a porta USB. Feche o Monitor Serial ou outro painel conectado e tente novamente.', true);
  } finally {
    connecting = false;
    render();
  }
}

async function command(text) {
  const active = session;
  if (!active?.ready || active.closing || active.action || active.stopping || sortPending || active.sortTransition || colorLocked(active.color)) return;
  if (text.startsWith('COLOR ') && (active.moving || active.playback || active.targets.some(Boolean))) return;
  const action = {};
  joystick.armed = false;
  joystick.moved = false;
  active.action = action;
  publishUsbState();
  if (text === 'H') {
    cancelTargets(active);
    active.targets.fill(null);
  }
  render();
  let awaitingStatus = false;
  try {
    // Espera a consulta anterior para preservar a ordem de leitura do preset.
    while (active.request && active.action === action && !active.closing) {
      if (performance.now() - active.request.sentAt > 2500) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (active.action === action && !active.closing && await write(active, `${text}\n`) && !active.closing) {
      refresh(active, text === 'SAVE');
      active.request.action = action;
      awaitingStatus = true;
    }
  } finally {
    if (!awaitingStatus && active.action === action) active.action = null;
    if (active === session) { render(); publishUsbState(); }
  }
}

buttons.connect.addEventListener('click', () => void connect());

flashButton.addEventListener('click', async () => {
  if (session || connecting || flashing) return;
  if (!navigator.serial) {
    message('Use Chrome ou Edge para instalar o firmware via USB.', true);
    return;
  }
  if (!window.confirm('Instalar o firmware A3 de quatro atuadores no ESP32 clássico? Isso substitui o programa atual. Desligue a alimentação dos servos antes de continuar.')) return;
  flashing = true;
  render();
  let port;
  let transport;
  let installed = false;
  try {
    port = await navigator.serial.requestPort({ filters: [esp32Usb] });
    message('Carregando o firmware A3…');
    const { ESPLoader, Transport } = await import('/firmware/esptool.js');
    const manifestResponse = await fetch('/firmware/manifest.json');
    if (!manifestResponse.ok) throw new Error('Firmware indisponível no servidor.');
    const manifest = await manifestResponse.json();
    const fileArray = await Promise.all(manifest.map(async ({ path, address, size }) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error('Não foi possível carregar ' + path);
      const data = new Uint8Array(await response.arrayBuffer());
      if (data.length !== size) throw new Error('Arquivo de firmware incompleto.');
      return { address, data };
    }));
    transport = new Transport(port);
    const loader = new ESPLoader({ transport, baudrate: 115200 });
    message('Identificando o ESP32…');
    await loader.main();
    if (loader.chip.CHIP_NAME !== 'ESP32' || await loader.detectFlashSize() !== '4MB') {
      throw new Error('Este firmware requer ESP32 clássico com flash de 4 MB.');
    }
    await loader.writeFlash({
      fileArray, flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: false, compress: true,
      reportProgress: (index, written, total) => {
        message(`Gravando firmware (${index + 1}/${fileArray.length}) · ${Math.floor(100 * written / total)}%`);
      },
    });
    message('Verificando a memória flash…');
    for (const { address, size, md5 } of manifest) {
      if ((await loader.flashMd5sum(address, size)).toLowerCase() !== md5) {
        throw new Error('Falha na verificação do firmware gravado.');
      }
    }
    await loader.after('hard_reset');
    installed = true;
  } catch (error) {
    message(`Instalação interrompida: ${error.message}`, true);
  } finally {
    if (transport && (port.readable || port.writable)) {
      try { await transport.disconnect(); }
      catch (error) { installed = false; message(`Não foi possível liberar a USB: ${error.message}`, true); }
    }
    if (installed) await new Promise(resolve => setTimeout(resolve, 1000));
    flashing = false;
    render();
  }
  if (installed) {
    message('Firmware verificado. Conectando ao ESP32…');
    await connect(port);
  }
});
function stopMovement(active) {
  if (!active?.writer || active.closing) return;
  joystick.armed = false;
  joystick.moved = false;
  active.stopping = true;
  active.action = null;
  publishUsbState();
  cancelTargets(active);
  void write(active, 'STOP\n');
  render();
}

function releaseJoystick() {
  joystick.armed = false;
  if (joystick.moved) stopMovement(session);
  joystick.moved = false;
}

function gamepads() {
  return Array.from(navigator.getGamepads()).filter((pad) => pad?.connected);
}

function mappingKey(pad) {
  return `braco-joystick-v1:${pad.id}:${pad.axes.length}`;
}

function loadMapping(pad) {
  if (!pad) return null;
  if (pad.mapping === 'standard' && pad.axes.length >= 4) {
    return joystickAxes.map((axis) => ({ axis, center: 0, direction: 1 }));
  }
  try {
    const entries = JSON.parse(localStorage.getItem(mappingKey(pad)));
    const used = new Set();
    if (entries?.length === motors.length && entries[0] && entries[1] && entries.every((entry) => {
      if (entry === null) return true;
      const { axis, center, direction } = entry;
      if (!Number.isInteger(axis) || axis < 0 || axis >= pad.axes.length || used.has(axis) ||
          !Number.isFinite(center) || Math.abs(center) >= 0.5 || ![1, -1].includes(direction)) return false;
      used.add(axis);
      return true;
    })) return entries;
  } catch {
    // O navegador pode bloquear o armazenamento local.
  }
  return null;
}

function finishCalibration(pad) {
  const setup = joystick.calibration;
  if (setup.entries.length < calibrationSteps.length || setup.waitingForCenter) return;
  joystick.mapping = setup.entries;
  joystick.calibration = null;
  try {
    localStorage.setItem(mappingKey(pad), JSON.stringify(joystick.mapping));
  } catch {
    // O mapeamento continua disponível nesta aba.
  }
}

function readCalibration(pad) {
  const setup = joystick.calibration;
  const step = setup.entries.length;
  if (setup.waitingForCenter) {
    const { axis, center } = setup.entries.at(-1);
    const value = pad.axes[axis];
    if (!Number.isFinite(value) || Math.abs(value - center) > joystickDeadZone) return 'Solte o analógico e deixe-o voltar ao centro.';
    setup.waitingForCenter = false;
    if (step === calibrationSteps.length) {
      finishCalibration(pad);
      return 'Eixos calibrados neste navegador.';
    }
  }

  const candidates = setup.centers.map((center, axis) => ({ axis, center, delta: pad.axes[axis] - center }))
    .filter(({ axis, center, delta }) => Math.abs(center) < 0.5 && Number.isFinite(delta) && !setup.entries.some((entry) => entry?.axis === axis))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const [best, next] = candidates;
  if (best && Math.abs(best.delta) >= 0.65 && Math.abs(best.delta) - Math.abs(next?.delta ?? 0) >= 0.2) {
    setup.entries.push({ axis: best.axis, center: best.center, direction: Math.sign(best.delta) });
    setup.waitingForCenter = true;
    return 'Solte o analógico e deixe-o voltar ao centro.';
  }
  return `${step + 1} de ${calibrationSteps.length} · ${calibrationSteps[step]}`;
}

function pollJoystick() {
  const status = byId('joystick-status');
  let pads;
  try {
    pads = gamepads();
  } catch {
    releaseJoystick();
    if (status.textContent !== 'Indisponível neste navegador') status.textContent = 'Indisponível neste navegador';
    status.dataset.online = 'false';
    return;
  }

  const pad = pads.find((candidate) => candidate.index === joystick.pad?.index && candidate.id === joystick.pad?.id)
    ?? pads.find((candidate) => candidate.mapping === 'standard' && candidate.axes.length >= 4)
    ?? pads.find((candidate) => candidate.axes.length >= 2);
  if (pad?.index !== joystick.pad?.index || pad?.id !== joystick.pad?.id) {
    releaseJoystick();
    joystick.pad = pad ? { index: pad.index, id: pad.id } : null;
    joystick.mapping = loadMapping(pad);
    joystick.calibration = null;
  }
  const focused = !document.hidden && document.hasFocus() && !byId('control-panel').hidden;
  const calibratable = !!pad && pad.mapping !== 'standard';
  let instruction = joystick.mapping ? 'Eixos calibrados neste navegador.' : 'Calibre os eixos com os analógicos soltos para começar.';
  if (joystick.calibration && focused && joystickSettings.open) instruction = readCalibration(pad);
  const setup = joystick.calibration;
  byId('joystick-calibration').hidden = !calibratable;
  if (calibratable && byId('joystick-instruction').textContent !== instruction) byId('joystick-instruction').textContent = instruction;
  byId('joystick-calibrate').textContent = setup ? 'Cancelar calibração' : joystick.mapping ? 'Recalibrar joystick' : 'Calibrar joystick';
  byId('joystick-skip').hidden = !setup || setup.waitingForCenter || setup.entries.length < 2;
  byId('joystick-claw').disabled = !!pad && !joystick.mapping?.[3];
  status.dataset.online = String(!!pad);
  let label = pad ? (joystick.mapping ? 'Controle detectado' : 'Calibração necessária') : pads.length ? 'Controle sem eixos suficientes' : 'Aguardando controle';
  const active = session;
  const canMove = pad && joystick.mapping && !setup && focused && active?.ready &&
    !active.closing && !active.playback && !active.action && !active.stopping && !sortPending && !active.sortTransition && !colorLocked(active.color);
  const clawEnabled = byId('joystick-claw').checked;
  const axes = motors.map((_, index) => {
    const entry = joystick.mapping?.[index];
    const value = entry && (pad.axes[entry.axis] - entry.center) * entry.direction;
    return (index !== 3 || clawEnabled) && Number.isFinite(value) && Math.abs(value) > joystickDeadZone ? value : 0;
  });
  const centered = axes.every((axis) => axis === 0);
  if (canMove && !centered) label = joystick.armed ? 'Analógico em uso' : 'Centralize os analógicos';
  if (status.textContent !== label) status.textContent = label;

  if (!canMove) {
    releaseJoystick();
    return;
  }
  if (centered) {
    if (joystick.moved) stopMovement(active);
    else joystick.armed = true;
    return;
  }
  if (!joystick.armed) return;

  let changed = false;
  motors.forEach(({ min, max }, index) => {
    const axis = axes[index];
    if (axis === 0) return;
    const current = active.targets[index]?.angle ?? active.angles[index];
    const step = Math.abs(axis) >= 0.6 ? 2 : 1;
    const next = Math.min(max, Math.max(min, current + Math.sign(axis) * step));
    if (next === current) return;
    queueTarget(active, index, next);
    changed = true;
  });
  if (changed) {
    joystick.moved = true;
    scheduleTargets(active);
    render();
  }
}

byId('joystick-calibrate').addEventListener('click', () => {
  releaseJoystick();
  if (joystick.calibration) {
    joystick.calibration = null;
    return;
  }
  const pad = gamepads().find((candidate) => candidate.index === joystick.pad?.index && candidate.id === joystick.pad?.id);
  if (pad) joystick.calibration = { centers: [...pad.axes], entries: [], waitingForCenter: false };
});
byId('joystick-skip').addEventListener('click', () => {
  const setup = joystick.calibration;
  if (!setup || setup.waitingForCenter || setup.entries.length < 2) return;
  const pad = gamepads().find((candidate) => candidate.index === joystick.pad?.index && candidate.id === joystick.pad?.id);
  if (pad) {
    setup.entries.push(null);
    finishCalibration(pad);
  }
});

buttons.stop.addEventListener('click', () => stopMovement(session));
headerStop.addEventListener('click', () => stopMovement(session));
buttons.clear.addEventListener('click', async () => {
  const active = session;
  if (!active?.ready || active.closing || sortPending || active.sortTransition || colorLocked(active.color)) return;
  if (!window.confirm('Apagar o rascunho e o preset salvo da memória do ESP32?')) return;
  joystick.armed = false;
  joystick.moved = false;
  cancelTargets(active);
  active.stopping = true;
  render();
  await write(active, 'ERASE\n');
});
window.addEventListener('blur', releaseJoystick);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseJoystick(); });
byId('joystick-claw').addEventListener('change', releaseJoystick);
joystickSettings.addEventListener('toggle', () => { if (!joystickSettings.open) releaseJoystick(); });
setInterval(pollJoystick, sliderIntervalMs);
for (const [id, text] of Object.entries({ home: 'H', add: 'ADD', reset: 'NEW', save: 'SAVE', run: 'RUN', loop: 'LOOP' })) {
  buttons[id].addEventListener('click', () => void command(text));
}
window.addEventListener('beforeunload', (event) => {
  if (sortPending || session?.sortTransition || colorLocked(session?.color) || session?.playback || session?.moving || session?.targets.some((target) => target !== null)) event.preventDefault();
});
render();



async function sendSort(text, sessionId, expectedMode, ticket) {
  const active = session;
  const d = active?.color;
  if (!active?.ready || active.closing || active.stopping || active.action || sortPending ||
      active.sortSessionId !== sessionId || d?.sortProtocol !== 1 ||
      Date.now() - d.timestamp >= 1500 || (expectedMode && d.mode !== expectedMode) ||
      (ticket && d.ticket !== ticket)) throw new Error('Sessão USB ou ticket indisponível');
  if (/^SORT (ARM|TESTBEGIN) /.test(text+' ')) {
    if(active.sortTransition || colorLocked(d) || active.moving || active.playback || active.targets.some(Boolean)) throw new Error('Braço ocupado');
    active.sortTransition = true;
  }
  sortPending = true;
  joystick.armed = joystick.moved = false;
  render();
  let handler, timer;
  try {
    const ack = new Promise(resolve => {
      handler = event => {
        if (event.detail.sessionId === sessionId && event.detail.line.startsWith('SORT_ACK ')) resolve(event.detail.line);
      };
      window.addEventListener('a3:sort-line', handler);
      timer = setTimeout(() => resolve(null), 650);
    });
    if (!await write(active, text+'\n')) throw new Error('Falha USB');
    const reply = await ack;
    if (active !== session || active.stopping || !reply?.startsWith('SORT_ACK OK ')) throw new Error(reply || 'Sem confirmação do ESP32');
    const expected = {ARM:'ARMED',TESTBEGIN:'TESTBEGIN',BEGIN:'BEGIN',STEP:'STEP',RUN:'RUNNING',DENY:'DENIED',CONFIRM:'CONFIRMED'}[text.split(' ')[1]];
    if (reply !== 'SORT_ACK OK '+expected) throw new Error('Confirmação inesperada');
    return reply;
  } finally {
    clearTimeout(timer);
    window.removeEventListener('a3:sort-line', handler);
    sortPending = false;
    render();
  }
}
mountSorting({
  command, stop: () => stopMovement(session), request: publishUsbState, sendSort, capturePose: captureCurrentPose,
  configure: state => { sortingConfig = state; },
});

const cameraService = 'https://vdo.ninja/';
const cameraPairingKey = 'a3-camera-pairing-v1';
const connectCamera = document.getElementById('camera-connect');
const toggleQrButton = document.getElementById('toggle-qr');
const cameraPreviewGrid = document.getElementById('camera-preview-grid');
const cameraInvite = document.getElementById('camera-invite');
const pairing = document.getElementById('camera-pairing');
const tabletLink = document.getElementById('camera-link');
const copyLink = document.getElementById('camera-copy');
const cameraQr = document.getElementById('camera-qr');
const cameraView = document.getElementById('camera-view');
const cameraStatus = document.getElementById('camera-status');
const captureButton = document.getElementById('camera-capture');
const captureStatus = document.getElementById('camera-capture-status');
const shelfAnalysis = document.getElementById('shelf-analysis');
const shelfStatus = document.getElementById('shelf-status');
const shelfFrame = document.getElementById('shelf-frame');
const analysisIntervalMs = 500;
const analysisCanvas = document.createElement('canvas');
const analysisContext = analysisCanvas.getContext('2d', { willReadFrequently: true });
const overlayContext = shelfFrame.getContext('2d');
const visionResolution = 640;
const pairingHelp = 'No tablet, permita a câmera, selecione a traseira e inicie a transmissão com o tablet na horizontal. Mantenha a página aberta.';
let qrLibrary;
let pendingCapture;
let analysisTimer;
let saveNextFrame = false;
let trainingFrameRequested = false;
const sampleThumbUrls = new Map();

toggleQrButton?.addEventListener('click', () => {
  const collapsed = !cameraInvite.hidden;
  cameraInvite.hidden = collapsed;
  cameraPreviewGrid.dataset.qrCollapsed = String(collapsed);
  toggleQrButton.textContent = collapsed ? 'Mostrar QR code' : 'Ocultar QR code';
});

function streamUrl(options) {
  const url = new URL(cameraService);
  url.search = new URLSearchParams(options);
  return url.href;
}

async function showCameraQr(link) {
  qrLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
    script.integrity = 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';
    script.crossOrigin = 'anonymous';
    script.referrerPolicy = 'no-referrer';
    script.onload = () => resolve(window.qrcode);
    script.onerror = () => {
      script.remove();
      qrLibrary = undefined;
      reject(new Error('Biblioteca do QR code indisponível.'));
    };
    document.head.append(script);
  });

  try {
    const createQr = await qrLibrary;
    if (tabletLink.value !== link) return;
    const qr = createQr(0, 'M');
    qr.addData(link);
    qr.make();
    const modules = qr.getModuleCount();
    const margin = 4;
    const scale = 5;
    const size = (modules + 2 * margin) * scale;
    cameraQr.width = cameraQr.height = size;
    const context = cameraQr.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size, size);
    context.fillStyle = '#000';
    for (let row = 0; row < modules; row++) {
      for (let column = 0; column < modules; column++) {
        if (qr.isDark(row, column)) context.fillRect((column + margin) * scale, (row + margin) * scale, scale, scale);
      }
    }
    cameraQr.hidden = false;
    cameraStatus.textContent = `Escaneie o QR code com o tablet. ${pairingHelp}`;
  } catch {
    if (tabletLink.value === link) cameraStatus.textContent = `QR code indisponível. Use Copiar link. ${pairingHelp}`;
  }
}

connectCamera.addEventListener('click', () => {
  if (!pairing.hidden) {
    try { sessionStorage.removeItem(cameraPairingKey); } catch {}
    clearInterval(analysisTimer);
    finishFrame();
    saveNextFrame = false;
    captureButton.disabled = false;
    captureStatus.textContent = '';
    if (trainingFrameRequested) renderTrainingLibraryAfterRequest();
    clearShelf('Aguardando a imagem do tablet…');
    shelfAnalysis.hidden = true;
    cameraView.replaceChildren();
    tabletLink.value = '';
    cameraQr.hidden = true;
    cameraQr.width = 0;
    pairing.hidden = true;
    if (toggleQrButton) toggleQrButton.hidden = true;
    window.dispatchEvent(new Event('a3:statuschange'));
    syncTrainingCapture();
    connectCamera.textContent = 'Conectar câmera';
    cameraStatus.textContent = 'Visualização encerrada. Para desligar a câmera, encerre a transmissão no tablet.';
    return;
  }

  const streamId = crypto.randomUUID().replaceAll('-', '');
  const password = crypto.randomUUID().replaceAll('-', '');
  openCameraPairing(streamId, password);
});

function openCameraPairing(streamId, password) {
  try { sessionStorage.setItem(cameraPairingKey, JSON.stringify({ streamId, password })); } catch {}
  tabletLink.value = streamUrl({ push: streamId, password, webcam: '1', audiodevice: '0', quality: '2', maxframerate: '30', aspectratio: 'landscape', forcelandscape: '1' });

  const viewer = document.createElement('iframe');
  viewer.title = 'Imagem ao vivo da câmera do tablet';
  viewer.allow = "autoplay; fullscreen; camera 'none'; microphone 'none'";
  viewer.referrerPolicy = 'no-referrer';
  viewer.src = streamUrl({ view: streamId, password, noaudio: '1', viewwidth: '640', bitrate: '1000' });
  cameraView.replaceChildren(viewer);

  pairing.hidden = false;
  if (cameraInvite) cameraInvite.hidden = false;
  if (cameraPreviewGrid) cameraPreviewGrid.dataset.qrCollapsed = 'false';
  if (toggleQrButton) {
    toggleQrButton.hidden = false;
    toggleQrButton.textContent = 'Ocultar QR code';
  }
  window.dispatchEvent(new Event('a3:statuschange'));
  syncTrainingCapture();
  shelfAnalysis.hidden = false;
  connectCamera.textContent = 'Fechar visualização';
  cameraStatus.textContent = 'Gerando QR code…';
  void showCameraQr(tabletLink.value);
  analysisTimer = setInterval(requestCameraFrame, analysisIntervalMs);
}

function finishFrame() {
  clearTimeout(pendingCapture?.timeout);
  pendingCapture = undefined;
}

function publishVision(snapshot) {
  window.dispatchEvent(new CustomEvent('a3:shelf-vision', { detail: snapshot }));
}

function clearShelf(message) {
  publishVision(null);
  shelfFrame.hidden = true;
  if (shelfStatus.textContent !== message) shelfStatus.textContent = message;
}

function failCameraFrame() {
  finishFrame();
  clearShelf('Aguardando a imagem do tablet…');
  cameraStatus.textContent = 'Sem imagem do tablet. Confira se a transmissão está aberta com o link deste pareamento.';
  if (trainingFrameRequested) {
    renderTrainingLibraryAfterRequest();
    trainingStatus.textContent = 'Nenhuma imagem recebida. Confira a transmissão e tente novamente.';
    syncTrainingCapture();
  }
  if (saveNextFrame) {
    saveNextFrame = false;
    captureButton.disabled = false;
    captureStatus.textContent = 'Nenhuma imagem recebida. Confira se o vídeo do tablet aparece e tente novamente.';
  }
}

function requestCameraFrame() {
  const viewer = cameraView.firstElementChild;
  if (!viewer?.contentWindow || pendingCapture) return;
  const integrated = !byId('color-workspace').hidden || colorLocked(session?.color);
  if (!integrated && (byId('camera-workspace').hidden || (!trainingPanel.hidden && !trainingFrameRequested))) return;

  const url = new URL(viewer.src);
  const streamId = url.searchParams.get('view');
  const requestId = crypto.randomUUID();
  const timeout = setTimeout(failCameraFrame, 2500);
  pendingCapture = { viewer, streamId, requestId, timeout, requestedAt: Date.now(), sortingRevision: sortingConfig.revision };
  viewer.contentWindow.postMessage({ getVideoFrame: true, streamID: streamId, cib: requestId }, url.origin);
}

captureButton.addEventListener('click', () => {
  if (pairing.hidden || saveNextFrame) return;
  saveNextFrame = true;
  captureButton.disabled = true;
  captureStatus.textContent = 'Capturando imagem…';
  requestCameraFrame();
});

function detectRegion(context, width, height, region = [0, 0, 1, 1]) {
  const [left, top, right, bottom] = region;
  const x = Math.round(left * width), y = Math.round(top * height);
  const w = Math.round(right * width) - x, h = Math.round(bottom * height) - y;
  if (w <= 0 || h <= 0) return [];
  const { data } = context.getImageData(x, y, w, h);
  return detectColorComponents(data, w, h, colorModel).map(detection => ({ ...detection,
    bounds: [detection.bounds[0] + x, detection.bounds[1] + y, ...detection.bounds.slice(2)] }));
}

function drawShelfBoxes(boxes, width, height) {
  if (shelfFrame.width !== width) shelfFrame.width = width;
  if (shelfFrame.height !== height) shelfFrame.height = height;
  const context = overlayContext;
  context.clearRect(0, 0, width, height);
  context.lineWidth = Math.max(2, width / 250);
  const fontSize = Math.max(12, Math.round(width / 29));
  context.font = `700 ${fontSize}px Segoe UI, sans-serif`;
  context.textBaseline = 'middle';
  const padding = 4;
  const labelHeight = fontSize + 2 * padding;

  function drawLabeledBox(box, label, color) {
    const [x, y] = box;
    const labelWidth = Math.ceil(context.measureText(label).width) + 2 * padding;
    const labelY = y >= labelHeight ? y - labelHeight : y;
    context.strokeStyle = color;
    context.strokeRect(...box);
    context.fillStyle = color;
    context.fillRect(x, labelY, labelWidth, labelHeight);
    context.fillStyle = '#181818';
    context.fillText(label, x + padding, labelY + labelHeight / 2);
  }

  for (const box of boxes) {
    if (box) drawLabeledBox(box.bounds, box.label, '#fff');
  }
}

async function analyzeShelf(image, request) {
  try {
    const bitmap = await createImageBitmap(image);
    let boxes;
    try {
      if (pendingCapture !== request) return;
      const scale = Math.min(1, visionResolution / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      if (analysisCanvas.width !== width) analysisCanvas.width = width;
      if (analysisCanvas.height !== height) analysisCanvas.height = height;
      analysisContext.drawImage(bitmap, 0, 0, width, height);
      boxes = detectRegion(analysisContext, width, height);
      drawShelfBoxes(boxes, width, height);
    } finally {
      bitmap.close();
    }

    publishVision({
      timestamp: Date.now(), requestedAt: request.requestedAt, frameId: request.requestId,
      trained: Boolean(colorModel) && !fittingColorModel,
      classes: colorModel?.classes ?? [],
      detections: boxes.map(box => ({ ...box, bounds: box.bounds.map((v, i) => v / (i % 2 ? analysisCanvas.height : analysisCanvas.width)) })),
      revision: request.sortingRevision,
      sortingRegions: sortingConfig.config.sectors.map(sector => {
        const width = analysisCanvas.width, height = analysisCanvas.height;
        const detections = detectRegion(analysisContext, width, height, sector.region);
        const labels = detections.map(box=>box.label);
        const pixels = signature(analysisContext,sector.region,width,height);
        return {id:sector.id,labels,detections,signature:pixels,state:occupancy(labels,pixels,sector.background)};
      }),
      preview: analysisCanvas.toDataURL('image/jpeg',0.65),
    });
    const message = boxes.length ? `${boxes.length} peça(s) detectada(s)` : 'Nenhuma peça detectada.';
    if (shelfStatus.textContent !== message) shelfStatus.textContent = message;
    shelfFrame.hidden = false;
    finishFrame();
  } catch {
    if (pendingCapture === request) failCameraFrame();
  }
}

window.addEventListener('message', (event) => {
  const request = pendingCapture;
  if (!request || request.received || event.origin !== new URL(cameraService).origin || event.source !== request.viewer.contentWindow) return;
  if (event.data?.action !== 'image-frame-capture') return;
  const frame = event.data.value;
  if (frame?.cib !== request.requestId || frame.streamID !== request.streamId) return;

  const image = frame.imageData;
  if (!(image instanceof Blob) || image.type !== 'image/png' || !image.size) {
    failCameraFrame();
    return;
  }

  request.received = true;
  cameraStatus.textContent = 'Imagem do tablet recebida.';
  if (trainingFrameRequested) {
    trainingFrameRequested = false;
    openTrainingSample({ id: crypto.randomUUID(), capturedAt: new Date().toISOString(), image, description: '', boxes: [], empty: false });
  }
  if (saveNextFrame) {
    saveNextFrame = false;
    captureButton.disabled = false;
    downloadCameraFrame(image);
  }
  if (trainingPanel.hidden || byId('camera-workspace').hidden && !trainingFrameRequested) void analyzeShelf(image, request);
  else finishFrame();
});

function downloadCameraFrame(image) {
  const downloadUrl = URL.createObjectURL(image);
  const link = document.createElement('a');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  link.href = downloadUrl;
  link.download = `prateleira-${timestamp}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 30000);
  captureStatus.textContent = `Download iniciado · ${link.download}`;
}

copyLink.addEventListener('click', async () => {
  const link = tabletLink.value;
  try {
    await navigator.clipboard.writeText(link);
    if (tabletLink.value === link) cameraStatus.textContent = `Link copiado. ${pairingHelp}`;
  } catch {
    if (tabletLink.value !== link) return;
    tabletLink.focus();
    tabletLink.select();
    cameraStatus.textContent = `Copie o link selecionado. ${pairingHelp}`;
  }
});

const trainingPanel = byId('training-panel');
const trainingCapture = byId('training-capture');
const trainingStatus = byId('training-status');
const trainingForm = byId('training-form');
const trainingImage = byId('training-image');
const trainingImageArea = byId('training-image-area');
const trainingBoxes = byId('training-boxes');
const trainingLabels = byId('training-labels');
const trainingLabel = byId('training-label');
const trainingEmpty = byId('training-empty');
const trainingDescription = byId('training-description');
const trainingList = byId('training-samples');
const trainingExport = byId('training-export');
const trainingImport = byId('training-import');
const trainingFit = byId('training-fit');
const trainingTest = byId('training-test');
const trainingModelStatus = byId('training-model-status');
const colorModelKey = 'prateleira-modelo-cor-v1';
const colorBinCount = 16 * 16 * 8;
let colorModel;
let fittingColorModel = false;
let deletingTrainingSample = false;
let importingTrainingSamples = false;
let trainingDb;
let trainingSamples = [];
let trainingDraft;
let trainingImageUrl;
let trainingDrag;

function trainingLibraryBusy() {
  return fittingColorModel || deletingTrainingSample || importingTrainingSamples || Boolean(trainingDraft) || trainingFrameRequested;
}

function renderTrainingLibraryAfterRequest() {
  trainingFrameRequested = false;
  renderTrainingLibrary();
}

function showTraining(show) {
  trainingPanel.hidden = !show;
  byId('camera-workspace').dataset.training = String(show);
  byId('show-camera').setAttribute('aria-pressed', String(!show));
  byId('show-training').setAttribute('aria-pressed', String(show));
  clearShelf('Aguardando a imagem do tablet.');
  if (!show) requestCameraFrame();
}

byId('show-camera').addEventListener('click', () => showTraining(false));
byId('show-training').addEventListener('click', () => showTraining(true));
window.addEventListener('a3:viewchange', () => {
  if (byId('control-panel').hidden) releaseJoystick();
  requestCameraFrame();
  render();
});

function syncTrainingCapture() {
  trainingCapture.disabled = pairing.hidden || trainingLibraryBusy();
  if (trainingLibraryBusy()) return;
  const prompt = pairing.hidden ? 'Conecte a câmera para capturar um exemplo.' : '';
  if (pairing.hidden || trainingStatus.textContent === 'Conecte a câmera para capturar um exemplo.') trainingStatus.textContent = prompt;
}

trainingCapture.addEventListener('click', () => {
  if (trainingCapture.disabled) return;
  trainingFrameRequested = true;
  trainingStatus.textContent = 'Capturando imagem…';
  renderTrainingLibrary();
  syncTrainingCapture();
  requestCameraFrame();
});

function openTrainingSample(sample) {
  trainingDraft = { ...sample, boxes: sample.boxes.map(box => ({ ...box })) };
  trainingDescription.value = sample.description;
  trainingEmpty.checked = sample.empty;
  trainingImageUrl = URL.createObjectURL(sample.image);
  trainingImage.src = trainingImageUrl;
  trainingForm.hidden = false;
  trainingStatus.textContent = '';
  renderTrainingBoxes();
  renderTrainingLibrary();
  syncTrainingCapture();
}

function closeTrainingSample() {
  URL.revokeObjectURL(trainingImageUrl);
  trainingImage.removeAttribute('src');
  trainingForm.hidden = true;
  trainingDrag = undefined;
  trainingDraft = undefined;
  renderTrainingLibrary();
  syncTrainingCapture();
}

byId('training-discard').addEventListener('click', () => {
  closeTrainingSample();
  trainingStatus.textContent = 'Exemplo fechado.';
});

function renderTrainingBoxes() {
  const boxes = trainingDraft.boxes;
  const visible = trainingDrag ? [...boxes, trainingDrag.box] : boxes;
  trainingBoxes.replaceChildren(...visible.map(box => {
    const outline = document.createElement('div');
    outline.className = 'training-box';
    outline.style.left = `${box.x * 100}%`;
    outline.style.top = `${box.y * 100}%`;
    outline.style.width = `${box.width * 100}%`;
    outline.style.height = `${box.height * 100}%`;
    const label = document.createElement('span');
    label.textContent = box.label;
    outline.append(label);
    return outline;
  }));
  if (trainingDrag) return;
  trainingEmpty.disabled = boxes.length > 0;
  trainingLabels.replaceChildren(...boxes.map((box, index) => {
    const item = document.createElement('li');
    const edit = document.createElement('input');
    edit.type = 'text';
    edit.required = true;
    edit.maxLength = 64;
    edit.value = box.label;
    edit.setAttribute('list', 'training-class-options');
    edit.setAttribute('aria-label', `Classe da marcação ${index + 1}`);
    edit.addEventListener('input', () => {
      box.label = edit.value;
      trainingBoxes.children[index].firstElementChild.textContent = box.label;
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remover';
    remove.setAttribute('aria-label', `Remover marcação ${index + 1}`);
    remove.addEventListener('click', () => {
      trainingDraft.boxes.splice(index, 1);
      renderTrainingBoxes();
    });
    item.append(edit, remove);
    return item;
  }));
}

function trainingPoint(event) {
  const rect = trainingImageArea.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  };
}

trainingImageArea.addEventListener('pointerdown', event => {
  if (event.button !== 0 || trainingDrag || !trainingImage.naturalWidth) return;
  let label = trainingLabel.value.trim();
  if (!label) {
    label = trainingDraft?.boxes.at(-1)?.label || 'Verde';
    trainingLabel.value = label;
  }
  trainingEmpty.checked = false;
  const start = trainingPoint(event);
  trainingDrag = { pointerId: event.pointerId, start, box: { ...start, width: 0, height: 0, label } };
  trainingImageArea.setPointerCapture(event.pointerId);
  event.preventDefault();
});

function updateTrainingBox(event) {
  const { x, y } = trainingPoint(event);
  const { start, box } = trainingDrag;
  box.x = Math.min(start.x, x);
  box.y = Math.min(start.y, y);
  box.width = Math.abs(start.x - x);
  box.height = Math.abs(start.y - y);
}

trainingImageArea.addEventListener('pointermove', event => {
  if (trainingDrag?.pointerId !== event.pointerId) return;
  updateTrainingBox(event);
  renderTrainingBoxes();
});

trainingImageArea.addEventListener('pointerup', event => {
  if (trainingDrag?.pointerId !== event.pointerId) return;
  updateTrainingBox(event);
  const { box } = trainingDrag;
  if (box.width > 0.005 && box.height > 0.005) trainingDraft.boxes.push(box);
  trainingDrag = undefined;
  renderTrainingBoxes();
});

trainingImageArea.addEventListener('lostpointercapture', () => {
  if (!trainingDrag) return;
  trainingDrag = undefined;
  renderTrainingBoxes();
});

function getSampleThumbUrl(sample) {
  let url = sampleThumbUrls.get(sample.id);
  if (!url && sample.image instanceof Blob) {
    url = URL.createObjectURL(sample.image);
    sampleThumbUrls.set(sample.id, url);
  }
  return url;
}

function renderTrainingLibrary() {
  const busy = trainingLibraryBusy();
  byId('training-count').textContent = `Exemplos salvos (${trainingSamples.length})`;
  trainingExport.disabled = busy || !trainingSamples.length;
  trainingImport.disabled = busy || !trainingDb;
  trainingFit.disabled = busy || !trainingSamples.some(sample => sample.empty) || !trainingSamples.some(sample => sample.boxes.length);
  trainingCapture.disabled = pairing.hidden || busy;
  const counts = new Map();
  for (const { boxes } of trainingSamples) {
    for (const { label } of boxes) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const classes = [...counts.keys()];
  byId('training-class-summary').textContent = classes.length
    ? `Classes marcadas · ${classes.map(label => `${label} (${counts.get(label)})`).join(' · ')}`
    : 'Nenhuma classe marcada.';
  byId('training-class-options').replaceChildren(...classes.map(label => {
    const option = document.createElement('option');
    option.value = label;
    return option;
  }));
  const chipSuggestions = [...new Set([...classes, 'Verde', 'Amarelo', 'Vermelho', 'Azul'])];
  byId('training-class-chips')?.replaceChildren(...chipSuggestions.map(label => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = label;
    chip.addEventListener('click', () => {
      trainingLabel.value = label;
      trainingLabel.focus();
    });
    return chip;
  }));
  trainingList.replaceChildren(...trainingSamples.map(sample => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.disabled = busy;
    const classesInSample = sample.empty ? 'Imagem sem peças' : [...new Set(sample.boxes.map(box => box.label))].join(', ');
    const thumbUrl = getSampleThumbUrl(sample);
    if (thumbUrl) {
      const thumb = document.createElement('img');
      thumb.className = 'sample-thumb';
      thumb.src = thumbUrl;
      thumb.alt = '';
      button.append(thumb);
    }
    const meta = document.createElement('span');
    meta.className = 'sample-meta';
    const title = document.createElement('strong');
    title.textContent = classesInSample;
    const subtitle = document.createElement('small');
    subtitle.textContent = sample.description || new Date(sample.capturedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    meta.append(title, subtitle);
    button.append(meta);
    button.title = [classesInSample, sample.description, new Date(sample.capturedAt).toLocaleString('pt-BR')].filter(Boolean).join(' · ');
    button.addEventListener('click', () => {
      if (!trainingLibraryBusy()) openTrainingSample(sample);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'training-sample-delete danger';
    remove.textContent = 'Excluir';
    remove.setAttribute('aria-label', `Excluir exemplo: ${classesInSample}${sample.description ? ` — ${sample.description}` : ''}`);
    remove.disabled = busy || !trainingDb;
    remove.addEventListener('click', () => void deleteTrainingSample(sample));
    item.append(button, remove);
    return item;
  }));
}

async function deleteTrainingSample(sample) {
  if (!trainingDb || trainingLibraryBusy()) return;
  const label = sample.description || (sample.empty ? 'Imagem sem peças' : sample.boxes.map(box => box.label).join(', '));
  if (!window.confirm(`Excluir o exemplo "${label}"? Os demais serão preservados. O modelo de cor precisará ser treinado novamente.`)) return;

  deletingTrainingSample = true;
  renderTrainingLibrary();
  try {
    // Invalidate the persisted model first so deleted data cannot survive a reload.
    localStorage.removeItem(colorModelKey);
    colorModel = undefined;
    showColorModel();
    clearShelf('Aguardando a imagem do tablet…');
    await new Promise((resolve, reject) => {
      const transaction = trainingDb.transaction('samples', 'readwrite');
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore('samples').delete(sample.id);
    });
    trainingSamples = trainingSamples.filter(previous => previous.id !== sample.id);
    const thumbUrl = sampleThumbUrls.get(sample.id);
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    sampleThumbUrls.delete(sample.id);
    trainingStatus.textContent = 'Exemplo excluído. Treine novamente com os exemplos restantes.';
  } catch {
    trainingStatus.textContent = 'Não foi possível excluir o exemplo. Confira o armazenamento e tente novamente.';
  } finally {
    deletingTrainingSample = false;
    renderTrainingLibrary();
  }
}

function showColorModel() {
  window.dispatchEvent(new CustomEvent('a3:vision-model', { detail: colorModel?.classes ?? [] }));
  trainingTest.disabled = !colorModel || fittingColorModel;
  trainingModelStatus.textContent = colorModel
    ? `Modelo de cor ativo · ${colorModel.classes.join(', ')}`
    : 'Nenhum modelo de cor ativo. Salve um exemplo marcado e uma imagem sem peças para treinar.';
}

try {
  const saved = JSON.parse(localStorage.getItem(colorModelKey));
  if (saved?.classes.length && saved.classes.every(label => typeof label === 'string') &&
      saved.bins.length === colorBinCount && saved.bins.every(bin => Number.isInteger(bin) && bin >= 0 && bin <= saved.classes.length)) {
    colorModel = saved;
  }
} catch {
  // O filtro original continua disponível se o modelo não puder ser carregado.
}
showColorModel();

async function fitColorModel(samples) {
  const classes = [...new Set(samples.flatMap(sample => sample.boxes.map(box => box.label)))];
  const background = new Uint32Array(colorBinCount);
  const foreground = classes.map(() => new Uint32Array(colorBinCount));
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });

  function countColors(x, y, width, height, histogram) {
    const { data } = context.getImageData(x, y, width, height);
    for (let i = 0; i < data.length; i += 4) histogram[colorBin(data[i], data[i + 1], data[i + 2])]++;
  }

  for (const sample of samples) {
    const image = await createImageBitmap(sample.image);
    try {
      const scale = Math.min(1, visionResolution / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      if (sample.empty) {
        countColors(0, 0, canvas.width, canvas.height, background);
      }
      for (const box of sample.boxes) {
        // Usa o centro da anotação para reduzir a influência do fundo nas bordas.
        const x = Math.floor((box.x + box.width * 0.15) * canvas.width);
        const y = Math.floor((box.y + box.height * 0.15) * canvas.height);
        const width = Math.max(1, Math.floor(box.width * 0.7 * canvas.width));
        const height = Math.max(1, Math.floor(box.height * 0.7 * canvas.height));
        countColors(x, y, width, height, foreground[classes.indexOf(box.label)]);
      }
    } finally {
      image.close();
    }
  }

  const total = histogram => histogram.reduce((sum, count) => sum + count, 0) + colorBinCount;
  const backgroundTotal = total(background);
  const foregroundTotals = foreground.map(total);
  const bins = Array.from(background, (count, bin) => {
    let best = 0;
    let score = 4 * (count + 1) / backgroundTotal;
    foreground.forEach((histogram, index) => {
      const likelihood = (histogram[bin] + 1) / foregroundTotals[index];
      if (histogram[bin] >= 4 && likelihood > score) {
        score = likelihood;
        best = index + 1;
      }
    });
    return best;
  });
  if (classes.some((_, index) => !bins.includes(index + 1))) {
    throw new Error('Alguma classe ficou indistinguível do fundo ou das demais. Salve mais exemplos com marcações justas.');
  }
  return { classes, bins };
}

trainingFit.addEventListener('click', async () => {
  if (trainingFit.disabled) return;
  fittingColorModel = true;
  renderTrainingLibrary();
  clearShelf("Treinando o modelo de visão…");
  trainingFit.disabled = true;
  trainingTest.disabled = true;
  trainingModelStatus.textContent = 'Treinando com os exemplos salvos…';
  try {
    const model = await fitColorModel(trainingSamples);
    localStorage.setItem(colorModelKey, JSON.stringify(model));
    colorModel = model;
    clearShelf('Aguardando a imagem do tablet…');
  } catch (error) {
    trainingModelStatus.textContent = `Treino não concluído. ${error.message}`;
    return;
  } finally {
    fittingColorModel = false;
    trainingTest.disabled = !colorModel;
    renderTrainingLibrary();
  }
  showColorModel();
});

trainingTest.addEventListener('click', () => {
  showTraining(false);
  if (pairing.hidden) connectCamera.click();
  connectCamera.focus();
});

trainingForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!trainingDraft) return;
  if (!trainingDraft.boxes.length && !trainingEmpty.checked) {
    trainingStatus.textContent = 'Marque as peças na imagem ou selecione Imagem sem peças.';
    return;
  }
  if (trainingDraft.boxes.some(box => !box.label.trim())) {
    trainingStatus.textContent = 'Preencha a classe de todas as marcações.';
    return;
  }
  const controls = [...trainingForm.elements];
  if (!trainingDb) {
    trainingStatus.textContent = 'O armazenamento deste navegador está indisponível.';
    return;
  }
  const boxes = trainingDraft.boxes.map(box => ({ ...box, label: box.label.trim() }));
  const sample = { ...trainingDraft, boxes, description: trainingDescription.value.trim(), empty: trainingEmpty.checked };
  controls.forEach(control => { control.disabled = true; });
  trainingImageArea.style.pointerEvents = 'none';
  try {
    await new Promise((resolve, reject) => {
      const transaction = trainingDb.transaction('samples', 'readwrite');
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore('samples').put(sample);
    });
    trainingSamples = [sample, ...trainingSamples.filter(previous => previous.id !== sample.id)];
    closeTrainingSample();
    trainingStatus.textContent = 'Exemplo salvo. Treine novamente para aplicar as marcações ao modelo.';
  } catch {
    trainingStatus.textContent = 'Não foi possível salvar o exemplo. Tente novamente.';
  } finally {
    controls.forEach(control => { control.disabled = false; });
    trainingImageArea.style.pointerEvents = '';
    if (trainingDraft) renderTrainingBoxes();
  }
});

function imageAsDataUrl(image) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(image);
  });
}

trainingExport.addEventListener('click', async () => {
  trainingExport.disabled = true;
  try {
    const samples = await Promise.all(trainingSamples.map(async sample => ({ ...sample, image: await imageAsDataUrl(sample.image) })));
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, samples })], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'exemplos-prateleira.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    trainingStatus.textContent = 'Download dos exemplos iniciado.';
  } catch {
    trainingStatus.textContent = 'Não foi possível exportar os exemplos.';
  } finally {
    trainingExport.disabled = trainingLibraryBusy() || !trainingSamples.length;
  }
});

async function readTrainingImport(file) {
  if (file.size > 50_000_000) throw new Error('O arquivo deve ter até 50 MB.');
  const { version, samples } = JSON.parse(await file.text());
  if (version !== 1 || !Array.isArray(samples)) throw new Error('Formato de exportação inválido.');
  return Promise.all(samples.map(async sample => {
    if (!sample || typeof sample.id !== 'string' || !sample.id ||
        typeof sample.capturedAt !== 'string' || !Number.isFinite(Date.parse(sample.capturedAt)) ||
        typeof sample.description !== 'string' || typeof sample.empty !== 'boolean' ||
        !Array.isArray(sample.boxes) ||
        !sample.boxes.every(box => box && typeof box.label === 'string' && box.label.trim() &&
          ['x', 'y', 'width', 'height'].every(key => Number.isFinite(box[key]) && box[key] >= 0 && box[key] <= 1)) ||
        typeof sample.image !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(sample.image)) {
      throw new Error('O arquivo contém um exemplo inválido.');
    }
    const image = await (await fetch(sample.image)).blob();
    return { ...sample, image };
  }));
}

trainingImport.addEventListener('change', async () => {
  const [file] = trainingImport.files;
  if (!file || !trainingDb || trainingLibraryBusy()) {
    trainingImport.value = '';
    return;
  }
  importingTrainingSamples = true;
  renderTrainingLibrary();
  try {
    const incoming = await readTrainingImport(file);
    const added = await new Promise((resolve, reject) => {
      let inserted = 0;
      const transaction = trainingDb.transaction('samples', 'readwrite');
      const store = transaction.objectStore('samples');
      const existing = store.getAllKeys();
      existing.onsuccess = () => {
        const ids = new Set(existing.result);
        for (const sample of incoming) {
          if (ids.has(sample.id)) continue;
          ids.add(sample.id);
          store.add(sample);
          inserted++;
        }
        const current = store.getAll();
        transaction.oncomplete = () => {
          trainingSamples = current.result.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
          resolve(inserted);
        };
      };
      transaction.onabort = () => reject(transaction.error);
    });
    renderTrainingLibrary();
    trainingStatus.textContent = `${added} exemplo(s) importado(s).`;
  } catch (error) {
    trainingStatus.textContent = `Falha ao importar exemplos. ${error.message}`;
  } finally {
    trainingImport.value = '';
    importingTrainingSamples = false;
    renderTrainingLibrary();
  }
});

try {
  const openTrainingDb = indexedDB.open('treinamento-prateleira', 1);
  openTrainingDb.onupgradeneeded = () => openTrainingDb.result.createObjectStore('samples', { keyPath: 'id' });
  openTrainingDb.onsuccess = () => {
    trainingDb = openTrainingDb.result;
    const request = trainingDb.transaction('samples').objectStore('samples').getAll();
    request.onsuccess = () => {
      trainingSamples = request.result.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
      renderTrainingLibrary();
    };
    request.onerror = () => { trainingStatus.textContent = 'Não foi possível carregar os exemplos salvos.'; };
  };
  openTrainingDb.onerror = () => { trainingStatus.textContent = 'O armazenamento deste navegador está indisponível.'; };
} catch {
  trainingStatus.textContent = 'O armazenamento deste navegador está indisponível.';
}

// Keep the same sender credentials across a reload in the operator's tab.
try {
  const savedPairing = JSON.parse(sessionStorage.getItem(cameraPairingKey));
  if (/^[a-f0-9]{32}$/.test(savedPairing?.streamId) && /^[a-f0-9]{32}$/.test(savedPairing?.password)) {
    openCameraPairing(savedPairing.streamId, savedPairing.password);
  }
} catch {}
