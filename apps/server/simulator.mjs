import { performance } from 'node:perf_hooks';

const poses = [
  { name: 'Origem', shoulder: 40, elbow: 55 },
  { name: 'Alcançar', shoulder: 25, elbow: 20 },
  { name: 'Elevar', shoulder: 65, elbow: 35 },
  { name: 'Retornar', shoulder: 40, elbow: 55 },
];
const segmentMs = 2000;
let startedAt = null;

export function snapshot() {
  const duration = (poses.length - 1) * segmentMs;
  const elapsed = startedAt === null ? 0 : Math.min(performance.now() - startedAt, duration);
  const step = Math.min(Math.floor(elapsed / segmentMs) + 1, poses.length - 1);
  const from = poses[step - 1];
  const to = poses[step];
  const fraction = (elapsed - (step - 1) * segmentMs) / segmentMs;
  const interpolate = key => from[key] + (to[key] - from[key]) * fraction;
  return {
    status: startedAt === null ? 'ready' : elapsed < duration ? 'running' : 'completed',
    pose: startedAt === null ? from.name : to.name,
    shoulder: interpolate('shoulder'),
    elbow: interpolate('elbow'),
    progress: Math.round(100 * elapsed / duration),
  };
}

export function startPreset() {
  if (snapshot().status === 'running') return false;
  startedAt = performance.now();
  return true;
}
