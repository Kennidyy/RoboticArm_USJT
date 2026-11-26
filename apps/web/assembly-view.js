// The baked GLB contains one indexed, interleaved primitive in its saved pose.
export async function loadAssembly(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) throw Error('WebGL 2 indisponível');
  const response = await fetch('/models/braco-a3.glb');
  if (!response.ok) throw Error('Falha ao carregar a montagem');
  const bytes = await response.arrayBuffer();
  const header = new DataView(bytes);
  const jsonSize = header.getUint32(12, true);
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonSize)));
  const binaryStart = 28 + jsonSize;
  const vertex = `#version 300 es
    in vec3 position, normal, color;
    uniform vec3 center;
    uniform vec2 angles, scale;
    out vec3 lit;
    void main() {
      vec3 v = position - center;
      float c = cos(angles.x), s = sin(angles.x);
      float x = c*v.x+s*v.z, z = -s*v.x+c*v.z;
      float y = cos(angles.y)*v.y-sin(angles.y)*z;
      float depth = sin(angles.y)*v.y+cos(angles.y)*z;
      gl_Position = vec4(x*scale.x, y*scale.y, -depth*0.18, 1.);
      float light = 0.53 + 0.47*max(dot(normalize(normal),normalize(vec3(0.5,1.,0.7))),0.);
      // Map material brightness onto a graphite-to-steel ramp, retaining relief.
      float value = sqrt(clamp(dot(color, vec3(0.2126, 0.7152, 0.0722)), 0., 1.));
      float metal = mix(0.24, 0.86, value);
      lit = vec3(metal * light);
    }`;
  const fragment = `#version 300 es
    precision mediump float;
    in vec3 lit;
    out vec4 pixel;
    void main(){ pixel=vec4(lit,1.); }`;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  for (const view of model.bufferViews) {
    gl.bindBuffer(view.target, gl.createBuffer());
    gl.bufferData(view.target, new Uint8Array(bytes, binaryStart + view.byteOffset, view.byteLength), gl.STATIC_DRAW);
  }
  const primitive = model.meshes[0].primitives[0];
  for (const [key, name] of [['POSITION','position'], ['NORMAL','normal'], ['COLOR_0','color']]) {
    const accessor = model.accessors[primitive.attributes[key]];
    const loc = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, accessor.componentType, false, model.bufferViews[accessor.bufferView].byteStride, accessor.byteOffset);
  }
  const bounds = model.accessors[primitive.attributes.POSITION];
  const extent = bounds.max.map((v,i) => v - bounds.min[i]);
  gl.uniform3fv(gl.getUniformLocation(program,'center'), extent.map((v,i) => bounds.min[i]+v/2));
  const radius = Math.hypot(...extent)/2;
  const index = model.accessors[primitive.indices];
  const angles = gl.getUniformLocation(program,'angles');
  const scale = gl.getUniformLocation(program,'scale');
  gl.enable(gl.DEPTH_TEST);
  return (yaw, pitch, zoom) => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth*ratio), h = Math.round(canvas.clientHeight*ratio);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width=w; canvas.height=h; }
    gl.viewport(0,0,w,h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(angles,(yaw+180)*Math.PI/180,pitch*Math.PI/-180);
    const fit = zoom*1.12*Math.min(w,h)/radius;
    gl.uniform2f(scale,fit/w,fit/h);
    gl.drawElements(gl.TRIANGLES,index.count,index.componentType,0);
  };
}
