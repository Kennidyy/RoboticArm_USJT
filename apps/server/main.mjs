import { createServer } from 'node:http';
import { handlePanel, simulationEnabled } from './panel.mjs';

if (!simulationEnabled) {
  console.error('O simulador está desativado. Use npm start para abrir o painel.');
  process.exit(1);
}

const host = '127.0.0.1';
const server = createServer(async (req, res) => {
  if (!await handlePanel(req, res)) res.writeHead(404).end();
});

// Prefer a stable URL. If another process owns the port, let the OS select one.
server.once('error', error => {
  if (error.code !== 'EADDRINUSE') throw error;
  server.listen(0, host);
});
server.once('listening', () => {
  console.log('Painel A3 em http://' + host + ':' + server.address().port + '/#simulador');
  console.log('Modo simulado. Para encerrar, pressione Ctrl+C.');
});
server.listen(8080, host);
