import { setArmPose } from './arm-view.js';

const el = id => document.getElementById(id);
const run = el('run');
const labels = { ready: 'Pronto', running: 'Em execução', completed: 'Concluído' };
let sending = false;
const editor = el('editor');
const rows = el('rows');

function updateSequence() {
  const count = rows.children.length;
  el('add').disabled = count >= 16;
  Array.from(rows.children).forEach((row, index) => {
    row.querySelector('legend').textContent = 'Pose ' + (index + 1);
    row.querySelector('button').disabled = count <= 2;
  });
  editor.hidden = el('preset').value === 'demo';
  el('summary').textContent = editor.hidden ? 'Partir da origem, alcançar, elevar e retornar.' :
    count + ' poses · ' + (2 * (count - 1)) + ' segundos';
}

function addPose(name, shoulder, elbow) {
  const row = document.createElement('fieldset');
  row.innerHTML = '<legend></legend><label>Nome<input name="name" required maxlength="40"></label>' +
    '<label>Ombro (°)<div class="pose-angle-control"><input name="shoulder-range" type="range" min="0" max="180" aria-label="Slider do ombro"><input name="shoulder" type="number" min="0" max="180" required></div></label>' +
    '<label>Cotovelo (°)<div class="pose-angle-control"><input name="elbow-range" type="range" min="0" max="180" aria-label="Slider do cotovelo"><input name="elbow" type="number" min="0" max="180" required></div></label>' +
    '<button type="button">Remover</button>';
  const nameInput = row.elements.namedItem('name');
  const shoulderInput = row.elements.namedItem('shoulder');
  const shoulderRange = row.elements.namedItem('shoulder-range');
  const elbowInput = row.elements.namedItem('elbow');
  const elbowRange = row.elements.namedItem('elbow-range');
  nameInput.value = name;
  shoulderInput.value = shoulderRange.value = shoulder;
  elbowInput.value = elbowRange.value = elbow;

  const previewRowPose = () => {
    for (const item of rows.children) item.removeAttribute('data-active');
    row.dataset.active = 'true';
    const s = Number(shoulderInput.value);
    const e = Number(elbowInput.value);
    if (Number.isFinite(s) && Number.isFinite(e) && !run.disabled) {
      const viewMode = el('view-mode');
      if (viewMode && viewMode.value !== 'simulation') {
        viewMode.value = 'simulation';
        viewMode.dispatchEvent(new Event('change'));
      }
      setArmPose(Math.min(180, Math.max(0, s)), Math.min(180, Math.max(0, e)));
    }
  };

  shoulderRange.addEventListener('input', () => {
    shoulderInput.value = shoulderRange.value;
    previewRowPose();
  });
  shoulderInput.addEventListener('input', () => {
    if (shoulderInput.value !== '') shoulderRange.value = shoulderInput.value;
    previewRowPose();
  });
  elbowRange.addEventListener('input', () => {
    elbowInput.value = elbowRange.value;
    previewRowPose();
  });
  elbowInput.addEventListener('input', () => {
    if (elbowInput.value !== '') elbowRange.value = elbowInput.value;
    previewRowPose();
  });
  row.addEventListener('focusin', previewRowPose);

  row.querySelector('button').onclick = () => { row.remove(); updateSequence(); };
  rows.append(row);
  updateSequence();
}

addPose('Origem', 40, 55);
addPose('Alcançar', 25, 20);
el('add').onclick = () => addPose('Nova pose', 40, 55);
el('preset').onchange = updateSequence;
editor.onsubmit = event => event.preventDefault();

function render(state) {
  el('connection').textContent = 'Servidor conectado';
  window.dispatchEvent(new Event('a3:statuschange'));
  el('status').textContent = labels[state.status];
  el('pose').textContent = state.pose;
  el('progress').textContent = state.progress + '%';
  run.disabled = sending || state.status === 'running';
  setArmPose(state.shoulder, state.elbow);
}

function disconnected() {
  el('connection').textContent = 'Servidor indisponível';
  window.dispatchEvent(new Event('a3:statuschange'));
  el('status').textContent = 'Sem conexão';
  el('pose').textContent = '—';
  el('progress').textContent = '—';
  run.disabled = true;
}

async function refresh() {
  try {
    const response = await fetch('/api/state', { signal: AbortSignal.timeout(3500) });
    if (!response.ok) throw Error();
    const state = await response.json();
    if (!sending) render(state);
  } catch {
    disconnected();
  } finally {
    setTimeout(refresh, 250);
  }
}

run.addEventListener('click', async () => {
  el('message').textContent = '';
  let body;
  if (!editor.hidden) {
    if (!editor.reportValidity()) return;
    const poses = Array.from(rows.children, row => ({
      name: row.elements.namedItem('name').value.trim(),
      shoulder: row.elements.namedItem('shoulder').valueAsNumber,
      elbow: row.elements.namedItem('elbow').valueAsNumber,
    }));
    if (poses.some(p => !p.name)) {
      el('message').textContent = 'Cada pose precisa de um nome.';
      return;
    }
    body = JSON.stringify({ poses });
  }
  sending = true;
  run.disabled = true;
  try {
    const response = await fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      signal: AbortSignal.timeout(3500) });
    if (response.status === 400) {
      el('message').textContent = (await response.json()).error;
      return;
    }
    if (response.status === 409) el('message').textContent = 'Já existe uma execução em andamento.';
    if (!response.ok && response.status !== 409) throw Error();
    render(await response.json());
  } catch {
    disconnected();
  } finally {
    sending = false;
  }
});

refresh();
