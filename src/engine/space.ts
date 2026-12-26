import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl';

export const SPACE_LAYER_ID = 'rr-space';

const VERTEX = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_resolution;
uniform vec2 u_offset;
uniform float u_rotation;
uniform float u_stars;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float layer(vec2 uv, float cells, float period) {
  vec2 scaled = uv * cells;
  vec2 cell = floor(scaled);
  vec2 local = fract(scaled) - 0.5;
  vec2 key = vec2(mod(cell.x, period), cell.y);
  float seed = hash(key);
  if (seed < 0.86) return 0.0;
  vec2 jitter = vec2(hash(key + 3.1), hash(key + 7.7)) - 0.5;
  float d = length(local - jitter * 0.7);
  float size = 0.035 + 0.06 * hash(key + 11.3);
  return smoothstep(size, 0.0, d) * (0.35 + 0.65 * hash(key + 5.9));
}

void main() {
  vec2 centered = (v_uv - 0.5) * u_resolution / min(u_resolution.x, u_resolution.y);
  float radius = length(centered);
  vec3 inner = vec3(0.047, 0.071, 0.141);
  vec3 outer = vec3(0.012, 0.016, 0.039);
  vec3 color = mix(inner, outer, smoothstep(0.0, 1.25, radius));
  float c = cos(u_rotation);
  float s = sin(u_rotation);
  vec2 rotated = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
  float stars = layer(rotated + u_offset, 22.0, 22.0 * 4.0) + 0.6 * layer(rotated * 1.7 + u_offset * 0.6 + 9.0, 22.0, 22.0 * 4.0 * 0.6 * 5.0);
  color += vec3(0.82, 0.88, 1.0) * stars * u_stars;
  fragColor = vec4(color, 1.0);
}`;

export class SpaceLayer implements CustomLayerInterface {
  readonly id = SPACE_LAYER_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type) as WebGLShader;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram() as WebGLProgram;
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'a_pos');
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    this.program = program;
    for (const name of ['u_resolution', 'u_offset', 'u_rotation', 'u_stars']) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    this.vao = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.program) gl.deleteProgram(this.program);
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.program = null;
    this.buffer = null;
    this.vao = null;
    this.map = null;
  }

  render(gl: WebGL2RenderingContext): void {
    if (!this.program || !this.map) return;
    const center = this.map.getCenter();
    const zoom = this.map.getZoom();
    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.u_resolution, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(this.uniforms.u_offset, (center.lng / 360) * 4, (center.lat / 180) * 2);
    gl.uniform1f(this.uniforms.u_rotation, (this.map.getBearing() * Math.PI) / 180);
    gl.uniform1f(this.uniforms.u_stars, Math.min(1, Math.max(0, (6.5 - zoom) / 3)));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
}
