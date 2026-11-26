const el = id => document.getElementById(id);
const run = el('run');
const labels = { ready: 'Pronto', running: 'Em execução', completed: 'Concluído' };
let sending = false;

function endpoint(x, y, length, degrees) {
  const radians = degrees * Math.PI / 180;
  return [x + length * Math.cos(radians), y - length * Math.sin(radians)];
}

function render(state) {
  el('status').textContent = labels[state.status];
  el('pose').textContent = state.pose;
  el('progress').textContent = state.progress + '%';
  run.disabled = sending || state.status === 'running';
  const joint = endpoint(130, 172, 77, state.shoulder);
  const tip = endpoint(...joint, 62, state.shoulder + state.elbow);
  el('links').setAttribute('points', ['130,172', joint.join(','), tip.join(',')].join(' '));
  el('joint').setAttribute('cx', joint[0]);
  el('joint').setAttribute('cy', joint[1]);
}

function disconnected() {
  el('status').textContent = 'Sem conexão';
  el('pose').textContent = '—';
  el('progress').textContent = '—';
  run.disabled = true;
}

async function refresh() {
  try {
    const response = await fetch('/api/state');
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
  sending = true;
  run.disabled = true;
  try {
    const response = await fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    if (!response.ok && response.status !== 409) throw Error();
    render(await response.json());
  } catch {
    disconnected();
  } finally {
    sending = false;
  }
});

refresh();
