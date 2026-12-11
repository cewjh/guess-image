import type { FrameEvalState, PlaybackConfig, SafeZonePreset } from '../engine/types';
import { clamp01, createOffscreenSurface, StageComposer } from './stage-composer';
import type { StageRenderer, StageSourceParams } from './types';

const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 a_pos;
out vec2 v_uv;

void main() {
  // Flip Y in UV so row 0 of uploaded image/label buffers maps to top of WebGL framebuffer.
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

uniform sampler2D u_original;
uniform sampler2D u_labelMap;
uniform sampler2D u_revealLUT;
uniform sampler2D u_clusterColors;
uniform ivec2 u_texSize;
uniform vec3 u_unrevealedColor;

in vec2 v_uv;
out vec4 outColor;

vec3 evalNeighbor(ivec2 coord, vec3 origCenter) {
  float labelNorm = texelFetch(u_labelMap, coord, 0).r;
  int clusterId = clamp(int(floor(labelNorm * 255.0 + 0.5)), 0, 255);

  vec2 lut = texelFetch(u_revealLUT, ivec2(clusterId, 0), 0).rg;
  float alpha = lut.r;
  float trueBlend = lut.g;

  vec3 centroidColor = texelFetch(u_clusterColors, ivec2(clusterId, 0), 0).rgb;
  vec3 revealedColor = mix(centroidColor, origCenter, trueBlend);
  return mix(u_unrevealedColor, revealedColor, alpha);
}

void main() {
  ivec2 maxCoord = u_texSize - ivec2(1);
  ivec2 center = clamp(ivec2(floor(v_uv * vec2(u_texSize))), ivec2(0), maxCoord);
  vec3 origCenter = texelFetch(u_original, center, 0).rgb;

  // 3x3 Gaussian-weighted edge feathering across cluster boundaries ([1,2,1; 2,4,2; 1,2,1] / 16).
  vec3 accum = vec3(0.0);
  accum += evalNeighbor(clamp(center + ivec2(-1, -1), ivec2(0), maxCoord), origCenter) * 1.0;
  accum += evalNeighbor(clamp(center + ivec2( 0, -1), ivec2(0), maxCoord), origCenter) * 2.0;
  accum += evalNeighbor(clamp(center + ivec2( 1, -1), ivec2(0), maxCoord), origCenter) * 1.0;

  accum += evalNeighbor(clamp(center + ivec2(-1,  0), ivec2(0), maxCoord), origCenter) * 2.0;
  accum += evalNeighbor(center, origCenter) * 4.0;
  accum += evalNeighbor(clamp(center + ivec2( 1,  0), ivec2(0), maxCoord), origCenter) * 2.0;

  accum += evalNeighbor(clamp(center + ivec2(-1,  1), ivec2(0), maxCoord), origCenter) * 1.0;
  accum += evalNeighbor(clamp(center + ivec2( 0,  1), ivec2(0), maxCoord), origCenter) * 2.0;
  accum += evalNeighbor(clamp(center + ivec2( 1,  1), ivec2(0), maxCoord), origCenter) * 1.0;

  outColor = vec4(accum / 16.0, 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to allocate WebGL2 shader object.');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${info}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    throw new Error('Failed to allocate WebGL2 program.');
  }

  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? 'Unknown program link error';
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed: ${info}`);
  }
  return program;
}

function createTexture2D(gl: WebGL2RenderingContext, filter: number): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) {
    throw new Error('Failed to allocate WebGL2 texture.');
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/**
 * GPU-accelerated 9:16 stage renderer using an internal WebGL2 artwork shader pass
 * composited onto the 1080x1920 2D target canvas for deterministic VideoFrame capture.
 */
export class WebGL2Renderer implements StageRenderer {
  readonly kind = 'webgl2' as const;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;

  private readonly glCanvas: OffscreenCanvas | HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;

  private readonly originalTex: WebGLTexture;
  private readonly labelMapTex: WebGLTexture;
  private readonly revealLutTex: WebGLTexture;
  private readonly clusterColorsTex: WebGLTexture;

  private readonly uTexSizeLoc: WebGLUniformLocation;
  private readonly uUnrevealedColorLoc: WebGLUniformLocation;

  private readonly revealLutData = new Uint8Array(256 * 4);
  private readonly clusterColorsData = new Uint8Array(256 * 4);
  private readonly composer: StageComposer;

  private sourceWidth = 0;
  private sourceHeight = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const glCanvas = createOffscreenSurface(1, 1);
    const gl = glCanvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
    }) as WebGL2RenderingContext | null;

    if (!gl) {
      throw new Error('WebGL2 context is unavailable.');
    }

    const program = createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      gl.deleteProgram(program);
      if (vao) gl.deleteVertexArray(vao);
      if (vbo) gl.deleteBuffer(vbo);
      throw new Error('Failed to allocate WebGL2 vertex buffers.');
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPosLoc = gl.getAttribLocation(program, 'a_pos');
    if (aPosLoc < 0) {
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      throw new Error('Failed to resolve a_pos attribute.');
    }
    gl.enableVertexAttribArray(aPosLoc);
    gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const uOriginalLoc = gl.getUniformLocation(program, 'u_original');
    const uLabelMapLoc = gl.getUniformLocation(program, 'u_labelMap');
    const uRevealLutLoc = gl.getUniformLocation(program, 'u_revealLUT');
    const uClusterColorsLoc = gl.getUniformLocation(program, 'u_clusterColors');
    const uTexSizeLoc = gl.getUniformLocation(program, 'u_texSize');
    const uUnrevealedColorLoc = gl.getUniformLocation(program, 'u_unrevealedColor');

    if (
      !uOriginalLoc ||
      !uLabelMapLoc ||
      !uRevealLutLoc ||
      !uClusterColorsLoc ||
      !uTexSizeLoc ||
      !uUnrevealedColorLoc
    ) {
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      throw new Error('Failed to resolve WebGL2 shader uniforms.');
    }

    let originalTex: WebGLTexture | null = null;
    let labelMapTex: WebGLTexture | null = null;
    let revealLutTex: WebGLTexture | null = null;
    let clusterColorsTex: WebGLTexture | null = null;

    try {
      originalTex = createTexture2D(gl, gl.NEAREST);
      labelMapTex = createTexture2D(gl, gl.NEAREST);
      revealLutTex = createTexture2D(gl, gl.NEAREST);
      clusterColorsTex = createTexture2D(gl, gl.NEAREST);

      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.bindTexture(gl.TEXTURE_2D, revealLutTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.bindTexture(gl.TEXTURE_2D, clusterColorsTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.useProgram(program);
      gl.uniform1i(uOriginalLoc, 0);
      gl.uniform1i(uLabelMapLoc, 1);
      gl.uniform1i(uRevealLutLoc, 2);
      gl.uniform1i(uClusterColorsLoc, 3);
      gl.uniform3f(uUnrevealedColorLoc, 24 / 255, 24 / 255, 26 / 255);

      this.composer = new StageComposer(canvas);
    } catch (err) {
      if (originalTex) gl.deleteTexture(originalTex);
      if (labelMapTex) gl.deleteTexture(labelMapTex);
      if (revealLutTex) gl.deleteTexture(revealLutTex);
      if (clusterColorsTex) gl.deleteTexture(clusterColorsTex);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      throw err;
    }

    this.canvas = canvas;
    this.glCanvas = glCanvas;
    this.gl = gl;
    this.program = program;
    this.vao = vao;
    this.vbo = vbo;
    this.originalTex = originalTex;
    this.labelMapTex = labelMapTex;
    this.revealLutTex = revealLutTex;
    this.clusterColorsTex = clusterColorsTex;
    this.uTexSizeLoc = uTexSizeLoc;
    this.uUnrevealedColorLoc = uUnrevealedColorLoc;
  }

  setSource(params: StageSourceParams): void {
    if (this.disposed) return;

    const { width, height, originalRgba, labelMap, clusters } = params;
    if (width <= 0 || height <= 0) {
      throw new Error('Source dimensions must be positive.');
    }
    if (originalRgba.length !== width * height * 4) {
      throw new Error('originalRgba length does not match width * height * 4.');
    }
    if (labelMap.length !== width * height) {
      throw new Error('labelMap length does not match width * height.');
    }

    this.sourceWidth = width;
    this.sourceHeight = height;
    this.glCanvas.width = width;
    this.glCanvas.height = height;

    const gl = this.gl;
    gl.viewport(0, 0, width, height);

    const rgbaBytes = new Uint8Array(
      originalRgba.buffer,
      originalRgba.byteOffset,
      originalRgba.byteLength,
    );
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.originalTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgbaBytes,
    );

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.labelMapTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, labelMap);

    this.clusterColorsData.fill(0);
    for (const cluster of clusters) {
      if (cluster.id >= 0 && cluster.id < 256) {
        const offset = cluster.id * 4;
        this.clusterColorsData[offset] = cluster.rgb[0];
        this.clusterColorsData[offset + 1] = cluster.rgb[1];
        this.clusterColorsData[offset + 2] = cluster.rgb[2];
        this.clusterColorsData[offset + 3] = 255;
      }
    }

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.clusterColorsTex);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      256,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.clusterColorsData,
    );

    gl.useProgram(this.program);
    gl.uniform2i(this.uTexSizeLoc, width, height);
    gl.uniform3f(this.uUnrevealedColorLoc, 24 / 255, 24 / 255, 26 / 255);

    this.composer.setClusters(clusters);
  }

  drawFrame(frame: FrameEvalState, config: PlaybackConfig, safeZone: SafeZonePreset): void {
    if (this.disposed) return;

    if (this.sourceWidth <= 0 || this.sourceHeight <= 0) {
      this.composer.compose(null, 0, 0, frame, config, safeZone);
      return;
    }

    const blendByte = Math.round(clamp01(frame.trueColorBlend) * 255);
    const alphas = frame.stepAlphas;
    const lut = this.revealLutData;

    for (let id = 0; id < 256; id++) {
      const offset = id * 4;
      const alpha = id < alphas.length ? clamp01(alphas[id] ?? 0) : 0;
      lut[offset] = Math.round(alpha * 255);
      lut[offset + 1] = blendByte;
      lut[offset + 2] = 0;
      lut[offset + 3] = 255;
    }

    const gl = this.gl;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.originalTex);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.labelMapTex);

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.revealLutTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, lut);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.clusterColorsTex);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);

    this.composer.compose(
      this.glCanvas,
      this.sourceWidth,
      this.sourceHeight,
      frame,
      config,
      safeZone,
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const gl = this.gl;
    gl.deleteTexture(this.originalTex);
    gl.deleteTexture(this.labelMapTex);
    gl.deleteTexture(this.revealLutTex);
    gl.deleteTexture(this.clusterColorsTex);
    gl.deleteBuffer(this.vbo);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);

    const loseCtx = gl.getExtension('WEBGL_lose_context');
    if (loseCtx) {
      loseCtx.loseContext();
    }
  }
}
