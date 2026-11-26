import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { snapshot, startPreset } from './simulator.mjs';

const host = '127.0.0.1';
const assets = new Map();
for (const [path, file, type] of [
  ['/', 'index.html', 'text/html'],
  ['/panel.css', 'panel.css', 'text/css'],
  ['/panel.js', 'panel.js', 'text/javascript'],
]) {
  const bytes = await readFile(new URL('../web/' + file, import.meta.url));
  assets.set(path, { bytes, type });
}

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const asset = assets.get(req.url);
  if (req.method === 'GET' && asset) {
    res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
    return res.end(asset.bytes);
  }

  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET' && req.url === '/api/state') {
    return res.end(JSON.stringify(snapshot()));
  }
  if (req.method === 'POST' && req.url === '/api/run') {
    if (req.headers['content-type'] !== 'application/json') {
      res.writeHead(415);
      return res.end('{}');
    }
    res.writeHead(startPreset() ? 202 : 409);
    return res.end(JSON.stringify(snapshot()));
  }
  res.writeHead(404);
  res.end('{}');
});

// Prefer a stable URL. If another process owns the port, let the OS select one.
server.once('error', error => {
  if (error.code !== 'EADDRINUSE') throw error;
  server.listen(0, host);
});
server.once('listening', () => {
  console.log('Painel A3 em http://' + host + ':' + server.address().port + '/');
  console.log('Modo simulado. Para encerrar, pressione Ctrl+C.');
});
server.listen(8080, host);
