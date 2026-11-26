import { readFile } from 'node:fs/promises';
export const simulationEnabled = process.env.ENABLE_SIMULATION === '1';
const simulator = simulationEnabled ? await import('./simulator.mjs') : undefined;

const assets = new Map();
for (const [path, file, type, simulationOnly] of [
  ['/', 'index.html', 'text/html'],
  ['/workspace.js', 'workspace.js', 'text/javascript'],
  ['/bench.js', 'bench.js', 'text/javascript'],
  ['/panel.css', 'panel.css', 'text/css'],
  ['/panel.js', 'panel.js', 'text/javascript', true],
  ['/arm-view.js', 'arm-view.js', 'text/javascript', true],
  ['/assembly-view.js', 'assembly-view.js', 'text/javascript', true],
  ['/models/braco-a3.glb', 'models/braco-a3.glb', 'model/gltf-binary', true],
  ['/models/braco-a3.png', 'models/braco-a3.png', 'image/png', true],
]) {
  if (simulationOnly && !simulationEnabled) continue;
  let bytes = await readFile(new URL('../web/' + file, import.meta.url));
  if (path === '/' && !simulationEnabled) {
    bytes = Buffer.from(bytes.toString('utf8').replace(/<!-- simulation -->[\s\S]*?<!-- \/simulation -->/g, ''));
  }
  assets.set(path, { bytes, type });
}

export async function handlePanel(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  const previousViews = { '/bancada': 'controle-usb', '/bancada/': 'controle-usb', '/central': 'operacao', '/central/': 'operacao' };
  if (req.method === 'GET' && Object.hasOwn(previousViews, pathname)) {
    res.writeHead(302, { Location: '/#' + previousViews[pathname] }).end();
    return true;
  }
  const action = simulator && req.method === 'POST' && pathname === '/api/run';
  const state = simulator && req.method === 'GET' && pathname === '/api/state';
  const asset = req.method === 'GET' ? assets.get(pathname) : undefined;
  if (!asset && !action && !state) return false;
  res.setHeader('Cache-Control', 'no-store');
  if (asset) {
    res.writeHead(200, { 'Content-Type': asset.type + (asset.type.startsWith('text/') ? '; charset=utf-8' : '') });
    res.end(asset.bytes);
    return true;
  }

  res.setHeader('Content-Type', 'application/json');
  if (state) {
    res.end(JSON.stringify(simulator.snapshot()));
    return true;
  }
  if (req.headers['content-type'] !== 'application/json') {
    res.writeHead(415);
    res.end('{}');
    return true;
  }
  let sequence;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) {
        res.writeHead(413);
        res.end('{}');
        return true;
      }
      chunks.push(chunk);
    }
    if (size > 0) {
      sequence = JSON.parse(Buffer.concat(chunks).toString('utf8')).poses;
      if (!simulator.validSequence(sequence)) throw new RangeError();
    }
  } catch {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Informe de 2 a 16 poses com nome e ângulos inteiros entre 0 e 180 graus.' }));
    return true;
  }
  res.writeHead(simulator.startPreset(sequence) ? 202 : 409);
  res.end(JSON.stringify(simulator.snapshot()));
  return true;
}
