import { loadAssembly } from './assembly-view.js';
const viewport = document.getElementById('viewport');
const world = document.getElementById('world');

function pivot(parent, x, y, z = 0) {
  const node = document.createElement('div');
  node.className = 'pivot';
  node.style.translate = [x, y, z].map(value => value + 'px').join(' ');
  parent.append(node);
  return node;
}

// All dimensions are illustrative scene units. Each box is centered on its pivot.
function box(parent, x, y, z, w, h, d, intensity) {
  const center = pivot(parent, x, y, z);
  const faces = [
    [w, h, 'rotateY(0deg)', d, 0], [w, h, 'rotateY(180deg)', d, -12],
    [d, h, 'rotateY(90deg)', w, -26], [d, h, 'rotateY(-90deg)', w, -18],
    [w, d, 'rotateX(90deg)', h, 20], [w, d, 'rotateX(-90deg)', h, -35],
  ];
  for (const [width, height, rotation, thickness, shade] of faces) {
    const face = document.createElement('i');
    const gray = intensity + shade;
    Object.assign(face.style, {
      width: width + 'px', height: height + 'px',
      left: -width / 2 + 'px', top: -height / 2 + 'px',
      background: 'rgb(' + [gray, gray, gray].join(',') + ')',
      transform: rotation + ' translateZ(' + thickness / 2 + 'px)',
    });
    center.append(face);
  }
}

box(world, 0, 1, 0, 82, 10, 66, 100);
box(world, 0, -14, 0, 45, 23, 42, 149);
const shoulder = pivot(world, 0, -31);
box(shoulder, 0, 0, 0, 22, 22, 48, 105);
for (const z of [-15, 15]) box(shoulder, 40, 0, z, 82, 12, 6, 184);
const elbow = pivot(shoulder, 80, 0);
box(elbow, 0, 0, 0, 19, 19, 42, 94);
box(elbow, 32, 0, 0, 64, 11, 19, 166);
box(elbow, 64, 0, 0, 8, 16, 25, 83);

export function setArmPose(shoulderAngle, elbowAngle) {
  shoulder.style.transform = 'rotateZ(' + -shoulderAngle + 'deg)';
  elbow.style.transform = 'rotateZ(' + -elbowAngle + 'deg)';
}
setArmPose(40, 55);

let yaw = -30;
let pitch = -18;
let zoom = 1;
const zoomIn = document.getElementById('zoom-in');
const zoomOut = document.getElementById('zoom-out');
const preview = document.getElementById('assembly-preview');
let drawAssembly;
let loadFailed = false;
const mode = document.getElementById('view-mode');
const canvas = document.getElementById('assembly');
function updateView() {
  const original = mode.value === 'assembly';
  world.hidden = original;
  canvas.hidden = !original || !drawAssembly;
  document.getElementById('assembly-preview').hidden = !original || Boolean(drawAssembly);
  document.getElementById('orbit-help').textContent = !original ? 'Arraste ou use as setas para girar.' :
    drawAssembly ? 'Pose do Blender · arraste para girar.' :
    loadFailed ? 'Render da montagem · vista interativa indisponível.' : 'Carregando montagem…';
  redraw();
}
mode.addEventListener('change',updateView);
loadAssembly(canvas).then(draw => { drawAssembly=draw; updateView(); })
  .catch(() => { loadFailed=true; updateView(); });
new ResizeObserver(redraw).observe(viewport);
function redraw() {
  world.style.transform = 'scale(' + zoom + ') rotateX(' + pitch + 'deg) rotateY(' + yaw + 'deg)';
  preview.style.transform = 'scale(' + zoom + ')';
  if (!canvas.hidden) drawAssembly?.(yaw, pitch, zoom);
}
function setZoom(next) {
  zoom = Math.max(0.5, Math.min(4, next));
  document.getElementById('zoom-level').textContent = Math.round(zoom * 100) + '%';
  zoomOut.disabled = zoom <= 0.5;
  zoomIn.disabled = zoom >= 4;
  redraw();
}
zoomIn.onclick = () => setZoom(zoom * 1.25);
zoomOut.onclick = () => setZoom(zoom / 1.25);
viewport.addEventListener('wheel', event => {
  event.preventDefault();
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
  setZoom(zoom * Math.exp(-pixels * 0.002));
}, { passive: false });
function orbit(dx, dy) {
  yaw = (yaw + dx) % 360;
  pitch = Math.max(-70, Math.min(0, pitch + dy));
  redraw();
}
orbit(0, 0);
const pointers = new Map();
function separation() {
  const [a, b] = pointers.values();
  return Math.hypot(a.x - b.x, a.y - b.y);
}
viewport.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointers.size >= 2) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  viewport.setPointerCapture(event.pointerId);
});
viewport.addEventListener('pointermove', event => {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  const before = pointers.size === 2 ? separation() : null;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (before === null) orbit((event.clientX - previous.x) * 0.55, (previous.y - event.clientY) * 0.4);
  else if (before > 0) setZoom(zoom * separation() / before);
});
viewport.addEventListener('lostpointercapture', event => pointers.delete(event.pointerId));
viewport.addEventListener('keydown', event => {
  const deltas = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] };
  if (!deltas[event.key]) return;
  event.preventDefault();
  orbit(...deltas[event.key]);
});
document.getElementById('home-view').onclick = () => {
  yaw = -30;
  pitch = -18;
  setZoom(1);
};
