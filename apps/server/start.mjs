import { fileURLToPath } from 'node:url';
import { startControlCenter } from '../../control-center/apps/server/dist/runtime.js';
import { handlePanel } from './panel.mjs';

// The Control Center resolves its build and database relative to its own workspace.
process.chdir(fileURLToPath(new URL('../../control-center/', import.meta.url)));
const port = await startControlCenter(handlePanel);
console.log('Painel A3 em http://127.0.0.1:' + port + '/');
