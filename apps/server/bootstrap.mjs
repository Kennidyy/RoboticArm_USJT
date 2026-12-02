import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const workspace = fileURLToPath(new URL('../../control-center/', import.meta.url));
const modules = join(workspace, 'node_modules');
const installStamp = join(modules, '.a3-install');
const buildStamp = join(modules, '.a3-build');
const projects = ['packages/contracts', 'apps/server', 'apps/web'];

function fingerprint(paths, context = '') {
  const hash = createHash('sha256').update(context);
  function visit(path) {
    hash.update(relative(workspace, path)).update('\0');
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) hash.update(relative(workspace, child)).update('\0').update(readFileSync(child));
    }
  }
  for (const path of paths) {
    const fullPath = join(workspace, path);
    hash.update(path).update('\0');
    if (!existsSync(fullPath)) continue;
    if (path.endsWith('/src') || path.endsWith('/dist')) visit(fullPath);
    else hash.update(readFileSync(fullPath));
  }
  return hash.digest('hex');
}

function matches(path, value) {
  return existsSync(path) && readFileSync(path, 'utf8') === value;
}

function npm(args) {
  const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd: workspace,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm ${args.join(' ')} falhou (${result.status ?? result.signal}).`);
}

try {
  const manifests = ['package.json', 'package-lock.json', ...projects.map(path => `${path}/package.json`)];
  const installKey = fingerprint(manifests, `${process.platform}:${process.arch}:${process.version}`);
  if (!matches(installStamp, installKey) || !existsSync(join(modules, 'typescript', 'bin', 'tsc'))) {
    console.log('Preparando dependências do A3...');
    npm(['ci', '--include=dev']);
    writeFileSync(installStamp, installKey);
  }

  const inputs = [...manifests, 'tsconfig.base.json', 'apps/web/vite.config.ts',
    ...projects.flatMap(path => [`${path}/src`, `${path}/tsconfig.json`])];
  const outputs = projects.map(path => `${path}/dist`);
  const buildKey = () => fingerprint([...inputs, ...outputs], installKey);
  if (!matches(buildStamp, buildKey()) || !outputs.every(path => existsSync(join(workspace, path)))) {
    console.log('Compilando o painel A3...');
    rmSync(buildStamp, { force: true });
    npm(['run', 'build']);
    writeFileSync(buildStamp, buildKey());
  }

  const envFile = join(workspace, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  await import('./start.mjs');
} catch (error) {
  console.error('Falha ao iniciar o A3:', error.message);
  process.exitCode = 1;
}
