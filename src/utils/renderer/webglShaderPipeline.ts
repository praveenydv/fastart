import { ColorGradingValues, ColorWheelValue, HSLAdjustments, HSLColorChannel } from "../../types/project";
import { isHslActive } from "../hslEngine";
import { buildCurveLut256, isToneCurveActive } from "../toneCurve";
import { resolveColorFilterString } from "./rendererEffects";

export interface GpuColorUniforms {
  brightness: number;
  contrast: number;
  saturate: number;
  sepia: number;
  grayscale: number;
  hueRad: number;
  isIdentity: boolean;
}

export interface GpuProcessOptions {
  mw: number;
  mh: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  outW: number;
  outH: number;
  filterId?: string;
  customLut?: any;
  hslAdjustments?: HSLAdjustments;
  filterIntensity?: number;
  grading?: ColorGradingValues | null;
  chroma?: {
    keyColor?: string;
    intensity?: number;
    shadow?: number;
    strokeColor?: string;
    strokeWidth?: number;
  } | null;
}

const HSL_CHANNEL_ORDER: HSLColorChannel[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "magenta",
];

function wheelToRgbOffset(w?: ColorWheelValue): [number, number, number, number] {
  if (!w) return [0, 0, 0, 0];
  const nx = Math.max(-1, Math.min(1, (w.x || 0) / 100));
  const ny = Math.max(-1, Math.min(1, (w.y || 0) / 100));
  const luma = Math.max(-1, Math.min(1, (w.luma || 0) / 100));
  const mag = Math.min(1, Math.hypot(nx, ny));
  if (mag < 0.002 && Math.abs(luma) < 0.002) return [0, 0, 0, 0];

  // Angle on standard color wheel: 0 deg = Red (+x), 120 deg = Green, 240 deg = Blue
  const angle = Math.atan2(-ny, nx); // screen-space y down -> +y up
  const r = Math.cos(angle) * mag * 0.25;
  const g = Math.cos(angle - (2 * Math.PI) / 3) * mag * 0.25;
  const b = Math.cos(angle + (2 * Math.PI) / 3) * mag * 0.25;
  return [r, g, b, luma * 0.28];
}

export function hasActiveColorGrading(g?: ColorGradingValues | null): boolean {
  if (!g || g.gradingBypass) return false;
  if (
    (g.brightness || 0) !== 0 ||
    (g.contrast || 0) !== 0 ||
    (g.saturation || 0) !== 0 ||
    (g.exposure || 0) !== 0 ||
    (g.temperature || 0) !== 0 ||
    (g.tint || 0) !== 0 ||
    (g.highlights || 0) !== 0 ||
    (g.shadows || 0) !== 0 ||
    (g.whites || 0) !== 0 ||
    (g.blacks || 0) !== 0 ||
    (g.vibrance || 0) !== 0 ||
    (g.fade || 0) !== 0 ||
    (g.vignette || 0) !== 0 ||
    (g.sharpness || 0) !== 0
  ) {
    return true;
  }
  if (g.colorWheels) {
    const zones = [g.colorWheels.shadows, g.colorWheels.midtones, g.colorWheels.highlights];
    for (const z of zones) {
      if (z && ((z.x || 0) !== 0 || (z.y || 0) !== 0 || (z.luma || 0) !== 0)) {
        return true;
      }
    }
  }
  if (g.hslAdjustments && isHslActive(g.hslAdjustments)) {
    return true;
  }
  if (g.toneCurves && isToneCurveActive(g.toneCurves)) {
    return true;
  }
  return false;
}

const COLOR_UNIFORM_CACHE = new Map<string, GpuColorUniforms>();

export function parseCssFilterUniforms(cssFilter: string): GpuColorUniforms {
  const key = cssFilter || "none";
  const cached = COLOR_UNIFORM_CACHE.get(key);
  if (cached) return cached;

  let brightness = 1.0;
  let contrast = 1.0;
  let saturate = 1.0;
  let sepia = 0.0;
  let grayscale = 0.0;
  let hueDeg = 0.0;

  if (key !== "none") {
    const regex = /([a-z-]+)\(([^)]+)\)/gi;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(key)) !== null) {
      const fn = match[1].toLowerCase();
      const rawVal = match[2].trim();
      const num = parseFloat(rawVal);
      if (!Number.isFinite(num)) continue;
      if (fn === "brightness") brightness *= num;
      else if (fn === "contrast") contrast *= num;
      else if (fn === "saturate") saturate *= num;
      else if (fn === "sepia") sepia = Math.min(1, sepia + Math.max(0, num));
      else if (fn === "grayscale") grayscale = Math.min(1, grayscale + Math.max(0, num));
      else if (fn === "hue-rotate") hueDeg += num;
    }
  }

  const hueRad = (hueDeg * Math.PI) / 180;
  const isIdentity =
    Math.abs(brightness - 1.0) < 0.002 &&
    Math.abs(contrast - 1.0) < 0.002 &&
    Math.abs(saturate - 1.0) < 0.002 &&
    sepia < 0.002 &&
    grayscale < 0.002 &&
    Math.abs(hueDeg % 360) < 0.1;

  const result: GpuColorUniforms = {
    brightness,
    contrast,
    saturate,
    sepia,
    grayscale,
    hueRad,
    isIdentity,
  };

  if (COLOR_UNIFORM_CACHE.size >= 256) {
    const oldest = COLOR_UNIFORM_CACHE.keys().next().value;
    if (oldest !== undefined) COLOR_UNIFORM_CACHE.delete(oldest);
  }
  COLOR_UNIFORM_CACHE.set(key, result);
  return result;
}

function parseHexColorRgb(hex?: string): [number, number, number] {
  const clean = (hex || "#00FF00").replace("#", "").trim();
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean.padEnd(6, "0");
  const num = parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(num)) return [0, 1, 0];
  return [
    ((num >> 16) & 0xff) / 255,
    ((num >> 8) & 0xff) / 255,
    (num & 0xff) / 255,
  ];
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
in vec2 a_unitPos;
uniform vec4 u_srcRect;
out vec2 v_texCoord;
out vec2 v_unitPos;
void main() {
  gl_Position = vec4(a_unitPos.x * 2.0 - 1.0, 1.0 - a_unitPos.y * 2.0, 0.0, 1.0);
  v_texCoord = vec2(u_srcRect.x + a_unitPos.x * u_srcRect.z, u_srcRect.y + a_unitPos.y * u_srcRect.w);
  v_unitPos = a_unitPos;
}`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision mediump float;
precision mediump sampler3D;
uniform sampler2D u_tex;
uniform sampler3D u_lutTex;
uniform float u_lutEnabled;
uniform float u_lutSize;
uniform float u_lutIntensity;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturate;
uniform float u_sepia;
uniform float u_grayscale;
uniform float u_hueCos;
uniform float u_hueSin;
uniform float u_chromaEnabled;
uniform vec3 u_keyColor;
uniform float u_chromaMin;
uniform float u_chromaMax;
uniform vec3 u_chromaStrokeColor;
uniform float u_chromaStrokeWidth;
uniform int u_fxMode;
uniform float u_fxIntensity;
uniform float u_fxTime;
uniform vec2 u_texelSize;

// Pro Color Grading uniforms
uniform float u_gradeEnabled;
uniform float u_sharpness;
uniform float u_exposure;
uniform float u_gradeBrightness;
uniform float u_gradeContrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_temperature;
uniform float u_tint;
uniform float u_vibrance;
uniform float u_gradeSaturation;
uniform float u_fade;
uniform float u_vignette;
uniform vec4 u_wheelShadow;
uniform vec4 u_wheelMid;
uniform vec4 u_wheelHigh;
uniform float u_hslActive;
uniform vec3 u_hsl[8];
uniform sampler2D u_curveTex;
uniform float u_curveEnabled;

in vec2 v_texCoord;
in vec2 v_unitPos;
out vec4 outColor;

vec3 rgbToYCbCr(vec3 c) {
  float y = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return vec3(y, cb, cr);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 rgb2hsl(vec3 c) {
  float maxC = max(max(c.r, c.g), c.b);
  float minC = min(min(c.r, c.g), c.b);
  float d = maxC - minC;
  float l = 0.5 * (maxC + minC);
  if (d < 0.0001) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / max(0.0001, 2.0 - maxC - minC) : d / max(0.0001, maxC + minC);
  float h = 0.0;
  if (maxC == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (maxC == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h * 60.0, s, l);
}

float hue2rgb(float p, float q, float t) {
  float tc = fract(t);
  if (tc < 1.0 / 6.0) return p + (q - p) * 6.0 * tc;
  if (tc < 0.5) return q;
  if (tc < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - tc) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  float h = mod(hsl.x, 360.0) / 360.0;
  float s = clamp(hsl.y, 0.0, 1.0);
  float l = clamp(hsl.z, 0.0, 1.0);
  if (s < 0.0001) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0 / 3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0 / 3.0)
  );
}

vec3 applySelectiveHsl(vec3 rgb) {
  vec3 hsl = rgb2hsl(clamp(rgb, 0.0, 1.0));
  if (hsl.y < 0.01) return rgb;
  float h = hsl.x;
  float centers[9];
  centers[0] = 0.0; centers[1] = 30.0; centers[2] = 60.0; centers[3] = 120.0;
  centers[4] = 180.0; centers[5] = 240.0; centers[6] = 275.0; centers[7] = 315.0; centers[8] = 360.0;

  int idx = 0;
  for (int k = 0; k < 8; k++) {
    if (h >= centers[k] && h <= centers[k + 1]) {
      idx = k;
      break;
    }
  }
  int nextIdx = idx == 7 ? 0 : idx + 1;
  float span = centers[idx + 1] - centers[idx];
  float f2 = span > 0.0 ? (h - centers[idx]) / span : 0.0;
  float f1 = 1.0 - f2;
  vec3 adj = u_hsl[idx] * f1 + u_hsl[nextIdx] * f2;
  if (abs(adj.x) < 0.01 && abs(adj.y) < 0.01 && abs(adj.z) < 0.01) return rgb;

  float newH = mod(h + adj.x + 360.0, 360.0);
  float newS = clamp(hsl.y * (1.0 + adj.y / 100.0), 0.0, 1.0);
  float lumFactor = 1.0 - abs(2.0 * hsl.z - 1.0);
  float newL = clamp(hsl.z + (adj.z / 100.0) * lumFactor, 0.0, 1.0);
  return hsl2rgb(vec3(newH, newS, newL));
}

float chromaKeyAlphaAt(vec2 uv) {
  vec4 tx = texture(u_tex, clamp(uv, 0.0, 1.0));
  vec3 c = tx.a > 0.001 ? (tx.rgb / tx.a) : tx.rgb;
  vec3 pixYcc = rgbToYCbCr(c);
  vec3 keyYcc = rgbToYCbCr(u_keyColor);
  float dist = distance(pixYcc.yz, keyYcc.yz) + 0.14 * abs(pixYcc.x - keyYcc.x);
  return tx.a * smoothstep(u_chromaMin, u_chromaMax, dist);
}

void main() {
  // Fullscreen FX post-process modes (1=vignette, 2=rgb_split, 3=glitch, 4=film_grain, 5=vhs, 6=blur, 7=zoom_pulse, 8=mirror, 9=shake, 10=blur_bg)
  if (u_fxMode > 0) {
    vec2 uv = v_texCoord;
    if (u_fxMode == 1) {
      vec4 base = texture(u_tex, uv);
      float d = distance(uv, vec2(0.5, 0.5));
      float vig = smoothstep(0.28, 0.78, d) * clamp(0.85 * u_fxIntensity, 0.0, 0.92);
      outColor = vec4(base.rgb * (1.0 - vig), base.a);
      return;
    } else if (u_fxMode == 2) {
      float off = (0.014 * u_fxIntensity);
      vec4 cR = texture(u_tex, clamp(uv + vec2(off, 0.0), 0.0, 1.0));
      vec4 cG = texture(u_tex, uv);
      vec4 cB = texture(u_tex, clamp(uv - vec2(off, 0.0), 0.0, 1.0));
      outColor = vec4(cR.r, cG.g, cB.b, cG.a);
      return;
    } else if (u_fxMode == 3) {
      float band = floor(uv.y * 28.0);
      float seed = floor(u_fxTime * 30.0);
      float trig = hash12(vec2(band, seed));
      float shift = trig > 0.42 ? (hash12(vec2(band + 19.0, seed)) - 0.5) * 0.075 * u_fxIntensity : 0.0;
      float chroma = sin(u_fxTime * 45.0) * 0.015 * u_fxIntensity;
      vec2 baseUv = clamp(uv + vec2(shift, 0.0), 0.0, 1.0);
      vec4 cR = texture(u_tex, clamp(baseUv + vec2(chroma, 0.0), 0.0, 1.0));
      vec4 cG = texture(u_tex, baseUv);
      vec4 cB = texture(u_tex, clamp(baseUv - vec2(chroma, 0.0), 0.0, 1.0));
      vec3 rgbFx = vec3(cR.r, cG.g, cB.b);
      if (trig > 0.88) {
        rgbFx = mix(rgbFx, vec3(0.0, 0.95, 1.0), 0.28 * u_fxIntensity);
      }
      outColor = vec4(rgbFx, cG.a);
      return;
    } else if (u_fxMode == 4) {
      vec4 base = texture(u_tex, uv);
      float grain = (hash12(uv * 512.0 + fract(u_fxTime * 29.0)) - 0.5) * (0.24 * u_fxIntensity);
      outColor = vec4(clamp(base.rgb + grain, 0.0, 1.0), base.a);
      return;
    } else if (u_fxMode == 5) {
      float trackY = fract(u_fxTime * 0.35);
      float nearTrack = smoothstep(0.03, 0.0, abs(uv.y - trackY));
      float jitter = nearTrack * sin(u_fxTime * 60.0) * 0.018;
      vec2 qUv = clamp(uv + vec2(jitter, 0.0), 0.0, 1.0);
      vec4 cR = texture(u_tex, clamp(qUv + vec2(0.004, 0.0), 0.0, 1.0));
      vec4 cG = texture(u_tex, qUv);
      vec4 cB = texture(u_tex, clamp(qUv - vec2(0.004, 0.0), 0.0, 1.0));
      vec3 col = vec3(cR.r, cG.g, cB.b);
      float scan = 0.88 + 0.12 * sin(uv.y * 420.0);
      col = col * scan + vec3(0.16 * nearTrack);
      outColor = vec4(clamp(col, 0.0, 1.0), cG.a);
      return;
    } else if (u_fxMode == 7) {
      float sc = max(0.25, 1.0 + sin(u_fxTime * 8.0) * 0.08 * u_fxIntensity);
      vec2 zUv = clamp((uv - 0.5) / sc + 0.5, 0.0, 1.0);
      outColor = texture(u_tex, zUv);
      return;
    } else if (u_fxMode == 8) {
      vec2 mUv = vec2(uv.x > 0.5 ? 1.0 - uv.x : uv.x, uv.y);
      outColor = texture(u_tex, mUv);
      return;
    } else if (u_fxMode == 9) {
      float seed = floor(u_fxTime * 30.0);
      vec2 pan = (vec2(hash12(vec2(seed, 1.0)), hash12(vec2(seed, 2.0))) - 0.5) * 0.04 * u_fxIntensity;
      float sc = 1.0 + 0.04 * u_fxIntensity;
      vec2 sUv = clamp((uv - 0.5) / sc + 0.5 + pan, 0.0, 1.0);
      outColor = texture(u_tex, sUv);
      return;
    } else {
      float rad = max(1.0, u_fxIntensity * 6.0);
      vec2 stepUv = u_texelSize * rad;
      vec4 acc = texture(u_tex, uv) * 0.22;
      acc += texture(u_tex, clamp(uv + vec2(stepUv.x, 0.0), 0.0, 1.0)) * 0.13;
      acc += texture(u_tex, clamp(uv - vec2(stepUv.x, 0.0), 0.0, 1.0)) * 0.13;
      acc += texture(u_tex, clamp(uv + vec2(0.0, stepUv.y), 0.0, 1.0)) * 0.13;
      acc += texture(u_tex, clamp(uv - vec2(0.0, stepUv.y), 0.0, 1.0)) * 0.13;
      acc += texture(u_tex, clamp(uv + stepUv, 0.0, 1.0)) * 0.065;
      acc += texture(u_tex, clamp(uv - stepUv, 0.0, 1.0)) * 0.065;
      acc += texture(u_tex, clamp(uv + vec2(stepUv.x, -stepUv.y), 0.0, 1.0)) * 0.065;
      acc += texture(u_tex, clamp(uv + vec2(-stepUv.x, stepUv.y), 0.0, 1.0)) * 0.065;
      if (u_fxMode == 10) {
        vec3 col = acc.rgb * 0.72;
        float bLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = clamp(mix(vec3(bLum), col, 1.2), 0.0, 1.0);
        outColor = vec4(col, acc.a);
      } else {
        outColor = acc;
      }
      return;
    }
  }

  vec4 texel = texture(u_tex, v_texCoord);
  float alpha = texel.a;
  vec3 rgb = alpha > 0.001 ? (texel.rgb / alpha) : texel.rgb;

  float strokeAlpha = 0.0;
  // 1. Optional GPU Chroma Key + Despill + Edge Stroke before grading
  if (u_chromaEnabled > 0.5) {
    vec3 pixYcc = rgbToYCbCr(rgb);
    vec3 keyYcc = rgbToYCbCr(u_keyColor);
    float chromaDist = distance(pixYcc.yz, keyYcc.yz);
    float lumaDiff = abs(pixYcc.x - keyYcc.x);
    float dist = chromaDist + 0.14 * lumaDiff;
    float keyAlpha = smoothstep(u_chromaMin, u_chromaMax, dist);
    alpha *= keyAlpha;

    // Gentle spill suppression along transition boundary
    if (keyAlpha > 0.01 && keyAlpha < 0.99) {
      float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      rgb = mix(vec3(lum), rgb, mix(0.25, 1.0, keyAlpha));
    }

    if (u_chromaStrokeWidth > 0.01 && alpha < 0.92) {
      vec2 rad = u_chromaStrokeWidth * u_texelSize;
      vec2 diag = rad * 0.7071;
      float nbMax = 0.0;
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord + vec2(rad.x, 0.0)));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord - vec2(rad.x, 0.0)));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord + vec2(0.0, rad.y)));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord - vec2(0.0, rad.y)));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord + diag));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord - diag));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord + vec2(diag.x, -diag.y)));
      nbMax = max(nbMax, chromaKeyAlphaAt(v_texCoord + vec2(-diag.x, diag.y)));
      strokeAlpha = smoothstep(0.25, 0.65, nbMax) * (1.0 - alpha);
    }
  }

  // 2. Pro Color Grading Pipeline
  if (u_gradeEnabled > 0.5) {
    if (u_sharpness > 0.001) {
      vec3 top = texture(u_tex, v_texCoord + vec2(0.0, -u_texelSize.y)).rgb;
      vec3 bot = texture(u_tex, v_texCoord + vec2(0.0, u_texelSize.y)).rgb;
      vec3 lft = texture(u_tex, v_texCoord + vec2(-u_texelSize.x, 0.0)).rgb;
      vec3 rgt = texture(u_tex, v_texCoord + vec2(u_texelSize.x, 0.0)).rgb;
      vec3 blurAvg = 0.25 * (top + bot + lft + rgt);
      rgb = clamp(rgb + (rgb - blurAvg) * (u_sharpness * 1.6), 0.0, 1.0);
    }

    if (abs(u_exposure) > 0.001) {
      rgb *= exp2(u_exposure * 1.35);
    }
    rgb += u_gradeBrightness * 0.35;

    if (abs(u_whites) > 0.001 || abs(u_blacks) > 0.001) {
      float bPt = u_blacks * 0.18;
      float wPt = 1.0 - u_whites * 0.18;
      rgb = (rgb + bPt) / max(0.25, wPt);
    }

    if (abs(u_highlights) > 0.001 || abs(u_shadows) > 0.001) {
      float lumT = dot(clamp(rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = pow(1.0 - lumT, 2.0);
      float highMask = pow(lumT, 2.0);
      rgb += shadowMask * u_shadows * 0.35 + highMask * u_highlights * 0.35;
    }

    rgb = (rgb - 0.5) * u_gradeContrast + 0.5;

    rgb.r += u_temperature * 0.18 + u_tint * 0.10;
    rgb.g -= u_tint * 0.14;
    rgb.b -= u_temperature * 0.18 - u_tint * 0.10;

    float wLum = dot(clamp(rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
    float wS = clamp(1.0 - smoothstep(0.0, 0.55, wLum), 0.0, 1.0);
    float wH = clamp(smoothstep(0.45, 1.0, wLum), 0.0, 1.0);
    float wM = clamp(1.0 - wS - wH, 0.0, 1.0);
    rgb += wS * (u_wheelShadow.rgb + u_wheelShadow.a)
         + wM * (u_wheelMid.rgb + u_wheelMid.a)
         + wH * (u_wheelHigh.rgb + u_wheelHigh.a);

    rgb = clamp(rgb, 0.0, 1.0);

    if (abs(u_vibrance) > 0.001) {
      float maxCh = max(rgb.r, max(rgb.g, rgb.b));
      float minCh = min(rgb.r, min(rgb.g, rgb.b));
      float satCur = maxCh - minCh;
      float vibAmt = u_vibrance * (1.0 - satCur);
      float vLum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      rgb = mix(vec3(vLum), rgb, 1.0 + vibAmt);
    }

    if (abs(u_gradeSaturation - 1.0) > 0.001) {
      float sLum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      rgb = mix(vec3(sLum), rgb, u_gradeSaturation);
    }

    if (u_hslActive > 0.5) {
      rgb = applySelectiveHsl(rgb);
    }

    if (u_curveEnabled > 0.5) {
      float scaleC = 255.0 / 256.0;
      float offC = 0.5 / 256.0;
      rgb.r = texture(u_curveTex, vec2(clamp(rgb.r, 0.0, 1.0) * scaleC + offC, 0.5)).r;
      rgb.g = texture(u_curveTex, vec2(clamp(rgb.g, 0.0, 1.0) * scaleC + offC, 0.5)).g;
      rgb.b = texture(u_curveTex, vec2(clamp(rgb.b, 0.0, 1.0) * scaleC + offC, 0.5)).b;
    }

    if (u_fade > 0.001) {
      rgb = rgb * (1.0 - 0.16 * u_fade) + vec3(0.11 * u_fade);
    }

    if (u_vignette > 0.001) {
      float dist = distance(v_unitPos, vec2(0.5, 0.5)) * 1.4142;
      float vig = smoothstep(0.45, 1.15, dist);
      rgb *= (1.0 - vig * u_vignette * 0.85);
    }
  } else if (u_hslActive > 0.5) {
    rgb = applySelectiveHsl(rgb);
  }

  // 3. W3C Color Filter Chain
  rgb *= u_brightness;
  rgb = (rgb - 0.5) * u_contrast + 0.5;

  float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(lum), rgb, u_saturate);

  if (abs(u_hueSin) > 0.001 || abs(u_hueCos - 1.0) > 0.001) {
    mat3 hueMat = mat3(
      0.213 + u_hueCos * 0.787 - u_hueSin * 0.213, 0.213 - u_hueCos * 0.213 + u_hueSin * 0.143, 0.213 - u_hueCos * 0.213 - u_hueSin * 0.787,
      0.715 - u_hueCos * 0.715 - u_hueSin * 0.715, 0.715 + u_hueCos * 0.285 + u_hueSin * 0.140, 0.715 - u_hueCos * 0.715 + u_hueSin * 0.715,
      0.072 - u_hueCos * 0.072 + u_hueSin * 0.928, 0.072 - u_hueCos * 0.072 - u_hueSin * 0.283, 0.072 + u_hueCos * 0.928 + u_hueSin * 0.072
    );
    rgb = hueMat * rgb;
  }

  if (u_grayscale > 0.001) {
    float gLum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = mix(rgb, vec3(gLum), u_grayscale);
  }

  if (u_sepia > 0.001) {
    vec3 sep = vec3(
      dot(rgb, vec3(0.393, 0.769, 0.189)),
      dot(rgb, vec3(0.349, 0.686, 0.168)),
      dot(rgb, vec3(0.272, 0.534, 0.131))
    );
    rgb = mix(rgb, sep, u_sepia);
  }

  // 3. True Trilinear 3D Cube LUT Grading
  if (u_lutEnabled > 0.5) {
    vec3 clamped = clamp(rgb, 0.0, 1.0);
    float scale = (u_lutSize - 1.0) / u_lutSize;
    float offset = 0.5 / u_lutSize;
    vec3 lutColor = texture(u_lutTex, clamped * scale + offset).rgb;
    rgb = mix(rgb, lutColor, clamp(u_lutIntensity, 0.0, 1.0));
  }

  rgb = clamp(rgb, 0.0, 1.0);
  if (strokeAlpha > 0.001) {
    float finalAlpha = max(alpha, min(1.0, alpha + strokeAlpha));
    vec3 compRgb = (rgb * alpha + u_chromaStrokeColor * strokeAlpha) / max(0.001, finalAlpha);
    outColor = vec4(clamp(compRgb, 0.0, 1.0) * finalAlpha, finalAlpha);
    return;
  }
  outColor = vec4(rgb * alpha, alpha);
}`;

class WebGL2ShaderPipeline {
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private curveTex: WebGLTexture | null = null;
  private uploadedLutKey: any = null;
  private uploadedCurveKey: string | null = null;
  private uploadedMedia: any = null;
  private uploadedMediaSrc: string = "";
  private uploadedMediaTime: number = -1;
  private uploadedMediaW: number = 0;
  private uploadedMediaH: number = 0;
  private lutRgbaCache = new WeakMap<object, { size: number; rgba: Uint8Array }>();
  private vao: WebGLVertexArrayObject | null = null;
  private disabled = false;

  private locations: Record<string, WebGLUniformLocation | null> = {};

  private ensureContext(): boolean {
    if (this.disabled || typeof document === "undefined") return false;
    if (this.gl && !this.gl.isContextLost() && this.program) return true;

    try {
      if (!this.canvas) {
        this.canvas = document.createElement("canvas");
        this.canvas.addEventListener("webglcontextlost", (e) => {
          e.preventDefault();
          this.gl = null;
          this.program = null;
          this.lutTex = null;
          this.uploadedLutKey = null;
          this.uploadedCurveKey = null;
          this.uploadedMedia = null;
          this.uploadedMediaSrc = "";
        });
      }
      const gl = this.canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance",
      });
      if (!gl) {
        this.disabled = true;
        return false;
      }

      const compile = (type: number, src: string): WebGLShader | null => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader);
          return null;
        }
        return shader;
      };

      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      if (!vs || !fs) {
        this.disabled = true;
        return false;
      }

      const program = gl.createProgram();
      if (!program) {
        this.disabled = true;
        return false;
      }
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        this.disabled = true;
        return false;
      }

      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      const posLoc = gl.getAttribLocation(program, "a_unitPos");
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const lutTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, lutTex);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

      const curveTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, curveTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildCurveLut256());
      gl.activeTexture(gl.TEXTURE0);

      const names = [
        "u_tex",
        "u_lutTex",
        "u_lutEnabled",
        "u_lutSize",
        "u_lutIntensity",
        "u_srcRect",
        "u_brightness",
        "u_contrast",
        "u_saturate",
        "u_sepia",
        "u_grayscale",
        "u_hueCos",
        "u_hueSin",
        "u_chromaEnabled",
        "u_keyColor",
        "u_chromaMin",
        "u_chromaMax",
        "u_chromaStrokeColor",
        "u_chromaStrokeWidth",
        "u_fxMode",
        "u_fxIntensity",
        "u_fxTime",
        "u_texelSize",
        "u_gradeEnabled",
        "u_sharpness",
        "u_exposure",
        "u_gradeBrightness",
        "u_gradeContrast",
        "u_highlights",
        "u_shadows",
        "u_whites",
        "u_blacks",
        "u_temperature",
        "u_tint",
        "u_vibrance",
        "u_gradeSaturation",
        "u_fade",
        "u_vignette",
        "u_wheelShadow",
        "u_wheelMid",
        "u_wheelHigh",
        "u_hslActive",
        "u_hsl[0]",
        "u_curveTex",
        "u_curveEnabled",
      ];
      const locs: Record<string, WebGLUniformLocation | null> = {};
      for (const n of names) locs[n] = gl.getUniformLocation(program, n);

      this.gl = gl;
      this.program = program;
      this.vao = vao;
      this.tex = tex;
      this.lutTex = lutTex;
      this.curveTex = curveTex;
      this.uploadedLutKey = null;
      this.uploadedCurveKey = null;
      this.locations = locs;
      gl.useProgram(program);
      gl.uniform1i(locs.u_tex, 0);
      gl.uniform1i(locs.u_lutTex, 1);
      gl.uniform1i(locs.u_curveTex, 2);
      return true;
    } catch {
      this.disabled = true;
      return false;
    }
  }

  public isAvailable(): boolean {
    return this.ensureContext();
  }

  private getLutRgba(customLut: any): { size: number; rgba: Uint8Array } | null {
    const rawData = customLut?.data;
    const size = Number(customLut?.size || 0);
    if (!rawData || size < 2 || rawData.length < size * size * size * 3) return null;
    if (typeof rawData === "object") {
      const cached = this.lutRgbaCache.get(rawData);
      if (cached && cached.size === size) return cached;
    }
    const entries = size * size * size;
    const rgba = new Uint8Array(entries * 4);
    for (let i = 0; i < entries; i++) {
      const si = i * 3;
      const di = i * 4;
      rgba[di] = Math.max(0, Math.min(255, Math.round(rawData[si] * 255)));
      rgba[di + 1] = Math.max(0, Math.min(255, Math.round(rawData[si + 1] * 255)));
      rgba[di + 2] = Math.max(0, Math.min(255, Math.round(rawData[si + 2] * 255)));
      rgba[di + 3] = 255;
    }
    const packed = { size, rgba };
    if (typeof rawData === "object") {
      this.lutRgbaCache.set(rawData, packed);
    }
    return packed;
  }

  public processFrame(
    media: TexImageSource,
    opts: GpuProcessOptions,
  ): HTMLCanvasElement | null {
    const packedLut = this.getLutRgba(opts.customLut);
    const hasCustom3DLut = Boolean(packedLut);
    const rawFilter = hasCustom3DLut
      ? "none"
      : resolveColorFilterString(
          opts.filterId,
          opts.customLut,
          opts.filterIntensity ?? 1.0,
        );
    const uniforms = parseCssFilterUniforms(rawFilter);
    const hasChroma = Boolean(opts.chroma);
    const mergedHsl = opts.grading?.hslAdjustments || opts.hslAdjustments;
    const hasHsl = Boolean(mergedHsl && isHslActive(mergedHsl) && !opts.grading?.gradingBypass);
    const hasGrading = hasActiveColorGrading(opts.grading);

    if (uniforms.isIdentity && !hasChroma && !hasCustom3DLut && !hasGrading && !hasHsl) return null;
    if (!this.ensureContext() || !this.gl || !this.canvas || !this.program || !this.tex || !this.vao) {
      return null;
    }

    const outW = Math.max(2, Math.min(3840, Math.round(opts.outW)));
    const outH = Math.max(2, Math.min(3840, Math.round(opts.outH)));
    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const gl = this.gl;
    try {
      gl.viewport(0, 0, outW, outH);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);

      const isPausedVideo =
        typeof HTMLVideoElement !== "undefined" &&
        media instanceof HTMLVideoElement &&
        media.paused &&
        !media.seeking &&
        media.readyState >= 2;
      const isStaticImg =
        typeof HTMLImageElement !== "undefined" &&
        media instanceof HTMLImageElement &&
        media.complete;
      const mediaTime = isPausedVideo ? (media as HTMLVideoElement).currentTime : -1;
      const mediaSrc =
        (isPausedVideo || isStaticImg)
          ? ((media as any).currentSrc || (media as any).src || "")
          : "";
      const canReuseUploadedTex =
        (isPausedVideo || isStaticImg) &&
        this.uploadedMedia === media &&
        this.uploadedMediaSrc === mediaSrc &&
        this.uploadedMediaTime === mediaTime &&
        this.uploadedMediaW === opts.mw &&
        this.uploadedMediaH === opts.mh;

      if (!canReuseUploadedTex) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media);
        if (isPausedVideo || isStaticImg) {
          this.uploadedMedia = media;
          this.uploadedMediaSrc = mediaSrc;
          this.uploadedMediaTime = mediaTime;
          this.uploadedMediaW = opts.mw;
          this.uploadedMediaH = opts.mh;
        } else {
          this.uploadedMedia = null;
          this.uploadedMediaSrc = "";
        }
      }

      const safeMw = Math.max(1, opts.mw);
      const safeMh = Math.max(1, opts.mh);
      gl.uniform1i(this.locations.u_tex, 0);
      gl.uniform1i(this.locations.u_fxMode, 0);
      gl.uniform4f(
        this.locations.u_srcRect,
        opts.sx / safeMw,
        opts.sy / safeMh,
        opts.sw / safeMw,
        opts.sh / safeMh,
      );

      gl.uniform1f(this.locations.u_brightness, uniforms.brightness);
      gl.uniform1f(this.locations.u_contrast, uniforms.contrast);
      gl.uniform1f(this.locations.u_saturate, uniforms.saturate);
      gl.uniform1f(this.locations.u_sepia, uniforms.sepia);
      gl.uniform1f(this.locations.u_grayscale, uniforms.grayscale);
      gl.uniform1f(this.locations.u_hueCos, Math.cos(uniforms.hueRad));
      gl.uniform1f(this.locations.u_hueSin, Math.sin(uniforms.hueRad));
      gl.uniform2f(this.locations.u_texelSize, 1.0 / safeMw, 1.0 / safeMh);

      if (hasGrading && opts.grading) {
        const g = opts.grading;
        gl.uniform1f(this.locations.u_gradeEnabled, 1.0);
        gl.uniform1f(this.locations.u_sharpness, Math.max(0, Math.min(1, (g.sharpness || 0) / 100)));
        gl.uniform1f(this.locations.u_exposure, (g.exposure || 0) / 100);
        gl.uniform1f(this.locations.u_gradeBrightness, (g.brightness || 0) / 100);
        gl.uniform1f(this.locations.u_gradeContrast, Math.max(0.1, 1.0 + (g.contrast || 0) / 100));
        gl.uniform1f(this.locations.u_highlights, (g.highlights || 0) / 100);
        gl.uniform1f(this.locations.u_shadows, (g.shadows || 0) / 100);
        gl.uniform1f(this.locations.u_whites, (g.whites || 0) / 100);
        gl.uniform1f(this.locations.u_blacks, (g.blacks || 0) / 100);
        gl.uniform1f(this.locations.u_temperature, (g.temperature || 0) / 100);
        gl.uniform1f(this.locations.u_tint, (g.tint || 0) / 100);
        gl.uniform1f(this.locations.u_vibrance, (g.vibrance || 0) / 100);
        gl.uniform1f(this.locations.u_gradeSaturation, Math.max(0, 1.0 + (g.saturation || 0) / 100));
        gl.uniform1f(this.locations.u_fade, Math.max(0, Math.min(1, (g.fade || 0) / 100)));
        gl.uniform1f(this.locations.u_vignette, Math.max(0, Math.min(1, (g.vignette || 0) / 100)));

        const ws = wheelToRgbOffset(g.colorWheels?.shadows);
        const wm = wheelToRgbOffset(g.colorWheels?.midtones);
        const wh = wheelToRgbOffset(g.colorWheels?.highlights);
        gl.uniform4f(this.locations.u_wheelShadow, ws[0], ws[1], ws[2], ws[3]);
        gl.uniform4f(this.locations.u_wheelMid, wm[0], wm[1], wm[2], wm[3]);
        gl.uniform4f(this.locations.u_wheelHigh, wh[0], wh[1], wh[2], wh[3]);

        if (g.toneCurves && isToneCurveActive(g.toneCurves) && this.curveTex) {
          const curveKey = JSON.stringify(g.toneCurves);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
          if (this.uploadedCurveKey !== curveKey) {
            const lutBytes = buildCurveLut256(g.toneCurves);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, lutBytes);
            this.uploadedCurveKey = curveKey;
          }
          gl.uniform1i(this.locations.u_curveTex, 2);
          gl.uniform1f(this.locations.u_curveEnabled, 1.0);
        } else {
          gl.uniform1i(this.locations.u_curveTex, 2);
          gl.uniform1f(this.locations.u_curveEnabled, 0.0);
        }
      } else {
        gl.uniform1f(this.locations.u_gradeEnabled, 0.0);
        gl.uniform1i(this.locations.u_curveTex, 2);
        gl.uniform1f(this.locations.u_curveEnabled, 0.0);
      }

      if (hasHsl && mergedHsl) {
        gl.uniform1f(this.locations.u_hslActive, 1.0);
        const hslVecs = new Float32Array(24);
        for (let i = 0; i < 8; i++) {
          const cfg = mergedHsl[HSL_CHANNEL_ORDER[i]];
          hslVecs[i * 3] = cfg?.hue ?? 0;
          hslVecs[i * 3 + 1] = cfg?.saturation ?? 0;
          hslVecs[i * 3 + 2] = cfg?.luminance ?? 0;
        }
        gl.uniform3fv(this.locations["u_hsl[0]"], hslVecs);
      } else {
        gl.uniform1f(this.locations.u_hslActive, 0.0);
      }

      if (packedLut && this.lutTex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
        if (this.uploadedLutKey !== opts.customLut?.data) {
          gl.texImage3D(
            gl.TEXTURE_3D,
            0,
            gl.RGBA8,
            packedLut.size,
            packedLut.size,
            packedLut.size,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            packedLut.rgba,
          );
          this.uploadedLutKey = opts.customLut?.data;
        }
        gl.uniform1i(this.locations.u_lutTex, 1);
        gl.uniform1f(this.locations.u_lutEnabled, 1.0);
        gl.uniform1f(this.locations.u_lutSize, packedLut.size);
        gl.uniform1f(this.locations.u_lutIntensity, opts.filterIntensity ?? 1.0);
      } else {
        gl.uniform1i(this.locations.u_lutTex, 1);
        gl.uniform1f(this.locations.u_lutEnabled, 0.0);
      }

      if (hasChroma && opts.chroma) {
        const [kr, kg, kb] = parseHexColorRgb(opts.chroma.keyColor);
        const threshNorm = Math.max(0.01, Math.min(1.0, (opts.chroma.intensity ?? 45) / 100));
        const featherNorm = Math.max(0.01, Math.min(1.0, (opts.chroma.shadow ?? 25) / 100));
        const cMin = 0.04 + threshNorm * 0.24;
        const cMax = cMin + 0.03 + featherNorm * 0.22;
        gl.uniform1f(this.locations.u_chromaEnabled, 1.0);
        gl.uniform3f(this.locations.u_keyColor, kr, kg, kb);
        gl.uniform1f(this.locations.u_chromaMin, cMin);
        gl.uniform1f(this.locations.u_chromaMax, cMax);
        const hasStroke = Boolean(
          opts.chroma.strokeColor &&
          opts.chroma.strokeColor !== "none" &&
          (opts.chroma.strokeWidth || 0) > 0,
        );
        if (hasStroke) {
          const [sr, sg, sb] = parseHexColorRgb(opts.chroma.strokeColor);
          gl.uniform3f(this.locations.u_chromaStrokeColor, sr, sg, sb);
          gl.uniform1f(this.locations.u_chromaStrokeWidth, Math.max(1, Math.min(24, Number(opts.chroma.strokeWidth || 3))));
        } else {
          gl.uniform1f(this.locations.u_chromaStrokeWidth, 0.0);
        }
      } else {
        gl.uniform1f(this.locations.u_chromaEnabled, 0.0);
        gl.uniform3f(this.locations.u_keyColor, 0, 1, 0);
        gl.uniform1f(this.locations.u_chromaMin, 0.1);
        gl.uniform1f(this.locations.u_chromaMax, 0.2);
        gl.uniform1f(this.locations.u_chromaStrokeWidth, 0.0);
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(null);
      return this.canvas;
    } catch {
      return null;
    }
  }

  public processEffectPass(
    sourceCanvas: TexImageSource,
    effType: string,
    intensity: number,
    timeSec: number,
    outW: number,
    outH: number,
  ): HTMLCanvasElement | null {
    const clean = (effType || "").toLowerCase();
    let fxMode = 0;
    if (clean === "vignette") fxMode = 1;
    else if (clean === "rgb_split") fxMode = 2;
    else if (clean === "glitch" || clean === "glitch_shake" || clean === "glitchshake") fxMode = 3;
    else if (clean === "film_grain") fxMode = 4;
    else if (clean === "vhs") fxMode = 5;
    else if (clean === "blur" || clean === "blur_cinematic" || clean === "gaussian_blur") fxMode = 6;
    else if (clean === "zoom_pulse") fxMode = 7;
    else if (clean === "mirror") fxMode = 8;
    else if (clean === "shake") fxMode = 9;
    else if (clean === "blur_bg") fxMode = 10;
    if (fxMode === 0) return null;

    if (!this.ensureContext() || !this.gl || !this.canvas || !this.program || !this.tex || !this.vao) {
      return null;
    }

    const w = Math.max(2, Math.min(3840, Math.round(outW)));
    const h = Math.max(2, Math.min(3840, Math.round(outH)));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const gl = this.gl;
    try {
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      this.uploadedMedia = null;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);

      gl.uniform1i(this.locations.u_tex, 0);
      gl.uniform1i(this.locations.u_lutTex, 1);
      gl.uniform1i(this.locations.u_curveTex, 2);
      gl.uniform4f(this.locations.u_srcRect, 0, 0, 1, 1);
      gl.uniform1i(this.locations.u_fxMode, fxMode);
      gl.uniform1f(this.locations.u_fxIntensity, intensity);
      gl.uniform1f(this.locations.u_fxTime, timeSec);
      gl.uniform2f(this.locations.u_texelSize, 1.0 / w, 1.0 / h);
      gl.uniform1f(this.locations.u_lutEnabled, 0.0);
      gl.uniform1f(this.locations.u_chromaEnabled, 0.0);
      gl.uniform1f(this.locations.u_gradeEnabled, 0.0);
      gl.uniform1f(this.locations.u_hslActive, 0.0);
      gl.uniform1f(this.locations.u_curveEnabled, 0.0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(null);
      return this.canvas;
    } catch {
      return null;
    }
  }
}

export const webglShaderPipeline = new WebGL2ShaderPipeline();
