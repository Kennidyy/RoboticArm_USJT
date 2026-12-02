const navigation = document.querySelector('.a3-nav');
const links = [...navigation.querySelectorAll('a')];
const subnavs = [...document.querySelectorAll('[data-subnav]')];
const pages = {
  operacao: 'operacao',
  'controle-manual': 'operacao',
  telemetria: 'monitoramento',
  calibracao: 'monitoramento',
  diagnostico: 'monitoramento',
};
const views = [...document.querySelectorAll('[data-view]')];
const operations = document.getElementById('operations-root');
const operationsTitle = document.getElementById('operations-title');
const mode = document.getElementById('workspace-mode');
const connection = document.getElementById('connection');
const usbConnection = document.getElementById('usb-connection');
const localViews = new Set(views.map(pane => pane.dataset.view).filter(view => view !== 'operations'));
let operationsModule;
let currentPage = 'operacao';
let deviceSource = 'WebSocket';

export function syncHeaderStatus() {
  const usbOperation = Object.hasOwn(pages, currentPage) && deviceSource === 'USB';
  const manualUsb = currentPage === 'controle-manual' && usbOperation;
  operations.hidden = manualUsb || !Object.hasOwn(pages, currentPage);
  document.getElementById('control-panel').hidden = currentPage !== 'controle-usb' && !manualUsb;
  if (Object.hasOwn(pages, currentPage)) mode.textContent = usbOperation ? 'USB · 4 atuadores' : 'WebSocket · 2 servos';
  if (currentPage === 'controle-usb' || currentPage === 'sensor-cor' || usbOperation) {
    const online = usbConnection?.dataset.online === 'true';
    connection.textContent = usbConnection?.textContent || 'Desconectado';
    connection.dataset.tone = online ? 'green' : 'gray';
    connection.hidden = false;
  } else if (currentPage === 'treinamento') {
    const camOnline = !document.getElementById('camera-pairing')?.hidden;
    connection.textContent = camOnline ? 'Câmera ativa' : 'Câmera pronta';
    connection.dataset.tone = camOnline ? 'green' : 'gray';
    connection.hidden = false;
  } else if (currentPage === 'simulador') {
    const ok = connection.textContent === 'Servidor conectado';
    connection.dataset.tone = ok ? 'green' : connection.textContent.includes('indisponível') ? 'red' : 'yellow';
    connection.hidden = false;
  } else {
    connection.hidden = true;
  }
}

function showView() {
  const requested = location.hash.slice(1);
  const page = Object.hasOwn(pages, requested) || localViews.has(requested) ? requested : 'operacao';
  const group = Object.hasOwn(pages, page) ? pages[page] : undefined;
  if (requested !== page) history.replaceState(null, '', `#${page}`);
  currentPage = page;
  const selected = links.find(link => group ? link.dataset.group === group : link.hash === `#${page}`);
  const view = localViews.has(page) ? page : 'operations';

  for (const link of links) {
    if (link === selected) link.setAttribute('aria-current', group ? 'true' : 'page');
    else link.removeAttribute('aria-current');
  }
  for (const subnav of subnavs) {
    subnav.hidden = subnav.dataset.subnav !== group;
    for (const link of subnav.querySelectorAll('a')) {
      if (link.hash === location.hash) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }
  for (const pane of views) pane.hidden = pane.dataset.view !== view;
  mode.textContent = {
    simulador: 'Simulação de poses',
    'controle-usb': 'USB · 4 atuadores',
    'sensor-cor': 'USB · TCS3200',
    treinamento: 'Visão da prateleira',
  }[page] ?? 'WebSocket · 2 servos';
  syncHeaderStatus();
  window.dispatchEvent(new Event('a3:viewchange'));

  if (view !== 'operations') return;
  operationsTitle.textContent = selected.textContent;
  operationsModule ??= import('/operacao/assets/operations.js')
    .then(module => module.mountOperations(operations))
    .catch(() => {
      operations.textContent = 'Central indisponível. Inicie o painel integrado com npm start.';
      operationsModule = undefined;
    });
}

window.addEventListener('hashchange', showView);
window.addEventListener('a3:statuschange', syncHeaderStatus);
window.addEventListener('a3:monitor-source', event => {
  deviceSource = event.detail;
  syncHeaderStatus();
  window.dispatchEvent(new Event('a3:viewchange'));
});
showView();
