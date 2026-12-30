import {
  buildDeformedMesh,
  hasGeometryWarp,
  type PortraitFaceAnalysis,
  type PortraitPoseAnalysis,
} from './portraitGeometry'
import { buildPortraitMasks, type PortraitMaskSet } from './portraitMasks'
import { parseHexColor, type BlushStyle, type PortraitParams } from './portraitParams'

const PASS1_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

const PASS1_FRAGMENT = `#version 300 es
precision highp float;

uniform sampler2D u_source;
uniform sampler2D u_maskA;
uniform sampler2D u_maskB;
uniform sampler2D u_maskC;
uniform vec2 u_texelSize;
uniform float u_hasFace;

// 皮肤
uniform float u_skinSmooth;
uniform float u_skinTexture;
uniform float u_skinGlow;
uniform float u_skinRosy;
uniform float u_skinWhiten;

// 局部精修
uniform float u_eyeBrighten;
uniform float u_darkCircleRemove;
uniform float u_browDarken;
uniform float u_noseHighlight;
uniform float u_teethWhiten;

// 妆容
uniform vec3 u_lipColor;
uniform float u_lipStrength;
uniform float u_lipGloss;
uniform vec3 u_blushColor;
uniform float u_blushStrength;
uniform vec3 u_eyeShadowColor;
uniform float u_eyeShadowStrength;
uniform float u_eyelinerStrength;
uniform float u_contourShadow;
uniform float u_contourHighlight;

in vec2 v_uv;
out vec4 outColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

// 平滑 YCbCr 肤色置信度，用于在刘海/黑发/眉毛/深色衣领边缘自动保护发丝细节
float skinConfidence(vec3 rgb) {
  float y = luma(rgb);
  float cb = -0.168736 * rgb.r - 0.331264 * rgb.g + 0.5 * rgb.b + 0.5;
  float cr = 0.5 * rgb.r - 0.418688 * rgb.g - 0.081312 * rgb.b + 0.5;
  float cbScore = smoothstep(0.28, 0.36, cb) * (1.0 - smoothstep(0.49, 0.55, cb));
  float crScore = smoothstep(0.51, 0.55, cr) * (1.0 - smoothstep(0.68, 0.74, cr));
  float lumaScore = smoothstep(0.20, 0.40, y);
  return clamp(cbScore * crScore * lumaScore, 0.0, 1.0);
}

vec3 blendSoftLight(vec3 base, vec3 blend) {
  vec3 low = 2.0 * base * blend + base * base * (1.0 - 2.0 * blend);
  vec3 high = sqrt(max(base, vec3(0.0001))) * (2.0 * blend - 1.0) + 2.0 * base * (1.0 - blend);
  return mix(low, high, step(0.5, blend));
}

// 边缘保留多环双边滤波：去除色斑/痘印/暗斑，同时保护发丝、睫毛与五官轮廓
vec3 bilateralSmooth(vec2 uv, vec3 center, float radiusPx) {
  vec3 sum = center * 1.4;
  float wSum = 1.4;
  float sigmaC2 = 0.018;
  vec2 step1 = u_texelSize * radiusPx;
  vec2 step2 = step1 * 2.15;

  const vec2 dirs[8] = vec2[8](
    vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
    vec2(0.7071, 0.7071), vec2(-0.7071, 0.7071), vec2(0.7071, -0.7071), vec2(-0.7071, -0.7071)
  );

  for (int i = 0; i < 8; i++) {
    vec3 s1 = texture(u_source, uv + dirs[i] * step1).rgb;
    vec3 d1 = s1 - center;
    float w1 = exp(-dot(d1, d1) / sigmaC2) * 0.85;
    sum += s1 * w1;
    wSum += w1;

    vec3 s2 = texture(u_source, uv + dirs[i] * step2).rgb;
    vec3 d2 = s2 - center;
    float w2 = exp(-dot(d2, d2) / (sigmaC2 * 1.25)) * 0.48;
    sum += s2 * w2;
    wSum += w2;
  }
  return sum / wSum;
}

vec3 microBlur(vec2 uv, vec3 center) {
  vec2 t = u_texelSize * 1.35;
  vec3 s = center * 4.0;
  s += texture(u_source, uv + vec2(t.x, 0.0)).rgb;
  s += texture(u_source, uv - vec2(t.x, 0.0)).rgb;
  s += texture(u_source, uv + vec2(0.0, t.y)).rgb;
  s += texture(u_source, uv - vec2(0.0, t.y)).rgb;
  return s / 8.0;
}

void main() {
  vec4 srcSample = texture(u_source, v_uv);
  vec3 orig = srcSample.rgb;
  vec3 col = orig;

  vec4 maskA = texture(u_maskA, v_uv);
  vec4 maskB = texture(u_maskB, v_uv);
  vec4 maskC = texture(u_maskC, v_uv);

  float skinConf = skinConfidence(orig);
  // 检测出人脸时，人脸皮肤遮罩乘以肤色置信度（彻底屏蔽深色眉毛与空气刘海，避免边缘晕圈）
  float skinMask = u_hasFace > 0.5
    ? maskA.r * skinConf
    : skinConf * 0.85;

  // 1. 质感磨皮 + 皮肤纹理（频率分离思路）
  if ((u_skinSmooth > 0.001 || u_skinTexture > 0.001) && skinMask > 0.005) {
    float minDim = 1.0 / max(u_texelSize.x, u_texelSize.y);
    float radius = clamp(minDim / 360.0, 1.1, 4.2) * (0.65 + u_skinSmooth * 0.85);
    vec3 lowFreq = bilateralSmooth(v_uv, orig, radius);
    vec3 highFreq = orig - lowFreq;

    if (u_skinSmooth > 0.001) {
      // 保留部分细腻高频防止塑料假面感
      vec3 smoothSkin = lowFreq + highFreq * (1.0 - 0.82 * u_skinSmooth);
      col = mix(col, smoothSkin, skinMask * u_skinSmooth * 0.92);
    }

    if (u_skinTexture > 0.001) {
      vec3 micro = orig - microBlur(v_uv, orig);
      // 细腻高频肌理回补并限制过冲防止噪点爆炸
      vec3 crisp = clamp(micro, vec3(-0.08), vec3(0.08));
      col += crisp * (skinMask * u_skinTexture * 1.65);
    }
  }

  // 2. 皮肤透亮（中调提亮 + 柔光通透 + 轻度去灰暗）
  if (u_skinGlow > 0.001 && skinMask > 0.005) {
    float g = u_skinGlow * skinMask;
    vec3 lifted = 1.0 - (1.0 - col) * (1.0 - col * 0.34);
    vec3 midBoost = mix(col, lifted, g * 0.58);
    // 温和提升纯净度与柔和冷暖平衡
    midBoost += vec3(0.025, 0.028, 0.036) * g * (1.0 - luma(col) * 0.55);
    col = mix(col, midBoost, g);
  }

  // 3. 皮肤红润（自然气色）
  if (u_skinRosy > 0.001 && skinMask > 0.005) {
    float rAmt = u_skinRosy * skinMask;
    vec3 rosyTarget = vec3(
      min(1.0, col.r + 0.085 * rAmt * (1.0 - col.r * 0.45)),
      max(0.0, col.g - 0.012 * rAmt),
      max(0.0, col.b - 0.022 * rAmt)
    );
    col = mix(col, rosyTarget, 0.88);
  }

  // 4. 皮肤美白（高光保护型柔和提亮去黄）
  if (u_skinWhiten > 0.001 && skinMask > 0.005) {
    float wAmt = u_skinWhiten * skinMask;
    float lum = luma(col);
    float highlightGuard = 1.0 - smoothstep(0.74, 0.98, lum);
    vec3 bright = pow(max(col, vec3(0.0001)), vec3(1.0 - 0.28 * wAmt));
    // 轻微降黄增清透
    bright.b = min(1.0, bright.b + 0.032 * wAmt * highlightGuard);
    bright.r = min(1.0, bright.r + 0.014 * wAmt * highlightGuard);
    bright.g = min(1.0, bright.g + 0.018 * wAmt * highlightGuard);
    col = mix(col, bright, 0.82 * highlightGuard + 0.18);
  }

  // 5. 去黑眼圈（下眼睑泪沟局部去暗沉青紫）
  if (u_darkCircleRemove > 0.001 && maskA.b > 0.005) {
    float dAmt = u_darkCircleRemove * maskA.b * mix(0.35, 1.0, skinConf);
    vec3 smoothUnder = bilateralSmooth(v_uv, col, 2.4);
    vec3 warmed = smoothUnder + vec3(0.085, 0.068, 0.048) * (1.0 - luma(smoothUnder) * 0.45);
    col = mix(col, min(vec3(1.0), warmed), dAmt * 0.72);
  }

  // 6. 亮眼（眼球与眼神光清晰提亮）
  if (u_eyeBrighten > 0.001 && maskA.g > 0.005) {
    float eAmt = u_eyeBrighten * maskA.g;
    vec3 blurEye = microBlur(v_uv, col);
    vec3 detail = col - blurEye;
    float y = luma(col);
    vec3 boosted = col + detail * (1.8 * eAmt);
    // 柔和提亮眼白与虹膜中间调
    boosted += vec3(0.04, 0.045, 0.055) * eAmt * smoothstep(0.18, 0.85, y);
    col = mix(col, boosted, 0.9);
  }

  // 7. 浓眉（柔和加深眉色与毛流清晰度）
  if (u_browDarken > 0.001 && maskA.a > 0.005) {
    float bAmt = u_browDarken * maskA.a;
    vec3 darkened = col * mix(vec3(1.0), vec3(0.56, 0.52, 0.50), bAmt * 0.75);
    vec3 detail = col - microBlur(v_uv, col);
    col = mix(col, darkened + detail * 0.8 * bAmt, bAmt * 0.85);
  }

  // 8. 美牙（内唇亮区低饱和度去黄提白）
  if (u_teethWhiten > 0.001 && maskB.g > 0.005) {
    float maxC = max(col.r, max(col.g, col.b));
    float minC = min(col.r, min(col.g, col.b));
    float sat = maxC > 0.001 ? (maxC - minC) / maxC : 0.0;
    float y = luma(col);
    float toothGate = smoothstep(0.38, 0.62, y) * (1.0 - smoothstep(0.35, 0.62, sat));
    float tAmt = u_teethWhiten * maskB.g * toothGate;
    vec3 white = mix(col, vec3(min(1.0, y + 0.14)), 0.72);
    white.b = min(1.0, white.b + 0.04);
    col = mix(col, white, tAmt * 0.85);
  }

  // 9. 眼影与眼线
  if (u_eyeShadowStrength > 0.001 && maskB.a > 0.005) {
    float sAmt = u_eyeShadowStrength * maskB.a * 0.68;
    vec3 mult = col * mix(vec3(1.0), u_eyeShadowColor, 0.85);
    vec3 soft = blendSoftLight(col, u_eyeShadowColor);
    col = mix(col, mix(mult, soft, 0.4), sAmt);
  }
  if (u_eyelinerStrength > 0.001 && maskC.r > 0.005) {
    float lAmt = u_eyelinerStrength * maskC.r * 0.82;
    vec3 liner = col * vec3(0.24, 0.20, 0.19);
    col = mix(col, liner, lAmt);
  }

  // 10. 腮红
  if (u_blushStrength > 0.001 && maskB.b > 0.005) {
    float bAmt = u_blushStrength * maskB.b * mix(0.3, 1.0, skinConf) * 0.68;
    vec3 blushed = mix(col * mix(vec3(1.0), u_blushColor, 0.68), blendSoftLight(col, u_blushColor), 0.52);
    col = mix(col, blushed, bAmt);
  }

  // 11. 侧影修容 & 鼻梁/立体高光
  if (u_contourShadow > 0.001 && maskC.b > 0.005) {
    float cAmt = u_contourShadow * maskC.b * mix(0.25, 1.0, skinConf) * 0.46;
    vec3 shaded = col * vec3(0.76, 0.71, 0.67);
    col = mix(col, shaded, cAmt);
  }
  float hiStrength = max(u_noseHighlight * 0.85, u_contourHighlight * 0.75);
  if (hiStrength > 0.001 && maskC.g > 0.005) {
    float hAmt = hiStrength * maskC.g * mix(0.25, 1.0, skinConf);
    vec3 glow = 1.0 - (1.0 - col) * (1.0 - vec3(0.26, 0.24, 0.22));
    col = mix(col, glow, hAmt * 0.62);
  }

  // 12. 口红染色与水光高光
  if ((u_lipStrength > 0.001 || u_lipGloss > 0.001) && maskB.r > 0.005) {
    if (u_lipStrength > 0.001) {
      float lipAmt = u_lipStrength * maskB.r * 0.88;
      // 正片叠底保留真实唇纹，叠加柔和色相染色保证红润自然
      vec3 tinted = mix(col * mix(vec3(1.0), u_lipColor * 1.16, 0.86), blendSoftLight(col, u_lipColor), 0.44);
      col = mix(col, tinted, lipAmt);
    }
    if (u_lipGloss > 0.001) {
      float shine = u_lipGloss * maskB.r * maskC.a * smoothstep(0.2, 0.85, luma(col));
      col = mix(col, min(vec3(1.0), col + vec3(0.32, 0.29, 0.30)), shine * 0.72);
    }
  }

  outColor = vec4(clamp(col, 0.0, 1.0), srcSample.a);
}
`

const PASS2_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

const PASS2_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_tex, v_uv);
}
`

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建着色器')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || '未知着色器编译错误'
    gl.deleteShader(shader)
    throw new Error(info)
  }
  return shader
}

function linkProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource)
  const program = gl.createProgram()
  if (!program) throw new Error('无法创建着色器程序')
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || '着色器链接失败'
    gl.deleteProgram(program)
    throw new Error(info)
  }
  return program
}

function createTexture(gl: WebGL2RenderingContext, flipY = false): WebGLTexture {
  const tex = gl.createTexture()
  if (!tex) throw new Error('无法创建纹理')
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  if (flipY) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
  return tex
}

const MESH_COLS = 88
const MESH_ROWS = 88

export class PortraitWebGLRenderer {
  private canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private pass1: WebGLProgram
  private pass2: WebGLProgram
  private quadVao: WebGLVertexArrayObject
  private meshVao: WebGLVertexArrayObject
  private meshPosBuf: WebGLBuffer
  private meshUvBuf: WebGLBuffer
  private meshIdxBuf: WebGLBuffer
  private meshIndexCount = 0

  private sourceTex: WebGLTexture
  private maskATex: WebGLTexture
  private maskBTex: WebGLTexture
  private maskCTex: WebGLTexture
  private fbo: WebGLFramebuffer
  private fboTex: WebGLTexture

  private width = 1
  private height = 1
  private sourceImage: HTMLImageElement | null = null
  private activeFace: PortraitFaceAnalysis | null = null
  private activePose: PortraitPoseAnalysis | null = null
  private activeBlushStyle: BlushStyle | null = null
  private activeFaceKey = ''
  private hasFace = false
  private disposed = false

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    })
    if (!gl) throw new Error('WebGL2 不可用')
    this.gl = gl
    this.pass1 = linkProgram(gl, PASS1_VERTEX, PASS1_FRAGMENT)
    this.pass2 = linkProgram(gl, PASS2_VERTEX, PASS2_FRAGMENT)

    // 全屏四边形（Pass 1）
    this.quadVao = gl.createVertexArray()!
    gl.bindVertexArray(this.quadVao)
    const quadBuf = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf)
    // NDC xy + UV（UV y=0 在上，y=1 在下，与图像像素一致）
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1, 0, 1,
        1, -1, 1, 1,
        -1, 1, 0, 0,
        1, 1, 1, 0,
      ]),
      gl.STATIC_DRAW,
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)

    // 变形三角网格（Pass 2）
    this.meshVao = gl.createVertexArray()!
    gl.bindVertexArray(this.meshVao)
    this.meshPosBuf = gl.createBuffer()!
    this.meshUvBuf = gl.createBuffer()!
    this.meshIdxBuf = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshPosBuf)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshUvBuf)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIdxBuf)
    gl.bindVertexArray(null)

    this.sourceTex = createTexture(gl)
    this.maskATex = createTexture(gl)
    this.maskBTex = createTexture(gl)
    this.maskCTex = createTexture(gl)

    this.fbo = gl.createFramebuffer()!
    this.fboTex = createTexture(gl)
    this.uploadEmptyMasks()
  }

  private uploadEmptyMasks() {
    const gl = this.gl
    const zero = new Uint8Array([0, 0, 0, 0])
    for (const tex of [this.maskATex, this.maskBTex, this.maskCTex]) {
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, zero)
    }
  }

  setSource(image: HTMLImageElement, maxEdge = 2048) {
    if (this.disposed) return
    const gl = this.gl
    const natW = image.naturalWidth || image.width
    const natH = image.naturalHeight || image.height
    const gpuLimit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    const limit = Math.min(maxEdge, gpuLimit || 4096)
    const scale = Math.min(1, limit / Math.max(1, natW, natH))
    this.width = Math.max(1, Math.round(natW * scale))
    this.height = Math.max(1, Math.round(natH * scale))
    this.canvas.width = this.width
    this.canvas.height = this.height
    this.sourceImage = image

    // 将源图按目标分辨率上传，消除下采样锯齿
    const uploadCanvas = document.createElement('canvas')
    uploadCanvas.width = this.width
    uploadCanvas.height = this.height
    const ctx = uploadCanvas.getContext('2d')!
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, this.width, this.height)

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadCanvas)

    gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    this.activeFaceKey = ''
  }

  private ensureMasks(face: PortraitFaceAnalysis | null, blushStyle: BlushStyle) {
    const faceKey = face ? `${this.width}x${this.height}:${face.index}:${face.center.x.toFixed(1)},${face.center.y.toFixed(1)}` : `none:${this.width}x${this.height}`
    if (this.activeFaceKey === faceKey && this.activeBlushStyle === blushStyle) return
    this.activeFaceKey = faceKey
    this.activeBlushStyle = blushStyle
    this.hasFace = Boolean(face)

    const gl = this.gl
    const masks: PortraitMaskSet = buildPortraitMasks(this.width, this.height, face, blushStyle)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.bindTexture(gl.TEXTURE_2D, this.maskATex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, masks.maskA)
    gl.bindTexture(gl.TEXTURE_2D, this.maskBTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, masks.maskB)
    gl.bindTexture(gl.TEXTURE_2D, this.maskCTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, masks.maskC)
  }

  private scaleFaceToSurface(face: PortraitFaceAnalysis | null): PortraitFaceAnalysis | null {
    if (!face || !this.sourceImage) return null
    const natW = this.sourceImage.naturalWidth || this.width
    const natH = this.sourceImage.naturalHeight || this.height
    const sx = this.width / Math.max(1, natW)
    const sy = this.height / Math.max(1, natH)
    const s = (sx + sy) * 0.5
    return {
      ...face,
      center: { x: face.center.x * sx, y: face.center.y * sy },
      width: face.width * sx,
      height: face.height * sy,
      scale: face.scale * s,
      leftEyeCenter: { x: face.leftEyeCenter.x * sx, y: face.leftEyeCenter.y * sy },
      rightEyeCenter: { x: face.rightEyeCenter.x * sx, y: face.rightEyeCenter.y * sy },
      eyeDistance: face.eyeDistance * s,
      noseTip: { x: face.noseTip.x * sx, y: face.noseTip.y * sy },
      mouthCenter: { x: face.mouthCenter.x * sx, y: face.mouthCenter.y * sy },
      chinPoint: { x: face.chinPoint.x * sx, y: face.chinPoint.y * sy },
      foreheadTop: { x: face.foreheadTop.x * sx, y: face.foreheadTop.y * sy },
    }
  }

  private scalePoseToSurface(pose: PortraitPoseAnalysis | null): PortraitPoseAnalysis | null {
    if (!pose || !this.sourceImage) return null
    const natW = this.sourceImage.naturalWidth || this.width
    const natH = this.sourceImage.naturalHeight || this.height
    const sx = this.width / Math.max(1, natW)
    const sy = this.height / Math.max(1, natH)
    const scalePt = (p?: { x: number; y: number }) => p ? { x: p.x * sx, y: p.y * sy } : undefined
    return {
      ...pose,
      shoulderCenter: { x: pose.shoulderCenter.x * sx, y: pose.shoulderCenter.y * sy },
      hipCenter: { x: pose.hipCenter.x * sx, y: pose.hipCenter.y * sy },
      leftShoulder: { x: pose.leftShoulder.x * sx, y: pose.leftShoulder.y * sy },
      rightShoulder: { x: pose.rightShoulder.x * sx, y: pose.rightShoulder.y * sy },
      leftElbow: scalePt(pose.leftElbow),
      rightElbow: scalePt(pose.rightElbow),
      leftHip: scalePt(pose.leftHip),
      rightHip: scalePt(pose.rightHip),
      leftKnee: scalePt(pose.leftKnee),
      rightKnee: scalePt(pose.rightKnee),
      leftAnkle: scalePt(pose.leftAnkle),
      rightAnkle: scalePt(pose.rightAnkle),
      shoulderWidth: pose.shoulderWidth * sx,
      torsoHeight: pose.torsoHeight * sy,
    }
  }

  render(
    face: PortraitFaceAnalysis | null,
    pose: PortraitPoseAnalysis | null,
    params: PortraitParams,
    showOriginal = false,
  ) {
    if (this.disposed || !this.sourceImage) return
    const gl = this.gl
    this.activeFace = this.scaleFaceToSurface(face)
    this.activePose = this.scalePoseToSurface(pose)

    // 按住对比原图时直接输出原始纹理，零延迟
    if (showOriginal) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, this.width, this.height)
      gl.useProgram(this.pass2)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTex)
      gl.uniform1i(gl.getUniformLocation(this.pass2, 'u_tex'), 0)
      gl.bindVertexArray(this.quadVao)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindVertexArray(null)
      return
    }

    this.ensureMasks(this.activeFace, params.blushStyle)
    const warpActive = hasGeometryWarp(params)

    // Pass 1：边缘保留磨皮、纹理、五官提亮与妆容（有液化时渲染至 FBO，无液化时直出屏幕省一次 Pass）
    gl.bindFramebuffer(gl.FRAMEBUFFER, warpActive ? this.fbo : null)
    gl.viewport(0, 0, this.width, this.height)
    gl.useProgram(this.pass1)

    const set1f = (name: string, value: number) => gl.uniform1f(gl.getUniformLocation(this.pass1, name), value)
    const set3f = (name: string, rgb: [number, number, number]) =>
      gl.uniform3f(gl.getUniformLocation(this.pass1, name), rgb[0], rgb[1], rgb[2])

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex)
    gl.uniform1i(gl.getUniformLocation(this.pass1, 'u_source'), 0)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.maskATex)
    gl.uniform1i(gl.getUniformLocation(this.pass1, 'u_maskA'), 1)

    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.maskBTex)
    gl.uniform1i(gl.getUniformLocation(this.pass1, 'u_maskB'), 2)

    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.maskCTex)
    gl.uniform1i(gl.getUniformLocation(this.pass1, 'u_maskC'), 3)

    gl.uniform2f(gl.getUniformLocation(this.pass1, 'u_texelSize'), 1 / this.width, 1 / this.height)
    set1f('u_hasFace', this.hasFace ? 1 : 0)

    set1f('u_skinSmooth', params.skinSmooth / 100)
    set1f('u_skinTexture', params.skinTexture / 100)
    set1f('u_skinGlow', params.skinGlow / 100)
    set1f('u_skinRosy', params.skinRosy / 100)
    set1f('u_skinWhiten', params.skinWhiten / 100)

    set1f('u_eyeBrighten', params.eyeBrighten / 100)
    set1f('u_darkCircleRemove', params.darkCircleRemove / 100)
    set1f('u_browDarken', params.browDarken / 100)
    set1f('u_noseHighlight', params.noseHighlight / 100)
    set1f('u_teethWhiten', params.teethWhiten / 100)

    set3f('u_lipColor', parseHexColor(params.lipColor))
    set1f('u_lipStrength', params.lipStrength / 100)
    set1f('u_lipGloss', params.lipGloss / 100)

    set3f('u_blushColor', parseHexColor(params.blushColor))
    set1f('u_blushStrength', params.blushStrength / 100)

    set3f('u_eyeShadowColor', parseHexColor(params.eyeShadowColor))
    set1f('u_eyeShadowStrength', params.eyeShadowStrength / 100)
    set1f('u_eyelinerStrength', params.eyelinerStrength / 100)

    set1f('u_contourShadow', params.contourShadow / 100)
    set1f('u_contourHighlight', params.contourHighlight / 100)

    gl.bindVertexArray(this.quadVao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    if (!warpActive) {
      gl.bindVertexArray(null)
      return
    }

    // Pass 2：高密度三角网格液化，将 FBO 美颜结果变形绘制到输出画布
    // 注意：FBO 纹理内部 Y=0 在底、Y=1 在顶，因此 Pass 2 采样 UV 的 y 需转为 1 - v
    const mesh = buildDeformedMesh(
      MESH_COLS,
      MESH_ROWS,
      this.width,
      this.height,
      this.activeFace,
      this.activePose,
      params,
    )
    const flippedUvs = new Float32Array(mesh.uvs.length)
    for (let i = 0; i < mesh.uvs.length; i += 2) {
      flippedUvs[i] = mesh.uvs[i]
      flippedUvs[i + 1] = 1 - mesh.uvs[i + 1]
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.width, this.height)
    gl.useProgram(this.pass2)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
    gl.uniform1i(gl.getUniformLocation(this.pass2, 'u_tex'), 0)

    gl.bindVertexArray(this.meshVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshPosBuf)
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshUvBuf)
    gl.bufferData(gl.ARRAY_BUFFER, flippedUvs, gl.DYNAMIC_DRAW)
    if (this.meshIndexCount !== mesh.indices.length) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIdxBuf)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)
      this.meshIndexCount = mesh.indices.length
    }
    gl.drawElements(gl.TRIANGLES, this.meshIndexCount, gl.UNSIGNED_INT, 0)
    gl.bindVertexArray(null)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const gl = this.gl
    gl.deleteTexture(this.sourceTex)
    gl.deleteTexture(this.maskATex)
    gl.deleteTexture(this.maskBTex)
    gl.deleteTexture(this.maskCTex)
    gl.deleteTexture(this.fboTex)
    gl.deleteFramebuffer(this.fbo)
    gl.deleteBuffer(this.meshPosBuf)
    gl.deleteBuffer(this.meshUvBuf)
    gl.deleteBuffer(this.meshIdxBuf)
    gl.deleteVertexArray(this.quadVao)
    gl.deleteVertexArray(this.meshVao)
    gl.deleteProgram(this.pass1)
    gl.deleteProgram(this.pass2)
  }
}

/**
 * 以原图全分辨率（受设备最大纹理上限保护）离屏渲染导出精修 PNG Data URL。
 */
export function renderFullResolutionPortrait(
  image: HTMLImageElement,
  face: PortraitFaceAnalysis | null,
  pose: PortraitPoseAnalysis | null,
  params: PortraitParams,
): string {
  const natW = image.naturalWidth || image.width
  const natH = image.naturalHeight || image.height
  const exportCanvas = document.createElement('canvas')
  const renderer = new PortraitWebGLRenderer(exportCanvas)
  try {
    // 允许最高 6144px 全分辨率导出，避免超大 12K 图导致 GPU 内存溢出
    renderer.setSource(image, Math.min(6144, Math.max(natW, natH)))
    renderer.render(face, pose, params, false)
    return exportCanvas.toDataURL('image/png')
  } finally {
    renderer.dispose()
  }
}
