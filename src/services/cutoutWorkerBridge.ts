import { resolveAssetUrl } from "../utils/router";

/** Runs MODNet off the browser UI thread with hardware and optimized WASM backends. */
type CutoutWorkerSlot = { worker: Worker; active: number };
type CutoutWorkerResult = { rawAlpha?: Float32Array | null; rle?: Uint8Array | null; maskBitmap?: ImageBitmap | null };

class CutoutWorkerBridge {
  private workers: CutoutWorkerSlot[] = [];
  private initPromise: Promise<boolean> | null = null;
  private ready = false;
  private backend: string | null = null;
  private nextId = 0;
  private preloadedModelBytes: Uint8Array | null = null;
  private pending = new Map<number, {
    resolve: (value: CutoutWorkerResult | null) => void;
    timer: ReturnType<typeof setTimeout>;
    slot: CutoutWorkerSlot;
  }>();

  public isSupported(): boolean {
    return typeof window !== "undefined" && typeof Worker !== "undefined" && typeof Blob !== "undefined";
  }

  public isReady(): boolean { return this.ready; }

  public getBackend(): string | null { return this.backend; }

  /** Each neural worker runs exactly 1 frame inference at a time (zero session collision). */
  public getConcurrency(): number {
    return this.ready ? Math.max(1, this.workers.length) : 1;
  }

  private desiredWorkerCount(): number {
    const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : null;
    const isMobile = Boolean(
      nav &&
        ((nav.userAgent && /iPhone|iPad|iPod|Android/i.test(nav.userAgent)) ||
          (nav.platform === "MacIntel" && (nav.maxTouchPoints || 0) > 1)),
    );
    const lowMem = typeof nav?.deviceMemory === "number" && nav.deviceMemory <= 4;
    if (isMobile || lowMem) return 1;
    // A single WebGPU or crossOriginIsolated MT-WASM worker already saturates GPU/threadpool;
    // avoid allocating a second 25MB ONNX model graph in memory unless forced single-threaded.
    if (nav && ("gpu" in nav || Boolean((globalThis as any).crossOriginIsolated))) return 1;
    const cores = nav?.hardwareConcurrency ?? 4;
    return cores >= 6 ? 2 : 1;
  }

  private createWorker(): CutoutWorkerSlot | null {
    if (!this.isSupported()) return null;
    const cutoutWasmUrl = resolveAssetUrl('/wasm/fastart_cutout_wasm.wasm?v=34');
    const modnetModelUrl = resolveAssetUrl('/models/modnet.onnx?v=20');
    const ortAllScriptUrl = resolveAssetUrl('/onnxruntime/ort.all.min.js');
    const ortWasmScriptUrl = resolveAssetUrl('/onnxruntime/ort.wasm.min.js');
    const ortWasmPaths = resolveAssetUrl('/onnxruntime/');
    const workerCode = `
      self.onerror = function(msg, src, line, col, err) {
        console.warn('[CutoutWorker] Uncaught error:', msg, err);
        return true;
      };
      self.onunhandledrejection = function(e) {
        console.warn('[CutoutWorker] Unhandled promise rejection:', e && e.reason);
        if (e && e.preventDefault) e.preventDefault();
      };
      const cutoutWasmUrl = ${JSON.stringify(cutoutWasmUrl)};
      const modnetModelUrl = ${JSON.stringify(modnetModelUrl)};
      const ortAllScriptUrl = ${JSON.stringify(ortAllScriptUrl)};
      const ortWasmScriptUrl = ${JSON.stringify(ortWasmScriptUrl)};
      const ortWasmPaths = ${JSON.stringify(ortWasmPaths)};
      const isMobileDevice = typeof navigator !== 'undefined' && (
        /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') ||
        (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)
      );
      const DEFAULT_INFER_DIM = isMobileDevice ? 192 : 512;
      let preloadedModelBytes = null;
      let wasm = null;
      let wasmInstance = null;
      let cutoutWasm = null;
      let cutoutWasmInstance = null;
      let ortSession = null;
      let backend = null;
      let ready = false;
      let initializePromise = null;
      let persistentRgbaPtr = 0;
      let persistentInputPtr = 0;
      let persistentAlphaPtr = 0;
      let persistentRlePtr = 0;
      const INPUT = 3 * 512 * 512, OUTPUT = 512 * 512;
      const RGBA_BYTES = 4 * OUTPUT, RLE_CAPACITY = 2 * OUTPUT;
      let sInput = null, sOrtInput = null, sVisited = null, sLabels = null, sQueue = null, sIsHuman = null;
      let sDist = null, sPhi = null, sTemp = null, sSmoothed = null, sAlpha = null, sRleBuf = null, sRawAlpha = null;
      const inferInputCache = new Map();
      function resolveInferDim(requestedDim) {
        if (typeof requestedDim !== 'number' || !Number.isFinite(requestedDim) || requestedDim <= 0) {
          return DEFAULT_INFER_DIM;
        }
        const snapped = Math.round(requestedDim / 32) * 32;
        return Math.max(128, Math.min(512, snapped));
      }
      function prepareInferTensorFromRgba(frameRgba, srcW, srcH, targetDim) {
        const invScale = 1.0 / 127.5;
        const inferPixels = targetDim * targetDim;
        let outBuf = inferInputCache.get(targetDim);
        if (!outBuf) {
          outBuf = new Float32Array(3 * inferPixels);
          inferInputCache.set(targetDim, outBuf);
        }
        const gOff = inferPixels;
        const bOff = 2 * inferPixels;
        const maxSx = srcW - 1;
        const maxSy = srcH - 1;
        const scaleX = maxSx / Math.max(1, targetDim - 1);
        const scaleY = maxSy / Math.max(1, targetDim - 1);
        const rowBytes = srcW * 4;
        for (let y = 0; y < targetDim; y++) {
          const sy = y * scaleY;
          const y0 = sy | 0;
          const y1 = y0 < maxSy ? y0 + 1 : maxSy;
          const fy = sy - y0;
          const row0 = y0 * rowBytes;
          const row1 = y1 * rowBytes;
          const outRow = y * targetDim;
          for (let x = 0; x < targetDim; x++) {
            const sx = x * scaleX;
            const x0 = sx | 0;
            const x1 = x0 < maxSx ? x0 + 1 : maxSx;
            const fx = sx - x0;
            const i00 = row0 + (x0 << 2);
            const i10 = row0 + (x1 << 2);
            const i01 = row1 + (x0 << 2);
            const i11 = row1 + (x1 << 2);
            const w00 = (1 - fx) * (1 - fy);
            const w10 = fx * (1 - fy);
            const w01 = (1 - fx) * fy;
            const w11 = fx * fy;
            const r = frameRgba[i00] * w00 + frameRgba[i10] * w10 + frameRgba[i01] * w01 + frameRgba[i11] * w11;
            const g = frameRgba[i00 + 1] * w00 + frameRgba[i10 + 1] * w10 + frameRgba[i01 + 1] * w01 + frameRgba[i11 + 1] * w11;
            const b = frameRgba[i00 + 2] * w00 + frameRgba[i10 + 2] * w10 + frameRgba[i01 + 2] * w01 + frameRgba[i11 + 2] * w11;
            const idx = outRow + x;
            outBuf[idx] = (r - 127.5) * invScale;
            outBuf[gOff + idx] = (g - 127.5) * invScale;
            outBuf[bOff + idx] = (b - 127.5) * invScale;
          }
        }
        return outBuf;
      }
      function upsampleRgbaTo512(srcRgba, srcW, srcH, dst512Rgba) {
        if (srcW === 512 && srcH === 512) {
          dst512Rgba.set(srcRgba);
          return;
        }
        const maxSx = srcW - 1;
        const maxSy = srcH - 1;
        const scaleX = maxSx / 511.0;
        const scaleY = maxSy / 511.0;
        const rowBytes = srcW * 4;
        for (let y = 0; y < 512; y++) {
          const sy = y * scaleY;
          const y0 = sy | 0;
          const y1 = y0 < maxSy ? y0 + 1 : maxSy;
          const fy = sy - y0;
          const invFy = 1 - fy;
          const row0 = y0 * rowBytes;
          const row1 = y1 * rowBytes;
          const dstRow = y * 512 * 4;
          for (let x = 0; x < 512; x++) {
            const sx = x * scaleX;
            const x0 = sx | 0;
            const x1 = x0 < maxSx ? x0 + 1 : maxSx;
            const fx = sx - x0;
            const invFx = 1 - fx;
            const i00 = row0 + (x0 << 2);
            const i10 = row0 + (x1 << 2);
            const i01 = row1 + (x0 << 2);
            const i11 = row1 + (x1 << 2);
            const w00 = invFx * invFy;
            const w10 = fx * invFy;
            const w01 = invFx * fy;
            const w11 = fx * fy;
            const dIdx = dstRow + (x << 2);
            dst512Rgba[dIdx] = (srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11 + 0.5) | 0;
            dst512Rgba[dIdx + 1] = (srcRgba[i00 + 1] * w00 + srcRgba[i10 + 1] * w10 + srcRgba[i01 + 1] * w01 + srcRgba[i11 + 1] * w11 + 0.5) | 0;
            dst512Rgba[dIdx + 2] = (srcRgba[i00 + 2] * w00 + srcRgba[i10 + 2] * w10 + srcRgba[i01 + 2] * w01 + srcRgba[i11 + 2] * w11 + 0.5) | 0;
            dst512Rgba[dIdx + 3] = 255;
          }
        }
      }
      function upsampleInferAlphaTo512(smallAlpha, dst512, srcDim) {
        if (srcDim === 512 || smallAlpha.length === 512 * 512) {
          dst512.set(smallAlpha);
          return;
        }
        const scale = (srcDim - 1) / 511.0;
        for (let y = 0; y < 512; y++) {
          const sy = y * scale;
          const y0 = sy | 0;
          const y1 = y0 + 1 < srcDim ? y0 + 1 : y0;
          const fy = sy - y0;
          const row0 = y0 * srcDim;
          const row1 = y1 * srcDim;
          const dstRow = y * 512;
          for (let x = 0; x < 512; x++) {
            const sx = x * scale;
            const x0 = sx | 0;
            const x1 = x0 + 1 < srcDim ? x0 + 1 : x0;
            const fx = sx - x0;
            const a00 = smallAlpha[row0 + x0];
            const a10 = smallAlpha[row0 + x1];
            const a01 = smallAlpha[row1 + x0];
            const a11 = smallAlpha[row1 + x1];
            const top = a00 + fx * (a10 - a00);
            const btm = a01 + fx * (a11 - a01);
            dst512[dstRow + x] = top + fy * (btm - top);
          }
        }
      }
      function ensureJsScratch() {
        if (!sInput) {
          sInput = new Float32Array(INPUT);
          sVisited = new Uint8Array(OUTPUT);
          sLabels = new Uint32Array(OUTPUT);
          sQueue = new Int32Array(OUTPUT);
          sIsHuman = new Uint8Array(OUTPUT);
          sDist = new Float32Array(OUTPUT);
          sPhi = new Float32Array(OUTPUT);
          sTemp = new Float32Array(OUTPUT);
          sSmoothed = new Float32Array(OUTPUT);
          sAlpha = new Uint8Array(OUTPUT);
          sRleBuf = new Uint8Array(RLE_CAPACITY);
          sRawAlpha = new Float32Array(OUTPUT);
        }
      }
      async function fetchCachedBinaryAsset(url, label) {
        if (typeof caches !== 'undefined') {
          try {
            const cache = await caches.open('fastart-ml-v1');
            const hit = await cache.match(url);
            if (hit && hit.ok) {
              return new Uint8Array(await hit.arrayBuffer());
            }
            const net = await fetch(url);
            if (!net.ok) throw new Error(label + ' request failed (' + net.status + ')');
            try { await cache.put(url, net.clone()); } catch {}
            return new Uint8Array(await net.arrayBuffer());
          } catch {}
        }
        const fallbackResp = await fetch(url, { cache: 'force-cache' });
        if (!fallbackResp.ok) throw new Error(label + ' request failed (' + fallbackResp.status + ')');
        return new Uint8Array(await fallbackResp.arrayBuffer());
      }
      async function initializeCutoutCore() {
        if (cutoutWasm) return true;
        try {
          const wasmBytes = await fetchCachedBinaryAsset(cutoutWasmUrl, 'Rust cutout WASM');
          const result = await WebAssembly.instantiate(wasmBytes.buffer, {
            env: { fastart_fill_random: (ptr, len) => {
              const cryptoApi = self.crypto;
              if (!cryptoApi || !cutoutWasmInstance) return 0;
              const bytes = new Uint8Array(cutoutWasmInstance.exports.memory.buffer, ptr, len);
              for (let offset = 0; offset < len; offset += 65536) cryptoApi.getRandomValues(bytes.subarray(offset, Math.min(len, offset + 65536)));
              return 1;
            } },
            wasi_snapshot_preview1: {}
          });
          cutoutWasmInstance = result.instance;
          cutoutWasm = cutoutWasmInstance.exports;
          if (!persistentRgbaPtr) {
            persistentRgbaPtr = cutoutWasm.fastart_cutout_alloc(RGBA_BYTES);
            persistentInputPtr = cutoutWasm.fastart_cutout_alloc(INPUT * 4);
            persistentAlphaPtr = cutoutWasm.fastart_cutout_alloc(OUTPUT * 4);
            persistentRlePtr = cutoutWasm.fastart_cutout_alloc(RLE_CAPACITY);
          }
          return true;
        } catch (wasmErr) {
          console.warn('[CutoutWorker] Cutout WASM initialization note:', wasmErr);
          return false;
        }
      }
      async function idbGetAsset(key) {
        if (typeof indexedDB === 'undefined') return null;
        return new Promise((resolve) => {
          try {
            const req = indexedDB.open('fastart_ml_cache', 1);
            req.onupgradeneeded = () => {
              try { req.result.createObjectStore('assets'); } catch {}
            };
            req.onerror = () => resolve(null);
            req.onsuccess = () => {
              try {
                const tx = req.result.transaction('assets', 'readonly');
                const g = tx.objectStore('assets').get(key);
                g.onsuccess = () => resolve(g.result ? new Uint8Array(g.result) : null);
                g.onerror = () => resolve(null);
              } catch { resolve(null); }
            };
          } catch { resolve(null); }
        });
      }
      async function idbPutAsset(key, bytes) {
        if (typeof indexedDB === 'undefined' || !bytes || bytes.byteLength < 100000) return;
        return new Promise((resolve) => {
          try {
            const req = indexedDB.open('fastart_ml_cache', 1);
            req.onupgradeneeded = () => {
              try { req.result.createObjectStore('assets'); } catch {}
            };
            req.onerror = () => resolve();
            req.onsuccess = () => {
              try {
                const tx = req.result.transaction('assets', 'readwrite');
                tx.objectStore('assets').put(bytes.slice().buffer, key);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
              } catch { resolve(); }
            };
          } catch { resolve(); }
        });
      }
      async function fetchCachedModelBytes(url) {
        if (preloadedModelBytes && preloadedModelBytes.byteLength > 1000000) {
          return preloadedModelBytes;
        }
        const idbBytes = await idbGetAsset('modnet_v20');
        if (idbBytes && idbBytes.byteLength > 20000000) {
          return idbBytes;
        }
        const fetched = await fetchCachedBinaryAsset(url, 'Studio MODNet model');
        void idbPutAsset('modnet_v20', fetched);
        return fetched;
      }
      async function fetchCachedOrtWasmBytes() {
        const idbBytes = await idbGetAsset('ort_wasm_1_23');
        if (idbBytes && idbBytes.byteLength > 1000000) {
          return idbBytes;
        }
        const fetched = await fetchCachedBinaryAsset(ortWasmPaths + 'ort-wasm-simd-threaded.wasm', 'ONNX WASM runtime');
        void idbPutAsset('ort_wasm_1_23', fetched);
        return fetched;
      }
      async function initializeOnnxRuntime() {
        if (typeof importScripts !== 'function') return false;
        try {
          const [modelBytes, ortWasmBytes] = await Promise.all([
            fetchCachedModelBytes(modnetModelUrl),
            isMobileDevice ? fetchCachedOrtWasmBytes().catch(() => null) : Promise.resolve(null),
          ]);

          const chosenOrtUrl = isMobileDevice ? ortWasmScriptUrl : ortAllScriptUrl;
          let usingWasmOnlyScript = chosenOrtUrl === ortWasmScriptUrl;
          try {
            importScripts(chosenOrtUrl);
          } catch (ortLoadErr) {
            if (chosenOrtUrl !== ortAllScriptUrl) {
              usingWasmOnlyScript = false;
              importScripts(ortAllScriptUrl);
            } else {
              throw ortLoadErr;
            }
          }
          if (typeof ort !== 'undefined' && !self.ort) {
            self.ort = ort;
          }
          if (!self.ort) throw new Error('ONNX Runtime Web bundle failed to export');

          self.ort.env.logLevel = 'error';
          self.ort.env.wasm.wasmPaths = ortWasmPaths;
          self.ort.env.wasm.proxy = false;
          self.ort.env.wasm.simd = true;
          if (usingWasmOnlyScript && ortWasmBytes && ortWasmBytes.byteLength > 1000000) {
            self.ort.env.wasm.wasmBinary = ortWasmBytes.buffer;
          }
          if (self.crossOriginIsolated) {
            const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
            self.ort.env.wasm.numThreads = Math.min(4, Math.max(2, Math.floor(cores / 2)));
          } else {
            self.ort.env.wasm.numThreads = 1;
          }

          let session = null;
          // On mobile browsers (iOS Safari / Android Chrome), WebGPU MODNet triggers partial EP splits
          // (Resize/Shape bouncing back to CPU) and heavy WGSL shader stalls (~10-25s). Use fast CPU WASM SIMD.
          if (!isMobileDevice && typeof navigator !== 'undefined' && navigator.gpu && typeof navigator.gpu.requestAdapter === 'function') {
            try {
              const adapter = await navigator.gpu.requestAdapter();
              if (adapter) {
                session = await self.ort.InferenceSession.create(modelBytes, {
                  executionProviders: [{ name: 'webgpu', powerPreference: 'high-performance' }, 'wasm'],
                  graphOptimizationLevel: 'all'
                });
                backend = 'webgpu';
              }
            } catch (gpuErr) {
              session = null;
            }
          }

          if (!session) {
            try {
              session = await self.ort.InferenceSession.create(modelBytes, {
                executionProviders: ['wasm'],
                graphOptimizationLevel: 'all'
              });
              backend = 'wasm';
            } catch (sessionErr) {
              console.warn('[CutoutWorker] WASM session creation error:', sessionErr);
              session = null;
            }
          }

          ortSession = session;
          ready = Boolean(session);
          if (ready && backend === 'webgpu') {
            // Pre-compile WebGPU compute pipelines during initialization so the first
            // user preview frame runs at steady-state speed instead of stalling on shader JIT.
            // If WebGPU execution fails on this driver/GPU, cleanly fall back to CPU WASM.
            let warmIn = null;
            let warmOut = null;
            let webgpuWarmOk = false;
            try {
              const warmBuf = new Float32Array(INPUT);
              warmIn = new self.ort.Tensor('float32', warmBuf, [1, 3, 512, 512]);
              const warmInName = ortSession.inputNames[0] || 'input';
              const warmOutName = ortSession.outputNames[0] || 'output';
              const warmRes = await ortSession.run({ [warmInName]: warmIn });
              warmOut = warmRes[warmOutName] || Object.values(warmRes)[0];
              webgpuWarmOk = Boolean(warmOut);
            } catch (warmErr) {
              console.warn('[CutoutWorker] WebGPU warmup failed, falling back to CPU WASM:', warmErr);
            } finally {
              try { warmIn?.dispose?.(); } catch {}
              try { warmOut?.dispose?.(); } catch {}
            }
            if (!webgpuWarmOk) {
              try { await session.release?.(); } catch {}
              try {
                session = await self.ort.InferenceSession.create(modelBytes, {
                  executionProviders: ['wasm'],
                  graphOptimizationLevel: 'all'
                });
                backend = 'wasm';
              } catch (wasmFallbackErr) {
                console.warn('[CutoutWorker] CPU WASM fallback session failed:', wasmFallbackErr);
                session = null;
              }
              ortSession = session;
              ready = Boolean(session);
            }
          }
          if (ready) {
            console.info('[CutoutWorker] Studio MODNet ready:', (backend || 'wasm').toUpperCase(), '(512x512 Portrait Matting)');
          }
          return ready;
        } catch (error) {
          console.warn('[CutoutWorker] ONNX Runtime initialization failed:', String(error));
          ortSession = null;
          return false;
        }
      }
      async function initialize() {
        if (ready) return true;
        if (!initializePromise) {
          initializePromise = (async () => {
            const [, ortOk] = await Promise.all([
              initializeCutoutCore(),
              initializeOnnxRuntime(),
            ]);
            if (!ortOk) throw new Error('AI Cutout ONNX Runtime failed to initialize');
            return true;
          })();
        }
        try {
          return await initializePromise;
        } finally {
          if (!ready) initializePromise = null;
        }
      }
      let currentTask = Promise.resolve();
      let offscreenBmpCanvas = null;
      let offscreenBmpCtx = null;
      let maskOffCanvas = null;
      let maskOffCtx = null;
      let maskOffImgData = null;
      let maskCropCanvas = null;
      let maskCropCtx = null;
      function buildWorkerMaskBitmap(rle, crop) {
        if (typeof OffscreenCanvas === 'undefined' || !rle || rle.length < 2) return null;
        try {
          let decodedPixels = 0;
          for (let i = 0; i < rle.length; i += 2) decodedPixels += rle[i];
          let w = 512, h = 512, needsCrop = false;
          if (decodedPixels > 0 && decodedPixels < OUTPUT) {
            w = (crop && crop.dw > 0) ? crop.dw : 512;
            h = (crop && crop.dh > 0 && crop.dw * crop.dh === decodedPixels)
              ? crop.dh
              : (decodedPixels % 512 === 0 ? (decodedPixels / 512) | 0 : Math.round(Math.sqrt(decodedPixels)));
            if (w * h !== decodedPixels && decodedPixels % 512 === 0) {
              w = 512;
              h = (decodedPixels / 512) | 0;
            }
          } else {
            needsCrop = Boolean(crop && (crop.dw !== 512 || crop.dh !== 512 || crop.dx !== 0 || crop.dy !== 0));
          }
          if (!maskOffCanvas) {
            maskOffCanvas = new OffscreenCanvas(w, h);
            maskOffCtx = maskOffCanvas.getContext('2d', { willReadFrequently: true });
          } else if (maskOffCanvas.width !== w || maskOffCanvas.height !== h) {
            maskOffCanvas.width = w;
            maskOffCanvas.height = h;
          }
          if (!maskOffCtx) return null;
          if (!maskOffImgData || maskOffImgData.width !== w || maskOffImgData.height !== h) {
            maskOffImgData = maskOffCtx.createImageData(w, h);
          }
          const data = maskOffImgData.data;
          const total = w * h;
          let outIdx = 0;
          for (let i = 0; i + 1 < rle.length && outIdx < total; i += 2) {
            const count = rle[i];
            const val = rle[i + 1];
            const end = Math.min(total, outIdx + count);
            for (let p = outIdx; p < end; p++) {
              const px = p * 4;
              data[px] = val; data[px + 1] = val; data[px + 2] = val; data[px + 3] = val;
            }
            outIdx = end;
          }
          maskOffCtx.putImageData(maskOffImgData, 0, 0);
          if (needsCrop && crop && crop.dw > 0 && crop.dh > 0) {
            if (!maskCropCanvas) {
              maskCropCanvas = new OffscreenCanvas(crop.dw, crop.dh);
              maskCropCtx = maskCropCanvas.getContext('2d');
            } else if (maskCropCanvas.width !== crop.dw || maskCropCanvas.height !== crop.dh) {
              maskCropCanvas.width = crop.dw;
              maskCropCanvas.height = crop.dh;
            }
            if (maskCropCtx) {
              maskCropCtx.clearRect(0, 0, crop.dw, crop.dh);
              maskCropCtx.drawImage(maskOffCanvas, crop.dx, crop.dy, crop.dw, crop.dh, 0, 0, crop.dw, crop.dh);
              return typeof maskCropCanvas.transferToImageBitmap === 'function' ? maskCropCanvas.transferToImageBitmap() : null;
            }
          }
          return typeof maskOffCanvas.transferToImageBitmap === 'function' ? maskOffCanvas.transferToImageBitmap() : null;
        } catch {
          return null;
        }
      }
      self.onmessage = ({data}) => {
        currentTask = currentTask.then(async () => {
          const {id, type, floatData, rgbaData, rgbaWidth, rgbaHeight, modelBytes: passedModelBytes, bitmap, threshold, feather, includeRawAlpha, includeMaskBitmap, crop, inferDim} = data;
          try {
            if (type === 'init') {
              if (passedModelBytes && passedModelBytes.byteLength > 1000000) {
                preloadedModelBytes = new Uint8Array(passedModelBytes);
              }
              const success = await initialize();
              self.postMessage({id, success, backend, rawAlpha: success ? new Float32Array(0) : null});
              return;
            }
            if (type === 'infer-frame' || type === 'infer-bitmap') {
              if (!await initialize()) throw new Error('Rust cutout worker is unavailable');
              let frameRgba = rgbaData;
              let srcW = rgbaWidth || 512;
              let srcH = rgbaHeight || 512;
              if (type === 'infer-bitmap') {
                if (!bitmap) throw new Error('Invalid ImageBitmap frame');
                try {
                  if (typeof OffscreenCanvas === 'undefined') throw new Error('OffscreenCanvas unavailable');
                  if (!offscreenBmpCanvas) {
                    offscreenBmpCanvas = new OffscreenCanvas(512, 512);
                    offscreenBmpCtx = offscreenBmpCanvas.getContext('2d', { willReadFrequently: true });
                  }
                  if (!offscreenBmpCtx) throw new Error('OffscreenCanvas 2D context unavailable');
                  const c = crop || { dx: 0, dy: 0, dw: 512, dh: 512 };
                  offscreenBmpCtx.fillStyle = '#808080';
                  offscreenBmpCtx.fillRect(0, 0, 512, 512);
                  offscreenBmpCtx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, c.dx, c.dy, c.dw, c.dh);
                  frameRgba = offscreenBmpCtx.getImageData(0, 0, 512, 512).data;
                  srcW = 512;
                  srcH = 512;
                } finally {
                  try { bitmap.close(); } catch {}
                }
              }
              const expectedRgbaBytes = srcW * srcH * 4;
              if (!frameRgba || frameRgba.length !== expectedRgbaBytes) throw new Error('Invalid RGBA frame');
              
              let rle = null;
              let rawAlphaOutput = null;
              const targetInferDim = resolveInferDim(inferDim);
              if (cutoutWasm && persistentRgbaPtr && persistentInputPtr && persistentAlphaPtr && persistentRlePtr) {
                upsampleRgbaTo512(frameRgba, srcW, srcH, new Uint8Array(cutoutWasm.memory.buffer, persistentRgbaPtr, RGBA_BYTES));
                let tensorData;
                if (targetInferDim < 512 || srcW !== 512 || srcH !== 512) {
                  tensorData = prepareInferTensorFromRgba(frameRgba, srcW, srcH, targetInferDim);
                } else {
                  cutoutWasm.fastart_cutout_prepare_modnet_input(persistentRgbaPtr, 512, 512, persistentInputPtr);
                  if (!sOrtInput) sOrtInput = new Float32Array(INPUT);
                  sOrtInput.set(new Float32Array(cutoutWasm.memory.buffer, persistentInputPtr, INPUT));
                  tensorData = sOrtInput;
                }
                const input = new self.ort.Tensor('float32', tensorData, [1, 3, targetInferDim, targetInferDim]);
                const inputName = ortSession.inputNames[0] || 'input';
                const outputName = ortSession.outputNames[0] || 'output';
                let output = null;
                try {
                  const result = await ortSession.run({ [inputName]: input });
                  output = result[outputName] || Object.values(result)[0];
                  upsampleInferAlphaTo512(output.data, new Float32Array(cutoutWasm.memory.buffer, persistentAlphaPtr, OUTPUT), targetInferDim);
                } finally {
                  try { input.dispose?.(); } catch {}
                  try { output?.dispose?.(); } catch {}
                }

                const cropX = crop ? (crop.dx | 0) : 0;
                const cropY = crop ? (crop.dy | 0) : 0;
                const cropW = crop ? (crop.dw | 0) : 0;
                const cropH = crop ? (crop.dh | 0) : 0;
                const rleLength = cutoutWasm.fastart_cutout_modnet_alpha_to_rle_rgba
                  ? cutoutWasm.fastart_cutout_modnet_alpha_to_rle_rgba(persistentAlphaPtr, persistentRgbaPtr, threshold, feather, cropX, cropY, cropW, cropH, persistentRlePtr, RLE_CAPACITY)
                  : cutoutWasm.fastart_cutout_modnet_alpha_to_rle_cropped
                  ? cutoutWasm.fastart_cutout_modnet_alpha_to_rle_cropped(persistentAlphaPtr, threshold, feather, cropX, cropY, cropW, cropH, persistentRlePtr, RLE_CAPACITY)
                  : cutoutWasm.fastart_cutout_modnet_alpha_to_rle(persistentAlphaPtr, threshold, feather, persistentRlePtr, RLE_CAPACITY);
                if (!rleLength) throw new Error('Rust MODNet RLE encoding failed');
                // Re-read views from current cutoutWasm.memory.buffer AFTER WASM execution in case memory grew
                const freshMemBuf = cutoutWasm.memory.buffer;
                rle = new Uint8Array(new Uint8Array(freshMemBuf, persistentRlePtr, rleLength));
                rawAlphaOutput = includeRawAlpha
                  ? new Float32Array(new Float32Array(freshMemBuf, persistentAlphaPtr, OUTPUT))
                  : null;
              } else {
                ensureJsScratch();
                let tensorData;
                if (targetInferDim < 512 || srcW !== 512 || srcH !== 512) {
                  tensorData = prepareInferTensorFromRgba(frameRgba, srcW, srcH, targetInferDim);
                } else {
                  const invScale = 1.0 / 127.5;
                  for (let i = 0; i < OUTPUT; i++) {
                    const idx = i * 4;
                    sInput[i] = (frameRgba[idx] - 127.5) * invScale;
                    sInput[OUTPUT + i] = (frameRgba[idx + 1] - 127.5) * invScale;
                    sInput[2 * OUTPUT + i] = (frameRgba[idx + 2] - 127.5) * invScale;
                  }
                  tensorData = sInput;
                }
                const input = new self.ort.Tensor('float32', tensorData, [1, 3, targetInferDim, targetInferDim]);
                const inputName = ortSession.inputNames[0] || 'input';
                const outputName = ortSession.outputNames[0] || 'output';
                let output = null;
                try {
                  const result = await ortSession.run({ [inputName]: input });
                  output = result[outputName] || Object.values(result)[0];
                  upsampleInferAlphaTo512(output.data, sRawAlpha, targetInferDim);
                  rawAlphaOutput = sRawAlpha;
                } finally {
                  try { input.dispose?.(); } catch {}
                  try { output?.dispose?.(); } catch {}
                }

                const tNorm = (threshold <= 0.001 && feather <= 0.001) ? 0.45 : Math.max(0, Math.min(1, threshold));
                const sNorm = (threshold <= 0.001 && feather <= 0.001) ? 0.25 : Math.max(0, Math.min(1, feather));
                const vMin = Math.max(0.04, Math.min(0.15, 0.05 + tNorm * 0.08 - sNorm * 0.03));
                const vMax = Math.max(vMin + 0.20, Math.min(0.85, 0.58 + tNorm * 0.10 + sNorm * 0.08));
                const span = Math.max(0.10, vMax - vMin);
                const invSpan = 1.0 / span;

                // Step 1: Find high-confidence Human Core Seeds (raw alpha >= 0.50)
                const coreVisited = sVisited;
                coreVisited.fill(0);
                const labels = sLabels;
                labels.fill(0);
                let currentLabel = 0;
                const compSizes = [];
                const queue = sQueue;

                for (let idx = 0; idx < OUTPUT; idx++) {
                  if (rawAlphaOutput[idx] >= 0.50 && coreVisited[idx] === 0) {
                    currentLabel++;
                    let head = 0;
                    let tail = 0;
                    queue[tail++] = idx;
                    coreVisited[idx] = 1;
                    labels[idx] = currentLabel;
                    let count = 0;

                    while (head < tail) {
                      const cur = queue[head++];
                      count++;
                      const cy = (cur / 512) | 0;
                      const cx = cur % 512;

                      if (cy > 0) {
                        const n = cur - 512;
                        if (rawAlphaOutput[n] >= 0.50 && coreVisited[n] === 0) {
                          coreVisited[n] = 1;
                          labels[n] = currentLabel;
                          queue[tail++] = n;
                        }
                      }
                      if (cy + 1 < 512) {
                        const n = cur + 512;
                        if (rawAlphaOutput[n] >= 0.50 && coreVisited[n] === 0) {
                          coreVisited[n] = 1;
                          labels[n] = currentLabel;
                          queue[tail++] = n;
                        }
                      }
                      if (cx > 0) {
                        const n = cur - 1;
                        if (rawAlphaOutput[n] >= 0.50 && coreVisited[n] === 0) {
                          coreVisited[n] = 1;
                          labels[n] = currentLabel;
                          queue[tail++] = n;
                        }
                      }
                      if (cx + 1 < 512) {
                        const n = cur + 1;
                        if (rawAlphaOutput[n] >= 0.50 && coreVisited[n] === 0) {
                          coreVisited[n] = 1;
                          labels[n] = currentLabel;
                          queue[tail++] = n;
                        }
                      }
                    }
                    compSizes.push({ label: currentLabel, size: count });
                  }
                }

                // Step 2: Geodesic Region Growing from the human core
                const isHuman = sIsHuman;
                isHuman.fill(0);
                let maxComp = null;
                for (let i = 0; i < compSizes.length; i++) {
                  if (!maxComp || compSizes[i].size > maxComp.size) {
                    maxComp = compSizes[i];
                  }
                }

                if (maxComp && maxComp.size >= 120) {
                  // Step 2: Anatomical Head Crown Detection on primary body component
                  const maxLabel = maxComp.label;
                  let bodyMinY = 512, bodyMaxY = 0;
                  const rowSpans = [];

                  for (let y = 0; y < 512; y++) {
                    let rowMinX = 512, rowMaxX = 0, count = 0;
                    for (let x = 0; x < 512; x++) {
                      if (labels[y * 512 + x] === maxLabel) {
                        count++;
                        if (x < rowMinX) rowMinX = x;
                        if (x > rowMaxX) rowMaxX = x;
                      }
                    }
                    if (count > 0) {
                      if (y < bodyMinY) bodyMinY = y;
                      if (y > bodyMaxY) bodyMaxY = y;
                      rowSpans[y] = { span: rowMaxX - rowMinX + 1 };
                    }
                  }

                  let crownY = bodyMinY;
                  for (let y = bodyMinY; y <= Math.min(bodyMaxY, bodyMinY + 60); y++) {
                    const s = rowSpans[y];
                    if (s && s.span >= 6) {
                      let sustained = 0;
                      for (let k = 1; k <= 4; k++) {
                        if (rowSpans[y + k] && rowSpans[y + k].span >= 6) sustained++;
                      }
                      if (sustained >= 3) {
                        crownY = y;
                        break;
                      }
                    }
                  }

                  // Step 3: Valid Core Labels — keep secondary component ONLY if it starts AT/BELOW crownY
                  // AND has horizontal overlap with the main subject's shoulder band.
                  // This eliminates floating trees/antennas/plants whose tops are above the head
                  // even if their bottom pixels dip slightly below (the old compMaxY > crownY was too permissive).
                  const validCoreLabels = new Uint8Array(currentLabel + 1);
                  validCoreLabels[maxComp.label] = 1;
                  const minKeepSize = (maxComp.size / 6) | 0;

                  // Compute main subject's shoulder x-span at/below crownY for overlap check
                  let mainMinXAtCrown = 512, mainMaxXAtCrown = 0;
                  const shoulderScanEnd = Math.min(crownY + 20, 511);
                  for (let sy = crownY; sy <= shoulderScanEnd; sy++) {
                    for (let sx = 0; sx < 512; sx++) {
                      if (labels[sy * 512 + sx] === maxComp.label) {
                        if (sx < mainMinXAtCrown) mainMinXAtCrown = sx;
                        if (sx > mainMaxXAtCrown) mainMaxXAtCrown = sx;
                      }
                    }
                  }

                  for (let i = 0; i < compSizes.length; i++) {
                    if (compSizes[i].label === maxComp.label) continue;
                    if (compSizes[i].size >= minKeepSize) {
                      let compMinY = 512, compMaxY = 0, compMinX = 512, compMaxX = 0;
                      for (let idx = 0; idx < OUTPUT; idx++) {
                        if (labels[idx] === compSizes[i].label) {
                          const cy = (idx / 512) | 0;
                          const cx = idx % 512;
                          if (cy < compMinY) compMinY = cy;
                          if (cy > compMaxY) compMaxY = cy;
                          if (cx < compMinX) compMinX = cx;
                          if (cx > compMaxX) compMaxX = cx;
                        }
                      }
                      // Must START at/below crown and horizontally overlap with main subject
                      const startsBelowCrown = compMinY >= crownY;
                      const overlapX = compMinX <= mainMaxXAtCrown && compMaxX >= mainMinXAtCrown;
                      if (startsBelowCrown && overlapX) {
                        validCoreLabels[compSizes[i].label] = 1;
                      }
                    }
                  }

                  // Step 4: Geodesic Region Growing from human core
                  let head = 0;
                  let tail = 0;
                  for (let idx = 0; idx < OUTPUT; idx++) {
                    const l = labels[idx];
                    if (l > 0 && validCoreLabels[l] === 1) {
                      const cy = (idx / 512) | 0;
                      if (cy >= crownY) {
                        isHuman[idx] = 1;
                        queue[tail++] = idx;
                      }
                    }
                  }

                  while (head < tail) {
                    const cur = queue[head++];
                    const cy = (cur / 512) | 0;
                    const cx = cur % 512;

                    for (let dy = -1; dy <= 1; dy++) {
                      for (let dx = -1; dx <= 1; dx++) {
                        if (dx === 0 && dy === 0) continue;
                        const ny = cy + dy;
                        const nx = cx + dx;
                        if (ny >= crownY && ny < 512 && nx >= 0 && nx < 512) {
                          const nIdx = ny * 512 + nx;
                          if (isHuman[nIdx] === 0 && rawAlphaOutput[nIdx] >= vMin) {
                            isHuman[nIdx] = 1;
                            queue[tail++] = nIdx;
                          }
                        }
                      }
                    }
                  }

                  // Natural crown apex dome 1-2 pixels above crownY
                  for (let y = Math.max(0, crownY - 2); y < crownY; y++) {
                    for (let x = 0; x < 512; x++) {
                      const idx = y * 512 + x;
                      if (rawAlphaOutput[idx] >= 0.50 && isHuman[idx + 512] === 1) {
                        isHuman[idx] = 1;
                      }
                    }
                  }
                } else {
                  for (let idx = 0; idx < OUTPUT; idx++) {
                    if (rawAlphaOutput[idx] >= vMin) isHuman[idx] = 1;
                  }
                }

                // Step 5: Two-Pass Euclidean Distance Transform
                const dist = sDist;
                const INF = 1e6;
                for (let idx = 0; idx < OUTPUT; idx++) {
                  dist[idx] = isHuman[idx] === 1 ? INF : 0.0;
                }

                // Forward pass (top-left to bottom-right)
                for (let y = 0; y < 512; y++) {
                  const row = y * 512;
                  const rowPrev = y > 0 ? (y - 1) * 512 : -1;
                  for (let x = 0; x < 512; x++) {
                    const idx = row + x;
                    if (dist[idx] > 0.0) {
                      let m = dist[idx];
                      if (x > 0) {
                        const d = dist[idx - 1] + 1.0;
                        if (d < m) m = d;
                      }
                      if (rowPrev >= 0) {
                        const d = dist[rowPrev + x] + 1.0;
                        if (d < m) m = d;
                        if (x > 0) {
                          const dDiag = dist[rowPrev + x - 1] + 1.414;
                          if (dDiag < m) m = dDiag;
                        }
                        if (x + 1 < 512) {
                          const dDiag = dist[rowPrev + x + 1] + 1.414;
                          if (dDiag < m) m = dDiag;
                        }
                      }
                      dist[idx] = m;
                    }
                  }
                }

                // Backward pass (bottom-right to top-left)
                for (let y = 511; y >= 0; y--) {
                  const row = y * 512;
                  const rowNext = y + 1 < 512 ? (y + 1) * 512 : -1;
                  for (let x = 511; x >= 0; x--) {
                    const idx = row + x;
                    if (dist[idx] > 0.0) {
                      let m = dist[idx];
                      if (x + 1 < 512) {
                        const d = dist[idx + 1] + 1.0;
                        if (d < m) m = d;
                      }
                      if (rowNext >= 0) {
                        const d = dist[rowNext + x] + 1.0;
                        if (d < m) m = d;
                        if (x + 1 < 512) {
                          const dDiag = dist[rowNext + x + 1] + 1.414;
                          if (dDiag < m) m = dDiag;
                        }
                        if (x > 0) {
                          const dDiag = dist[rowNext + x - 1] + 1.414;
                          if (dDiag < m) m = dDiag;
                        }
                      }
                      dist[idx] = m;
                    }
                  }
                }

                // Step 6: Level-Set Gaussian Curvature Smoothing for Sharp & Smooth Curves
                const phi = sPhi;
                phi.fill(0);
                for (let idx = 0; idx < OUTPUT; idx++) {
                  if (isHuman[idx] === 1) {
                    const d = dist[idx];
                    const r = rawAlphaOutput[idx];
                    if (d >= 2.5) {
                      phi[idx] = Math.max(r, 0.85);
                    } else if (d >= 1.0) {
                      const w = (d - 1.0) / 1.5;
                      phi[idx] = Math.max(r, r * (1.0 - w) + 0.85 * w);
                    } else {
                      phi[idx] = r;
                    }
                  }
                }

                // Separable 5-tap Gaussian Blur to eliminate raster discretization ripples
                const kernel = [0.06136, 0.24477, 0.38774, 0.24477, 0.06136];
                const temp = sTemp;
                const smoothed = sSmoothed;

                // Horizontal pass
                for (let y = 0; y < 512; y++) {
                  const row = y * 512;
                  for (let x = 0; x < 512; x++) {
                    let sum = 0.0;
                    for (let k = -2; k <= 2; k++) {
                      const nx = Math.max(0, Math.min(511, x + k));
                      sum += phi[row + nx] * kernel[k + 2];
                    }
                    temp[row + x] = sum;
                  }
                }

                // Vertical pass
                for (let y = 0; y < 512; y++) {
                  for (let x = 0; x < 512; x++) {
                    let sum = 0.0;
                    for (let k = -2; k <= 2; k++) {
                      const ny = Math.max(0, Math.min(511, y + k));
                      sum += temp[ny * 512 + x] * kernel[k + 2];
                    }
                    smoothed[y * 512 + x] = sum;
                  }
                }

                // Sharp & Smooth Curve Sigmoid Mapping (synced with Rust v31 cutoff=0.58)
                const cutoff = Math.max(0.45, Math.min(0.70, 0.58 + (tNorm - 0.45) * 0.20));
                const halfW = Math.max(0.05, Math.min(0.14, 0.08 + (sNorm - 0.25) * 0.06));
                const minThresh = cutoff - halfW;
                const maxThresh = cutoff + halfW;
                const invW = 1.0 / (2.0 * halfW);

                const alphaBuffer = sAlpha;

                for (let idx = 0; idx < OUTPUT; idx++) {
                  if (isHuman[idx] === 1) {
                    const cy = (idx / 512) | 0;
                    if (cy >= 510 && rawAlphaOutput[idx] >= 0.15) {
                      alphaBuffer[idx] = 255;
                      continue;
                    }

                    const d = dist[idx];
                    const val = smoothed[idx];
                    let opacity = 0;
                    if (val <= minThresh) {
                      opacity = 0;
                    } else if (val >= maxThresh) {
                      opacity = 255;
                    } else {
                      const u = (val - minThresh) * invW;
                      const s = u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
                      opacity = Math.round(s * 255.0);
                    }

                    if (d < 1.5 && opacity > 0) {
                      const boundaryWeight = Math.min(1.0, d / 1.45);
                      alphaBuffer[idx] = Math.min(254, Math.max(1, Math.round(opacity * boundaryWeight)));
                    } else {
                      alphaBuffer[idx] = opacity;
                    }
                  } else {
                    alphaBuffer[idx] = 0;
                  }
                }

                let rleLen = 0;
                let curByte = 0;
                let curCount = 0;
                for (let i = 0; i < OUTPUT; i++) {
                  const byteVal = alphaBuffer[i];
                  if (curCount === 0) {
                    curByte = byteVal;
                    curCount = 1;
                  } else if (curByte === byteVal && curCount < 255) {
                    curCount++;
                  } else {
                    sRleBuf[rleLen++] = curCount;
                    sRleBuf[rleLen++] = curByte;
                    curByte = byteVal;
                    curCount = 1;
                  }
                }
                if (curCount > 0) {
                  sRleBuf[rleLen++] = curCount;
                  sRleBuf[rleLen++] = curByte;
                }
                rle = sRleBuf.slice(0, rleLen);
                rawAlphaOutput = includeRawAlpha ? new Float32Array(sRawAlpha) : null;
              }

              const wantBitmap = includeMaskBitmap !== undefined ? Boolean(includeMaskBitmap) : !includeRawAlpha;
              const maskBitmap = (wantBitmap && rle) ? buildWorkerMaskBitmap(rle, crop) : null;
              const resultMsg = {id, success: true, rle, rawAlpha: rawAlphaOutput, maskBitmap};
              const transfers = [rle.buffer];
              if (includeRawAlpha && rawAlphaOutput) transfers.push(rawAlphaOutput.buffer);
              if (maskBitmap) transfers.push(maskBitmap);
              self.postMessage(resultMsg, transfers);
              return;
            }
            if (type === 'infer') {
              if (!floatData || floatData.length !== INPUT) throw new Error('Invalid input');
              if (!await initialize()) throw new Error('AI Cutout initialization failed');
              const input = new self.ort.Tensor('float32', floatData, [1, 3, 512, 512]);
              const inputName = ortSession.inputNames[0] || 'input';
              const outputName = ortSession.outputNames[0] || 'output';
              let output = null;
              let copy = null;
              try {
                const result = await ortSession.run({ [inputName]: input });
                output = result[outputName] || Object.values(result)[0];
                copy = new Float32Array(output.data);
              } finally {
                try { input.dispose?.(); } catch {}
                try { output?.dispose?.(); } catch {}
              }
              self.postMessage({id, success: true, rawAlpha: copy}, [copy.buffer]);
              return;
            }
          } catch (error) { self.postMessage({id, success: false, error: String(error)}); }
        }).catch((err) => {
          self.postMessage({id: data?.id, success: false, error: String(err)});
        });
      };
    `;
    const url = URL.createObjectURL(new Blob([workerCode], { type: "application/javascript" }));
    const worker = new Worker(url);
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 15_000);
    const slot: CutoutWorkerSlot = { worker, active: 0 };
    worker.onmessage = ({data}) => {
      if (data.backend) {
        this.backend = String(data.backend);
        console.log(`[CutoutWorkerBridge] Worker ready with ${data.backend.toUpperCase()} acceleration`);
      }
      const pending = this.pending.get(data.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(data.id);
      pending.slot.active = Math.max(0, pending.slot.active - 1);
      if (!data.success) console.warn("[CutoutWorkerBridge] Rust inference request failed:", data.error || "unknown worker error");
      pending.resolve(data.success ? { rawAlpha: data.rawAlpha ?? null, rle: data.rle ?? null, maskBitmap: data.maskBitmap ?? null } : null);
    };
    worker.onerror = (err) => {
      console.warn("[CutoutWorkerBridge] Worker error:", (err as ErrorEvent)?.message || err);
      for (const [pendingId, pending] of Array.from(this.pending.entries())) {
        if (pending.slot === slot) {
          clearTimeout(pending.timer);
          this.pending.delete(pendingId);
          slot.active = Math.max(0, slot.active - 1);
          pending.resolve(null);
        }
      }
    };
    return slot;
  }

  public async init(modelBytes?: Uint8Array | null): Promise<boolean> {
    if (modelBytes && modelBytes.byteLength > 1_000_000) {
      this.preloadedModelBytes = modelBytes;
    }
    if (this.ready) return true;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const primary = this.createWorker();
      if (!primary) return false;
      this.workers.push(primary);
      const modelCopy = this.preloadedModelBytes ? this.preloadedModelBytes.slice() : undefined;
      const ok = await this.requestOnWorker(
        primary,
        "init",
        undefined,
        modelCopy ? { threshold: 0, feather: 0, includeRawAlpha: false, modelBytes: modelCopy } : undefined,
        20_000,
      );
      if (!ok) {
        this.terminate();
        return false;
      }
      this.ready = true;

      const maxWorkers = this.desiredWorkerCount();
      if (maxWorkers > 1) {
        setTimeout(async () => {
          const secondary = this.createWorker();
          if (secondary) {
            this.workers.push(secondary);
            await this.requestOnWorker(secondary, "init", undefined, undefined, 20_000);
          }
        }, 50);
      }

      return true;
    })().finally(() => { this.initPromise = null; });
    return this.initPromise;
  }

  private requestOnWorker(
    slot: CutoutWorkerSlot,
    type: "init" | "infer" | "infer-frame" | "infer-bitmap",
    floatData?: Float32Array,
    frameData?: {
      rgbaData?: Uint8ClampedArray;
      rgbaWidth?: number;
      rgbaHeight?: number;
      modelBytes?: Uint8Array;
      bitmap?: ImageBitmap;
      threshold: number;
      feather: number;
      includeRawAlpha: boolean;
      includeMaskBitmap?: boolean;
      crop?: { dx: number; dy: number; dw: number; dh: number };
      inferDim?: number;
    },
    timeout = 30_000,
  ): Promise<CutoutWorkerResult | null> {
    const id = ++this.nextId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        pending.slot.active = Math.max(0, pending.slot.active - 1);
        resolve(null);
      }, timeout);
      slot.active++;
      this.pending.set(id, { resolve, timer, slot });
      try {
        const payload = { id, type, floatData, ...frameData };
        const transfers: Transferable[] = [];
        if (frameData?.bitmap) transfers.push(frameData.bitmap);
        else if (frameData?.rgbaData) transfers.push(frameData.rgbaData.buffer as ArrayBuffer);
        if (frameData?.modelBytes) transfers.push(frameData.modelBytes.buffer as ArrayBuffer);
        slot.worker.postMessage(payload, transfers);
      } catch (error) {
        if (frameData?.bitmap) {
          try { frameData.bitmap.close(); } catch {}
        }
        clearTimeout(timer);
        this.pending.delete(id);
        slot.active = Math.max(0, slot.active - 1);
        console.warn("[CutoutWorkerBridge] Could not submit inference request:", error);
        resolve(null);
      }
    });
  }

  private request(type: "init" | "infer", floatData?: Float32Array, timeout = 30_000): Promise<CutoutWorkerResult | null> {
    if (this.workers.length === 0) return Promise.resolve(null);
    const slot = this.workers.reduce((best, candidate) => candidate.active < best.active ? candidate : best);
    return this.requestOnWorker(slot, type, floatData, undefined, timeout);
  }

  public async runInference(floatData: Float32Array): Promise<Float32Array | null> {
    if (floatData.length !== 3 * 512 * 512) return null;
    if (!(await this.init())) return null;
    return (await this.request("infer", floatData))?.rawAlpha ?? null;
  }

  public async runBitmapFrame(
    bitmap: ImageBitmap,
    threshold: number,
    feather: number,
    includeRawAlpha: boolean,
    crop?: { dx: number; dy: number; dw: number; dh: number },
    includeMaskBitmap = false,
    inferDim?: number,
  ): Promise<CutoutWorkerResult | null> {
    if (!(await this.init()) || this.workers.length === 0) {
      try { bitmap.close(); } catch {}
      return null;
    }
    const idleSlot = this.workers.find((w) => w.active === 0);
    const slot = idleSlot || this.workers.reduce((best, candidate) => candidate.active < best.active ? candidate : best);
    return this.requestOnWorker(slot, "infer-bitmap", undefined, { bitmap, threshold, feather, includeRawAlpha, includeMaskBitmap, crop, inferDim });
  }

  public async runFrame(
    rgbaData: Uint8ClampedArray,
    threshold: number,
    feather: number,
    includeRawAlpha: boolean,
    crop?: { dx: number; dy: number; dw: number; dh: number },
    includeMaskBitmap = false,
    rgbaWidth = 512,
    rgbaHeight = 512,
    inferDim?: number,
  ): Promise<CutoutWorkerResult | null> {
    if (rgbaData.length !== rgbaWidth * rgbaHeight * 4 || !(await this.init())) return null;
    if (this.workers.length === 0) return null;
    const idleSlot = this.workers.find((w) => w.active === 0);
    const slot = idleSlot || this.workers.reduce((best, candidate) => candidate.active < best.active ? candidate : best);
    return this.requestOnWorker(slot, "infer-frame", undefined, { rgbaData, rgbaWidth, rgbaHeight, threshold, feather, includeRawAlpha, includeMaskBitmap, crop, inferDim });
  }

  public terminate(): void {
    this.workers.forEach(({worker}) => worker.terminate());
    this.workers = [];
    this.ready = false;
    this.pending.forEach(({timer, resolve}) => { clearTimeout(timer); resolve(null); });
    this.pending.clear();
    this.initPromise = null;
  }
}

export const cutoutWorkerBridge = new CutoutWorkerBridge();
