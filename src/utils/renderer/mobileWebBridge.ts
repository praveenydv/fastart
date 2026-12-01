// FastArt Mobile Web-Canvas Compositing & Export Bridge
// Generates a self-contained, hardware-accelerated HTML5 Canvas & MediaRecorder engine
// that runs inside @expo/dom-webview on Android & iOS devices.
// Delivers 100% compliant, standard MP4 / WebM / GIF / PNG exports with:
// - Hardware-accelerated Skia Canvas 2D rendering
// - Real video and photo clip playback with multi-track transitions & keyframes
// - 16 Color Filter Presets via native GPU CSS shaders + 8-channel HSL color correction
// - 23 Visual Effects (Vignette, Cinema Bars, Glitch, Shake, Zoom Pulse, Flash, etc.)
// - Full Typography (custom fonts, stroke outlines, shadows, background badges, animations)
// - TikTok/Instagram Auto-Captions with word-level karaoke neon highlighting
// - Emojis & Sticker overlays with motion tracking and transforms
// - Web Audio API synchronized stereo soundtrack mixing (video audio + music + sfx tracks)
// - Chunked Base64 binary streaming to keep React Native bridge memory near zero
// - Standard Android/iOS Gallery & ExoPlayer playback compatibility

import { FastArtProject } from "../../types/project";
import { ExportOptions } from "./unifiedExporter";
import { getExportResolutionDimensions } from "../../components/Panels/Export/exportTypes";

export function generateCanvasBridgeHtml(
  project: FastArtProject,
  options: ExportOptions = {}
): string {
  const {
    fps = 30,
    duration = 5.0,
    format = "mp4",
    resolution = "1080p",
    currentTime = 0,
  } = options;

  // Resolve target dimensions based on aspect ratio and resolution
  const [width, height] = getExportResolutionDimensions(resolution, project.aspectRatio);

  // Pre-serialize project safely for HTML injection
  const projectJson = JSON.stringify(project).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
  <title>FastArt Canvas Exporter</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      background: #000000;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #exportCanvas {
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: #000000;
      display: block;
    }
  </style>
</head>
<body>
  <canvas id="exportCanvas" width="${width}" height="${height}"></canvas>

  <script>
    (function() {
      const PROJECT = ${projectJson};
      const EXPORT_OPTIONS = {
        fps: ${fps},
        duration: ${duration},
        format: "${format}",
        resolution: "${resolution}",
        currentTime: ${currentTime},
        width: ${width},
        height: ${height}
      };

      const width = ${width};
      const height = ${height};

      const canvas = document.getElementById("exportCanvas");
      // Unlock 100% native GPU hardware acceleration (Metal on iOS, Skia/Vulkan on Android).
      // Disabling alpha doubles memory bandwidth; desynchronized bypasses compositor latency.
      let ctx = null;
      try {
        ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
      } catch (e) {
        ctx = canvas.getContext("2d");
      }
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
      }

      function sendToNative(msg) {
        try {
          const str = JSON.stringify(msg);
          if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
            window.ReactNativeWebView.postMessage(str);
          } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ReactNativeWebView) {
            window.webkit.messageHandlers.ReactNativeWebView.postMessage(str);
          }
        } catch (e) {
          console.error("sendToNative error:", e);
        }
      }

      // -----------------------------------------------------------------------
      // 1. Color Filters & 8-Channel HSL Color Correction
      // -----------------------------------------------------------------------
      var FILTER_MAP = {
        teal_orange: "contrast(1.25) saturate(1.35) hue-rotate(15deg)",
        vintage: "sepia(0.35) contrast(0.95) brightness(1.08)",
        cyberpunk: "hue-rotate(290deg) contrast(1.4) saturate(1.85)",
        noir: "grayscale(1) contrast(1.45) brightness(0.92)",
        warm_sunset: "sepia(0.22) saturate(1.45) brightness(1.08)",
        cold_moody: "hue-rotate(185deg) saturate(0.85) contrast(1.2)",
        emerald: "hue-rotate(95deg) saturate(1.25) contrast(1.12)",
        vhs_retro: "contrast(1.3) saturate(1.6) brightness(1.05)",
        pastel_dream: "brightness(1.15) saturate(1.2) contrast(0.9)",
        cinematic_warm: "sepia(0.3) saturate(1.35) contrast(1.15)",
        matrix_code: "hue-rotate(80deg) saturate(1.8) contrast(1.3)",
        sepia_antique: "sepia(0.85) contrast(1.1) brightness(0.95)",
        high_contrast: "contrast(1.5) saturate(1.3) brightness(1.02)",
        polaroid_fade: "contrast(0.9) saturate(0.8) brightness(1.12) sepia(0.15)",
        solar_pop: "saturate(2.0) contrast(1.2)",
        cinematic: "contrast(1.22) saturate(1.15) brightness(0.95)",
        film: "contrast(1.15) saturate(0.9) brightness(1.02)",
        vivid: "saturate(1.55) contrast(1.15)",
        bw: "grayscale(1) contrast(1.4) brightness(0.9)",
        blackwhite: "grayscale(1) contrast(1.4) brightness(0.9)",
        sepia: "sepia(0.85) contrast(1.08)",
        warm: "sepia(0.2) saturate(1.25) brightness(1.02)",
        cool: "hue-rotate(18deg) saturate(1.12)",
        sunset: "sepia(0.3) saturate(1.4) hue-rotate(-12deg)",
        moody: "contrast(1.25) brightness(0.88) saturate(0.82)",
        pastel: "brightness(1.12) contrast(0.92) saturate(1.18)",
        drama: "contrast(1.45) saturate(1.25) brightness(0.92)",
        retro: "sepia(0.4) contrast(1.2) saturate(1.25)",
        crisp: "contrast(1.22) brightness(1.02) saturate(1.12)",
        grayscale: "grayscale(1)"
      };

      function scaleFilter(raw, intensity) {
        if (!raw || raw === "none" || intensity === 0) return "none";
        if (intensity === undefined || intensity === null || intensity >= 0.99) return raw;
        return raw.replace(/([a-z-]+)\(([^)]+)\)/gi, function(match, fn, val) {
          var num = parseFloat(val);
          if (isNaN(num)) return match;
          var lower = fn.toLowerCase();
          if (lower === "contrast" || lower === "saturate" || lower === "brightness") {
            var scaled = 1.0 + (num - 1.0) * intensity;
            return fn + "(" + scaled.toFixed(3) + ")";
          } else if (lower === "sepia" || lower === "grayscale") {
            return fn + "(" + (num * intensity).toFixed(3) + ")";
          } else if (lower === "hue-rotate") {
            return fn + "(" + (num * intensity).toFixed(1) + "deg)";
          }
          return match;
        });
      }

      function getCssFilter(filterName, customLut, intensity) {
        if (customLut && customLut.cssFilter) {
          return scaleFilter(customLut.cssFilter, intensity !== undefined ? intensity : 1.0);
        }
        if (!filterName || filterName === "none" || filterName === "normal") return "none";
        var f = filterName.toLowerCase();
        var raw = FILTER_MAP[f] || FILTER_MAP[filterName] || "none";
        return scaleFilter(raw, intensity !== undefined ? intensity : 1.0);
      }

      var BLEND_MAP = {
        normal: "source-over",
        screen: "screen",
        multiply: "multiply",
        overlay: "overlay",
        lighten: "lighten",
        darken: "darken",
        "color-dodge": "color-dodge",
        colorDodge: "color-dodge",
        color_dodge: "color-dodge",
        colordodge: "color-dodge",
        "color-burn": "color-burn",
        colorBurn: "color-burn",
        color_burn: "color-burn",
        colorburn: "color-burn",
        "hard-light": "hard-light",
        hardLight: "hard-light",
        hard_light: "hard-light",
        hardlight: "hard-light",
        "soft-light": "soft-light",
        softLight: "soft-light",
        soft_light: "soft-light",
        softlight: "soft-light",
        difference: "difference",
        exclusion: "exclusion",
        hue: "hue",
        saturation: "saturation",
        color: "color",
        luminosity: "luminosity"
      };

      var chromaOffCanvas = null;
      var cutoutSourceCanvas = null;
      var autoCutoutMaskCanvas = null;
      var autoCutoutMaskCtx = null;
      var autoCutoutImgData = null;
      var blurBgCanvas = null;
      var blurBgCtx = null;
      var rleScratchBuffer = new Uint8Array(65536);

      function ensureAutoCutoutMaskCanvas() {
        if (!autoCutoutMaskCanvas) {
          autoCutoutMaskCanvas = document.createElement("canvas");
          autoCutoutMaskCanvas.width = 512;
          autoCutoutMaskCanvas.height = 512;
          autoCutoutMaskCtx = autoCutoutMaskCanvas.getContext("2d");
          autoCutoutImgData = autoCutoutMaskCtx ? autoCutoutMaskCtx.createImageData(512, 512) : null;
        }
        return autoCutoutMaskCanvas;
      }

      function unpackRleMaskToCanvas(base64Rle) {
        ensureAutoCutoutMaskCanvas();
        if (!base64Rle || !autoCutoutMaskCtx || !autoCutoutImgData) return null;
        try {
          var bin = atob(base64Rle);
          var binLen = bin.length;
          if (rleScratchBuffer.length < binLen) {
            rleScratchBuffer = new Uint8Array(Math.max(binLen, 65536));
          }
          for (var j = 0; j < binLen; j++) rleScratchBuffer[j] = bin.charCodeAt(j);

          var data = autoCutoutImgData.data;
          var maxLen = 512 * 512;
          var outIdx = 0;
          var i = 0;
          while (i + 1 < binLen && outIdx < maxLen) {
            var count = rleScratchBuffer[i];
            var val = rleScratchBuffer[i + 1];
            var end = Math.min(maxLen, outIdx + count);
            for (var p = outIdx; p < end; p++) {
              var px = p * 4;
              data[px] = 255;
              data[px + 1] = 255;
              data[px + 2] = 255;
              data[px + 3] = val;
            }
            outIdx = end;
            i += 2;
          }
          autoCutoutMaskCtx.putImageData(autoCutoutImgData, 0, 0);
          return autoCutoutMaskCanvas;
        } catch (e) {
          return null;
        }
      }

      var gpuChromaCanvas = null;
      var gpuChromaGl = null;
      var gpuChromaProg = null;
      var gpuChromaTex = null;
      var gpuChromaVao = null;
      var gpuChromaLocs = null;
      var gpuChromaDisabled = false;

      function parseMobileFilterUniforms(cssFilter) {
        var b = 1.0, c = 1.0, s = 1.0, sep = 0.0, gs = 0.0, hue = 0.0;
        if (cssFilter && cssFilter !== "none") {
          var re = /([a-z-]+)\(([^)]+)\)/gi, m;
          while ((m = re.exec(cssFilter)) !== null) {
            var fn = m[1].toLowerCase(), num = parseFloat(m[2]);
            if (!isFinite(num)) continue;
            if (fn === "brightness") b *= num;
            else if (fn === "contrast") c *= num;
            else if (fn === "saturate") s *= num;
            else if (fn === "sepia") sep = Math.min(1, sep + Math.max(0, num));
            else if (fn === "grayscale") gs = Math.min(1, gs + Math.max(0, num));
            else if (fn === "hue-rotate") hue += num;
          }
        }
        return { b: b, c: c, s: s, sep: sep, gs: gs, hueRad: (hue * Math.PI) / 180,
          isId: Math.abs(b - 1) < 0.002 && Math.abs(c - 1) < 0.002 && Math.abs(s - 1) < 0.002 && sep < 0.002 && gs < 0.002 && Math.abs(hue % 360) < 0.1 };
      }

      function ensureMobileWebGL2() {
        if (gpuChromaDisabled) return false;
        if (gpuChromaGl && !gpuChromaGl.isContextLost() && gpuChromaProg) return true;
        try {
          if (!gpuChromaCanvas) {
            gpuChromaCanvas = document.createElement("canvas");
            gpuChromaCanvas.addEventListener("webglcontextlost", function(e) {
              e.preventDefault();
              gpuChromaGl = null;
              gpuChromaProg = null;
            });
          }
          var gl = gpuChromaCanvas.getContext("webgl2", {
            alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false
          });
          if (!gl) { gpuChromaDisabled = true; return false; }
          var compile = function(t, s) {
            var sh = gl.createShader(t);
            gl.shaderSource(sh, s);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
            return sh;
          };
          var vs = compile(gl.VERTEX_SHADER,
            "#version 300 es\nin vec2 p;uniform vec4 u_sr;out vec2 uv;void main(){gl_Position=vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);uv=vec2(u_sr.x+p.x*u_sr.z,u_sr.y+p.y*u_sr.w);}"
          );
          var fs = compile(gl.FRAGMENT_SHADER,
            "#version 300 es\nprecision mediump float;uniform sampler2D u_tex;uniform vec3 u_key;uniform float u_cmin;uniform float u_cmax;uniform float u_ce;uniform float u_b;uniform float u_c;uniform float u_s;uniform float u_sep;uniform float u_gs;uniform float u_hc;uniform float u_hs;in vec2 uv;out vec4 o;" +
            "vec3 ycc(vec3 c){return vec3(0.299*c.r+0.587*c.g+0.114*c.b,-0.168736*c.r-0.331264*c.g+0.5*c.b,0.5*c.r-0.418688*c.g-0.081312*c.b);}" +
            "void main(){vec4 tx=texture(u_tex,uv);float a=tx.a;vec3 rgb=a>0.001?tx.rgb/a:tx.rgb;" +
            "if(u_ce>0.5){vec3 p=ycc(rgb);vec3 k=ycc(u_key);float d=distance(p.yz,k.yz)+0.14*abs(p.x-k.x);" +
            "float ka=smoothstep(u_cmin,u_cmax,d);a*=ka;if(ka>0.01&&ka<0.99){float l=dot(rgb,vec3(0.2126,0.7152,0.0722));rgb=mix(vec3(l),rgb,mix(0.25,1.0,ka));}}" +
            "rgb*=u_b;rgb=(rgb-0.5)*u_c+0.5;float lm=dot(rgb,vec3(0.2126,0.7152,0.0722));rgb=mix(vec3(lm),rgb,u_s);" +
            "if(abs(u_hs)>0.001||abs(u_hc-1.0)>0.001){mat3 hm=mat3(0.213+u_hc*0.787-u_hs*0.213,0.213-u_hc*0.213+u_hs*0.143,0.213-u_hc*0.213-u_hs*0.787,0.715-u_hc*0.715-u_hs*0.715,0.715+u_hc*0.285+u_hs*0.140,0.715-u_hc*0.715+u_hs*0.715,0.072-u_hc*0.072+u_hs*0.928,0.072-u_hc*0.072-u_hs*0.283,0.072+u_hc*0.928+u_hs*0.072);rgb=hm*rgb;}" +
            "if(u_gs>0.001){float gl=dot(rgb,vec3(0.2126,0.7152,0.0722));rgb=mix(rgb,vec3(gl),u_gs);}" +
            "if(u_sep>0.001){vec3 sp=vec3(dot(rgb,vec3(0.393,0.769,0.189)),dot(rgb,vec3(0.349,0.686,0.168)),dot(rgb,vec3(0.272,0.534,0.131)));rgb=mix(rgb,sp,u_sep);}" +
            "o=vec4(clamp(rgb,0.0,1.0)*a,a);}"
          );
          if (!vs || !fs) { gpuChromaDisabled = true; return false; }
          var prog = gl.createProgram();
          gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
          gl.deleteShader(vs); gl.deleteShader(fs);
          if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gpuChromaDisabled = true; return false; }
          var vao = gl.createVertexArray();
          var vbo = gl.createBuffer();
          gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
          var loc = gl.getAttribLocation(prog, "p");
          gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
          gl.bindVertexArray(null);
          var tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gpuChromaGl = gl; gpuChromaProg = prog; gpuChromaVao = vao; gpuChromaTex = tex;
          gpuChromaLocs = {
            u_tex: gl.getUniformLocation(prog, "u_tex"),
            u_sr: gl.getUniformLocation(prog, "u_sr"),
            u_key: gl.getUniformLocation(prog, "u_key"),
            u_cmin: gl.getUniformLocation(prog, "u_cmin"),
            u_cmax: gl.getUniformLocation(prog, "u_cmax"),
            u_ce: gl.getUniformLocation(prog, "u_ce"),
            u_b: gl.getUniformLocation(prog, "u_b"),
            u_c: gl.getUniformLocation(prog, "u_c"),
            u_s: gl.getUniformLocation(prog, "u_s"),
            u_sep: gl.getUniformLocation(prog, "u_sep"),
            u_gs: gl.getUniformLocation(prog, "u_gs"),
            u_hc: gl.getUniformLocation(prog, "u_hc"),
            u_hs: gl.getUniformLocation(prog, "u_hs")
          };
          return true;
        } catch (err) {
          return false;
        }
      }

      function applyColorFilterGpuWebGL2(sourceEl, sx, sy, sw, sh, mw, mh, outW, outH, cssFilterStr) {
        var u = parseMobileFilterUniforms(cssFilterStr);
        if (u.isId || !ensureMobileWebGL2()) return null;
        try {
          var w = Math.max(2, Math.min(1920, Math.round(outW)));
          var h = Math.max(2, Math.min(1920, Math.round(outH)));
          if (gpuChromaCanvas.width !== w || gpuChromaCanvas.height !== h) {
            gpuChromaCanvas.width = w; gpuChromaCanvas.height = h;
          }
          var g2 = gpuChromaGl;
          g2.viewport(0, 0, w, h);
          g2.clearColor(0, 0, 0, 0);
          g2.clear(g2.COLOR_BUFFER_BIT);
          g2.useProgram(gpuChromaProg);
          g2.bindVertexArray(gpuChromaVao);
          g2.activeTexture(g2.TEXTURE0);
          g2.bindTexture(g2.TEXTURE_2D, gpuChromaTex);
          g2.texImage2D(g2.TEXTURE_2D, 0, g2.RGBA, g2.RGBA, g2.UNSIGNED_BYTE, sourceEl);
          g2.uniform1i(gpuChromaLocs.u_tex, 0);
          g2.uniform4f(gpuChromaLocs.u_sr, sx / Math.max(1, mw), sy / Math.max(1, mh), sw / Math.max(1, mw), sh / Math.max(1, mh));
          g2.uniform1f(gpuChromaLocs.u_ce, 0.0);
          g2.uniform1f(gpuChromaLocs.u_b, u.b);
          g2.uniform1f(gpuChromaLocs.u_c, u.c);
          g2.uniform1f(gpuChromaLocs.u_s, u.s);
          g2.uniform1f(gpuChromaLocs.u_sep, u.sep);
          g2.uniform1f(gpuChromaLocs.u_gs, u.gs);
          g2.uniform1f(gpuChromaLocs.u_hc, Math.cos(u.hueRad));
          g2.uniform1f(gpuChromaLocs.u_hs, Math.sin(u.hueRad));
          g2.drawArrays(g2.TRIANGLE_STRIP, 0, 4);
          g2.bindVertexArray(null);
          return gpuChromaCanvas;
        } catch (err) {
          return null;
        }
      }

      function applyChromaGpuWebGL2(sourceCanvas, w, h, kr, kg, kb, th, fth) {
        if (!ensureMobileWebGL2()) return null;
        try {
          if (gpuChromaCanvas.width !== w || gpuChromaCanvas.height !== h) {
            gpuChromaCanvas.width = w; gpuChromaCanvas.height = h;
          }
          var g2 = gpuChromaGl;
          g2.viewport(0, 0, w, h);
          g2.clearColor(0, 0, 0, 0);
          g2.clear(g2.COLOR_BUFFER_BIT);
          g2.useProgram(gpuChromaProg);
          g2.bindVertexArray(gpuChromaVao);
          g2.activeTexture(g2.TEXTURE0);
          g2.bindTexture(g2.TEXTURE_2D, gpuChromaTex);
          g2.texImage2D(g2.TEXTURE_2D, 0, g2.RGBA, g2.RGBA, g2.UNSIGNED_BYTE, sourceCanvas);
          var cMin = 0.04 + th * 0.24;
          var cMax = cMin + 0.03 + fth * 0.22;
          g2.uniform1i(gpuChromaLocs.u_tex, 0);
          g2.uniform4f(gpuChromaLocs.u_sr, 0, 0, 1, 1);
          g2.uniform1f(gpuChromaLocs.u_ce, 1.0);
          g2.uniform3f(gpuChromaLocs.u_key, kr / 255, kg / 255, kb / 255);
          g2.uniform1f(gpuChromaLocs.u_cmin, cMin);
          g2.uniform1f(gpuChromaLocs.u_cmax, cMax);
          g2.uniform1f(gpuChromaLocs.u_b, 1.0);
          g2.uniform1f(gpuChromaLocs.u_c, 1.0);
          g2.uniform1f(gpuChromaLocs.u_s, 1.0);
          g2.uniform1f(gpuChromaLocs.u_sep, 0.0);
          g2.uniform1f(gpuChromaLocs.u_gs, 0.0);
          g2.uniform1f(gpuChromaLocs.u_hc, 1.0);
          g2.uniform1f(gpuChromaLocs.u_hs, 0.0);
          g2.drawArrays(g2.TRIANGLE_STRIP, 0, 4);
          g2.bindVertexArray(null);
          return gpuChromaCanvas;
        } catch (err) {
          return null;
        }
      }

      function applyChromaCutout(sourceCanvas, w, h, keyHex, intensity, shadow, despill) {
        var hex = (keyHex || "#00FF00").replace("#", "");
        var kr = parseInt(hex.slice(0, 2), 16) || 0;
        var kg = parseInt(hex.slice(2, 4), 16) || 0;
        var kb = parseInt(hex.slice(4, 6), 16) || 0;
        var th = Math.max(0.01, (intensity !== undefined ? intensity : 45) / 100);
        var fth = Math.max(0.005, (shadow !== undefined ? shadow : 25) / 100);

        var gpuResult = applyChromaGpuWebGL2(sourceCanvas, w, h, kr, kg, kb, th, fth);
        if (gpuResult) return gpuResult;

        if (!chromaOffCanvas) chromaOffCanvas = document.createElement("canvas");
        if (chromaOffCanvas.width !== w || chromaOffCanvas.height !== h) {
          chromaOffCanvas.width = w;
          chromaOffCanvas.height = h;
        }
        var cCtx = chromaOffCanvas.getContext("2d", { willReadFrequently: true });
        cCtx.clearRect(0, 0, w, h);
        cCtx.drawImage(sourceCanvas, 0, 0, w, h);

        var imgData = cCtx.getImageData(0, 0, w, h);
        var data = imgData.data;
        var thSq = th * th;
        var fthEnd = th + fth;
        var fthEndSq = fthEnd * fthEnd;
        var invFth = 1 / fth;

        for (var i = 0; i < data.length; i += 4) {
          var r = data[i], g = data[i + 1], b = data[i + 2];
          // Rec. 709 normalized perceptual color difference
          var dr = (r - kr) * 0.2126;
          var dg = (g - kg) * 0.7152;
          var db = (b - kb) * 0.0722;
          var distSq = (dr * dr + dg * dg + db * db) / 65025;

          if (distSq <= thSq) {
            data[i + 3] = 0;
          } else if (distSq < fthEndSq) {
            var dist = Math.sqrt(distSq);
            var t = (dist - th) * invFth;
            data[i + 3] = Math.round(data[i + 3] * Math.max(0, Math.min(1, t * t * (3 - 2 * t))));
          }

          if (despill && data[i + 3] > 0) {
            if (kg > kr && kg > kb) {
              var maxRB = r > b ? r : b;
              if (g > maxRB) data[i + 1] = Math.round(g * 0.35 + maxRB * 0.65);
            } else if (kb > kr && kb > kg) {
              var maxRG = r > g ? r : g;
              if (b > maxRG) data[i + 2] = Math.round(b * 0.35 + maxRG * 0.65);
            } else if (kr > kg && kr > kb) {
              var maxGB = g > b ? g : b;
              if (r > maxGB) data[i] = Math.round(r * 0.35 + maxGB * 0.65);
            }
          }
        }
        cCtx.putImageData(imgData, 0, 0);
        return chromaOffCanvas;
      }

      function evaluateSpeedCurveJs(curveInput, progress) {
        if (!curveInput) return 1.0;
        var curve = Array.isArray(curveInput) ? curveInput : (curveInput.points || null);
        if (!curve || curve.length === 0) return 1.0;
        var clampedP = Math.max(0, Math.min(1, progress));
        var pts = typeof curve[0] === "object" && "t" in curve[0]
          ? curve
          : curve.map(function(s, i) { return { t: i / Math.max(1, curve.length - 1), s: Number(s) || 1.0 }; });
        if (clampedP <= pts[0].t) return pts[0].s;
        if (clampedP >= pts[pts.length - 1].t) return pts[pts.length - 1].s;
        for (var i = 0; i < pts.length - 1; i++) {
          var p1 = pts[i];
          var p2 = pts[i + 1];
          if (clampedP >= p1.t && clampedP <= p2.t) {
            var segT = (clampedP - p1.t) / Math.max(0.00001, p2.t - p1.t);
            var smoothT = segT * segT * (3 - 2 * segT);
            return p1.s + (p2.s - p1.s) * smoothT;
          }
        }
        return 1.0;
      }

      function interpolateMaskKeyframes(clip, curTime) {
        var baseMask = clip.mask || (clip.transform && clip.transform.mask);
        var rawKfs = clip.maskKeyframes || (clip.mask && clip.mask.keyframes);
        if (!rawKfs || !Array.isArray(rawKfs) || rawKfs.length === 0) return baseMask;
        var kfs = rawKfs.slice().sort(function(a, b) { return a.time - b.time; });
        var localTime = Math.max(0, curTime - (clip.startTime || 0));
        if (localTime <= kfs[0].time) return kfs[0].mask || baseMask;
        if (localTime >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].mask || baseMask;
        for (var i = 0; i < kfs.length - 1; i++) {
          var k1 = kfs[i];
          var k2 = kfs[i + 1];
          if (localTime >= k1.time && localTime <= k2.time) {
            var span = Math.max(0.0001, k2.time - k1.time);
            var t = (localTime - k1.time) / span;
            var m1 = k1.mask || baseMask || {};
            var m2 = k2.mask || baseMask || {};
            var lerp = function(v1, v2, def) {
              var a = v1 !== undefined ? v1 : def;
              var b = v2 !== undefined ? v2 : def;
              return a + (b - a) * t;
            };
            return {
              shape: m1.shape || m2.shape || "circle",
              inverted: m1.inverted !== undefined ? m1.inverted : m2.inverted,
              x: lerp(m1.x, m2.x, 0),
              y: lerp(m1.y, m2.y, 0),
              size: lerp(m1.size, m2.size, 50),
              width: lerp(m1.width, m2.width, 50),
              height: lerp(m1.height, m2.height, 50),
              rotation: lerp(m1.rotation, m2.rotation, 0),
              feather: lerp(m1.feather, m2.feather, 0),
              roundness: lerp(m1.roundness, m2.roundness, 16)
            };
          }
        }
        return baseMask;
      }

      function evaluateClipAnimation(clip, curTime) {
        var anim = clip.animation;
        if (!anim) return { alpha: 1, scale: 1, x: 0, y: 0, rot: 0 };
        var inPreset = typeof anim === "string" ? anim : (anim.inPreset || anim.preset || "none");
        var outPreset = typeof anim === "object" ? (anim.outPreset || "none") : "none";
        var comboPreset = typeof anim === "object" ? (anim.comboPreset || "none") : "none";
        var inDur = (typeof anim === "object" && anim.inDuration) || 0.5;
        var outDur = (typeof anim === "object" && anim.outDuration) || 0.5;

        var local = Math.max(0, curTime - (clip.startTime || 0));
        var remaining = Math.max(0, (clip.duration || 0) - local);
        var alpha = 1.0, scale = 1.0, ox = 0, oy = 0, rot = 0;

        // IN Animation
        if (inPreset && inPreset !== "none" && local < inDur) {
          var p = Math.max(0, Math.min(1, local / inDur));
          var ease = p * p;
          if (inPreset === "fade_in" || inPreset === "fade") alpha *= p;
          else if (inPreset === "zoom_in" || inPreset === "zoom") { scale *= (0.3 + 0.7 * ease); alpha *= p; }
          else if (inPreset === "slide_left") ox += (1 - ease) * 120;
          else if (inPreset === "slide_right") ox -= (1 - ease) * 120;
          else if (inPreset === "slide_up") oy += (1 - ease) * 120;
          else if (inPreset === "slide_down") oy -= (1 - ease) * 120;
          else if (inPreset === "spin_in") { rot += (1 - ease) * 360; scale *= (0.3 + 0.7 * ease); alpha *= p; }
        }

        // OUT Animation
        if (outPreset && outPreset !== "none" && remaining < outDur) {
          var p = Math.max(0, Math.min(1, remaining / outDur));
          var ease = p * p;
          if (outPreset === "fade_out") alpha *= p;
          else if (outPreset === "zoom_out") { scale *= (0.3 + 0.7 * ease); alpha *= p; }
          else if (outPreset === "slide_left") ox -= (1 - ease) * 120;
          else if (outPreset === "slide_right") ox += (1 - ease) * 120;
          else if (outPreset === "spin_out") { rot -= (1 - ease) * 360; scale *= (0.3 + 0.7 * ease); alpha *= p; }
        }

        // COMBO Animation
        if (comboPreset && comboPreset !== "none") {
          if (comboPreset === "pulse" || comboPreset === "zoom_pulse") scale *= (1.0 + 0.05 * Math.sin(local * 5));
          else if (comboPreset === "wobble") rot += Math.sin(local * 7) * 4;
          else if (comboPreset === "heartbeat") {
            var beat = (local * 2) % 1;
            scale *= (1.0 + (beat < 0.2 ? Math.sin(beat * Math.PI * 5) * 0.08 : 0));
          } else if (comboPreset === "swing") rot += Math.sin(local * 4) * 6;
          else if (comboPreset === "float") oy += Math.sin(local * 3) * 12;
          else if (comboPreset === "wave") { ox += Math.sin(local * 4) * 10; oy += Math.cos(local * 4) * 8; }
        }

        return { alpha: alpha, scale: scale, x: ox, y: oy, rot: rot };
      }

      function getHslFilter(hsl) {
        if (!hsl || typeof hsl !== "object") return "";
        var totalWeight = 0, weightedHue = 0, weightedSat = 0, weightedLum = 0;
        var dominantSat = 0, dominantLum = 0, dominantHue = 0;
        var maxSat = 0, maxLum = 0, maxHue = 0;
        var weights = { red: 0.16, orange: 0.12, yellow: 0.18, green: 0.22, cyan: 0.12, blue: 0.10, purple: 0.05, magenta: 0.05 };

        for (var k in hsl) {
          var cfg = hsl[k];
          if (!cfg) continue;
          var h = cfg.hue || 0, s = cfg.saturation || 0, l = cfg.luminance || 0;
          if (h === 0 && s === 0 && l === 0) continue;
          var w = weights[k] || 0.1;
          totalWeight += w;
          weightedHue += h * w;
          weightedSat += s * w;
          weightedLum += l * w;
          if (Math.abs(s) > maxSat) { maxSat = Math.abs(s); dominantSat = s; }
          if (Math.abs(l) > maxLum) { maxLum = Math.abs(l); dominantLum = l; }
          if (Math.abs(h) > maxHue) { maxHue = Math.abs(h); dominantHue = h; }
        }

        if (totalWeight <= 0) return "";
        var effHue = Math.abs(dominantHue) > Math.abs(weightedHue) * 1.5 ? dominantHue : weightedHue;
        var effSat = Math.abs(dominantSat) > Math.abs(weightedSat) * 1.5 ? dominantSat : weightedSat;
        var effL = Math.abs(dominantLum) > Math.abs(weightedLum) * 1.5 ? dominantLum : weightedLum;

        var parts = [];
        if (Math.abs(effHue) >= 1) parts.push("hue-rotate(" + Math.round(effHue) + "deg)");
        var sMult = Math.max(0, 1.0 + effSat / 100);
        if (Math.abs(sMult - 1.0) >= 0.02) parts.push("saturate(" + sMult.toFixed(3) + ")");
        var bMult = Math.max(0.15, Math.min(2.5, 1.0 + (effL / 100) * 0.85));
        if (Math.abs(bMult - 1.0) >= 0.015) parts.push("brightness(" + bMult.toFixed(3) + ")");
        return parts.join(" ");
      }

      // -----------------------------------------------------------------------
      // 2. Keyframe Transform Interpolation
      // -----------------------------------------------------------------------
      function interpolateClipKeyframes(clip, curTime, defaultX, defaultY) {
        var basePos = clip.position || {};
        var baseT = clip.transform || {};
        var bx = basePos.x !== undefined ? basePos.x : (baseT.x !== undefined ? baseT.x : defaultX);
        var by = basePos.y !== undefined ? basePos.y : (baseT.y !== undefined ? baseT.y : defaultY);
        var bs = clip.scale !== undefined ? clip.scale : (baseT.scale !== undefined ? baseT.scale : 1.0);
        var br = clip.rotation !== undefined ? clip.rotation : (baseT.rotation !== undefined ? baseT.rotation : 0);
        var bo = clip.opacity !== undefined ? clip.opacity : 1.0;

        var kfs = clip.keyframes;
        if (!kfs || !Array.isArray(kfs) || kfs.length === 0) {
          return { x: bx, y: by, scale: bs, rotation: br, opacity: bo };
        }
        var localTime = Math.max(0, curTime - (clip.startTime || 0));
        var valid = kfs.filter(function(k) { return k && typeof k.time === "number"; }).sort(function(a,b){ return a.time - b.time; });
        if (valid.length === 0) return { x: bx, y: by, scale: bs, rotation: br, opacity: bo };

        if (localTime <= valid[0].time) {
          var t0 = valid[0].transform || {};
          return {
            x: t0.x !== undefined ? t0.x : bx,
            y: t0.y !== undefined ? t0.y : by,
            scale: t0.scale !== undefined ? t0.scale : bs,
            rotation: t0.rotation !== undefined ? t0.rotation : br,
            opacity: valid[0].opacity !== undefined ? valid[0].opacity : bo,
          };
        }
        if (localTime >= valid[valid.length - 1].time) {
          var tLast = valid[valid.length - 1].transform || {};
          return {
            x: tLast.x !== undefined ? tLast.x : bx,
            y: tLast.y !== undefined ? tLast.y : by,
            scale: tLast.scale !== undefined ? tLast.scale : bs,
            rotation: tLast.rotation !== undefined ? tLast.rotation : br,
            opacity: valid[valid.length - 1].opacity !== undefined ? valid[valid.length - 1].opacity : bo,
          };
        }
        for (var i = 0; i < valid.length - 1; i++) {
          var k1 = valid[i], k2 = valid[i + 1];
          if (localTime >= k1.time && localTime <= k2.time) {
            var span = k2.time - k1.time;
            var progress = span > 0 ? (localTime - k1.time) / span : 0;
            var ease = progress * progress * (3 - 2 * progress);
            var t1 = k1.transform || {}, t2 = k2.transform || {};
            var x1 = t1.x !== undefined ? t1.x : bx, x2 = t2.x !== undefined ? t2.x : bx;
            var y1 = t1.y !== undefined ? t1.y : by, y2 = t2.y !== undefined ? t2.y : by;
            var s1 = t1.scale !== undefined ? t1.scale : bs, s2 = t2.scale !== undefined ? t2.scale : bs;
            var r1 = t1.rotation !== undefined ? t1.rotation : br, r2 = t2.rotation !== undefined ? t2.rotation : br;
            var o1 = k1.opacity !== undefined ? k1.opacity : bo, o2 = k2.opacity !== undefined ? k2.opacity : bo;
            return {
              x: x1 + (x2 - x1) * ease,
              y: y1 + (y2 - y1) * ease,
              scale: s1 + (s2 - s1) * ease,
              rotation: r1 + (r2 - r1) * ease,
              opacity: o1 + (o2 - o1) * ease,
            };
          }
        }
        return { x: bx, y: by, scale: bs, rotation: br, opacity: bo };
      }

      // -----------------------------------------------------------------------
      // 3. Visual Effects Engine (23 Effects)
      // -----------------------------------------------------------------------
      function applyCanvasEffect(eff, time, w, h) {
        const type = (eff.type || "").toLowerCase().replace(/[-_]/g, "");
        const intensity = eff.intensity !== undefined ? eff.intensity : 0.8;
        const cx = w / 2;
        const cy = h / 2;

        if (type === "vignette" || type === "darkborder") {
          const grad = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.35, cx, cy, Math.max(w, h) * 0.72);
          grad.addColorStop(0, "rgba(0,0,0,0)");
          grad.addColorStop(1, "rgba(0,0,0," + (0.85 * intensity) + ")");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
        } else if (type === "cinematic" || type === "letterbox" || type === "bars") {
          const barH = Math.round(h * 0.12 * intensity);
          ctx.fillStyle = "#000000";
          ctx.fillRect(0, 0, w, barH);
          ctx.fillRect(0, h - barH, w, barH);
        } else if (type === "shake" || type === "earthquake") {
          const jx = (Math.sin(time * 38) * 9 + Math.cos(time * 57) * 7) * intensity;
          const jy = (Math.cos(time * 43) * 9 + Math.sin(time * 67) * 7) * intensity;
          ctx.translate(jx, jy);
        } else if (type === "zoompulse" || type === "pulse" || type === "heartbeat") {
          const pulse = 1.0 + Math.sin(time * Math.PI * 4) * 0.08 * intensity;
          ctx.translate(cx, cy);
          ctx.scale(pulse, pulse);
          ctx.translate(-cx, -cy);
        } else if (type === "flash") {
          const alpha = Math.max(0, Math.sin(time * 14)) * intensity * 0.9;
          if (alpha > 0.05) {
            ctx.fillStyle = "rgba(255, 255, 255, " + alpha + ")";
            ctx.fillRect(0, 0, w, h);
          }
        } else if (type === "lightleak" || type === "leak") {
          const leakGrad = ctx.createLinearGradient(0, 0, w, h);
          leakGrad.addColorStop(0, "rgba(255, 170, 0, " + (0.45 * intensity) + ")");
          leakGrad.addColorStop(0.5, "rgba(255, 80, 0, 0)");
          leakGrad.addColorStop(1, "rgba(255, 210, 60, " + (0.35 * intensity) + ")");
          ctx.fillStyle = leakGrad;
          ctx.fillRect(0, 0, w, h);
        } else if (type === "colortint" || type === "tint") {
          ctx.fillStyle = "rgba(0, 242, 254, " + (0.18 * intensity) + ")";
          ctx.fillRect(0, 0, w, h);
        } else if (type === "blur" || type === "blurcinematic" || type === "gaussianblur") {
          ctx.filter = "blur(" + Math.round(intensity * 12) + "px)";
        } else if (type === "vhs") {
          ctx.fillStyle = "rgba(0, 0, 0, " + (0.22 * intensity) + ")";
          for (var y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 2);
          var barY = (time * 260) % h;
          ctx.fillStyle = "rgba(255, 255, 255, " + (0.24 * intensity) + ")";
          ctx.fillRect(0, barY, w, 14);
          ctx.font = "bold 16px monospace";
          ctx.fillStyle = "#00FF66";
          var secs = Math.floor(time).toString().padStart(2, "0");
          var frames = Math.floor((time % 1) * 30).toString().padStart(2, "0");
          ctx.fillText("PLAY ▶ SP 00:" + secs + ":" + frames, 24, h - 32);
        } else if (type === "glitch" || type === "glitchshake") {
          var sliceH = Math.max(12, h * 0.035);
          for (var gy = 0; gy < h; gy += sliceH * 1.6) {
            if (Math.sin(time * 22 + gy) > 0.45) {
              var shift = Math.sin(time * 45 + gy) * (w * 0.08) * intensity;
              ctx.save();
              ctx.fillStyle = "rgba(0, 242, 254, " + (0.35 * intensity) + ")";
              ctx.fillRect(shift, gy, w, sliceH);
              ctx.restore();
            }
          }
          ctx.save();
          ctx.globalCompositeOperation = "screen";
          var gShiftX = Math.sin(time * 45) * (w * 0.02) * intensity;
          ctx.fillStyle = "rgba(0, 242, 254, " + (0.35 * intensity) + ")";
          ctx.fillRect(gShiftX, 0, w, h);
          ctx.fillStyle = "rgba(255, 0, 80, " + (0.35 * intensity) + ")";
          ctx.fillRect(-gShiftX, 0, w, h);
          ctx.restore();
        } else if (type === "mirror") {
          ctx.save();
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
          ctx.restore();
        } else if (type === "rgbsplit" || type === "chromatic") {
          var rShift = Math.sin(time * 15) * 6 * intensity;
          ctx.fillStyle = "rgba(255, 0, 50, " + (0.15 * intensity) + ")";
          ctx.fillRect(rShift, 0, w, h);
          ctx.fillStyle = "rgba(0, 240, 255, " + (0.15 * intensity) + ")";
          ctx.fillRect(-rShift, 0, w, h);
        } else if (type === "scanlines") {
          ctx.fillStyle = "rgba(0, 0, 0, " + (0.28 * intensity) + ")";
          for (var sy = 0; sy < h; sy += 3) ctx.fillRect(0, sy, w, 1);
        } else if (type === "filmgrain" || type === "noise") {
          ctx.fillStyle = "rgba(255, 255, 255, " + (0.07 * intensity) + ")";
          for (var gi = 0; gi < 120; gi++) {
            var rx = (Math.sin(time * 100 + gi * 13) * 0.5 + 0.5) * w;
            var ry = (Math.cos(time * 100 + gi * 17) * 0.5 + 0.5) * h;
            ctx.fillRect(rx, ry, 2, 2);
          }
        } else if (type === "rain") {
          ctx.strokeStyle = "rgba(200, 220, 255, " + (0.4 * intensity) + ")";
          ctx.lineWidth = 1.5;
          for (var ri = 0; ri < 60; ri++) {
            var px = ((ri * 37 + time * 120) % w);
            var py = ((ri * 59 + time * 750) % h);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px - 4, py + 18);
            ctx.stroke();
          }
        } else if (type === "snow") {
          ctx.fillStyle = "rgba(255, 255, 255, " + (0.65 * intensity) + ")";
          for (var si = 0; si < 50; si++) {
            var sx = ((si * 43 + Math.sin(time + si) * 25) % w);
            var sy = ((si * 71 + time * 95) % h);
            ctx.beginPath();
            ctx.arc(sx, sy, 2 + (si % 3), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (type === "aicyberpunk" || type === "cyberpunkdual") {
          ctx.fillStyle = "rgba(0, 242, 254, " + (0.28 * intensity) + ")";
          ctx.fillRect(0, 0, w / 2, h);
          ctx.fillStyle = "rgba(255, 0, 128, " + (0.28 * intensity) + ")";
          ctx.fillRect(w / 2, 0, w / 2, h);
        } else if (type === "aimanga" || type === "manga") {
          ctx.fillStyle = "rgba(0, 0, 0, " + (0.32 * intensity) + ")";
          ctx.fillRect(0, 0, w, h);
        } else if (type === "aimatrix" || type === "matrix") {
          ctx.fillStyle = "rgba(0, 255, 100, " + (0.12 * intensity) + ")";
          ctx.fillRect(0, 0, w, h);
          const barY = Math.floor((time * 240) % h);
          ctx.fillStyle = "rgba(0, 255, 120, " + (0.35 * intensity) + ")";
          ctx.fillRect(0, barY, w, 16);
        } else if (type === "aiaura" || type === "aura") {
          const pulse = 0.5 + Math.sin(time * 6) * 0.35;
          ctx.strokeStyle = "rgba(0, 242, 254, " + ((0.5 + pulse * 0.4) * intensity) + ")";
          ctx.lineWidth = Math.max(4, Math.round(w * 0.02 * intensity));
          ctx.strokeRect(6, 6, w - 12, h - 12);
        } else if (type === "ainightvision" || type === "nightvision") {
          ctx.fillStyle = "rgba(10, 255, 60, " + (0.22 * intensity) + ")";
          ctx.fillRect(0, 0, w, h);
        } else if (type === "aicartoon" || type === "cartoon") {
          ctx.strokeStyle = "rgba(255, 230, 0, " + (0.8 * intensity) + ")";
          ctx.lineWidth = Math.max(3, Math.round(w * 0.012 * intensity));
          ctx.strokeRect(4, 4, w - 8, h - 8);
        } else if (type === "beautysmooth") {
          ctx.fillStyle = "rgba(255, 235, 230, " + (0.18 * intensity) + ")";
          ctx.fillRect(0, 0, w, h);
        }
      }

      // -----------------------------------------------------------------------
      // 4. Windowed / On-Demand Media Decoder Pool (prevents mobile OOM & codec exhaustion)
      // -----------------------------------------------------------------------
      const mediaMap = new Map();
      const mediaSourceNodeMap = new Map();
      const videoClips = (PROJECT.tracks?.video || []).slice().sort(function(a, b) {
        return (a.layer || a.trackIndex || 0) - (b.layer || b.trackIndex || 0);
      });
      const audioClips = PROJECT.tracks?.audio || [];
      const textClips = PROJECT.tracks?.text || [];
      const captionClips = PROJECT.tracks?.captions || [];
      const stickerClips = PROJECT.tracks?.stickers || [];
      const effectClips = PROJECT.tracks?.effects || [];

      // Precompute incoming transition lead time per clip once (O(1) lookup inside tick)
      const transLeadByClipId = new Map();
      for (let vi = 0; vi < videoClips.length; vi++) {
        const c = videoClips[vi];
        if (!c || c.type !== "video") continue;
        let tLead = 0;
        for (let oi = 0; oi < videoClips.length; oi++) {
          const oth = videoClips[oi];
          if (oth.id !== c.id && (oth.trackIndex || 0) === (c.trackIndex || 0)) {
            const oEnd = (oth.startTime || 0) + (oth.duration || 0);
            const oTrans = oth.transition;
            if (
              oTrans &&
              oTrans.duration > 0 &&
              oTrans.type &&
              oTrans.type !== "none" &&
              oTrans.type !== "cut" &&
              Math.abs(oEnd - c.startTime) < 0.35
            ) {
              tLead = oTrans.duration;
              break;
            }
          }
        }
        transLeadByClipId.set(c.id, tLead);
      }

      // Track last timeline endTime per media element so decoders are disposed immediately after final use
      const elementMaxEndMap = new Map();
      const disposedElements = new Set();

      function registerElementEndTime(el, endTime) {
        if (!el) return;
        const prev = elementMaxEndMap.get(el) || 0;
        if (endTime > prev) elementMaxEndMap.set(el, endTime);
      }

      function disposeMediaElement(el) {
        if (!el || disposedElements.has(el)) return;
        disposedElements.add(el);
        try {
          const srcNode = mediaSourceNodeMap.get(el);
          if (srcNode) {
            try { srcNode.disconnect(); } catch (_) {}
            mediaSourceNodeMap.delete(el);
          }
          if (el instanceof HTMLMediaElement) {
            el.pause();
            el.removeAttribute("src");
            el.src = "";
            el.load();
            if (el.parentNode) el.parentNode.removeChild(el);
          }
        } catch (_) {}
      }

      function findContiguousPrecedingClip(clip, allClips) {
        if (!clip || clip.type !== "video" || clip.reverse) return null;
        const clipTrack = clip.trackIndex || 0;
        const clipStart = clip.startTime || 0;
        const clipTrimIn = clip.trimIn || 0;
        const clipSpeed = clip.speed || 1.0;
        if (clip.speedCurve) return null;

        for (let j = 0; j < allClips.length; j++) {
          const prev = allClips[j];
          if (!prev || prev.id === clip.id || prev.type !== "video" || prev.reverse || prev.speedCurve) continue;
          if ((prev.trackIndex || 0) !== clipTrack) continue;

          const sameUrl = Boolean(clip.url && prev.url && clip.url === prev.url);
          const sameSourceId = Boolean(
            clip.sourceMediaId && prev.sourceMediaId && clip.sourceMediaId === prev.sourceMediaId
          );
          if (!sameUrl && !sameSourceId) continue;

          const prevEnd = (prev.startTime || 0) + (prev.duration || 0);
          if (Math.abs(prevEnd - clipStart) > 0.05) continue;

          const prevSpeed = prev.speed || 1.0;
          if (Math.abs(prevSpeed - clipSpeed) > 0.01) continue;
          const prevMediaEnd = (prev.trimIn || 0) + (prev.duration || 0) * prevSpeed;
          if (Math.abs(prevMediaEnd - clipTrimIn) > 0.05) continue;

          const trans = prev.transition;
          if (trans && trans.type && trans.type !== "none" && trans.type !== "cut" && (trans.duration || 0) > 0) {
            continue;
          }

          return prev;
        }
        return null;
      }

      function createVideoElementForClip(clip, waitReady) {
        const contiguousPrev = findContiguousPrecedingClip(clip, videoClips);
        let v;
        if (contiguousPrev && mediaMap.has(contiguousPrev.id)) {
          v = mediaMap.get(contiguousPrev.id);
          mediaMap.set(clip.id, v);
          registerElementEndTime(v, (clip.startTime || 0) + (clip.duration || 0));
          return { element: v, promise: Promise.resolve() };
        }

        v = document.createElement("video");
        v.muted = true;
        v.defaultMuted = true;
        v.playsInline = true;
        v.setAttribute("playsinline", "true");
        v.setAttribute("webkit-playsinline", "true");
        if (clip.url.startsWith("http://") || clip.url.startsWith("https://")) {
          v.crossOrigin = "anonymous";
        }
        v.preload = "auto";
        v.src = clip.url;
        v.style.position = "fixed";
        v.style.left = "0px";
        v.style.top = "0px";
        v.style.width = "4px";
        v.style.height = "4px";
        v.style.opacity = "0.02";
        v.style.pointerEvents = "none";
        v.style.zIndex = "999999";
        document.body.appendChild(v);
        if (typeof v.requestVideoFrameCallback === "function") {
          var keepWarm = function() {
            if (disposedElements.has(v)) return;
            try { v._rvfcId = v.requestVideoFrameCallback(keepWarm); } catch(e) {}
          };
          try { v._rvfcId = v.requestVideoFrameCallback(keepWarm); } catch(e) {}
        }
        try { v.load(); } catch(e) {}

        mediaMap.set(clip.id, v);
        if (!mediaMap.has(clip.url)) {
          mediaMap.set(clip.url, v);
        }
        registerElementEndTime(v, (clip.startTime || 0) + (clip.duration || 0));

        const readyPromise = waitReady ? new Promise((resolve) => {
          if (v.readyState >= 2) {
            resolve();
            return;
          }
          let done = false;
          const finish = () => { if (!done) { done = true; resolve(); } };
          v.onloadeddata = finish;
          v.oncanplay = finish;
          v.onerror = finish;
          setTimeout(finish, 4500);
        }) : Promise.resolve();

        return { element: v, promise: readyPromise };
      }

      function createAudioElementForClip(clip, waitReady) {
        const a = new Audio();
        if (clip.url.startsWith("http://") || clip.url.startsWith("https://")) {
          a.crossOrigin = "anonymous";
        }
        a.preload = "auto";
        a.src = clip.url;
        mediaMap.set("audio_" + clip.id, a);
        mediaMap.set("audio_" + clip.url, a);
        registerElementEndTime(a, (clip.startTime || 0) + (clip.duration || 0));

        const readyPromise = waitReady ? new Promise((resolve) => {
          if (a.readyState >= 2) {
            resolve();
            return;
          }
          let done = false;
          const finish = () => { if (!done) { done = true; resolve(); } };
          a.oncanplaythrough = finish;
          a.onloadeddata = finish;
          a.onerror = finish;
          setTimeout(finish, 2500);
        }) : Promise.resolve();

        return { element: a, promise: readyPromise };
      }

      async function preloadAllMedia() {
        const promises = [];
        const INITIAL_PRELOAD_WINDOW_SEC = 3.5;

        // Preload Video Clips active near t=0 (later clips load lazily right before playback)
        for (const clip of videoClips) {
          if (!clip.url) continue;
          if (clip.type === "video") {
            const lead = transLeadByClipId.get(clip.id) || 0;
            const effectiveStart = Math.max(0, (clip.startTime || 0) - lead);
            if (effectiveStart <= INITIAL_PRELOAD_WINDOW_SEC) {
              const res = createVideoElementForClip(clip, true);
              promises.push(res.promise);
            }
            if (clip.thumbnail && !clip.thumbnail.startsWith("data:")) {
              const thumbImg = new Image();
              if (clip.thumbnail.startsWith("http://") || clip.thumbnail.startsWith("https://")) {
                thumbImg.crossOrigin = "anonymous";
              }
              promises.push(new Promise((resolve) => {
                if (thumbImg.complete && thumbImg.naturalWidth > 0) {
                  resolve();
                  return;
                }
                thumbImg.onload = () => resolve();
                thumbImg.onerror = () => resolve();
                setTimeout(resolve, 400);
              }));
              thumbImg.src = clip.thumbnail;
              mediaMap.set("thumb_" + clip.id, thumbImg);
              mediaMap.set("thumb_" + clip.url, thumbImg);
            }
          } else {
            const img = new Image();
            if (clip.url.startsWith("http://") || clip.url.startsWith("https://")) {
              img.crossOrigin = "anonymous";
            }
            promises.push(new Promise((resolve) => {
              if (img.complete && img.naturalWidth > 0) {
                resolve();
                return;
              }
              img.onload = () => resolve();
              img.onerror = () => {
                img.removeAttribute("crossorigin");
                img.src = clip.url;
                resolve();
              };
              setTimeout(resolve, 800);
            }));
            img.src = clip.url;
            mediaMap.set(clip.id, img);
            if (!mediaMap.has(clip.url)) {
              mediaMap.set(clip.url, img);
            }
          }
        }

        // Preload Audio Clips starting near t=0
        for (const clip of audioClips) {
          if (!clip.url) continue;
          if ((clip.startTime || 0) <= INITIAL_PRELOAD_WINDOW_SEC) {
            const res = createAudioElementForClip(clip, true);
            promises.push(res.promise);
          }
        }

        // Preload Sticker Images
        for (const clip of stickerClips) {
          if (!clip.url || clip.url.startsWith("emoji:")) continue;
          const img = new Image();
          if (clip.url.startsWith("http://") || clip.url.startsWith("https://")) {
            img.crossOrigin = "anonymous";
          }
          promises.push(new Promise((resolve) => {
            if (img.complete && img.naturalWidth > 0) {
              resolve();
              return;
            }
            img.onload = () => resolve();
            img.onerror = () => resolve();
            setTimeout(resolve, 400);
          }));
          img.src = clip.url;
          mediaMap.set("sticker_" + clip.id, img);
        }

        // Preload Canvas Background Image
        if (PROJECT.canvasBackground && PROJECT.canvasBackground.startsWith("image:")) {
          const bgUrl = PROJECT.canvasBackground.replace("image:", "");
          const bgImg = new Image();
          if (bgUrl.startsWith("http://") || bgUrl.startsWith("https://")) {
            bgImg.crossOrigin = "anonymous";
          }
          promises.push(new Promise((resolve) => {
            if (bgImg.complete && bgImg.naturalWidth > 0) {
              resolve();
              return;
            }
            bgImg.onload = () => resolve();
            bgImg.onerror = () => resolve();
            setTimeout(resolve, 800);
          }));
          bgImg.src = bgUrl;
          mediaMap.set("__background_image__", bgImg);
        }

        await Promise.all(promises);
      }

      // -----------------------------------------------------------------------
      // 5. Core Composite Frame Renderer
      // -----------------------------------------------------------------------
      var maskOffCanvas = null;
      var maskShapeCanvas = null;

      function renderFrame(time) {
        ctx.save();
        ctx.clearRect(0, 0, width, height);

        // 1. Background Fill
        const canvasBg = PROJECT.canvasBackground || "#000000";
        if (canvasBg.startsWith("image:")) {
          const bgImg = mediaMap.get("__background_image__");
          if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
            const imgAspect = bgImg.naturalWidth / bgImg.naturalHeight;
            const canvasAspect = width / height;
            let sx = 0, sy = 0, sw = bgImg.naturalWidth, sh = bgImg.naturalHeight;
            if (imgAspect > canvasAspect) {
              sw = bgImg.naturalHeight * canvasAspect;
              sx = (bgImg.naturalWidth - sw) / 2;
            } else {
              sh = bgImg.naturalWidth / canvasAspect;
              sy = (bgImg.naturalHeight - sh) / 2;
            }
            ctx.drawImage(bgImg, sx, sy, sw, sh, 0, 0, width, height);
          } else {
            ctx.fillStyle = "#121620";
            ctx.fillRect(0, 0, width, height);
          }
        } else if (canvasBg.startsWith("blur:")) {
          const blurPx = parseInt(canvasBg.split(":")[1]) || 25;
          let blurMedia = null;
          const activeVid =
            videoClips.find(function(v) { return time >= v.startTime && time <= v.startTime + v.duration && !v.cutout?.enabled; }) ||
            videoClips[0];
          if (activeVid) {
            blurMedia = mediaMap.get(activeVid.id) || (activeVid.sourceMediaId ? mediaMap.get(activeVid.sourceMediaId) : null) || mediaMap.get(activeVid.url);
          }
          if (blurMedia) {
            const mw = blurMedia.videoWidth || blurMedia.naturalWidth || blurMedia.width || width;
            const mh = blurMedia.videoHeight || blurMedia.naturalHeight || blurMedia.height || height;
            const mAspect = mw / Math.max(1, mh);
            const cAspect = width / height;
            let dw = width, dh = height;
            if (mAspect > cAspect) {
              dh = height;
              dw = height * mAspect;
            } else {
              dw = width;
              dh = width / mAspect;
            }
            const margin = Math.max(48, blurPx * 2.5);
            const scale = Math.max((width + margin * 2) / dw, (height + margin * 2) / dh, 1.25);
            const fw = dw * scale;
            const fh = dh * scale;
            const fx = (width - fw) / 2;
            const fy = (height - fh) / 2;

            // Downsample blur background to <=160px before CSS filter to avoid full-res GPU blur OOM & stalls
            if (!blurBgCanvas) {
              blurBgCanvas = document.createElement("canvas");
              blurBgCtx = blurBgCanvas.getContext("2d");
            }
            const thumbW = 160;
            const thumbH = Math.max(64, Math.round(thumbW * (height / width)));
            if (blurBgCanvas.width !== thumbW || blurBgCanvas.height !== thumbH) {
              blurBgCanvas.width = thumbW;
              blurBgCanvas.height = thumbH;
            }
            if (blurBgCtx) {
              const sFactor = thumbW / width;
              blurBgCtx.save();
              blurBgCtx.clearRect(0, 0, thumbW, thumbH);
              blurBgCtx.filter = "blur(" + Math.max(2, Math.round(blurPx * sFactor * 1.4)) + "px) brightness(0.72) saturate(1.2)";
              blurBgCtx.drawImage(blurMedia, fx * sFactor, fy * sFactor, fw * sFactor, fh * sFactor);
              blurBgCtx.restore();
              ctx.drawImage(blurBgCanvas, 0, 0, width, height);
            } else {
              ctx.fillStyle = "#0B0D13";
              ctx.fillRect(0, 0, width, height);
            }
          } else {
            ctx.fillStyle = "#0B0D13";
            ctx.fillRect(0, 0, width, height);
          }
        } else if (canvasBg.startsWith("gradient:")) {
          const parts = canvasBg.replace("gradient:", "").split(",");
          const c1 = parts[0]?.trim() || "#0B0D13";
          const c2 = parts[1]?.trim() || "#1A1F2C";
          const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
          bgGrad.addColorStop(0, c1);
          bgGrad.addColorStop(1, c2);
          ctx.fillStyle = bgGrad;
          ctx.fillRect(0, 0, width, height);
        } else if (canvasBg.toLowerCase() !== "transparent") {
          ctx.fillStyle = canvasBg.startsWith("#") ? canvasBg : "#000000";
          ctx.fillRect(0, 0, width, height);
        }

        // 2. Video & Photo Clips (With full cross-clip transition support)
        var activeVideoItems = [];
        var handledVideoIds = new Set();
        for (var vi = 0; vi < videoClips.length; vi++) {
          var c = videoClips[vi];
          var cEnd = c.startTime + c.duration;
          var trans = c.transition;
          var transDur = trans && trans.type && trans.type !== "none" && trans.type !== "cut" ? (trans.duration || 0.5) : 0;
          if (transDur > 0 && time >= cEnd - transDur && time <= cEnd) {
            var nextClip = videoClips.find(function(other) {
              return other.id !== c.id && (other.trackIndex || 0) === (c.trackIndex || 0) && Math.abs(other.startTime - cEnd) < 0.35;
            });
            var p = Math.max(0, Math.min(1, (time - (cEnd - transDur)) / transDur));
            if (nextClip) {
              activeVideoItems.push({ clip: nextClip, role: "incoming", transType: trans.type, progress: p });
              handledVideoIds.add(nextClip.id);
              activeVideoItems.push({ clip: c, role: "outgoing", transType: trans.type, progress: p });
              handledVideoIds.add(c.id);
              continue;
            }
          }
          if (!handledVideoIds.has(c.id) && time >= c.startTime && time <= cEnd) {
            activeVideoItems.push({ clip: c, role: null, transType: null, progress: 0 });
            handledVideoIds.add(c.id);
          }
        }

        const activeFilterClip = effectClips.find(function(e) {
          return time >= e.startTime && time <= e.startTime + e.duration && (e.filter || (e.type && e.type.startsWith("filter_")));
        });

        for (let vi = 0; vi < activeVideoItems.length; vi++) {
          const item = activeVideoItems[vi];
          const vid = item.clip;
          ctx.save();
          let el = mediaMap.get(vid.id) || (vid.sourceMediaId ? mediaMap.get(vid.sourceMediaId) : null) || mediaMap.get(vid.url);
          const isVideo = el && el instanceof HTMLVideoElement;
          const isImage = el && el instanceof HTMLImageElement;
          const isVideoReady = isVideo && (el.videoWidth > 0 || el.readyState >= 1 || el.duration > 0);
          const isImageReady = isImage && el.complete && el.naturalWidth > 0;
          if (!isVideoReady && !isImageReady) {
            const thumb = mediaMap.get("thumb_" + vid.id) || mediaMap.get("thumb_" + vid.url);
            if (thumb && thumb.complete && thumb.naturalWidth > 0 && (!el || el.error)) {
              el = thumb;
            }
          }
          const effFilter = vid.filter || vid.effect || activeFilterClip?.filter || (activeFilterClip ? activeFilterClip.type.replace(/^filter_/, "") : undefined) || PROJECT.filter;
          const effLut = vid.customLut || activeFilterClip?.customLut || PROJECT.customLut;
          const baseFilter = getCssFilter(effFilter, effLut, vid.filterIntensity);
          const hslFilter = getHslFilter(vid.hslAdjustments);
          const combinedFilter = (baseFilter !== "none" ? baseFilter + " " : "") + hslFilter;
          ctx.filter = combinedFilter.trim() ? combinedFilter.trim() : "none";

          const rawBlend = vid.blendMode || vid.transform?.blendMode || "normal";
          ctx.globalCompositeOperation = BLEND_MAP[rawBlend] || "source-over";

          const kf = interpolateClipKeyframes(vid, time, 0, 0);
          const anim = evaluateClipAnimation(vid, time);
          let baseScale = (vid.scale || vid.transform?.scale || 1.0) * kf.scale * anim.scale;
          let posX = (vid.transform?.x || 0) + kf.x + anim.x;
          let posY = (vid.transform?.y || 0) + kf.y + anim.y;
          let opacity = (vid.opacity !== undefined ? vid.opacity : 1.0) * kf.opacity * anim.alpha;
          let finalRot = (kf.rotation || 0) + anim.rot;

          if (item.transType && item.transType !== "none" && item.transType !== "cut") {
            const p = item.progress;
            if (item.role === "outgoing") {
              if (item.transType === "dissolve") opacity *= (1 - p);
              else if (item.transType === "zoom_in") { baseScale *= (1 + p * 0.5); opacity *= (1 - p); }
              else if (item.transType === "zoom_out") { baseScale *= (1 - p * 0.45); opacity *= (1 - p); }
              else if (item.transType === "slide_left") posX -= p * width;
              else if (item.transType === "slide_right") posX += p * width;
              else if (item.transType === "push_up") posY -= p * height;
              else if (item.transType === "push_down") posY += p * height;
              else if (item.transType === "flash_white") { if (p > 0.5) opacity = 0; }
              else if (item.transType === "fade_black") opacity *= Math.max(0, 1 - p * 2);
              else if (item.transType === "spin_cw") { finalRot += p * 180; baseScale *= (1 - p * 0.4); opacity *= (1 - p); }
              else if (item.transType === "spin_ccw") { finalRot -= p * 180; baseScale *= (1 - p * 0.4); opacity *= (1 - p); }
              else if (item.transType === "light_leak") { opacity *= (1 - p); baseScale *= (1 + p * 0.15); }
              else if (item.transType === "glitch_transition") { opacity *= (1 - p); }
            } else {
              if (item.transType === "dissolve") opacity *= p;
              else if (item.transType === "zoom_in") { baseScale *= (0.8 + p * 0.2); opacity *= p; }
              else if (item.transType === "zoom_out") { baseScale *= (1.3 - p * 0.3); opacity *= p; }
              else if (item.transType === "slide_left") posX += (1 - p) * width;
              else if (item.transType === "slide_right") posX -= (1 - p) * width;
              else if (item.transType === "push_up") posY += (1 - p) * height;
              else if (item.transType === "push_down") posY -= (1 - p) * height;
              else if (item.transType === "flash_white") { if (p < 0.5) opacity = 0; }
              else if (item.transType === "fade_black") opacity *= Math.max(0, (p - 0.5) * 2);
              else if (item.transType === "spin_cw") { finalRot += -(1 - p) * 180; baseScale *= (0.6 + p * 0.4); opacity *= p; }
              else if (item.transType === "spin_ccw") { finalRot -= -(1 - p) * 180; baseScale *= (0.6 + p * 0.4); opacity *= p; }
              else if (item.transType === "light_leak") opacity *= p;
              else if (item.transType === "glitch_transition") opacity *= p;
            }
          }
          ctx.globalAlpha = Math.max(0, Math.min(1, opacity));

          if (el && ((el.videoWidth && el.videoWidth > 0) || (el.naturalWidth && el.naturalWidth > 0) || (el.width && el.width > 0) || isVideo || isImage)) {
            const srcW = el.videoWidth || el.naturalWidth || el.width || width;
            const srcH = el.videoHeight || el.naturalHeight || el.height || height;
            const aspect = srcW / srcH;
            let dw = width;
            let dh = width / aspect;
            const fitMode = vid.fit || "contain";

            if (fitMode === "cover") {
              if (dh < height) { dh = height; dw = height * aspect; }
            } else {
              if (dh > height) { dh = height; dw = height * aspect; }
            }

            // Crop calculation
            let sx = 0, sy = 0, sw = srcW, sh = srcH;
            const crop = vid.crop || vid.transform?.crop;
            if (crop && crop.width > 0 && crop.height > 0 && (crop.width < 100 || crop.height < 100 || crop.x > 0 || crop.y > 0)) {
              sx = Math.max(0, (crop.x / 100) * srcW);
              sy = Math.max(0, (crop.y / 100) * srcH);
              sw = Math.min(srcW - sx, (crop.width / 100) * srcW);
              sh = Math.min(srcH - sy, (crop.height / 100) * srcH);
              dw = dw * (crop.width / 100);
              dh = dh * (crop.height / 100);
            }

            dw *= baseScale;
            dh *= baseScale;
            const dx = (width - dw) / 2 + posX;
            const dy = (height - dh) / 2 + posY;

            if (finalRot) {
              ctx.translate(dx + dw / 2, dy + dh / 2);
              ctx.rotate((finalRot * Math.PI) / 180);
              ctx.translate(-(dx + dw / 2), -(dy + dh / 2));
            }

            const flipX = vid.transform?.flipX || vid.flipHorizontal;
            const flipY = vid.transform?.flipY || vid.flipVertical;

            // Cutout, Color Filter & Chroma Key processing (GPU WebGL2 accelerated)
            let drawSource = el;
            let drawSx = sx, drawSy = sy, drawSw = sw, drawSh = sh;
            const filterStr = combinedFilter.trim();
            if (filterStr && filterStr !== "none") {
              const gpuFiltered = applyColorFilterGpuWebGL2(
                el, sx, sy, sw, sh, srcW, srcH,
                Math.max(16, Math.round(dw)), Math.max(16, Math.round(dh)), filterStr
              );
              if (gpuFiltered) {
                ctx.filter = "none";
                drawSource = gpuFiltered;
                drawSx = 0; drawSy = 0; drawSw = gpuFiltered.width; drawSh = gpuFiltered.height;
              }
            }
            const cutout = vid.cutout || vid.transform?.cutout;
            if (cutout && cutout.enabled) {
              if (cutout.bgColor && cutout.bgColor !== "none" && cutout.bgColor !== "transparent") {
                ctx.save();
                ctx.fillStyle = cutout.bgColor;
                ctx.fillRect(dx, dy, dw, dh);
                ctx.restore();
              }
              const isChroma = cutout.mode === "chroma" || cutout.mode === "custom";
              const maxDim = isChroma ? 720 : 1080;
              const scaleCap = Math.min(1, maxDim / Math.max(16, Math.max(dw, dh)));
              const procW = Math.max(16, Math.round(dw * scaleCap));
              const procH = Math.max(16, Math.round(dh * scaleCap));
              if (!cutoutSourceCanvas) cutoutSourceCanvas = document.createElement("canvas");
              if (cutoutSourceCanvas.width !== procW || cutoutSourceCanvas.height !== procH) {
                cutoutSourceCanvas.width = procW;
                cutoutSourceCanvas.height = procH;
              }
              const tCtx = cutoutSourceCanvas.getContext("2d");
              if (tCtx) {
                tCtx.clearRect(0, 0, procW, procH);
                tCtx.drawImage(drawSource, drawSx, drawSy, drawSw, drawSh, 0, 0, procW, procH);

                let isHandled = false;
                if (cutout.mode === "auto" && vid.cutoutMasks && vid.cutoutMasks.masks) {
                  const maskFps = vid.cutoutMasks.fps || 30;
                  const clipLocalTime = Math.max(0, time - (vid.startTime || 0));
                  const speed = Math.max(0.1, Math.min(16, vid.speed || 1.0));
                  const sourceTime = (vid.trimIn || 0) + clipLocalTime * speed;
                  const frameIdx = Math.max(0, Math.round(sourceTime * maskFps));
                  if (vid._firstMaskKey === undefined) {
                    const ks = Object.keys(vid.cutoutMasks.masks);
                    vid._firstMaskKey = ks.length > 0 ? ks[0] : "";
                  }
                  const rleB64 = vid.cutoutMasks.masks[frameIdx] ||
                    vid.cutoutMasks.masks[String(frameIdx)] ||
                    vid.cutoutMasks.masks[vid.id + "_" + frameIdx] ||
                    (vid.sourceMediaId ? vid.cutoutMasks.masks[vid.sourceMediaId + "_" + frameIdx] : null) ||
                    vid.cutoutMasks.masks[0] ||
                    (vid._firstMaskKey ? vid.cutoutMasks.masks[vid._firstMaskKey] : null);
                  if (rleB64) {
                    const maskCanvas = unpackRleMaskToCanvas(rleB64);
                    if (maskCanvas) {
                      tCtx.save();
                      tCtx.imageSmoothingEnabled = true;
                      tCtx.imageSmoothingQuality = "high";
                      tCtx.globalCompositeOperation = "destination-in";
                      tCtx.drawImage(maskCanvas, 0, 0, procW, procH);
                      tCtx.restore();
                      tCtx.globalCompositeOperation = "source-over";
                      drawSource = cutoutSourceCanvas;
                      drawSx = 0; drawSy = 0; drawSw = procW; drawSh = procH;
                      isHandled = true;
                    }
                  }
                }

                if (!isHandled) {
                  if (isChroma) {
                    drawSource = applyChromaCutout(
                      cutoutSourceCanvas,
                      procW,
                      procH,
                      cutout.keyColor || "#00FF00",
                      cutout.intensity,
                      cutout.shadow,
                      true
                    );
                    drawSx = 0; drawSy = 0; drawSw = procW; drawSh = procH;
                  } else {
                    drawSource = cutoutSourceCanvas;
                    drawSx = 0; drawSy = 0; drawSw = procW; drawSh = procH;
                  }
                }
              }
            }

            const mask = interpolateMaskKeyframes(vid, time);
            if (mask && mask.shape && mask.shape !== "none") {
              const effW = mask.width !== undefined ? mask.width : (mask.size ?? 60);
              const effH = mask.height !== undefined ? mask.height : (mask.size ?? 60);
              const mPosX = (mask.x || 0) * (dw / 100);
              const mPosY = (mask.y || 0) * (dh / 100);
              const mRot = ((mask.rotation || 0) * Math.PI) / 180;
              const rawFeather = Math.max(0, Math.min(100, mask.feather ?? 0));
              const minDim = Math.min(dw, dh);
              const featherPx = rawFeather > 0 ? (minDim * (rawFeather / 100) * 0.45) : 0;

              const maskScaleCap = Math.min(1, 1080 / Math.max(1, Math.max(dw, dh)));
              const maskW = Math.max(1, Math.ceil(dw * maskScaleCap));
              const maskH = Math.max(1, Math.ceil(dh * maskScaleCap));
              if (!maskOffCanvas) maskOffCanvas = document.createElement("canvas");
              if (!maskShapeCanvas) maskShapeCanvas = document.createElement("canvas");
              if (maskOffCanvas.width !== maskW || maskOffCanvas.height !== maskH) {
                maskOffCanvas.width = maskW;
                maskOffCanvas.height = maskH;
              }
              if (maskShapeCanvas.width !== maskW || maskShapeCanvas.height !== maskH) {
                maskShapeCanvas.width = maskW;
                maskShapeCanvas.height = maskH;
              }

              const offCtx = maskOffCanvas.getContext("2d");
              const sCtx = maskShapeCanvas.getContext("2d");
              if (offCtx && sCtx) {
                offCtx.imageSmoothingEnabled = true;
                offCtx.imageSmoothingQuality = "high";
                sCtx.imageSmoothingEnabled = true;
                sCtx.imageSmoothingQuality = "high";
                offCtx.globalCompositeOperation = "source-over";
                sCtx.globalCompositeOperation = "source-over";
                offCtx.clearRect(0, 0, maskW, maskH);
                sCtx.clearRect(0, 0, maskW, maskH);

                if (flipX || flipY) {
                  offCtx.save();
                  offCtx.translate(maskW / 2, maskH / 2);
                  offCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
                  offCtx.drawImage(drawSource, drawSx, drawSy, drawSw, drawSh, -maskW / 2, -maskH / 2, maskW, maskH);
                  offCtx.restore();
                } else {
                  offCtx.drawImage(drawSource, drawSx, drawSy, drawSw, drawSh, 0, 0, maskW, maskH);
                }

                sCtx.save();
                sCtx.scale(maskScaleCap, maskScaleCap);
                sCtx.translate(dw / 2 + mPosX, dh / 2 + mPosY);
                sCtx.rotate(mRot);
                if (featherPx > 0) {
                  sCtx.filter = "blur(" + featherPx.toFixed(1) + "px)";
                } else {
                  sCtx.filter = "none";
                }
                sCtx.fillStyle = "#ffffff";
                sCtx.beginPath();
                if (mask.inverted) {
                  const big = Math.max(dw, dh) * 4;
                  sCtx.rect(-big, -big, big * 2, big * 2);
                }

                if (mask.shape === "circle") {
                  const rx = (minDim * effW) / 200;
                  const ry = (minDim * effH) / 200;
                  sCtx.scale(rx, ry);
                  sCtx.arc(0, 0, 1, 0, Math.PI * 2);
                } else if (mask.shape === "rectangle") {
                  const rw = (dw * effW) / 100;
                  const rh = (dh * effH) / 100;
                  const rad = Math.max(0, Math.min(mask.roundness ?? 16, Math.min(rw, rh) / 2));
                  if (sCtx.roundRect) sCtx.roundRect(-rw / 2, -rh / 2, rw, rh, rad);
                  else sCtx.rect(-rw / 2, -rh / 2, rw, rh);
                } else if (mask.shape === "linear") {
                  const big = Math.max(dw, dh) * 4;
                  sCtx.rect(-big, 0, big * 2, big * 2);
                } else if (mask.shape === "mirror") {
                  const bh = Math.max(2, (dh * effH) / 100);
                  const big = Math.max(dw, dh) * 4;
                  sCtx.rect(-big, -bh / 2, big * 2, bh);
                } else if (mask.shape === "heart") {
                  const hw = Math.max(1, (minDim * effW) / 100);
                  const hh = Math.max(1, (minDim * effH) / 100);
                  sCtx.scale(hw / 100, hh / 100);
                  sCtx.moveTo(0, 44);
                  sCtx.bezierCurveTo(-28, 18, -50, 0, -50, -20);
                  sCtx.arc(-25, -20, 25, Math.PI, 0, false);
                  sCtx.arc(25, -20, 25, Math.PI, 0, false);
                  sCtx.bezierCurveTo(50, 0, 28, 18, 0, 44);
                  sCtx.closePath();
                } else if (mask.shape === "star") {
                  const sx = (minDim * effW) / 200;
                  const sy = (minDim * effH) / 200;
                  for (let pi = 0; pi < 10; pi++) {
                    const rf = pi % 2 === 0 ? 1.0 : 0.42;
                    const a = (pi * Math.PI) / 5 - Math.PI / 2;
                    const px = sx * rf * Math.cos(a);
                    const py = sy * rf * Math.sin(a);
                    if (pi === 0) sCtx.moveTo(px, py);
                    else sCtx.lineTo(px, py);
                  }
                  sCtx.closePath();
                }

                sCtx.fill(mask.inverted ? "evenodd" : "nonzero");
                sCtx.restore();
                sCtx.filter = "none";

                offCtx.globalCompositeOperation = "destination-in";
                offCtx.drawImage(maskShapeCanvas, 0, 0);
                offCtx.globalCompositeOperation = "source-over";
                ctx.drawImage(maskOffCanvas, dx, dy, dw, dh);
              }
            } else {
              if (flipX || flipY) {
                ctx.translate(dx + dw / 2, dy + dh / 2);
                ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
                ctx.drawImage(drawSource, drawSx, drawSy, drawSw, drawSh, -dw / 2, -dh / 2, dw, dh);
              } else {
                ctx.drawImage(drawSource, drawSx, drawSy, drawSw, drawSh, dx, dy, dw, dh);
              }
            }
          }
          ctx.restore();
        }

        // 3. Text Overlays (Burned in with typography, animations & badges)
        for (let ti = 0; ti < textClips.length; ti++) {
          const txt = textClips[ti];
          if (time < txt.startTime || time > txt.startTime + txt.duration) continue;
          ctx.save();
          const elapsed = Math.max(0, time - (txt.startTime || 0));
          const animRaw = txt.animation || "none";
          const animStr = typeof animRaw === "string" ? animRaw : (animRaw.preset || animRaw.inPreset || animRaw.loopPreset || "none");
          const anim = String(animStr || "none").toLowerCase().replace(/[-_]/g, "");
          let animScale = 1.0;
          let animOffsetY = 0;
          if (anim === "bounce" && elapsed < 0.4) {
            animScale = 0.5 + Math.sin((elapsed / 0.4) * Math.PI) * 0.6;
          } else if ((anim === "slideup" || anim === "up") && elapsed < 0.4) {
            animOffsetY = (1 - Math.sin((elapsed / 0.4) * (Math.PI / 2))) * 40;
          } else if ((anim === "zoomin" || anim === "zoom") && elapsed < 0.4) {
            animScale = 0.4 + Math.sin((elapsed / 0.4) * (Math.PI / 2)) * 0.6;
          }

          const kf = interpolateClipKeyframes(txt, time, 50, 50);
          const fontSize = Math.round((txt.fontSize || 38) * (width / 360) * kf.scale * animScale);
          const posX = (kf.x / 100) * width;
          const posY = (kf.y / 100) * height + animOffsetY;

          ctx.globalAlpha = Math.max(0, Math.min(1, kf.opacity));
          if (kf.rotation) {
            ctx.translate(posX, posY);
            ctx.rotate((kf.rotation * Math.PI) / 180);
            ctx.translate(-posX, -posY);
          }

          const isItalic = Boolean(txt.italic || (txt.style && txt.style.fontStyle === "italic"));
          const isBold = Boolean(txt.bold || (txt.style && (txt.style.fontWeight === "bold" || txt.style.fontWeight === "800")));
          const fontFam = (txt.style && txt.style.fontFamily) || txt.fontFamily || "sans-serif";
          ctx.font = (isItalic ? "italic " : "") + (isBold ? "bold " : "") + fontSize + "px " + fontFam;
          ctx.textAlign = ((txt.style && txt.style.textAlign) || txt.textAlign || "center").toLowerCase();
          ctx.textBaseline = "middle";

          // Optional Background Badge
          if (txt.backgroundColor && txt.backgroundColor !== "transparent") {
            const textMetrics = ctx.measureText(txt.text || "");
            const padX = fontSize * 0.4;
            const padY = fontSize * 0.25;
            const bgW = textMetrics.width + padX * 2;
            const bgH = fontSize + padY * 2;
            ctx.fillStyle = txt.backgroundColor;
            const bx = txt.textAlign === "left" ? posX - padX : txt.textAlign === "right" ? posX - bgW + padX : posX - bgW / 2;
            const by = posY - bgH / 2;
            ctx.roundRect ? ctx.roundRect(bx, by, bgW, bgH, 12) : ctx.fillRect(bx, by, bgW, bgH);
            ctx.fill();
          }

          // Stroke Outline
          if (txt.strokeColor && (txt.strokeWidth || 0) > 0) {
            ctx.strokeStyle = txt.strokeColor;
            ctx.lineWidth = (txt.strokeWidth || 2) * (width / 360);
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.miterLimit = 2;
            ctx.strokeText(txt.text || "", posX, posY);
          }

          // Main Text Fill
          ctx.fillStyle = txt.color || "#FFFFFF";
          ctx.fillText(txt.text || "", posX, posY);
          ctx.restore();
        }

        // 4. Auto-Captions (TikTok Karaoke Style with Active Word Highlighting)
        for (let ci = 0; ci < captionClips.length; ci++) {
          const cap = captionClips[ci];
          if (time < cap.startTime || time > cap.startTime + cap.duration) continue;
          ctx.save();
          const capText = cap.text || "";
          const kf = interpolateClipKeyframes(cap, time, 50, 78);
          const rawFontSize = cap.fontSize || 18;
          const fontSize = Math.round(rawFontSize * (width / 360) * kf.scale);
          ctx.font = "800 " + fontSize + "px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const posX = (kf.x / 100) * width;
          const posY = (kf.y / 100) * height;

          ctx.globalAlpha = Math.max(0, Math.min(1, kf.opacity));
          if (kf.rotation) {
            ctx.translate(posX, posY);
            ctx.rotate((kf.rotation * Math.PI) / 180);
            ctx.translate(-posX, -posY);
          }

          // Background pill
          const textMetrics = ctx.measureText(capText);
          const padX = 14 * (width / 360);
          const padY = 8 * (width / 360);
          const boxW = textMetrics.width + padX * 2;
          const boxH = fontSize + padY * 2;
          ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
          ctx.roundRect ? ctx.roundRect(posX - boxW / 2, posY - boxH / 2, boxW, boxH, 16) : ctx.fillRect(posX - boxW / 2, posY - boxH / 2, boxW, boxH);
          ctx.fill();

          // Stroke & Neon Highlight
          ctx.strokeStyle = "#000000";
          ctx.lineWidth = 4 * (width / 360);
          ctx.lineJoin = "round";
          ctx.lineCap = "round";
          ctx.miterLimit = 2;
          ctx.strokeText(capText, posX, posY);
          ctx.fillStyle = cap.color || "#FFE600";
          ctx.fillText(capText, posX, posY);
          ctx.restore();
        }

        // 5. Sticker Overlays
        for (let si = 0; si < stickerClips.length; si++) {
          const st = stickerClips[si];
          if (time < st.startTime || time > st.startTime + st.duration) continue;
          ctx.save();
          const kf = interpolateClipKeyframes(st, time, 50, 50);
          const posX = (kf.x / 100) * width;
          const posY = (kf.y / 100) * height;
          const stScale = kf.scale * (width / 360);
          const label = st.char || st.name || st.emoji || "★";
          ctx.globalAlpha = Math.max(0, Math.min(1, kf.opacity));
          if (kf.rotation) {
            ctx.translate(posX, posY);
            ctx.rotate((kf.rotation * Math.PI) / 180);
            ctx.translate(-posX, -posY);
          }

          const stImg = mediaMap.get("sticker_" + st.id);
          if (stImg && stImg.complete && stImg.naturalWidth > 0) {
            const sw = stImg.naturalWidth * (stScale * 0.4);
            const sh = stImg.naturalHeight * (stScale * 0.4);
            ctx.drawImage(stImg, posX - sw / 2, posY - sh / 2, sw, sh);
          } else {
            ctx.font = Math.round(54 * stScale) + "px sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(label, posX, posY);
          }
          ctx.restore();
        }

        // 6. Effects Overlays
        for (let ei = 0; ei < effectClips.length; ei++) {
          const eff = effectClips[ei];
          if (time < eff.startTime || time > eff.startTime + eff.duration) continue;
          ctx.save();
          applyCanvasEffect(eff, time, width, height);
          ctx.restore();
        }

        ctx.restore();
      }

      function createDefaultAscJs(sampleRate, channels) {
        var rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
        var sfi = rates.indexOf(sampleRate);
        if (sfi < 0) sfi = 4;
        var aot = 2; // AAC-LC
        var ch = Math.max(1, Math.min(channels || 2, 7));
        var b0 = (aot << 3) | ((sfi >> 1) & 0x07);
        var b1 = ((sfi & 0x01) << 7) | (ch << 3);
        return new Uint8Array([b0, b1]);
      }

      function createEsdsPayloadJs(asc) {
        var decConfigLen = 15 + asc.length;
        var esDescLen = 3 + (2 + decConfigLen) + 3; // 23 + asc.length
        var esds = new Uint8Array(6 + esDescLen); // 29 + asc.length
        var v = new DataView(esds.buffer);
        esds[4] = 0x03;
        esds[5] = esDescLen;
        v.setUint16(6, 1);
        esds[8] = 0x00;
        esds[9] = 0x04;
        esds[10] = decConfigLen;
        esds[11] = 0x40; // Audio AAC
        esds[12] = 0x15;
        esds[13] = 0x00;
        esds[14] = 0x03;
        esds[15] = 0x00;
        v.setUint32(16, 256000);
        v.setUint32(20, 192000);
        esds[24] = 0x05;
        esds[25] = asc.length;
        esds.set(asc, 26);
        var slOffset = 26 + asc.length;
        esds[slOffset] = 0x06;
        esds[slOffset + 1] = 0x01;
        esds[slOffset + 2] = 0x02;
        return esds;
      }

      function muxMp4Fast(w, h, fps, samples, avcDesc, audioSamples, audioSampleRate, audioChannels, audioDesc) {
        function box(t, p) {
          var s = 8 + p.length;
          var b = new Uint8Array(s);
          var dv = new DataView(b.buffer);
          dv.setUint32(0, s);
          for (var i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i);
          b.set(p, 8);
          return b;
        }
        function container(t, kids) {
          var tot = 0;
          for (var i = 0; i < kids.length; i++) tot += kids[i].length;
          var b = new Uint8Array(tot);
          var off = 0;
          for (var i = 0; i < kids.length; i++) {
            b.set(kids[i], off);
            off += kids[i].length;
          }
          return box(t, b);
        }

        var ftyp = box("ftyp", new Uint8Array([
          0x69,0x73,0x6f,0x6d, 0,0,2,0, 0x69,0x73,0x6f,0x6d, 0x69,0x73,0x6f,0x32, 0x61,0x76,0x63,0x31, 0x6d,0x70,0x34,0x31
        ]));

        function isValidAvccJs(d) {
          var off = 0;
          var dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
          var count = 0;
          while (off + 4 <= d.length) {
            var nLen = dv.getUint32(off);
            if (nLen === 0 || off + 4 + nLen > d.length) return false;
            off += 4 + nLen;
            count++;
          }
          return count > 0 && off === d.length;
        }
        var formatted = [];
        var keyIndices = [];
        for (var i = 0; i < samples.length; i++) {
          var s = samples[i];
          var d = s.data;
          if (!isValidAvccJs(d)) {
            if (d.length >= 4 && d[0] === 0 && d[1] === 0 && d[2] === 0 && d[3] === 1) {
              var copy = new Uint8Array(d);
              new DataView(copy.buffer).setUint32(0, d.length - 4);
              d = copy;
            } else if (d.length >= 3 && d[0] === 0 && d[1] === 0 && d[2] === 1) {
              var copy = new Uint8Array(d.length + 1);
              new DataView(copy.buffer).setUint32(0, d.length - 3);
              copy.set(d.subarray(3), 4);
              d = copy;
            }
          }
          formatted.push(d);
          if (s.isKey) keyIndices.push(i + 1);
        }

        var hasAudio = audioSamples && audioSamples.length > 0;
        var mdatPayloadSize = 0;
        for (var i = 0; i < formatted.length; i++) mdatPayloadSize += formatted[i].length;
        if (hasAudio) {
          for (var i = 0; i < audioSamples.length; i++) mdatPayloadSize += audioSamples[i].data.length;
        }

        var mdatHead = new Uint8Array(8);
        new DataView(mdatHead.buffer).setUint32(0, 8 + mdatPayloadSize);
        mdatHead.set([0x6d, 0x64, 0x61, 0x74], 4);

        var mdatOffset = ftyp.length + 8;
        var chunkOffsets = [];
        var curOff = mdatOffset;
        for (var i = 0; i < formatted.length; i++) {
          chunkOffsets.push(curOff);
          curOff += formatted[i].length;
        }

        var audioChunkOffsets = [];
        if (hasAudio) {
          for (var i = 0; i < audioSamples.length; i++) {
            audioChunkOffsets.push(curOff);
            curOff += audioSamples[i].data.length;
          }
        }

        var timescale = fps * 1000;
        var sampleDuration = 1000;
        var totalVideoDuration = formatted.length * sampleDuration;
        var dur = totalVideoDuration;

        var mvhdP = new Uint8Array(100);
        var mv = new DataView(mvhdP.buffer);
        mv.setUint32(12, timescale);
        mv.setUint32(16, dur);
        mv.setUint32(20, 0x00010000);
        mv.setUint16(24, 0x0100);
        mv.setUint32(36, 0x00010000);
        mv.setUint32(52, 0x00010000);
        mv.setUint32(84, 0x40000000);
        mv.setUint32(96, hasAudio ? 3 : 2);
        var mvhd = box("mvhd", mvhdP);

        var tkhdP = new Uint8Array(84);
        var tv = new DataView(tkhdP.buffer);
        tkhdP[3] = 3;
        tv.setUint32(12, 1);
        tv.setUint32(20, dur);
        tv.setUint32(36, 0x00010000);
        tv.setUint32(52, 0x00010000);
        tv.setUint32(68, 0x40000000);
        tv.setUint32(76, w << 16);
        tv.setUint32(80, h << 16);
        var tkhd = box("tkhd", tkhdP);

        var mdhdP = new Uint8Array(24);
        var mdv = new DataView(mdhdP.buffer);
        mdv.setUint32(12, timescale);
        mdv.setUint32(16, totalVideoDuration);
        mdv.setUint16(20, 0x55c4);
        var mdhd = box("mdhd", mdhdP);

        var hdlrP = new Uint8Array(37);
        hdlrP.set([0x76, 0x69, 0x64, 0x65], 8);
        var hdlr = box("hdlr", hdlrP);

        var vmhdP = new Uint8Array(12);
        vmhdP[3] = 1;
        var vmhd = box("vmhd", vmhdP);

        var urlB = box("url ", new Uint8Array([0,0,0,1]));
        var drefP = new Uint8Array(8 + urlB.length);
        new DataView(drefP.buffer).setUint32(4, 1);
        drefP.set(urlB, 8);
        var dinf = container("dinf", [box("dref", drefP)]);

        var avccData = avcDesc || new Uint8Array([1, 0x42, 0xc0, 0x1f, 0xff, 0xe1, 0, 13, 0x67, 0x42, 0xc0, 0x1f, 0xda, 1, 0x40, 0x16, 0xe8, 6, 0xd0, 0xa1, 0x35, 1, 0, 4, 0x68, 0xce, 0x3c, 0x80]);
        var avcc = box("avcC", avccData);

        var avc1P = new Uint8Array(78 + avcc.length);
        var av1v = new DataView(avc1P.buffer);
        av1v.setUint16(6, 1);
        av1v.setUint16(24, w);
        av1v.setUint16(26, h);
        av1v.setUint32(28, 0x00480000);
        av1v.setUint32(32, 0x00480000);
        av1v.setUint16(40, 1);
        av1v.setUint16(74, 0x0018);
        av1v.setInt16(76, -1);
        avc1P.set(avcc, 78);
        var avc1 = box("avc1", avc1P);

        var stsdP = new Uint8Array(8 + avc1.length);
        new DataView(stsdP.buffer).setUint32(4, 1);
        stsdP.set(avc1, 8);
        var stsd = box("stsd", stsdP);

        var sttsP = new Uint8Array(16);
        var sttsv = new DataView(sttsP.buffer);
        sttsv.setUint32(4, 1);
        sttsv.setUint32(8, formatted.length);
        sttsv.setUint32(12, 1000);
        var stts = box("stts", sttsP);

        var stssP = new Uint8Array(8 + keyIndices.length * 4);
        var stssv = new DataView(stssP.buffer);
        stssv.setUint32(4, keyIndices.length);
        for (var k = 0; k < keyIndices.length; k++) stssv.setUint32(8 + k * 4, keyIndices[k]);
        var stss = box("stss", stssP);

        var stscP = new Uint8Array(20);
        var stscv = new DataView(stscP.buffer);
        stscv.setUint32(4, 1);
        stscv.setUint32(8, 1);
        stscv.setUint32(12, 1);
        stscv.setUint32(16, 1);
        var stsc = box("stsc", stscP);

        var stszP = new Uint8Array(12 + formatted.length * 4);
        var stszv = new DataView(stszP.buffer);
        stszv.setUint32(8, formatted.length);
        for (var s = 0; s < formatted.length; s++) stszv.setUint32(12 + s * 4, formatted[s].length);
        var stsz = box("stsz", stszP);

        var stcoP = new Uint8Array(8 + chunkOffsets.length * 4);
        var stcov = new DataView(stcoP.buffer);
        stcov.setUint32(4, chunkOffsets.length);
        for (var c = 0; c < chunkOffsets.length; c++) stcov.setUint32(8 + c * 4, chunkOffsets[c]);
        var stco = box("stco", stcoP);

        var stblKids = [stsd, stts];
        if (keyIndices.length > 0) stblKids.push(stss);
        stblKids.push(stsc, stsz, stco);
        var stbl = container("stbl", stblKids);
        var minf = container("minf", [vmhd, dinf, stbl]);
        var mdia = container("mdia", [mdhd, hdlr, minf]);
        var trak = container("trak", [tkhd, mdia]);

        var moovKids = [mvhd, trak];

        // 5. Audio trak (AAC mp4a)
        if (hasAudio) {
          var aRate = audioSampleRate || 44100;
          var aChan = audioChannels || 2;
          var aDuration = audioSamples.length * 1024;

          var aTkhdP = new Uint8Array(84);
          var aTv = new DataView(aTkhdP.buffer);
          aTkhdP[3] = 3;
          aTv.setUint32(12, 2); // track_id = 2
          aTv.setUint32(20, dur);
          aTv.setUint16(44, 0x0100);
          aTv.setUint32(36, 0x00010000);
          aTv.setUint32(52, 0x00010000);
          aTv.setUint32(68, 0x40000000);
          var aTkhd = box("tkhd", aTkhdP);

          var aMdhdP = new Uint8Array(24);
          var aMdv = new DataView(aMdhdP.buffer);
          aMdv.setUint32(12, aRate);
          aMdv.setUint32(16, aDuration);
          aMdv.setUint16(20, 0x55c4);
          var aMdhd = box("mdhd", aMdhdP);

          var aHdlrP = new Uint8Array(37);
          aHdlrP.set([0x73, 0x6f, 0x75, 0x6e], 8); // "soun"
          var aHdlrName = "FastArt Audio";
          for (var i = 0; i < aHdlrName.length; i++) aHdlrP[24 + i] = aHdlrName.charCodeAt(i);
          var aHdlr = box("hdlr", aHdlrP);

          var smhd = box("smhd", new Uint8Array(8));

          var esdsP;
          if (audioDesc && audioDesc.length > 10) {
            esdsP = audioDesc;
          } else {
            var asc = (audioDesc && audioDesc.length > 0) ? audioDesc : createDefaultAscJs(aRate, aChan);
            esdsP = createEsdsPayloadJs(asc);
          }
          var esds = box("esds", esdsP);

          var mp4aP = new Uint8Array(28 + esds.length);
          var mp4av = new DataView(mp4aP.buffer);
          mp4av.setUint16(6, 1);
          mp4av.setUint16(16, aChan);
          mp4av.setUint16(18, 16);
          mp4av.setUint32(24, Math.round(aRate * 65536));
          mp4aP.set(esds, 28);
          var mp4a = box("mp4a", mp4aP);

          var aStsdP = new Uint8Array(8 + mp4a.length);
          new DataView(aStsdP.buffer).setUint32(4, 1);
          aStsdP.set(mp4a, 8);
          var aStsd = box("stsd", aStsdP);

          var aSttsP = new Uint8Array(16);
          var aSttsv = new DataView(aSttsP.buffer);
          aSttsv.setUint32(4, 1);
          aSttsv.setUint32(8, audioSamples.length);
          aSttsv.setUint32(12, 1024);
          var aStts = box("stts", aSttsP);

          var aStscP = new Uint8Array(20);
          var aStscv = new DataView(aStscP.buffer);
          aStscv.setUint32(4, 1);
          aStscv.setUint32(8, 1);
          aStscv.setUint32(12, 1);
          aStscv.setUint32(16, 1);
          var aStsc = box("stsc", aStscP);

          var aStszP = new Uint8Array(12 + audioSamples.length * 4);
          var aStszv = new DataView(aStszP.buffer);
          aStszv.setUint32(8, audioSamples.length);
          for (var i = 0; i < audioSamples.length; i++) {
            aStszv.setUint32(12 + i * 4, audioSamples[i].data.length);
          }
          var aStsz = box("stsz", aStszP);

          var aStcoP = new Uint8Array(8 + audioChunkOffsets.length * 4);
          var aStcov = new DataView(aStcoP.buffer);
          aStcov.setUint32(4, audioChunkOffsets.length);
          for (var i = 0; i < audioChunkOffsets.length; i++) {
            aStcov.setUint32(8 + i * 4, audioChunkOffsets[i]);
          }
          var aStco = box("stco", aStcoP);

          var aStbl = container("stbl", [aStsd, aStts, aStsc, aStsz, aStco]);
          var aMinf = container("minf", [smhd, dinf, aStbl]);
          var aMdia = container("mdia", [aMdhd, aHdlr, aMinf]);
          var aTrak = container("trak", [aTkhd, aMdia]);
          moovKids.push(aTrak);
        }

        var moov = container("moov", moovKids);

        var finalSize = ftyp.length + 8 + mdatPayloadSize + moov.length;
        var out = new Uint8Array(finalSize);
        var off = 0;
        out.set(ftyp, off); off += ftyp.length;
        out.set(mdatHead, off); off += 8;
        for (var i = 0; i < formatted.length; i++) {
          out.set(formatted[i], off);
          off += formatted[i].length;
          formatted[i] = null;
          if (samples[i]) samples[i].data = null;
        }
        if (hasAudio) {
          for (var i = 0; i < audioSamples.length; i++) {
            out.set(audioSamples[i].data, off);
            off += audioSamples[i].data.length;
            audioSamples[i].data = null;
          }
        }
        out.set(moov, off);
        return out;
      }

      function patchMediaContainerDuration(bytes, durationSec) {
        if (!bytes || bytes.length < 16 || !durationSec || durationSec <= 0) return bytes;

        // 1. MP4 Container duration patch
        var isMp4 = false;
        for (var i = 4; i <= Math.min(bytes.length - 4, 64); i++) {
          if (bytes[i] === 0x66 && bytes[i+1] === 0x74 && bytes[i+2] === 0x79 && bytes[i+3] === 0x70) {
            isMp4 = true;
            break;
          }
        }

        if (isMp4) {
          try {
            var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            var offset = 0;
            var fileLen = bytes.length;
            var moovOffset = -1;
            var moovSize = 0;

            while (offset + 8 <= fileLen) {
              var boxSize = dv.getUint32(offset);
              var boxType = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
              if (boxSize === 1 && offset + 16 <= fileLen) {
                var high = dv.getUint32(offset + 8);
                var low = dv.getUint32(offset + 12);
                boxSize = high * 4294967296 + low;
                if (boxType === "moov") { moovOffset = offset + 16; moovSize = boxSize - 16; break; }
                offset += boxSize;
              } else if (boxSize >= 8) {
                if (boxType === "moov") { moovOffset = offset + 8; moovSize = boxSize - 8; break; }
                offset += boxSize;
              } else {
                break;
              }
            }

            if (moovOffset >= 0) {
              var moovEnd = Math.min(fileLen, moovOffset + moovSize);

              // PASS 1: Find mvhd timescale and detect if MP4 is fragmented (has mvex or moof)
              var movieTimescale = 1000;
              var foundMovieTimescale = false;
              var isFragmented = false;

              function findMvhdAndMvex(start, end) {
                var cur = start;
                while (cur + 8 <= end) {
                  var bSize = dv.getUint32(cur);
                  var bType = String.fromCharCode(bytes[cur + 4], bytes[cur + 5], bytes[cur + 6], bytes[cur + 7]);
                  var headerLen = 8;
                  if (bSize === 1 && cur + 16 <= end) {
                    var h = dv.getUint32(cur + 8);
                    var l = dv.getUint32(cur + 12);
                    bSize = h * 4294967296 + l;
                    headerLen = 16;
                  } else if (bSize < 8) {
                    break;
                  }
                  var bEnd = Math.min(end, cur + bSize);

                  if (bType === "mvhd") {
                    var v = bytes[cur + headerLen];
                    if (v === 0 && cur + headerLen + 16 <= bEnd) {
                      var ts = dv.getUint32(cur + headerLen + 12);
                      if (ts > 0) { movieTimescale = ts; foundMovieTimescale = true; }
                    } else if (v === 1 && cur + headerLen + 24 <= bEnd) {
                      var ts = dv.getUint32(cur + headerLen + 20);
                      if (ts > 0) { movieTimescale = ts; foundMovieTimescale = true; }
                    }
                  } else if (bType === "mvex") {
                    isFragmented = true;
                  } else if (bType === "trak" || bType === "mdia" || bType === "minf") {
                    findMvhdAndMvex(cur + headerLen, bEnd);
                  }
                  cur += bSize;
                }
              }

              findMvhdAndMvex(moovOffset, moovEnd);

              // Check top-level boxes for 'moof' fragments
              if (!isFragmented) {
                var off = 0;
                while (off + 8 <= fileLen) {
                  var bSize = dv.getUint32(off);
                  var bType = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
                  if (bType === "moof") {
                    isFragmented = true;
                    break;
                  }
                  if (bSize === 1 && off + 16 <= fileLen) {
                    var h = dv.getUint32(off + 8);
                    var l = dv.getUint32(off + 12);
                    bSize = h * 4294967296 + l;
                  } else if (bSize < 8) {
                    break;
                  }
                  off += bSize;
                }
              }

              // PASS 2: Patch mvhd, tkhd, mdhd, and mehd with correct timescales & 64-bit offsets
              function scanBoxes(start, end) {
                var cur = start;
                while (cur + 8 <= end) {
                  var bSize = dv.getUint32(cur);
                  var bType = String.fromCharCode(bytes[cur + 4], bytes[cur + 5], bytes[cur + 6], bytes[cur + 7]);
                  var headerLen = 8;
                  if (bSize === 1 && cur + 16 <= end) {
                    var h = dv.getUint32(cur + 8);
                    var l = dv.getUint32(cur + 12);
                    bSize = h * 4294967296 + l;
                    headerLen = 16;
                  } else if (bSize < 8) {
                    break;
                  }
                  var bEnd = Math.min(end, cur + bSize);

                  if (bType === "mvhd") {
                    var v = bytes[cur + headerLen];
                    var dur = Math.round(durationSec * movieTimescale);
                    if (v === 0 && cur + headerLen + 20 <= bEnd) {
                      dv.setUint32(cur + headerLen + 16, dur);
                    } else if (v === 1 && cur + headerLen + 32 <= bEnd) {
                      dv.setUint32(cur + headerLen + 24, Math.floor(dur / 4294967296));
                      dv.setUint32(cur + headerLen + 28, dur >>> 0);
                    }
                  } else if (bType === "tkhd") {
                    var v = bytes[cur + headerLen];
                    // CRITICAL ISO/IEC 14496-12 RULE:
                    // In fragmented MP4 (fMP4 with mvex/moof), tkhd duration in moov MUST be 0.
                    // If set to durationSec, demuxers (AVFoundation, QuickTime, VLC, Chromium) compute:
                    //   Track Duration = (tkhd moov duration) + sum(moof fragment durations)
                    // which DOUBLES the presentation duration and freezes on the last frame for the 2nd half!
                    var dur = isFragmented ? 0 : Math.round(durationSec * movieTimescale);
                    if (v === 0 && cur + headerLen + 24 <= bEnd) {
                      dv.setUint32(cur + headerLen + 20, dur);
                    } else if (v === 1 && cur + headerLen + 36 <= bEnd) {
                      dv.setUint32(cur + headerLen + 28, Math.floor(dur / 4294967296));
                      dv.setUint32(cur + headerLen + 32, dur >>> 0);
                    }
                  } else if (bType === "mdhd") {
                    var v = bytes[cur + headerLen];
                    // In fragmented MP4, media samples reside inside moof fragments, so mdhd duration in moov must be 0.
                    var mdTimescale = dv.getUint32(cur + headerLen + (v === 0 ? 12 : 20));
                    var mdDur = (isFragmented || !mdTimescale || mdTimescale <= 0) ? 0 : Math.round(durationSec * mdTimescale);
                    if (v === 0 && cur + headerLen + 20 <= bEnd) {
                      dv.setUint32(cur + headerLen + 16, mdDur);
                    } else if (v === 1 && cur + headerLen + 32 <= bEnd) {
                      dv.setUint32(cur + headerLen + 24, Math.floor(mdDur / 4294967296));
                      dv.setUint32(cur + headerLen + 28, mdDur >>> 0);
                    }
                  } else if (bType === "mehd") {
                    var v = bytes[cur + headerLen];
                    var dur = Math.round(durationSec * movieTimescale);
                    if (v === 0 && cur + headerLen + 8 <= bEnd) {
                      dv.setUint32(cur + headerLen + 4, dur);
                    } else if (v === 1 && cur + headerLen + 12 <= bEnd) {
                      dv.setUint32(cur + headerLen + 4, Math.floor(dur / 4294967296));
                      dv.setUint32(cur + headerLen + 8, dur >>> 0);
                    }
                  } else if (bType === "trak" || bType === "mdia" || bType === "minf" || bType === "mvex") {
                    scanBoxes(cur + headerLen, bEnd);
                  }
                  cur += bSize;
                }
              }
              scanBoxes(moovOffset, moovEnd);
            }
            return bytes;
          } catch (e) {
            console.warn("[mobileWebBridge] MP4 duration patch error:", e);
            return bytes;
          }
        }

        // 2. WebM Container duration patch
        var isWebM = bytes[0] === 0x1A && bytes[1] === 0x45 && bytes[2] === 0xDF && bytes[3] === 0xA3;
        if (isWebM) {
          try {
            var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            var pos = 0;
            var fileLen = bytes.length;

            function readEbmlId(p) {
              if (p >= fileLen) return null;
              var b0 = bytes[p];
              if (b0 & 0x80) return { id: b0, length: 1 };
              if (b0 & 0x40 && p + 1 < fileLen) return { id: (b0 << 8) | bytes[p + 1], length: 2 };
              if (b0 & 0x20 && p + 2 < fileLen) return { id: (b0 << 16) | (bytes[p + 1] << 8) | bytes[p + 2], length: 3 };
              if (b0 & 0x10 && p + 3 < fileLen) return { id: ((b0 << 24) >>> 0) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3], length: 4 };
              return null;
            }

            function readVint(p) {
              if (p >= fileLen) return null;
              var b0 = bytes[p];
              var mask = 0x80;
              var len = 1;
              while (len <= 8 && !(b0 & mask)) {
                mask >>= 1;
                len++;
              }
              if (len > 8 || p + len > fileLen) return null;
              var val = b0 & (mask - 1);
              for (var i = 1; i < len; i++) {
                val = (val * 256) + bytes[p + i];
              }
              return { value: val, length: len };
            }

            var ebmlId = readEbmlId(pos);
            if (!ebmlId || ebmlId.id !== 0x1A45DFA3) return bytes;
            pos += ebmlId.length;
            var ebmlSize = readVint(pos);
            if (!ebmlSize) return bytes;
            pos += ebmlSize.length + ebmlSize.value;

            var segId = readEbmlId(pos);
            if (!segId || segId.id !== 0x18538067) return bytes;
            pos += segId.length;
            var segSizePos = pos;
            var segSize = readVint(pos);
            if (!segSize) return bytes;
            pos += segSize.length;
            var segDataStart = pos;

            var infoPos = -1;
            var infoDataPos = -1;
            var infoDataSize = -1;
            var infoVintPos = -1;
            var infoVintLen = -1;
            var seekHeadPos = -1;
            var seekHeadEnd = -1;

            while (pos + 4 < fileLen) {
              var elId = readEbmlId(pos);
              if (!elId) break;
              if (elId.id === 0x114D9B74) {
                seekHeadPos = pos;
                var v = readVint(pos + elId.length);
                if (v) seekHeadEnd = pos + elId.length + v.length + v.value;
                pos += elId.length + (v ? v.length + v.value : 0);
              } else if (elId.id === 0x1549A966) {
                infoPos = pos;
                infoVintPos = pos + elId.length;
                var v = readVint(infoVintPos);
                if (v) {
                  infoVintLen = v.length;
                  infoDataPos = infoVintPos + v.length;
                  infoDataSize = v.value;
                }
                break;
              } else if (elId.id === 0x1F43B675 || elId.id === 0x1654AE6B) {
                break;
              } else {
                var v = readVint(pos + elId.length);
                if (!v) break;
                pos += elId.length + v.length + v.value;
              }
            }

            if (infoDataPos >= 0) {
              var infoEnd = Math.min(fileLen, infoDataPos + infoDataSize);
              var timecodeScale = 1000000;
              var durOffset = -1;
              var durSize = 0;
              var voidOffset = -1;
              var voidSize = 0;

              var ip = infoDataPos;
              while (ip < infoEnd) {
                var subId = readEbmlId(ip);
                if (!subId) break;
                var sv = readVint(ip + subId.length);
                if (!sv) break;
                var valPos = ip + subId.length + sv.length;

                if (subId.id === 0x2AD7B1) {
                  var tc = 0;
                  for (var k = 0; k < sv.value; k++) tc = (tc * 256) + bytes[valPos + k];
                  if (tc > 0) timecodeScale = tc;
                } else if (subId.id === 0x4489) {
                  durOffset = valPos;
                  durSize = sv.value;
                } else if (subId.id === 0xEC) {
                  voidOffset = ip;
                  voidSize = subId.length + sv.length + sv.value;
                }
                ip = valPos + sv.value;
              }

              var durationInScale = (durationSec * 1000000000) / timecodeScale;

              if (durOffset >= 0) {
                if (durSize === 4) {
                  dv.setFloat32(durOffset, durationInScale);
                  return bytes;
                } else if (durSize === 8) {
                  dv.setFloat64(durOffset, durationInScale);
                  return bytes;
                }
              }

              if (voidOffset >= 0 && voidSize >= 7) {
                if (voidSize >= 11) {
                  bytes[voidOffset] = 0x44;
                  bytes[voidOffset + 1] = 0x89;
                  bytes[voidOffset + 2] = 0x88;
                  dv.setFloat64(voidOffset + 3, durationInScale);
                  var rem = voidSize - 11;
                  if (rem >= 2) {
                    bytes[voidOffset + 11] = 0xEC;
                    bytes[voidOffset + 12] = 0x80 | (rem - 2);
                  }
                  return bytes;
                } else {
                  bytes[voidOffset] = 0x44;
                  bytes[voidOffset + 1] = 0x89;
                  bytes[voidOffset + 2] = 0x84;
                  dv.setFloat32(voidOffset + 3, durationInScale);
                  var rem = voidSize - 7;
                  if (rem >= 2) {
                    bytes[voidOffset + 7] = 0xEC;
                    bytes[voidOffset + 8] = 0x80 | (rem - 2);
                  }
                  return bytes;
                }
              }

              var durBytes = new Uint8Array(11);
              durBytes[0] = 0x44;
              durBytes[1] = 0x89;
              durBytes[2] = 0x88;
              new DataView(durBytes.buffer).setFloat64(3, durationInScale);
              var injectLen = durBytes.length;

              var newInfoDataSize = infoDataSize + injectLen;
              var newBytes;

              if (infoVintLen === 1 && newInfoDataSize <= 127) {
                newBytes = new Uint8Array(bytes.length + injectLen);
                newBytes.set(bytes.subarray(0, infoEnd), 0);
                newBytes.set(durBytes, infoEnd);
                newBytes.set(bytes.subarray(infoEnd), infoEnd + injectLen);
                newBytes[infoVintPos] = 0x80 | newInfoDataSize;
              } else {
                var bCount = 1;
                var limit = 127;
                while (bCount <= 8 && newInfoDataSize > limit) {
                  bCount++;
                  limit = (limit << 7) | 0x7F;
                }
                var vBuf = new Uint8Array(bCount);
                var remVal = newInfoDataSize;
                var flag = 1 << (7 - (bCount - 1));
                vBuf[0] = flag | Math.floor(remVal / Math.pow(256, bCount - 1));
                for (var i = 1; i < bCount; i++) {
                  vBuf[i] = Math.floor(remVal / Math.pow(256, bCount - 1 - i)) % 256;
                }
                var deltaVint = bCount - infoVintLen;
                newBytes = new Uint8Array(bytes.length + injectLen + deltaVint);
                newBytes.set(bytes.subarray(0, infoVintPos), 0);
                newBytes.set(vBuf, infoVintPos);
                newBytes.set(bytes.subarray(infoDataPos, infoEnd), infoVintPos + bCount);
                newBytes.set(durBytes, infoVintPos + bCount + infoDataSize);
                newBytes.set(bytes.subarray(infoEnd), infoVintPos + bCount + newInfoDataSize);
              }

              var totalShift = newBytes.length - bytes.length;

              if (seekHeadPos >= 0 && seekHeadEnd > seekHeadPos) {
                var sp = seekHeadPos;
                var shId = readEbmlId(sp);
                if (shId) {
                  sp += shId.length;
                  var shv = readVint(sp);
                  if (shv) {
                    sp += shv.length;
                    var shLimit = sp + shv.value;
                    while (sp + 4 < shLimit) {
                      var sid = readEbmlId(sp);
                      if (!sid) break;
                      var sv = readVint(sp + sid.length);
                      if (!sv) break;
                      var seekContentStart = sp + sid.length + sv.length;
                      var nextSeek = seekContentStart + sv.value;

                      if (sid.id === 0x4DBB) {
                        var kp = seekContentStart;
                        var sPosOffset = -1;
                        var sPosLen = 0;
                        while (kp < nextSeek) {
                          var kid = readEbmlId(kp);
                          if (!kid) break;
                          var kv = readVint(kp + kid.length);
                          if (!kv) break;
                          var kvalPos = kp + kid.length + kv.length;
                          if (kid.id === 0x53AC) {
                            sPosOffset = kvalPos;
                            sPosLen = kv.value;
                          }
                          kp = kvalPos + kv.value;
                        }
                        if (sPosOffset >= 0 && sPosLen > 0 && sPosLen <= 8) {
                          var curPos = 0;
                          for (var b = 0; b < sPosLen; b++) curPos = (curPos * 256) + newBytes[sPosOffset + b];
                          if (curPos >= (infoPos - segDataStart)) {
                            curPos += totalShift;
                            for (var b = sPosLen - 1; b >= 0; b--) {
                              newBytes[sPosOffset + b] = curPos % 256;
                              curPos = Math.floor(curPos / 256);
                            }
                          }
                        }
                      }
                      sp = nextSeek;
                    }
                  }
                }
              }

              if (segSize && segSize.length <= 8) {
                var isUnknown = segSize.length === 8 &&
                  bytes[segSizePos] === 0x01 &&
                  bytes[segSizePos + 1] === 0xFF &&
                  bytes[segSizePos + 2] === 0xFF &&
                  bytes[segSizePos + 3] === 0xFF &&
                  bytes[segSizePos + 4] === 0xFF &&
                  bytes[segSizePos + 5] === 0xFF &&
                  bytes[segSizePos + 6] === 0xFF &&
                  bytes[segSizePos + 7] === 0xFF;
                if (!isUnknown && segSize.value > 0) {
                  var curSegVal = segSize.value + totalShift;
                  var maskByte = 1 << (7 - (segSize.length - 1));
                  for (var b = segSize.length - 1; b >= 0; b--) {
                    if (b === 0) {
                      newBytes[segSizePos + b] = maskByte | (curSegVal % maskByte);
                    } else {
                      newBytes[segSizePos + b] = curSegVal % 256;
                      curSegVal = Math.floor(curSegVal / 256);
                    }
                  }
                }
              }

              return newBytes;
            }
            return bytes;
          } catch (e) {
            console.warn("[mobileWebBridge] WebM duration patch error:", e);
            return bytes;
          }
        }

        return bytes;
      }

      function convertMp4ToAudioOnlyBuffer(buffer) {
        try {
          var bytes = new Uint8Array(buffer);
          var view = new DataView(buffer);
          var len = bytes.length;
          var offset = 0;
          var moovFound = false;
          while (offset + 8 <= len) {
            var boxSize = view.getUint32(offset);
            var boxType = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
            if (boxSize === 1 && offset + 16 <= len) {
              var hi = view.getUint32(offset + 8);
              var lo = view.getUint32(offset + 12);
              boxSize = hi * 4294967296 + lo;
            } else if (boxSize === 0) {
              boxSize = len - offset;
            }
            if (boxSize < 8 || offset + boxSize > len) break;
            if (boxType === "ftyp" && offset + 12 <= len) {
              bytes[offset + 8] = 0x4d; bytes[offset + 9] = 0x34; bytes[offset + 10] = 0x41; bytes[offset + 11] = 0x20;
            }
            if (boxType === "moov") {
              moovFound = true;
              var moovEnd = offset + boxSize;
              var subOffset = offset + 8;
              while (subOffset + 8 <= moovEnd) {
                var subSize = view.getUint32(subOffset);
                var subType = String.fromCharCode(bytes[subOffset + 4], bytes[subOffset + 5], bytes[subOffset + 6], bytes[subOffset + 7]);
                if (subSize < 8 || subOffset + subSize > moovEnd) break;
                if (subType === "trak") {
                  var trakEnd = subOffset + subSize;
                  var isVideoTrack = false;
                  var innerOffset = subOffset + 8;
                  while (innerOffset + 8 <= trakEnd) {
                    var inSize = view.getUint32(innerOffset);
                    var inType = String.fromCharCode(bytes[innerOffset + 4], bytes[innerOffset + 5], bytes[innerOffset + 6], bytes[innerOffset + 7]);
                    if (inSize < 8 || innerOffset + inSize > trakEnd) break;
                    if (inType === "mdia") {
                      var mdiaEnd = innerOffset + inSize;
                      var mdiaOffset = innerOffset + 8;
                      while (mdiaOffset + 8 <= mdiaEnd) {
                        var mSize = view.getUint32(mdiaOffset);
                        var mType = String.fromCharCode(bytes[mdiaOffset + 4], bytes[mdiaOffset + 5], bytes[mdiaOffset + 6], bytes[mdiaOffset + 7]);
                        if (mSize < 8 || mdiaOffset + mSize > mdiaEnd) break;
                        if (mType === "hdlr" && mdiaOffset + 20 <= mdiaEnd) {
                          var hdlrType = String.fromCharCode(bytes[mdiaOffset + 16], bytes[mdiaOffset + 17], bytes[mdiaOffset + 18], bytes[mdiaOffset + 19]);
                          if (hdlrType === "vide") { isVideoTrack = true; }
                          break;
                        }
                        mdiaOffset += mSize;
                      }
                    }
                    innerOffset += inSize;
                  }
                  if (isVideoTrack) {
                    bytes[subOffset + 4] = 0x66; bytes[subOffset + 5] = 0x72; bytes[subOffset + 6] = 0x65; bytes[subOffset + 7] = 0x65;
                  }
                }
                subOffset += subSize;
              }
            }
            offset += boxSize;
          }
          if (moovFound) return buffer;
        } catch (e) {}
        return null;
      }

      function scheduleAudioBuffer(ctx, buffer, clip) {
        var src = ctx.createBufferSource();
        src.buffer = buffer;
        var gain = ctx.createGain();

        var isMuted = clip.muted || clip.isMuted;
        var rawVol = clip.volume !== undefined ? clip.volume : 1.0;
        var baseVol = isMuted ? 0 : (rawVol > 2 ? rawVol / 100 : Math.max(0, rawVol));
        gain.gain.value = baseVol;

        var startTime = Math.max(0, clip.startTime || 0);
        var trimIn = Math.max(0, clip.trimIn || 0);
        var speed = Math.max(0.1, Math.min(16, clip.speed || 1.0));
        var duration = clip.duration || (buffer.duration - trimIn) / speed;

        src.playbackRate.value = speed;

        if (clip.fadeInDuration && clip.fadeInDuration > 0) {
          gain.gain.setValueAtTime(0, startTime);
          gain.gain.linearRampToValueAtTime(baseVol, Math.min(startTime + duration, startTime + clip.fadeInDuration));
        }

        if (clip.fadeOutDuration && clip.fadeOutDuration > 0) {
          var fadeStart = Math.max(startTime, startTime + duration - clip.fadeOutDuration);
          gain.gain.setValueAtTime(baseVol, fadeStart);
          gain.gain.linearRampToValueAtTime(0, startTime + duration);
        }

        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(startTime, trimIn, duration);
      }

      async function seekVideoElementSafelyJs(el, targetTime, maxTol) {
        if (!el || el.error || el.__seekDisabled) return;
        var tol = maxTol || 0.02;
        if (Math.abs(el.currentTime - targetTime) <= tol) return;
        if (el.readyState < 2) {
          await new Promise(function(resolve) {
            var done = false;
            var onR = function() {
              if (!done) { done = true; el.removeEventListener("loadeddata", onR); el.removeEventListener("canplay", onR); resolve(); }
            };
            el.addEventListener("loadeddata", onR);
            el.addEventListener("canplay", onR);
            setTimeout(function() {
              if (!done) {
                done = true;
                if (el.readyState < 1) el.__seekDisabled = true;
                resolve();
              }
            }, 400);
          });
        }
        if (el.__seekDisabled) return;
        if (el.seeking) {
          await new Promise(function(resolve) {
            var done = false;
            var onS = function() {
              if (!done) { done = true; el.removeEventListener("seeked", onS); resolve(); }
            };
            el.addEventListener("seeked", onS);
            setTimeout(onS, 500);
          });
        }
        if (Math.abs(el.currentTime - targetTime) <= tol) return;
        await new Promise(function(resolve) {
          var done = false;
          var onS = function() {
            if (!done) { done = true; el.removeEventListener("seeked", onS); resolve(); }
          };
          el.addEventListener("seeked", onS);
          try { el.currentTime = targetTime; } catch(e) { onS(); }
          setTimeout(onS, 600);
        });
      }

      async function mixAndEncodeAudio(durationSec) {
        var AudioEncoderClass = window.AudioEncoder;
        var AudioDataClass = window.AudioData;
        var AudioCtxClass = window.AudioContext || window.webkitAudioContext;
        var OfflineCtxClass = window.OfflineAudioContext || window.webkitOfflineAudioContext;

        var hasAudio = audioClips.length > 0 || videoClips.some(function(v) {
          return v.type === "video" && !v.muted && !v.isMuted && (v.volume === undefined || v.volume > 0);
        });

        if (!hasAudio || !AudioEncoderClass || !AudioDataClass || !AudioCtxClass || !OfflineCtxClass) {
          return { audioSamples: [], audioDescription: null, audioSampleRate: 44100, audioChannels: 2 };
        }

        try {
          var aConfig = {
            codec: "mp4a.40.2",
            sampleRate: 44100,
            numberOfChannels: 2,
            bitrate: 192000
          };
          var sup = await AudioEncoderClass.isConfigSupported(aConfig);
          if (!sup || !sup.supported) {
            return { audioSamples: [], audioDescription: null, audioSampleRate: 44100, audioChannels: 2 };
          }

          var audioSamples = [];
          var audioDescription = null;
          var aEncoder = new AudioEncoderClass({
            output: function(chunk, meta) {
              var buf = new Uint8Array(chunk.byteLength);
              chunk.copyTo(buf);
              if (meta && meta.decoderConfig && meta.decoderConfig.description) {
                audioDescription = new Uint8Array(meta.decoderConfig.description);
              }
              audioSamples.push({
                data: buf,
                timestampUs: chunk.timestamp,
                durationUs: chunk.duration
              });
            },
            error: function(e) {
              console.warn("[mobileWebBridge] AudioEncoder error:", e);
            }
          });
          aEncoder.configure(aConfig);

          var sampleRate = 44100;
          var totalAudioFrames = Math.max(1, Math.ceil(durationSec * sampleRate));
          var offlineCtx = new OfflineCtxClass(2, totalAudioFrames, sampleRate);
          var audioCtx = new AudioCtxClass();

          var MAX_AUDIO_DECODE_BYTES = 150 * 1024 * 1024;
          async function fetchArrayBufferSafely(url) {
            if (!url) return null;
            try {
              var resp = await fetch(url);
              if (resp.ok) {
                var cl = Number(resp.headers && resp.headers.get ? resp.headers.get("content-length") : 0);
                if (cl && cl > MAX_AUDIO_DECODE_BYTES) return null;
                var buf = await resp.arrayBuffer();
                return buf && buf.byteLength <= MAX_AUDIO_DECODE_BYTES ? buf : null;
              }
            } catch (_) {}
            // WebView file:// fallback via XMLHttpRequest
            if (typeof XMLHttpRequest !== "undefined") {
              try {
                return await new Promise(function(resolve) {
                  var xhr = new XMLHttpRequest();
                  xhr.open("GET", url, true);
                  xhr.responseType = "arraybuffer";
                  xhr.onprogress = function(ev) {
                    if (ev.loaded > MAX_AUDIO_DECODE_BYTES) xhr.abort();
                  };
                  xhr.onload = function() {
                    if ((xhr.status === 200 || xhr.status === 0) && xhr.response && xhr.response.byteLength <= MAX_AUDIO_DECODE_BYTES) {
                      resolve(xhr.response);
                    } else {
                      resolve(null);
                    }
                  };
                  xhr.onerror = function() { resolve(null); };
                  xhr.onabort = function() { resolve(null); };
                  xhr.send();
                });
              } catch (_) {}
            }
            return null;
          }

          for (var vi = 0; vi < videoClips.length; vi++) {
            var c = videoClips[vi];
            if (c.type === "video" && !c.muted && !c.isMuted && (c.volume === undefined || c.volume > 0)) {
              try {
                var rawBuf = await fetchArrayBufferSafely(c.url);
                if (rawBuf) {
                  var audioBuf = null;
                  try {
                    audioBuf = await audioCtx.decodeAudioData(rawBuf);
                  } catch (decErr) {
                    var m4aBuf = convertMp4ToAudioOnlyBuffer(rawBuf);
                    if (m4aBuf) {
                      try { audioBuf = await audioCtx.decodeAudioData(m4aBuf); } catch (_) {}
                    }
                  }
                  if (audioBuf) {
                    scheduleAudioBuffer(offlineCtx, audioBuf, c);
                  }
                }
              } catch (e) {
                console.warn("[mobileWebBridge] Video audio decode failed for", c.url, e);
              }
            }
          }

          for (var ai = 0; ai < audioClips.length; ai++) {
            var ac = audioClips[ai];
            if (ac.url && !ac.muted && !ac.isMuted) {
              try {
                var aRaw = await fetchArrayBufferSafely(ac.url);
                if (aRaw) {
                  var aDecoded = await audioCtx.decodeAudioData(aRaw);
                  if (aDecoded) {
                    scheduleAudioBuffer(offlineCtx, aDecoded, ac);
                  }
                }
              } catch (e) {
                console.warn("[mobileWebBridge] Audio clip decode failed for", ac.url, e);
              }
            }
          }

          try { audioCtx.close(); } catch (_) {}

          var rendered = await offlineCtx.startRendering();
          var pcmLeft = rendered.getChannelData(0);
          var pcmRight = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : pcmLeft;
          var sampleCount = rendered.length;
          var chunkSize = 1024;

          for (var i = 0; i < sampleCount; i += chunkSize) {
            var avail = Math.min(chunkSize, sampleCount - i);
            var planar = new Float32Array(chunkSize * 2);
            for (var s = 0; s < avail; s++) {
              planar[s] = pcmLeft[i + s];
              planar[chunkSize + s] = pcmRight[i + s];
            }
            var aData = new AudioDataClass({
              format: "f32-planar",
              sampleRate: sampleRate,
              numberOfFrames: chunkSize,
              numberOfChannels: 2,
              timestamp: Math.round((i * 1000000) / sampleRate),
              data: planar
            });
            aEncoder.encode(aData);
            aData.close();
          }

          await aEncoder.flush();
          aEncoder.close();

          return {
            audioSamples: audioSamples,
            audioDescription: audioDescription,
            audioSampleRate: sampleRate,
            audioChannels: 2
          };
        } catch (err) {
          console.warn("[mobileWebBridge] mixAndEncodeAudio fallback:", err);
          return { audioSamples: [], audioDescription: null, audioSampleRate: 44100, audioChannels: 2 };
        }
      }

      async function sendBytesChunked(bytes, mimeType, extension, extraEndFields) {
        sendToNative({ type: "CHUNK_START", mimeType: mimeType, extension: extension });
        var chunkSize = 196608; // Multiple of 3 (65536 * 3) => zero '=' padding in intermediate chunks
        var binarySliceSize = 8192;
        var chunkIdx = 0;
        for (var i = 0; i < bytes.length; i += chunkSize) {
          var sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
          var binary = "";
          for (var j = 0; j < sub.length; j += binarySliceSize) {
            binary += String.fromCharCode.apply(null, sub.subarray(j, Math.min(j + binarySliceSize, sub.length)));
          }
          sendToNative({ type: "CHUNK_DATA", chunk: btoa(binary) });
          chunkIdx++;
          if (chunkIdx % 4 === 0) {
            await new Promise(function(r) { setTimeout(r, 0); });
          }
        }
        var endMsg = {
          type: "CHUNK_END",
          mimeType: mimeType,
          extension: extension,
          fileSize: bytes.length
        };
        if (extraEndFields) {
          for (var k in extraEndFields) endMsg[k] = extraEndFields[k];
        }
        sendToNative(endMsg);
      }

      // -----------------------------------------------------------------------
      // 7. Main Export Pipeline
      // -----------------------------------------------------------------------
      async function runExport() {
        var durationSec = Math.max(1.0, EXPORT_OPTIONS.duration || 10.0);
        var is4K = width >= 3840 || height >= 3840 || width >= 2160 || height >= 2160;
        var is1080p = width >= 1920 || height >= 1920 || width >= 1080 || height >= 1080;
        var targetBps = is4K ? 16000000 : is1080p ? 6000000 : 3500000;
        if (EXPORT_OPTIONS.fps >= 60) targetBps = Math.round(targetBps * 1.3);

        sendToNative({ type: "PROGRESS", progress: 0, status: "Preloading assets..." });
        await preloadAllMedia();
        sendToNative({ type: "PROGRESS", progress: 0, status: "Assets ready, initiating render..." });

        // A. Snapshot PNG Export (chunk-streamed to avoid monolithic WebView bridge spikes on 1080p/4K)
        if (EXPORT_OPTIONS.format === "png") {
          sendToNative({ type: "PROGRESS", progress: 0, status: "Rendering composite frame..." });
          renderFrame(EXPORT_OPTIONS.currentTime || 0);
          var pngBlob = typeof canvas.toBlob === "function"
            ? await new Promise(function(resolve) {
                try {
                  canvas.toBlob(function(b) { resolve(b); }, "image/png", 0.98);
                } catch (_) {
                  resolve(null);
                }
              })
            : null;
          if (pngBlob) {
            var pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
            await sendBytesChunked(pngBytes, "image/png", "png");
            return;
          }
          const dataUrl = canvas.toDataURL("image/png", 0.98);
          const base64 = dataUrl.split(",")[1];
          sendToNative({
            type: "COMPLETE",
            base64: base64,
            mimeType: "image/png",
            extension: "png",
            fileSize: Math.round(base64.length * 0.75)
          });
          return;
        }

        // B. Frame-Accurate Hardware WebCodecs Offline Export (For graphics/photo/animation timelines)
        // Note: HTMLVideoElement cannot be sought frame-by-frame offline without flushing hardware decoders,
        // causing catastrophic 1-2s seek stalls (exporting at 1 frame per 2-3s).
        // For timelines with real video clips, MediaRecorder with native hardware playback delivers smooth 30/60fps video.
        var hasVideoClips = false;
        for (var vi = 0; vi < videoClips.length; vi++) {
          if (videoClips[vi].type === "video") { hasVideoClips = true; break; }
        }

        if (
          EXPORT_OPTIONS.format === "mp4" &&
          !hasVideoClips &&
          typeof window.VideoEncoder === "function" &&
          typeof window.VideoFrame === "function"
        ) {
          try {
            var hasAudioTimeline = audioClips.length > 0 || videoClips.some(function(v) {
              return v.type === "video" && !v.muted && !v.isMuted && (v.volume === undefined || v.volume > 0);
            });
            if (hasAudioTimeline && window.AudioEncoder) {
              var aSup = await window.AudioEncoder.isConfigSupported({
                codec: "mp4a.40.2",
                sampleRate: 44100,
                numberOfChannels: 2,
                bitrate: 192000
              });
              if (!aSup || !aSup.supported) {
                throw new Error("AAC AudioEncoder unsupported on this device. Using MediaRecorder pipeline.");
              }
            } else if (hasAudioTimeline && !window.AudioEncoder) {
              throw new Error("AudioEncoder missing. Using MediaRecorder pipeline.");
            }

            sendToNative({ type: "PROGRESS", progress: 0, status: "Turbo GPU encoder active..." });

            var totalFrames = Math.max(1, Math.ceil(durationSec * EXPORT_OPTIONS.fps));
            var frameIntervalSec = 1 / EXPORT_OPTIONS.fps;
            var frameDurationUs = Math.round(1000000 / EXPORT_OPTIONS.fps);
            var videoSamples = [];
            var avcDesc = null;
            var turboError = null;

            var encoder = new VideoEncoder({
              output: function(chunk, meta) {
                var d = new Uint8Array(chunk.byteLength);
                chunk.copyTo(d);
                if (meta && meta.decoderConfig && meta.decoderConfig.description) {
                  avcDesc = new Uint8Array(meta.decoderConfig.description);
                }
                videoSamples.push({
                  data: d,
                  isKey: chunk.type === "key",
                  timestampUs: chunk.timestamp,
                  durationUs: chunk.duration
                });
              },
              error: function(err) {
                turboError = err;
              }
            });

            var isHighFps = EXPORT_OPTIONS.fps >= 50;
            var candidateCodecs = [];
            if (is4K) {
              if (isHighFps) candidateCodecs.push("avc1.640034", "avc1.4D4034");
              candidateCodecs.push("avc1.640033", "avc1.4D4033", "avc1.640032", "avc1.4D4032");
            } else if (is1080p) {
              if (isHighFps) candidateCodecs.push("avc1.64002a", "avc1.4D402a");
              candidateCodecs.push("avc1.640029", "avc1.4D4029", "avc1.640028", "avc1.4D4028");
            } else {
              if (isHighFps) candidateCodecs.push("avc1.640020", "avc1.4D4020");
              candidateCodecs.push("avc1.64001f", "avc1.4D401f", "avc1.64001e", "avc1.4D401e");
            }
            candidateCodecs.push("avc1.640028", "avc1.4D401F", "avc1.42E01E", "avc1.42001E");
            var chosenConfig = null;
            for (var ci = 0; ci < candidateCodecs.length; ci++) {
              var c = candidateCodecs[ci];
              var testConfigs = [
                { codec: c, width: width, height: height, bitrate: targetBps, framerate: EXPORT_OPTIONS.fps, hardwareAcceleration: "prefer-hardware", latencyMode: "realtime", bitrateMode: "variable" },
                { codec: c, width: width, height: height, bitrate: targetBps, framerate: EXPORT_OPTIONS.fps, hardwareAcceleration: "prefer-hardware" },
                { codec: c, width: width, height: height, bitrate: targetBps, framerate: EXPORT_OPTIONS.fps, latencyMode: "realtime" },
                { codec: c, width: width, height: height, bitrate: targetBps, framerate: EXPORT_OPTIONS.fps }
              ];
              for (var tci = 0; tci < testConfigs.length; tci++) {
                try {
                  var sup = await VideoEncoder.isConfigSupported(testConfigs[tci]);
                  if (sup && sup.supported) {
                    chosenConfig = sup.config || testConfigs[tci];
                    break;
                  }
                } catch(e) {}
              }
              if (chosenConfig) break;
            }

            if (!chosenConfig) {
              chosenConfig = { codec: "avc1.42001E", width: width, height: height, bitrate: targetBps, framerate: EXPORT_OPTIONS.fps };
            }

            try {
              encoder.configure(chosenConfig);
            } catch (confErr) {
              encoder.configure({
                codec: chosenConfig.codec || "avc1.42001E",
                width: width,
                height: height,
                bitrate: targetBps,
                framerate: EXPORT_OPTIONS.fps
              });
            }

            for (var f = 0; f < totalFrames; f++) {
              if (turboError) throw turboError;
              var curTime = Math.min(durationSec, f * frameIntervalSec);

              // Render composite frame at high quality (photo/graphics/captions/stickers/effects)
              renderFrame(curTime);

              var vFrame = null;
              try {
                vFrame = new VideoFrame(canvas, {
                  timestamp: f * frameDurationUs,
                  duration: frameDurationUs
                });
              } catch (vfErr) {
                var bmp = await createImageBitmap(canvas);
                vFrame = new VideoFrame(bmp, {
                  timestamp: f * frameDurationUs,
                  duration: frameDurationUs
                });
                try { bmp.close(); } catch (_) {}
              }
              encoder.encode(vFrame, { keyFrame: f % (EXPORT_OPTIONS.fps * 2) === 0 });
              vFrame.close();

              if (encoder.encodeQueueSize > 12) {
                var lastQ = encoder.encodeQueueSize;
                var lastDrain = performance.now();
                while (encoder.encodeQueueSize > 12) {
                  if (turboError) throw turboError;
                  if (encoder.state !== "configured") {
                    throw new Error("VideoEncoder closed unexpectedly: " + encoder.state);
                  }
                  var curQ = encoder.encodeQueueSize;
                  if (curQ < lastQ) {
                    lastQ = curQ;
                    lastDrain = performance.now();
                  } else if (performance.now() - lastDrain > 5000) {
                    throw new Error("Turbo VideoEncoder queue stalled; falling back to MediaRecorder");
                  }
                  await new Promise(function(r) { setTimeout(r, 6); });
                }
              }

              if (f % 2 === 0 || f === totalFrames - 1) {
                var pct = Math.min(90, Math.floor((f / totalFrames) * 90));
                sendToNative({ type: "PROGRESS", progress: pct, currentTime: curTime, duration: durationSec });
                if (typeof window.scheduler !== "undefined" && typeof window.scheduler.yield === "function") {
                  await window.scheduler.yield();
                } else {
                  await new Promise(function(r) { setTimeout(r, 0); });
                }
              }
            }

            var flushTimer = null;
            var flushPromise = encoder.flush();
            var flushTimeoutPromise = new Promise(function(_, reject) {
              flushTimer = setTimeout(function() {
                reject(new Error("VideoEncoder flush timed out"));
              }, 15000);
            });
            try {
              await Promise.race([flushPromise, flushTimeoutPromise]);
            } finally {
              clearTimeout(flushTimer);
            }
            encoder.close();

            if (turboError) throw turboError;

            sendToNative({ type: "PROGRESS", progress: 92, status: "Mixing & encoding soundtrack..." });
            var audioRes = await mixAndEncodeAudio(durationSec);

            sendToNative({ type: "PROGRESS", progress: 96, status: "Muxing MP4 container..." });

            var mp4Bytes = muxMp4Fast(
              width,
              height,
              EXPORT_OPTIONS.fps,
              videoSamples,
              avcDesc,
              audioRes.audioSamples,
              audioRes.audioSampleRate,
              audioRes.audioChannels,
              audioRes.audioDescription
            );
            videoSamples.length = 0;

            await sendBytesChunked(mp4Bytes, "video/mp4", "mp4", { duration: durationSec });
            return;
          } catch (turboFallbackErr) {
            console.warn("[mobileWebBridge] Turbo WebCodecs fallback to MediaRecorder:", turboFallbackErr);
          }
        }

        // C. Video Export (MP4 & WebM) with Web Audio API Stereo Mixing
        if (typeof canvas.captureStream !== "function") {
          sendToNative({ type: "ERROR", message: "Canvas captureStream not supported in this WebView" });
          return;
        }

        try {
          renderFrame(0);
        } catch(e) {}

        var stream = null;
        var videoTrack = null;
        try {
          stream = canvas.captureStream(EXPORT_OPTIONS.fps || 30);
          videoTrack = stream ? stream.getVideoTracks()[0] : null;
        } catch(e) {
          try {
            stream = canvas.captureStream();
            videoTrack = stream ? stream.getVideoTracks()[0] : null;
          } catch(err) {
            sendToNative({ type: "ERROR", message: "Canvas captureStream failed in this WebView" });
            return;
          }
        }

        // Web Audio API Stereo Track Mixdown (single-element video+audio routing, zero duplicate decoders)
        let audioCtx = null;
        let audioDest = null;
        var videoGainNodes = new Map();
        var audioGainNodes = new Map();
        var elementGainNodeMap = new Map();

        function attachMediaElementToAudio(clip, el, gainMap) {
          if (!audioCtx || !audioDest || !el) return false;
          if (!(el instanceof HTMLAudioElement || el instanceof HTMLVideoElement)) return false;
          try {
            let gain = elementGainNodeMap.get(el);
            if (!gain) {
              const source = audioCtx.createMediaElementSource(el);
              gain = audioCtx.createGain();
              source.connect(gain).connect(audioDest);
              mediaSourceNodeMap.set(el, source);
              elementGainNodeMap.set(el, gain);
            }
            const isMuted = clip.muted || clip.isMuted;
            const rawVol = clip.volume !== undefined ? clip.volume : 1.0;
            gain.gain.value = isMuted ? 0 : (rawVol > 2 ? rawVol / 100 : Math.max(0, rawVol));
            gainMap.set(clip.id, gain);
            return true;
          } catch (e) {
            return false;
          }
        }

        try {
          const AudioContextClass = window.AudioContext || window.webkitAudioContext;
          if (AudioContextClass) {
            audioCtx = new AudioContextClass();
            if (audioCtx.state === "suspended") {
              await Promise.race([
                audioCtx.resume().catch(function() {}),
                new Promise(function(r) { setTimeout(r, 400); })
              ]);
            }
            audioDest = audioCtx.createMediaStreamDestination();

            for (const clip of videoClips) {
              if (clip.type === "video") {
                const el = mediaMap.get(clip.id) || (clip.sourceMediaId ? mediaMap.get(clip.sourceMediaId) : null) || mediaMap.get(clip.url);
                if (el) attachMediaElementToAudio(clip, el, videoGainNodes);
              }
            }

            for (const clip of audioClips) {
              const a = mediaMap.get("audio_" + clip.id);
              if (a) attachMediaElementToAudio(clip, a, audioGainNodes);
            }

            const audioTracks = audioDest.stream.getAudioTracks();
            if (audioTracks && audioTracks.length > 0) {
              stream.addTrack(audioTracks[0]);
            } else {
              try {
                const osc = audioCtx.createConstantSource ? audioCtx.createConstantSource() : audioCtx.createOscillator();
                const silence = audioCtx.createGain();
                silence.gain.value = 0;
                osc.connect(silence).connect(audioDest);
                osc.start(0);
                const tracks = audioDest.stream.getAudioTracks();
                if (tracks && tracks.length > 0) stream.addTrack(tracks[0]);
              } catch (e) {}
            }
          }
        } catch (audioErr) {
          console.warn("[mobileWebBridge] Audio mixing fallback:", audioErr);
        }

        // Pick Best Supported Codec
        let mimeType = "video/webm";
        let extension = "webm";

        if (EXPORT_OPTIONS.format === "mp4") {
          if (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.640028,mp4a.40.2")) {
            mimeType = "video/mp4;codecs=avc1.640028,mp4a.40.2";
            extension = "mp4";
          } else if (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.4D401F,mp4a.40.2")) {
            mimeType = "video/mp4;codecs=avc1.4D401F,mp4a.40.2";
            extension = "mp4";
          } else if (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01E,mp4a.40.2")) {
            mimeType = "video/mp4;codecs=avc1.42E01E,mp4a.40.2";
            extension = "mp4";
          } else if (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1")) {
            mimeType = "video/mp4;codecs=avc1";
            extension = "mp4";
          } else if (MediaRecorder.isTypeSupported("video/mp4")) {
            mimeType = "video/mp4";
            extension = "mp4";
          } else if (MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")) {
            mimeType = "video/webm;codecs=vp9,opus";
            extension = "webm";
          } else {
            mimeType = "video/webm";
            extension = "webm";
          }
        } else {
          // Preferred WebM (with iOS Safari fallback to MP4)
          if (MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")) {
            mimeType = "video/webm;codecs=vp9,opus";
            extension = "webm";
          } else if (MediaRecorder.isTypeSupported("video/webm")) {
            mimeType = "video/webm";
            extension = "webm";
          } else if (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1")) {
            mimeType = "video/mp4;codecs=avc1";
            extension = "mp4";
          } else {
            mimeType = "video/mp4";
            extension = "mp4";
          }
        }

        // Adaptive Bitrate: Sane, industry-standard targets (4K: 22Mbps, 1080p: 8.5Mbps, 720p: 4.5Mbps)
        // Resilient cascading initialization that NEVER drops videoBitsPerSecond:
        // An unconstrained MediaRecorder on canvas captureStream encodes uncompressed intra-frames,
        // which balloons a 1-minute video to 10 GB!
        let recorder = null;
        var candidateConfigs = [
          { mimeType: mimeType, videoBitsPerSecond: targetBps, audioBitsPerSecond: 192000 },
          { mimeType: mimeType, videoBitsPerSecond: targetBps },
          { mimeType: (EXPORT_OPTIONS.format === "mp4" ? "video/mp4" : "video/webm"), videoBitsPerSecond: targetBps },
          { videoBitsPerSecond: targetBps },
          { bitsPerSecond: targetBps },
        ];

        for (var ci = 0; ci < candidateConfigs.length; ci++) {
          try {
            recorder = new MediaRecorder(stream, candidateConfigs[ci]);
            if (candidateConfigs[ci].mimeType) mimeType = candidateConfigs[ci].mimeType;
            break;
          } catch (recCandidateErr) {}
        }

        if (!recorder) {
          try {
            recorder = new MediaRecorder(stream);
            mimeType = recorder.mimeType || "video/webm";
          } catch (e2) {
            sendToNative({ type: "ERROR", message: "MediaRecorder initialization failed: " + e2.message });
            return;
          }
        }
        extension = mimeType.includes("mp4") ? "mp4" : "webm";

        var chunkQueue = [];
        var isTransferring = false;
        var transferDrainCb = null;
        let transferredBytes = 0;
        let transferFailed = false;
        let headerBuffer = [];
        let headerBufferLen = 0;
        let headerDispatched = false;
        let pendingBytes = new Uint8Array(0);
        const HEADER_THRESHOLD = 65536;
        var hasFinishedStop = false;
        var stopWatchdogTimer = null;

        function streamBytesToNative(rawBytes, isLast) {
          if (!rawBytes && !isLast) return;
          let combined;
          if (pendingBytes.length > 0) {
            combined = new Uint8Array(pendingBytes.length + (rawBytes ? rawBytes.length : 0));
            combined.set(pendingBytes, 0);
            if (rawBytes) combined.set(rawBytes, pendingBytes.length);
          } else {
            combined = rawBytes || new Uint8Array(0);
          }

          let emitLen = combined.length;
          if (!isLast) {
            // Keep emitLen a strict multiple of 3 so btoa never emits '=' padding in intermediate chunks
            var rem = emitLen % 3;
            emitLen -= rem;
            pendingBytes = rem > 0 ? combined.slice(emitLen) : new Uint8Array(0);
          } else {
            pendingBytes = new Uint8Array(0);
          }

          if (emitLen > 0) {
            var toSend = combined.subarray(0, emitLen);
            var subChunkSize = 196608; // 192KB (strictly divisible by 3 so intermediate sub-slices have zero '=' padding)
            for (var offset = 0; offset < emitLen; offset += subChunkSize) {
              var subLen = Math.min(subChunkSize, emitLen - offset);
              var sub = toSend.subarray(offset, offset + subLen);
              var binary = "";
              var binaryChunkSize = 8192;
              for (var i = 0; i < sub.length; i += binaryChunkSize) {
                binary += String.fromCharCode.apply(null, sub.subarray(i, Math.min(i + binaryChunkSize, sub.length)));
              }
              sendToNative({ type: "CHUNK_DATA", chunk: btoa(binary) });
            }
            transferredBytes += toSend.length;
          }
        }

        async function pumpTransferQueue() {
          if (isTransferring) return;
          isTransferring = true;
          try {
            while (chunkQueue.length > 0 && !transferFailed) {
              var blob = chunkQueue.shift();
              var bytes = new Uint8Array(await blob.arrayBuffer());

              if (!headerDispatched) {
                headerBuffer.push(bytes);
                headerBufferLen += bytes.length;

                // Check if accumulated header bytes contain 'moov' (MP4) or EBML Segment Info (WebM)
                var combined = new Uint8Array(headerBufferLen);
                var off = 0;
                for (var hi = 0; hi < headerBuffer.length; hi++) {
                  combined.set(headerBuffer[hi], off);
                  off += headerBuffer[hi].length;
                }

                var hasMoovFull = false;
                var isMp4 = false;
                for (var mi = 4; mi <= Math.min(combined.length - 4, 64); mi++) {
                  if (combined[mi] === 0x66 && combined[mi+1] === 0x74 && combined[mi+2] === 0x79 && combined[mi+3] === 0x70) {
                    isMp4 = true;
                    break;
                  }
                }
                if (isMp4) {
                  for (var mi = 4; mi <= Math.min(combined.length - 8, 131072); mi++) {
                    if (combined[mi] === 0x6D && combined[mi+1] === 0x6F && combined[mi+2] === 0x6F && combined[mi+3] === 0x76) {
                      var dv = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
                      var moovOffset = mi - 4;
                      var moovSize = dv.getUint32(moovOffset);
                      if (moovSize >= 8 && combined.length >= moovOffset + moovSize) {
                        hasMoovFull = true;
                      }
                      break;
                    }
                  }
                }

                var hasWebMHeaderFull = false;
                var isWebM = combined.length >= 4 && combined[0] === 0x1A && combined[1] === 0x45 && combined[2] === 0xDF && combined[3] === 0xA3;
                if (isWebM) {
                  for (var ci = 4; ci <= combined.length - 4; ci++) {
                    if (combined[ci] === 0x1F && combined[ci+1] === 0x43 && combined[ci+2] === 0xB6 && combined[ci+3] === 0x75) {
                      hasWebMHeaderFull = true;
                      break;
                    }
                  }
                }

                if (hasMoovFull || hasWebMHeaderFull || headerBufferLen >= HEADER_THRESHOLD) {
                  var patched = patchMediaContainerDuration(combined, durationSec);
                  headerDispatched = true;
                  headerBuffer = [];
                  streamBytesToNative(patched, false);
                }
              } else {
                streamBytesToNative(bytes, false);
              }

              // Cooperative yield to avoid holding the JavaScript thread and let garbage collection run
              await new Promise(function(r) { setTimeout(r, 0); });
            }
          } catch (err) {
            transferFailed = true;
            chunkQueue.length = 0;
            sendToNative({ type: "ERROR", message: "Could not stream encoded video: " + (err.message || err) });
          } finally {
            isTransferring = false;
            if (chunkQueue.length === 0 && transferDrainCb) {
              var cb = transferDrainCb;
              transferDrainCb = null;
              cb();
            }
          }
        }

        recorder.ondataavailable = function(e) {
          if (!e.data || e.data.size <= 0 || transferFailed) return;
          chunkQueue.push(e.data);
          pumpTransferQueue();
        };

        recorder.onstop = function() {
          if (stopWatchdogTimer) {
            clearTimeout(stopWatchdogTimer);
            stopWatchdogTimer = null;
          }
          if (isTransferring || chunkQueue.length > 0) {
            transferDrainCb = finishStop;
            pumpTransferQueue();
          } else {
            finishStop();
          }
        };

        function finishStop() {
          if (hasFinishedStop) return;
          hasFinishedStop = true;
          if (stopWatchdogTimer) {
            clearTimeout(stopWatchdogTimer);
            stopWatchdogTimer = null;
          }
          if (transferFailed) return;

          try {
            if (!headerDispatched && headerBuffer.length > 0) {
              var combined = new Uint8Array(headerBufferLen);
              var off = 0;
              for (var hi = 0; hi < headerBuffer.length; hi++) {
                combined.set(headerBuffer[hi], off);
                off += headerBuffer[hi].length;
              }
              var patched = patchMediaContainerDuration(combined, durationSec);
              headerDispatched = true;
              headerBuffer = [];
              streamBytesToNative(patched, false);
            }
            // Flush any remaining trailing bytes safely
            streamBytesToNative(null, true);
            sendToNative({
              type: "CHUNK_END",
              mimeType: mimeType,
              extension: extension,
              duration: durationSec,
              fileSize: transferredBytes
            });
          } catch (finErr) {
            console.warn("[mobileWebBridge] finishStop error:", finErr);
            sendToNative({
              type: "CHUNK_END",
              mimeType: mimeType,
              extension: extension,
              duration: durationSec,
              fileSize: transferredBytes
            });
          }

          // Instant GPU & memory deallocation
          if (stream) {
            try { stream.getTracks().forEach(function(t) { t.stop(); }); } catch(e) {}
          }
          mediaMap.forEach(function(el) {
            disposeMediaElement(el);
          });
          mediaMap.clear();
          elementGainNodeMap.clear();
          elementMaxEndMap.clear();
          if (audioCtx) {
            try { audioCtx.close(); } catch(e) {}
            audioCtx = null;
          }
          headerBuffer = [];
          pendingBytes = new Uint8Array(0);
          chunkQueue.length = 0;
          try {
            canvas.width = 1;
            canvas.height = 1;
            if (chromaOffCanvas) { chromaOffCanvas.width = 1; chromaOffCanvas.height = 1; }
            if (cutoutSourceCanvas) { cutoutSourceCanvas.width = 1; cutoutSourceCanvas.height = 1; }
            if (autoCutoutMaskCanvas) { autoCutoutMaskCanvas.width = 1; autoCutoutMaskCanvas.height = 1; }
            if (maskOffCanvas) { maskOffCanvas.width = 1; maskOffCanvas.height = 1; }
            if (maskShapeCanvas) { maskShapeCanvas.width = 1; maskShapeCanvas.height = 1; }
            if (blurBgCanvas) { blurBgCanvas.width = 1; blurBgCanvas.height = 1; }
          } catch(e) {}
        }

        recorder.onerror = function(err) {
          sendToNative({ type: "ERROR", message: "MediaRecorder error: " + (err.message || "Unknown") });
        };

        function syncVideoMuteForAudioRouting(clip, el) {
          if (!el || !(el instanceof HTMLVideoElement)) return;
          var clipMuted = Boolean(clip.muted || clip.isMuted || (clip.volume !== undefined && clip.volume <= 0));
          if (!clipMuted && mediaSourceNodeMap.has(el)) {
            el.muted = false;
            el.defaultMuted = false;
            el.volume = 1.0;
          } else {
            el.muted = true;
            el.defaultMuted = true;
          }
        }

        function safePlayMedia(el) {
          try {
            var p = el.play();
            if (p && typeof p.catch === "function") {
              p.catch(function() {
                try {
                  el.muted = true;
                  el.play().catch(function() {});
                } catch(_) {}
              });
            }
          } catch(_) {}
        }

        // Pre-cue loaded video elements to exact trimIn and initial speed before starting
        for (var vi = 0; vi < videoClips.length; vi++) {
          var clip = videoClips[vi];
          if (clip.type !== "video") continue;
          var el = mediaMap.get(clip.id) || (clip.sourceMediaId ? mediaMap.get(clip.sourceMediaId) : null) || mediaMap.get(clip.url);
          if (el && el instanceof HTMLVideoElement) {
            syncVideoMuteForAudioRouting(clip, el);
            var targetTrim = Math.max(0, clip.trimIn || 0);
            el.playbackRate = Math.max(0.1, Math.min(16, clip.speed || 1.0));
            if (Math.abs(el.currentTime - targetTrim) > 0.05) {
              await new Promise(function(res) {
                var done = false;
                var onSeek = function() { if (!done) { done = true; el.removeEventListener("seeked", onSeek); res(); } };
                el.addEventListener("seeked", onSeek);
                try { el.currentTime = targetTrim; } catch(e) { onSeek(); }
                setTimeout(onSeek, 250);
              });
            }
            if ((clip.startTime || 0) > 0.05) {
              try { el.pause(); } catch(e) {}
            }
          }
        }

        // Wait until initial active video clip is confirmed actively decoding and playing frames
        var firstClip = null;
        for (var vi = 0; vi < videoClips.length; vi++) {
          var c = videoClips[vi];
          if (c.type === "video" && (c.startTime || 0) <= 0.05) {
            firstClip = c;
            break;
          }
        }
        if (firstClip) {
          var firstEl = mediaMap.get(firstClip.id) || (firstClip.sourceMediaId ? mediaMap.get(firstClip.sourceMediaId) : null) || mediaMap.get(firstClip.url);
          if (firstEl && firstEl instanceof HTMLVideoElement) {
            try {
              syncVideoMuteForAudioRouting(firstClip, firstEl);
              firstEl.currentTime = Math.max(0, firstClip.trimIn || 0);
              firstEl.playbackRate = Math.max(0.1, Math.min(16, firstClip.speed || 1.0));
              try {
                await firstEl.play();
              } catch(_) {
                firstEl.muted = true;
                await firstEl.play().catch(function() {});
              }
              await new Promise(function(resolve) {
                var timer = null;
                var onFrame = function() {
                  if (firstEl.currentTime > (firstClip.trimIn || 0) + 0.005) {
                    if (timer) clearTimeout(timer);
                    firstEl.removeEventListener("timeupdate", onFrame);
                    firstEl.removeEventListener("playing", onFrame);
                    resolve();
                  }
                };
                firstEl.addEventListener("timeupdate", onFrame);
                firstEl.addEventListener("playing", onFrame);
                timer = setTimeout(function() {
                  firstEl.removeEventListener("timeupdate", onFrame);
                  firstEl.removeEventListener("playing", onFrame);
                  resolve();
                }, 1000);
                onFrame();
              });
            } catch(e) {}
          }
        }

        for (const clip of audioClips) {
          const a = mediaMap.get("audio_" + clip.id);
          if (a && a instanceof HTMLAudioElement) {
            a.currentTime = Math.max(0, clip.trimIn || 0);
            a.playbackRate = Math.max(0.1, Math.min(16, clip.speed || 1.0));
            if (clip.startTime > 0) {
              try { a.pause(); } catch(e) {}
            }
          }
        }

        renderFrame(0);
        sendToNative({ type: "CHUNK_START", mimeType: mimeType, extension: extension });
        sendToNative({ type: "PROGRESS", progress: 0, status: "Encoding video stream..." });
        // Start recording with 250ms timeslice to stream chunks rapidly to native with minimal buffer bloat
        try {
          recorder.start(250);
        } catch (startErr) {
          try {
            recorder.start(1000);
          } catch (startErr2) {
            recorder.start();
          }
        }
        const startTime = performance.now();
        durationSec = Math.max(1.0, EXPORT_OPTIONS.duration || 10.0);
        const targetFps = Math.max(1, EXPORT_OPTIONS.fps || 30);
        const targetFrameIntervalMs = 1000 / targetFps;

        function tick() {
          try {
            const elapsedWallMs = performance.now() - startTime;
            const curTime = Math.min(durationSec, elapsedWallMs / 1000);

            if (elapsedWallMs >= durationSec * 1000 || curTime >= durationSec) {
              renderFrame(durationSec);
              if (videoTrack && typeof videoTrack.requestFrame === "function") {
                try { videoTrack.requestFrame(); } catch(e) {}
              }
              sendToNative({ type: "PROGRESS", progress: 99, currentTime: durationSec, duration: durationSec });

              // 1. Stop all media playback immediately
              for (const clip of videoClips) {
                const el = mediaMap.get(clip.id) || (clip.sourceMediaId ? mediaMap.get(clip.sourceMediaId) : null) || mediaMap.get(clip.url);
                if (el && el instanceof HTMLVideoElement && !el.paused) {
                  try { el.pause(); } catch(e) {}
                }
              }
              for (const clip of audioClips) {
                const a = mediaMap.get("audio_" + clip.id);
                if (a && a instanceof HTMLAudioElement && !a.paused) {
                  try { a.pause(); } catch(e) {}
                }
              }

              // 2. Stop MediaRecorder and keep stream tracks live until onstop/finishStop drains buffered chunks
              if (recorder.state === "recording") {
                try { recorder.stop(); } catch(e) {
                  console.warn("[mobileWebBridge] Stop recorder error:", e);
                }
              }

              // 3. Fallback watchdog timer (3.5s): If recorder.onstop fails to fire, force completion
              if (!stopWatchdogTimer) {
                stopWatchdogTimer = setTimeout(function() {
                  if (!hasFinishedStop) {
                    console.warn("[mobileWebBridge] Recorder onstop watchdog triggered fallback finalization");
                    if (isTransferring || chunkQueue.length > 0) {
                      transferDrainCb = finishStop;
                      pumpTransferQueue();
                    } else {
                      finishStop();
                    }
                  }
                }, 3500);
              }
              return;
            }

          // 1. Identify active video elements & lazily warm upcoming clips within 2.5s window
          var activeVideoElements = new Set();
          for (var vi = 0; vi < videoClips.length; vi++) {
            var c = videoClips[vi];
            if (c.type !== "video") continue;
            var tLead = transLeadByClipId.get(c.id) || 0;
            var aStart = Math.max(0, c.startTime - tLead);
            var aEnd = c.startTime + c.duration;
            if (c.url && !mediaMap.has(c.id) && curTime >= aStart - 2.5 && curTime < aEnd) {
              var createdVid = createVideoElementForClip(c, false);
              if (createdVid && createdVid.element) {
                attachMediaElementToAudio(c, createdVid.element, videoGainNodes);
                syncVideoMuteForAudioRouting(c, createdVid.element);
              }
            }
            if (curTime >= aStart && curTime < aEnd) {
              var vel = mediaMap.get(c.id) || (c.sourceMediaId ? mediaMap.get(c.sourceMediaId) : null) || mediaMap.get(c.url);
              if (vel && vel instanceof HTMLVideoElement && !disposedElements.has(vel)) {
                activeVideoElements.add(vel);
              }
            }
          }

          // 2. Synchronize active video playback and release finished decoders
          for (const clip of videoClips) {
            if (clip.type !== "video") continue;
            const el = mediaMap.get(clip.id) || (clip.sourceMediaId ? mediaMap.get(clip.sourceMediaId) : null) || mediaMap.get(clip.url);
            if (!el || !(el instanceof HTMLVideoElement) || disposedElements.has(el)) continue;

            var transLead = transLeadByClipId.get(clip.id) || 0;
            var activeStart = Math.max(0, clip.startTime - transLead);
            var activeEnd = clip.startTime + clip.duration;
            var isInside = curTime >= activeStart && curTime < activeEnd;

            // Dispose hardware decoder once its final usage across all sharing clips has passed
            var elMaxEnd = elementMaxEndMap.get(el) || activeEnd;
            if (curTime > elMaxEnd + 0.35 && !activeVideoElements.has(el)) {
              disposeMediaElement(el);
              continue;
            }

            // Warm pre-cue (seek only, never play early!)
            var isPreRolling = curTime >= activeStart - 0.50 && curTime < activeStart;
            if (isPreRolling && !activeVideoElements.has(el)) {
              var targetTrim = clip.reverse
                ? (clip.trimOut || (clip.trimIn || 0) + (clip.duration || 0))
                : Math.max(0, clip.trimIn || 0);
              if (!el._preRollCued) {
                el._preRollCued = true;
                if (Math.abs(el.currentTime - targetTrim) > 0.05) {
                  try { el.currentTime = targetTrim; } catch(e) {}
                }
              }
            }

            const vGain = videoGainNodes.get(clip.id);
            if (vGain && audioCtx) {
              const rawVol = clip.volume !== undefined ? clip.volume : 1.0;
              const normVol = rawVol > 2 ? rawVol / 100 : Math.max(0, rawVol);
              const baseVol = (clip.muted || clip.isMuted) ? 0 : normVol;
              if (isInside) {
                const clipLocalTime = Math.max(0, curTime - clip.startTime);
                let vol = baseVol;
                if (clip.fadeInDuration && clipLocalTime < clip.fadeInDuration) {
                  vol *= (clipLocalTime / clip.fadeInDuration);
                }
                const timeRemaining = clip.duration - clipLocalTime;
                if (clip.fadeOutDuration && timeRemaining < clip.fadeOutDuration) {
                  vol *= Math.max(0, timeRemaining / clip.fadeOutDuration);
                }
                try { vGain.gain.setValueAtTime(vol, audioCtx.currentTime); } catch(e) {}
              } else {
                try { vGain.gain.setValueAtTime(0, audioCtx.currentTime); } catch(e) {}
              }
            }

            if (isInside) {
              syncVideoMuteForAudioRouting(clip, el);
              var clipLocalTime = Math.max(0, curTime - clip.startTime);
              if (curTime < clip.startTime && transLead > 0) {
                var transProg = Math.max(0, Math.min(1, (curTime - (clip.startTime - transLead)) / transLead));
                clipLocalTime = transProg * transLead;
              }
              var speed = Math.max(0.1, Math.min(16, clip.speed || 1.0));
              if (clip.speedCurve) {
                speed = evaluateSpeedCurveJs(clip.speedCurve, clipLocalTime / Math.max(0.1, clip.duration || 1));
              }
              const trimIn = clip.trimIn || 0;
              const trimOut = clip.trimOut || clip.duration;
              const rawMediaTime = clip.reverse
                ? Math.max(0, trimOut - clipLocalTime * speed)
                : trimIn + clipLocalTime * speed;
              const targetTime = el.duration && el.duration > 0
                ? Math.min(el.duration, Math.max(0, rawMediaTime))
                : Math.max(0, rawMediaTime);

              if (el.paused) {
                if (!el._playStarted) {
                  el._playStarted = true;
                  if (Math.abs(el.currentTime - targetTime) > 0.08) {
                    try { el.currentTime = targetTime; } catch(e) {}
                  }
                  el.playbackRate = speed;
                  safePlayMedia(el);
                }
              } else {
                el._playStarted = false;
                const drift = el.currentTime - targetTime;
                var nowSeekMs = performance.now();
                var lastSeekMs = el._lastHardSeekMs || 0;
                if (Math.abs(drift) > 0.75 && !el.seeking && nowSeekMs - lastSeekMs > 1200) {
                  el._lastHardSeekMs = nowSeekMs;
                  try { el.currentTime = targetTime; } catch(e) {}
                } else if (Math.abs(drift) > 0.25) {
                  const comp = Math.max(0.6, Math.min(1.6, 1 - drift * 0.65));
                  try { el.playbackRate = Math.max(0.1, Math.min(16, speed * comp)); } catch(e) {}
                } else if (Math.abs(el.playbackRate - speed) > 0.01) {
                  try { el.playbackRate = speed; } catch(e) {}
                }
              }
            } else if (!isPreRolling && !activeVideoElements.has(el)) {
              el._playStarted = false;
              el._preRollCued = false;
              if (!el.paused) {
                try { el.pause(); } catch(e) {}
              }
            }
          }

          // Synchronize active audio playback (lazy warm + immediate disposal)
          for (const clip of audioClips) {
            if (clip.url && !mediaMap.has("audio_" + clip.id) && curTime >= clip.startTime - 2.0 && curTime < clip.startTime + clip.duration) {
              var createdAud = createAudioElementForClip(clip, false);
              if (createdAud && createdAud.element) {
                attachMediaElementToAudio(clip, createdAud.element, audioGainNodes);
              }
            }
            const a = mediaMap.get("audio_" + clip.id);
            if (!a || !(a instanceof HTMLAudioElement) || disposedElements.has(a)) continue;

            if (curTime > (clip.startTime + clip.duration) + 0.35) {
              disposeMediaElement(a);
              continue;
            }

            const isInside = curTime >= clip.startTime && curTime < clip.startTime + clip.duration;
            const aGain = audioGainNodes.get(clip.id);
            if (aGain && audioCtx) {
              const rawAVol = clip.volume !== undefined ? clip.volume : 1.0;
              const baseVol = (clip.muted || clip.isMuted) ? 0 : (rawAVol > 2 ? rawAVol / 100 : Math.max(0, rawAVol));
              if (isInside) {
                const clipLocalTime = Math.max(0, curTime - clip.startTime);
                let vol = baseVol;
                if (clip.fadeInDuration && clipLocalTime < clip.fadeInDuration) {
                  vol *= (clipLocalTime / clip.fadeInDuration);
                }
                const timeRemaining = clip.duration - clipLocalTime;
                if (clip.fadeOutDuration && timeRemaining < clip.fadeOutDuration) {
                  vol *= Math.max(0, timeRemaining / clip.fadeOutDuration);
                }
                try { aGain.gain.setValueAtTime(vol, audioCtx.currentTime); } catch(e) {}
              } else {
                try { aGain.gain.setValueAtTime(0, audioCtx.currentTime); } catch(e) {}
              }
            }

            if (isInside) {
              const clipLocalTime = Math.max(0, curTime - clip.startTime);
              const speed = Math.max(0.1, Math.min(16, clip.speed || 1.0));
              const trimIn = clip.trimIn || 0;
              const targetTime = trimIn + clipLocalTime * speed;

              if (a.paused) {
                if (!a._playStarted) {
                  a._playStarted = true;
                  if (Math.abs(a.currentTime - targetTime) > 0.08) {
                    try { a.currentTime = targetTime; } catch(e) {}
                  }
                  a.playbackRate = speed;
                  safePlayMedia(a);
                }
              } else {
                a._playStarted = false;
                const drift = a.currentTime - targetTime;
                if (Math.abs(drift) > 0.02) {
                  const comp = Math.max(0.75, Math.min(1.25, 1 - drift * 0.8));
                  try { a.playbackRate = Math.max(0.1, Math.min(16, speed * comp)); } catch(e) {}
                }
              }
            } else {
              a._playStarted = false;
              if (!a.paused) {
                try { a.pause(); } catch(e) {}
              }
            }
          }

          try {
            renderFrame(curTime);
          } catch (frameErr) {
            console.warn("[mobileWebBridge] Non-fatal frame render notice:", frameErr);
          }

          const progress = Math.min(99, Math.floor((curTime / durationSec) * 100));
          sendToNative({ type: "PROGRESS", progress: progress, currentTime: curTime, duration: durationSec });

          const nextTargetWallMs = Math.floor(elapsedWallMs / targetFrameIntervalMs + 1) * targetFrameIntervalMs;
          const delayMs = Math.max(4, Math.round(nextTargetWallMs - elapsedWallMs));
          setTimeout(tick, delayMs);
        } catch (tickErr) {
          sendToNative({ type: "ERROR", message: String(tickErr && tickErr.message ? tickErr.message : tickErr) });
        }
      }

        var initialScheduled = false;
        var initialTimer = setTimeout(function() {
          if (!initialScheduled) { initialScheduled = true; tick(); }
        }, 16);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(function() {
            if (!initialScheduled) { initialScheduled = true; clearTimeout(initialTimer); tick(); }
          });
        }
      }

      runExport().catch(function(err) {
        sendToNative({ type: "ERROR", message: String(err && err.message ? err.message : err) });
      });
    })();
  </script>
</body>
</html>`;
}
