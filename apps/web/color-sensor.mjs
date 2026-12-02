const modes = new Set(['MANUAL','WAITING','DETECTING','AWAIT_VISION','RUNNING','WAIT_CLEAR','FAULT','TESTING']);
const STATUS_FRESH_MS = 2000;
const activeModes = new Set(['WAITING','DETECTING','AWAIT_VISION','RUNNING','WAIT_CLEAR','TESTING']);
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const vector = (value, length, max) => Array.isArray(value) && value.length === length && value.every(v => integer(v, 0, max));
export const colorLocked = data => activeModes.has(data?.mode);

export function parseColorStatus(line) {
  if (!line.startsWith('COLOR ') || line.length > 1024) return null;
  try {
    const d = JSON.parse(line.slice(6));
    if (!d || !vector(d.raw, 4, 1_000_000) || !vector(d.rgb, 3, 255) ||
        !['valid','stable','hardware','black','white','calibrated','empty','present'].every(k => typeof d[k] === 'boolean') ||
        !modes.has(d.mode) || typeof d.fault !== 'string' || !/^[A-Z_]{0,40}$/.test(d.fault) ||
        !['class','slot'].every(k => integer(d[k], 0, 6)) ||
        !['seq','rejected','aborted'].every(k => integer(d[k], 0, 0xffffffff)) ||
        !['step','draft'].every(k => integer(d[k], 0, 32)) || !integer(d.threshold, 10, 80) ||
        !Array.isArray(d.slots) || d.slots.length !== 6 ||
        !d.slots.every(s => Array.isArray(s) && s.length === 3 && integer(s[0], 0, 32) && integer(s[1], 0, 32) && integer(s[2], 0, 0xffffffff))) return null;
    if (d.ledPercent !== undefined && !integer(d.ledPercent, -1, 100)) return null;
    if (d.ticketRaw !== undefined && !vector(d.ticketRaw, 4, 1_000_000)) return null;
    if (d.visionProtocol !== undefined && (![1,2].includes(d.visionProtocol) || typeof d.vision !== 'boolean' ||
        !integer(d.ticket,0,0xffffffff) || (d.mode === 'AWAIT_VISION' && (!d.vision || !d.ticket || (d.visionProtocol === 1 && !d.slot))))) return null;
    if (d.mode === 'AWAIT_VISION' && ![1,2].includes(d.visionProtocol)) return null;
    if (d.sortProtocol !== undefined && (d.sortProtocol !== 1 || !['ir','irRaw','sorting','sortTesting'].every(k=>typeof d[k]==='boolean') || !integer(d.irAnalog,0,4095) || !vector(d.ticketRgb,3,255) || (d.sorting && d.visionProtocol!==2))) return null;
    return d;
  } catch { return null; }
}

export const shelfNames = ['Superior','Meio','Inferior'];
export const VISION_FRESH_MS = 2000;
export const visionFresh = (vision, now = Date.now()) => Boolean(vision?.trained &&
  now - vision.timestamp >= 0 && now - vision.timestamp < VISION_FRESH_MS &&
  now - vision.requestedAt >= 0 && now - vision.requestedAt < VISION_FRESH_MS &&
  Array.isArray(vision.classes) && vision.regions?.length === 3);
export function mappingReady(mappings, classes, slots) {
  const configured = mappings.filter(m => m.region !== -1);
  return configured.length > 0 && new Set(configured.map(m => m.region)).size === configured.length &&
    mappings.every((m,i) => m.region === -1 || (integer(m.region,0,2) && classes.includes(m.label) &&
      slots?.[i]?.[0] >= 2 && slots[i][1] > 0));
}
export function visionDecision(mapping, vision, after, now = Date.now()) {
  if (!mapping || !integer(mapping.region,0,2) || !mapping.label) return 'deny';
  if (!visionFresh(vision, now) || !vision.classes.includes(mapping.label)) return 'wait';
  if (vision.requestedAt <= after) return 'wait';
  return vision.regions[mapping.region].labels.length ? 'deny' : 'free';
}
const labels = ['Vermelho','Verde','Azul','Amarelo','Classe 5','Classe 6'];
const modeLabels = { MANUAL:'Manual', WAITING:'Aguardando peça', DETECTING:'Confirmando cor', AWAIT_VISION:'Aguardando confirmação da visão', RUNNING:'Executando rota', WAIT_CLEAR:'Aguardando retirada', FAULT:'Falha / desarmado', TESTING:'Testando rota' };
const explanations = { VISION_DENIED:'Destino ocupado ou vínculo ausente.', VISION_TIMEOUT:'Visão não confirmou o destino a tempo.', VISION_CHANGED:'A leitura ou a origem mudou durante a confirmação.', VISION_TICKET:'Solicitação de visão expirada.', ORIGIN:'A rota precisa começar e terminar na mesma pose; o braço deve estar nessa origem.', UNSTABLE:'A leitura precisa estar válida e estável; para treinar, coloque uma peça detectável.', NOT_READY:'Confira calibração, área vazia, estabilidade e servos.', NO_MAPPING:'Treine e salve ao menos uma rota.', STORAGE:'Falha ao salvar na memória do ESP32.', CALIBRATION:'Referências inválidas. Confira a iluminação e, se necessário, reinicie a calibração.', SAMPLE_LIMIT:'Limite de 32 amostras por classe.', BUSY:'Interrompa a operação antes de editar.', COMMAND:'Comando não reconhecido.', USB_TIMEOUT:'Comunicação USB interrompida.', NO_SIGNAL:'Sensor sem sinal.', SAMPLE_TIMEOUT:'Janela de medição excedida.', COUNTER:'Falha no contador de pulsos.' };
const make = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };

export function mountColorSensor({ command, stop, request, authorize }) {
  const root = document.getElementById('color-workspace');
  if (!root) return;
  root.innerHTML = `
    <div class="page-heading"><h1>Sensor de cor</h1><a href="#controle-usb">Conexão USB e ensino de poses</a></div>
    <p id="color-connection" role="status">Conecte o ESP32.</p>
    <p id="color-feedback" role="status"></p>
    <div class="color-grid">
      <section class="card color-card">
        <h2>Leitura ao vivo</h2>
        <div class="color-live"><div id="color-swatch" aria-label="Cor estimada"></div><div><strong id="color-class">—</strong><p id="color-reading">—</p><p id="color-presence">—</p></div></div>
        <dl id="color-channels" class="color-metrics"></dl>
        <p class="hint">RGB estimado pela calibração. Presença inferida pelo contraste com a área vazia.</p>
      </section>
      <section class="card color-card">
        <h2>Operação automática</h2>
        <p id="color-mode" role="status">—</p><p id="color-fault" role="alert"></p>
        <div class="color-actions"><button data-color="STARTVISION" class="primary" disabled>Armar automático integrado</button><button id="color-stop" class="stop" disabled>Solicitar parada</button></div>
        <p class="hint">Comece com a área vazia e o braço na origem comum. A perda de comunicação USB desarma em até 3 s. Após cada peça, retire-a antes de outra detecção.</p>
        <p id="color-totals">—</p>
      </section>
      <section class="card color-card color-wide">
        <div class="section-title"><h2>Vínculos de separação</h2><a href="#treinamento">Configurar visão da prateleira</a></div>
        <p id="vision-health" role="status">Aguardando câmera e modelo treinado.</p>
        <div id="vision-regions" class="vision-regions"></div>
        <p class="hint">Associe cada classe do TCS3200 a uma seção, à classe treinada pela câmera e à rota gravada abaixo. O braço só executa a rota se o destino estiver livre em duas imagens recentes. A câmera detecta as classes treinadas; objetos desconhecidos podem não ser identificados.</p>
        <div class="vision-mapping-scroll"><table class="vision-mapping"><thead><tr><th>Cor do sensor</th><th>Seção</th><th>Classe visual</th><th>Movimento gravado</th></tr></thead><tbody id="vision-mappings"></tbody></table></div>
        <p id="vision-feedback" role="status"></p>
        <p class="hint">Vínculos salvos neste navegador. Deixe as classes não utilizadas sem seção. Uma cor por seção.</p>
      </section>
      <section class="card color-card">
        <h2>Calibração óptica</h2>
        <p class="hint">Mantenha a distância e a iluminação constantes. Apresente uma referência preta, depois branca, e por último a área vazia. Espere a leitura estabilizar antes de cada captura.</p>
        <div class="color-actions"><button data-color="BLACK" disabled>Capturar preto</button><button data-color="WHITE" disabled>Capturar branco</button><button data-color="EMPTY" disabled>Capturar vazio</button></div>
        <p id="color-calibration">—</p>
        <label for="color-threshold">Limiar de presença (%)</label><div class="color-actions"><input id="color-threshold" type="number" min="10" max="80" value="20"><button id="color-apply" disabled>Aplicar</button><button data-color="CALRESET" disabled>Reiniciar calibração</button></div>
        <p class="hint">Alterar preto ou branco invalida o treinamento das cores e a referência vazia. As rotas continuam gravadas.</p>
      </section>
      <section class="card color-card">
        <h2>Ensino e destinos</h2>
        <p class="hint">No Controle USB, crie um rascunho com a origem, as poses de coleta e destino e o retorno à mesma origem. Salve o rascunho na classe desejada. Para treinar, apresente exemplos da cor e capture amostras estáveis.</p>
        <p id="color-draft">—</p>
        <div id="color-slots"></div>
        <p class="hint">Nomes das classes são locais neste navegador. Amostras e rotas ficam no ESP32.</p>
      </section>
      <section class="card color-card color-wide">
        <div class="section-title"><h2>Rota selecionada</h2><span id="color-route-title">—</span></div>
        <ol id="color-route"></ol>
      </section>
      <section class="card color-card color-wide">
        <div class="section-title"><h2>Histórico RGB e eventos</h2><div class="color-actions"><button id="color-csv" disabled>CSV</button><button id="color-json" disabled>JSON</button></div></div>
        <canvas id="color-chart" width="800" height="170" aria-label="Histórico RGB normalizado de 0 a 255"></canvas>
        <p class="hint">Vermelho, verde e azul · últimos 120 registros no gráfico. Até 3.600 leituras e 500 eventos por sessão.</p>
        <ol id="color-events" aria-label="Eventos recentes"></ol>
      </section>
    </div>
  `;
  const get = id => root.querySelector('#' + id);
  const threshold = get('color-threshold');
  let names = [...labels];
  try {
    const stored = JSON.parse(localStorage.getItem('a3-color-names-v1'));
    if (Array.isArray(stored) && stored.length === 6 && stored.every(s => typeof s === 'string' && s.length <= 48 && s.trim())) names = stored;
  } catch {}
  let mappings = names.map(() => ({region:-1,label:''}));
  try {
    const stored = JSON.parse(localStorage.getItem('a3-vision-mappings-v1'));
    if (Array.isArray(stored) && stored.length === 6 && stored.every(m => m && integer(m.region,-1,2) && typeof m.label === 'string')) mappings = stored;
  } catch {}
  let vision = null, visualClasses = [], armedHere = false, stoppingForVision = false;
  let ticket = null, armAt = 0;
  const regionCards = shelfNames.map(name => {
    const card = make('div','','vision-region');
    const title = make('strong',name), state = make('p','Sem imagem');
    card.append(title,state); get('vision-regions').append(card); return state;
  });
  const mappingRows = mappings.map((mapping,i) => {
    const row = make('tr'), name = make('td',names[i]), regionCell = make('td'), labelCell = make('td'), movement = make('td','—');
    const region = make('select'), label = make('select');
    region.setAttribute('aria-label','Seção para classe ' + (i+1));
    label.setAttribute('aria-label','Classe visual para classe ' + (i+1));
    for (const [value,text] of [[-1,'Sem vínculo'],...shelfNames.map((name,index) => [index,name])]) {
      const option = make('option',text); option.value = value; region.append(option);
    }
    region.value = mapping.region;
    function save() {
      if (armedHere || colorLocked(current)) return;
      mappings[i] = {region:Number(region.value),label:Number(region.value) === -1 ? '' : label.value};
      try {
        localStorage.setItem('a3-vision-mappings-v1',JSON.stringify(mappings));
        get('vision-feedback').textContent = 'Vínculo salvo.';
      } catch { get('vision-feedback').textContent = 'Vínculo disponível nesta sessão; armazenamento indisponível.'; }
      render();
    }
    region.addEventListener('change',save); label.addEventListener('change',save);
    regionCell.append(region); labelCell.append(label); row.append(name,regionCell,labelCell,movement);
    get('vision-mappings').append(row);
    return {name,region,label,movement,optionsKey:null};
  });
  const slotRows = names.map((name, index) => {
    const row = make('div', '', 'color-slot');
    const input = make('input');
    input.value = name; input.maxLength = 48; input.setAttribute('aria-label', 'Nome da classe ' + (index + 1));
    input.addEventListener('change', () => {
      names[index] = input.value.trim() || labels[index]; input.value = names[index];
      try { localStorage.setItem('a3-color-names-v1', JSON.stringify(names)); } catch {}
      render();
    });
    const info = make('p','—','hint');
    const actions = make('div','','color-actions');
    for (const [operation, label] of [['TRAIN','Capturar amostra'],['RESET','Limpar amostras'],['SAVE','Salvar rota'],['LIST','Ver rota'],['TEST','Testar rota'],['CLEAR','Apagar rota']]) {
      const button = make('button',label); button.type = 'button'; button.dataset.color = operation + ' ' + (index + 1); button.disabled = true; actions.append(button);
    }
    row.append(input,info,actions); get('color-slots').append(row);
    return { input, info };
  });
  const channels = ['R','G','B','Clear'].map(label => {
    const dt = make('dt',label); const dd = make('dd','—'); get('color-channels').append(dt,dd); return dd;
  });
  let current = null, online = false, busy = false, pending = false, pendingAt = 0, samples = [], events = [], lastSeq = null, lastTime = 0, route = null;
  let previousConnection = '';
  const feedback = (message, error = false) => { get('color-feedback').textContent = message; get('color-feedback').dataset.error = String(error); };
  function renderVision(fresh, ready) {
    const d = current, live = visionFresh(vision);
    get('vision-health').textContent = live ? 'Visão ativa · modelo treinado' : 'Visão indisponível ou desatualizada. Abra a câmera e treine o modelo.';
    regionCards.forEach((el,i) => {
      const detections = live ? vision.regions[i].labels : [];
      el.textContent = !live ? 'Sem confirmação' : detections.length ? 'Ocupado · ' + detections.join(', ') : 'Livre';
      el.dataset.occupied = live ? String(Boolean(detections.length)) : 'unknown';
    });
    mappingRows.forEach(({name,region,label,movement},i) => {
      const mapping = mappings[i], row = mappingRows[i];
      name.textContent = names[i];
      const key = JSON.stringify([visualClasses,mapping.label]);
      if (row.optionsKey !== key) {
        const options = [make('option','Selecione a classe')]; options[0].value = '';
        for (const item of visualClasses) { const option = make('option',item); option.value = item; options.push(option); }
        if (mapping.label && !visualClasses.includes(mapping.label)) { const option = make('option',mapping.label + ' (indisponível)'); option.value = mapping.label; options.push(option); }
        label.replaceChildren(...options); label.value = mapping.label; row.optionsKey = key;
      }
      region.disabled = label.disabled = Boolean(armedHere || colorLocked(d) || pending);
      label.disabled ||= mapping.region === -1;
      const slot = d?.slots[i];
      movement.textContent = !fresh ? 'ESP32 desconectado' : slot[0] >= 2 && slot[1] > 0 ? 'Rota ' + (i+1) + ' · ' + slot[0] + ' poses' : 'Treino ou rota pendente';
    });
    slotRows.forEach(({input}) => input.disabled = Boolean(armedHere || colorLocked(d) || pending));
    const configured = mappingReady(mappings,visualClasses,d?.slots);
    if (!armedHere && !colorLocked(d)) {
      get('vision-feedback').textContent = !configured ? 'Configure ao menos um vínculo válido, com seções exclusivas, amostras e rota.' : live ? 'Vínculos prontos para armar.' : 'Vínculos configurados; aguardando visão ao vivo.';
    }
    return ready && configured && live && mappingReady(mappings,vision.classes,d?.slots) && d?.visionProtocol === 1;
  }
  function checkVision() {
    const d = current;
    if (!online || !d) return;
    if (!d.vision || !colorLocked(d)) { ticket = null; stoppingForVision = false; return; }
    if (!armedHere || !visionFresh(vision) || Date.now() - d.timestamp >= STATUS_FRESH_MS) {
      if (!stoppingForVision) {
        stoppingForVision = true; armedHere = false; ticket = null;
        get('vision-feedback').textContent = 'Visão ou sessão indisponível. Parada solicitada.';
        stop();
      }
      return;
    }
    if (d.mode !== 'AWAIT_VISION') { ticket = null; return; }
    if (ticket?.id !== d.ticket) ticket = {id:d.ticket, slot:d.slot, after:Date.now(), frameId:null, free:0, sent:false};
    if (ticket.sent) return;
    const decision = visionDecision(mappings[d.slot-1],vision,ticket.after);
    if (decision === 'wait') return;
    if (decision === 'free' && ticket.frameId !== vision.frameId) {
      ticket.frameId = vision.frameId; ticket.free++;
    }
    if (decision === 'deny' || ticket.free >= 2) {
      ticket.sent = authorize(ticket.id,ticket.slot,decision !== 'deny');
      if (ticket.sent) get('vision-feedback').textContent = decision === 'deny' ? 'Peça rejeitada: destino ocupado ou vínculo ausente.' : 'Destino confirmado livre; autorização enviada.';
    }
  }
  function render() {
    const d = current;
    const fresh = online && d && Date.now() - d.timestamp < STATUS_FRESH_MS;
    const valid = fresh && d.valid;
    const ready = fresh && !busy && !pending && !colorLocked(d);
    get('color-connection').textContent = !online ? 'Conecte o ESP32 em Controle USB.' : !d ? 'Firmware sem protocolo de cor. Instale o firmware atualizado em Controle USB.' : !fresh ? 'Telemetria de cor desatualizada.' : d.visionProtocol !== 1 ? 'Instale o firmware atualizado para integrar a visão.' : d.hardware ? 'TCS3200 · protocolo ativo' : 'Contador do sensor indisponível.';
    get('color-class').textContent = valid && d.calibrated ? d.present ? d.class ? names[d.class-1] : 'Cor desconhecida' : 'Área vazia' : '—';
    get('color-reading').textContent = valid ? (d.stable ? 'Leitura estável' : 'Estabilizando') + (d.calibrated ? ' · RGB ' + d.rgb.join(' / ') : ' · sem calibração') : 'Sem leitura válida';
    get('color-presence').textContent = valid && d.empty ? (d.present ? 'Peça detectada' : 'Sem peça') : 'Presença não calibrada';
    get('color-swatch').style.background = valid && d.calibrated ? 'rgb(' + d.rgb.join(',') + ')' : '#363636';
    channels.forEach((el,i) => el.textContent = valid ? d.raw[i].toLocaleString('pt-BR') + ' Hz' : '—');
    get('color-mode').textContent = fresh ? modeLabels[d.mode] + (d.slot ? ' · ' + names[d.slot-1] + (d.mode === 'AWAIT_VISION' ? '' : ' · pose ' + d.step) : '') : '—';
    get('color-fault').textContent = fresh && d.fault ? explanations[d.fault] || d.fault : '';
    get('color-totals').textContent = fresh ? 'Concluídas: ' + d.slots.reduce((sum,s) => sum + s[2],0) + ' · Rejeitadas: ' + d.rejected + ' · Interrompidas: ' + d.aborted : '—';
    get('color-calibration').textContent = fresh ? 'Preto: ' + (d.black ? 'OK' : '—') + ' · Branco: ' + (d.white ? 'OK' : '—') + ' · Vazio: ' + (d.empty ? 'OK' : '—') : '—';
    get('color-draft').textContent = fresh ? d.draft + ' poses no rascunho atual' : '—';
    if (fresh && document.activeElement !== threshold && !threshold.dataset.edited) threshold.value = d.threshold;
    slotRows.forEach(({info},i) => { info.textContent = fresh ? d.slots[i][1] + ' / 32 amostras · ' + d.slots[i][0] + ' poses · ' + d.slots[i][2] + ' concluídas' : '—'; });
    const visionReady = renderVision(fresh,ready);
    for (const button of root.querySelectorAll('[data-color]')) {
      const [op, index] = button.dataset.color.split(' ');
      const slot = d?.slots[Number(index)-1];
      let allowed = ready;
      if (['BLACK','WHITE','EMPTY','TRAIN','STARTVISION'].includes(op)) allowed = allowed && valid && d.stable;
      if (op === 'EMPTY') allowed = allowed && d.calibrated;
      if (op === 'TRAIN') allowed = allowed && d.calibrated && d.empty && d.present && slot[1] < 32;
      if (op === 'STARTVISION') allowed = allowed && !armedHere && d.calibrated && d.empty && !d.present && visionReady;
      if (op === 'SAVE') allowed = allowed && d.draft >= 2;
      if (['TEST','CLEAR','LIST'].includes(op)) allowed = allowed && slot[0] >= 2;
      if (op === 'RESET') allowed = allowed && slot[1] > 0;
      button.disabled = !allowed;
    }
    get('color-apply').disabled = !ready || !integer(Number(threshold.value),10,80);
    get('color-stop').disabled = !online;
    get('color-csv').disabled = get('color-json').disabled = !samples.length && !events.length;
    checkVision();
  }
  function draw() {
    const canvas = get('color-chart'), ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0,0,w,h); ctx.strokeStyle = '#777';
    for (const y of [10,h/2,h-10]) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke(); }
    const recent = samples.slice(-120);
    ['#e27474','#83c68b','#76a8ed'].forEach((color,c) => {
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath(); let started = false;
      recent.forEach((sample,i) => {
        if (!sample.valid || !sample.calibrated) { started = false; return; }
        const x = i * w / Math.max(1,recent.length-1), y = h-10 - sample.rgb[c]*(h-20)/255;
        if (started) ctx.lineTo(x,y); else ctx.moveTo(x,y);
        started = true;
      }); ctx.stroke();
    });
  }
  function showRoute() {
    get('color-route-title').textContent = route ? names[route.slot-1] + ' · ' + route.count + ' poses' : '—';
    get('color-route').replaceChildren(...(route?.poses ?? []).map(pose => make('li', ['B','A1','A2','G'].map((m,i) => m + ' ' + pose[i] + '°').join(' · '))));
  }
  function send(operation) {
    if (!online || pending || !current || colorLocked(current) || busy || Date.now()-current.timestamp >= STATUS_FRESH_MS) return;
    const op = operation.split(' ')[0];
    const confirmation = { STARTVISION:'Armar a classificação automática? Confirme área de trabalho livre, braço na origem e alimentação adequada.', TEST:'Executar fisicamente a rota selecionada? Confirme área livre e braço na origem.', RESET:'Apagar as amostras desta classe?', CLEAR:'Apagar a rota desta classe?', CALRESET:'Reiniciar referências e treinamento de todas as classes?', SAVE:'Substituir a rota desta classe pelo rascunho atual?', BLACK:current.calibrated ? 'Alterar a referência preta invalida as amostras e a referência vazia. Continuar?' : '', WHITE:current.calibrated ? 'Alterar a referência branca invalida as amostras e a referência vazia. Continuar?' : '' }[op];
    if (confirmation && !window.confirm(confirmation)) return;
    if (['SAVE','CLEAR'].includes(op) && route?.slot === Number(operation.split(' ')[1])) { route = null; showRoute(); }
    if (op === 'STARTVISION') {
      if (!visionFresh(vision) || !mappingReady(mappings,visualClasses,current.slots) || current.visionProtocol !== 1) return;
      armedHere = true; armAt = Date.now(); ticket = null;
    }
    pending = true; pendingAt = Date.now(); feedback('Enviando ' + operation + '…'); render();
    void command('COLOR ' + operation);
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-color]');
    if (button && !button.disabled) send(button.dataset.color);
  });
  threshold.addEventListener('input', () => { threshold.dataset.edited = 'true'; render(); });
  get('color-apply').addEventListener('click', () => { delete threshold.dataset.edited; send('THRESH ' + Number(threshold.value)); });
  get('color-stop').addEventListener('click', () => { pending = false; armedHere = false; stoppingForVision = true; ticket = null; stop(); feedback('Parada solicitada; aguardando STATUS.'); });
  window.addEventListener('a3:usb-state', event => {
    const detail = event.detail;
    online = detail.connection === 'ONLINE'; busy = detail.colorBusy; current = detail.color;
    if (online && previousConnection !== 'ONLINE') { samples = []; events = []; lastSeq = null; lastTime = 0; route = null; pending = false; get('color-events').replaceChildren(); showRoute(); draw(); }
    if (!online) { pending = false; current = null; armedHere = false; ticket = null; stoppingForVision = false; }
    if (current && !colorLocked(current) && (current.mode === 'FAULT' || !pending && Date.now()-armAt > 3000)) armedHere = false;
    previousConnection = detail.connection;
    if (online && current && current.seq !== lastSeq && current.timestamp - lastTime >= 1000) {
      lastSeq = current.seq; lastTime = current.timestamp; samples.push(current); if (samples.length > 3600) samples.shift(); draw();
    }
    render();
  });
  window.addEventListener('a3:shelf-vision', event => {
    vision = event.detail;
    if (vision?.trained) visualClasses = vision.classes;
    render();
  });
  window.addEventListener('a3:vision-model', event => {
    visualClasses = event.detail;
    vision = null; render();
  });
  window.addEventListener('a3:color-line', event => {
    const line = event.detail;
    const ack = /^COLOR_ACK (OK|ERROR) ([A-Z_]+)$/.exec(line);
    if (ack) { if (pending && ack[1] === 'ERROR') armedHere = false; pending = false; feedback(ack[1] === 'OK' ? 'ESP32 confirmou: ' + ack[2] : explanations[ack[2]] || ack[2], ack[1] === 'ERROR'); render(); return; }
    const routeHeader = /^COLOR_ROUTE ([1-6]) (\d+)$/.exec(line);
    if (routeHeader && integer(Number(routeHeader[2]),0,32)) { route = {slot:Number(routeHeader[1]),count:Number(routeHeader[2]),poses:[]}; showRoute(); return; }
    const pose = /^COLOR_POSE ([1-6]) (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(line);
    if (pose && route && Number(pose[1]) === route.slot && Number(pose[2]) === route.poses.length+1 && route.poses.length < route.count) {
      const angles = pose.slice(3).map(Number);
      if (vector(angles,4,180)) { route.poses.push(angles); showRoute(); }
      return;
    }
    const match = /^COLOR_EVENT (COMPLETED|TESTED|REJECTED|ABORTED) ([0-6])$/.exec(line);
    if (match) {
      const record = {timestamp:Date.now(),event:match[1],slot:Number(match[2])};
      events.push(record); if (events.length > 500) events.shift();
      get('color-events').replaceChildren(...events.slice(-12).reverse().map(e => make('li',new Date(e.timestamp).toLocaleTimeString('pt-BR') + ' · ' + ({COMPLETED:'Concluída',TESTED:'Teste concluído',REJECTED:'Rejeitada',ABORTED:'Interrompida'}[e.event]) + (e.slot ? ' · '+names[e.slot-1] : '')))); render();
    }
  });
  function download(format) {
    const rows = samples.map(d => [d.timestamp,'sample',...d.raw,...d.rgb,d.valid,d.stable,d.present,d.class,d.mode,d.rejected,d.aborted,...d.slots.map(s => s[2]),'', '']);
    for (const e of events) rows.push([e.timestamp,'event',...Array(20).fill(''),e.event,e.slot]);
    rows.sort((a,b) => a[0]-b[0]);
    const header = 'timestamp,type,r_hz,g_hz,b_hz,clear_hz,r,g,b,valid,stable,present,class,mode,rejected,aborted,completed_1,completed_2,completed_3,completed_4,completed_5,completed_6,event,event_slot';
    const data = format === 'json' ? JSON.stringify({names,mappings,samples,events},null,2) : [header,...rows.map(([timestamp,...values]) => [new Date(timestamp).toISOString(),...values].join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([data],{type:format === 'json' ? 'application/json' : 'text/csv'}));
    const link = make('a'); link.href = url; link.download = 'sensor-cor.'+format; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  get('color-csv').addEventListener('click', () => download('csv'));
  get('color-json').addEventListener('click', () => download('json'));
  setInterval(() => { if (pending && Date.now()-pendingAt > 3000) { pending = false; if (!colorLocked(current)) armedHere = false; feedback('Comando sem confirmação. Confira a conexão.',true); } render(); },500);
  request();
}
