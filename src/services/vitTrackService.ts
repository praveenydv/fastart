import { Platform } from "react-native";
import { resolveAssetUrl } from "../utils/router";

const MODEL_URL = "/models/vittrack.onnx";
const TEMPLATE_SIZE = 128;
const SEARCH_SIZE = 256;
const GRID_SIZE = 16;

// ImageNet mean & std used by OpenCV Zoo VitTrack
const MEAN_R = 0.485;
const MEAN_G = 0.456;
const MEAN_B = 0.406;
const STD_R = 0.229;
const STD_G = 0.224;
const STD_B = 0.225;

// Precomputed 16x16 Hanning window for smooth spatial prior
const HANNING_WINDOW = (() => {
  const win = new Float32Array(GRID_SIZE * GRID_SIZE);
  const hann1d = new Float32Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    hann1d[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (GRID_SIZE - 1)));
  }
  let sum = 0;
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const v = hann1d[y] * hann1d[x];
      win[y * GRID_SIZE + x] = v;
      sum += v;
    }
  }
  if (sum > 0) {
    // Normalize peak to 1.0 for clean blending with sigmoid scores
    let maxV = 0;
    for (let i = 0; i < win.length; i++) if (win[i] > maxV) maxV = win[i];
    if (maxV > 0) {
      for (let i = 0; i < win.length; i++) win[i] /= maxV;
    }
  }
  return win;
})();

export type VitTrackModelStatus =
  | "idle"
  | "needs_download"
  | "checking"
  | "downloading"
  | "ready"
  | "error";

export interface VitTrackModelState {
  status: VitTrackModelStatus;
  progress: number; // 0..100
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
}

const CACHE_NAME = "fastart-ai-models-v1";
const APPROX_MODEL_BYTES = 715_000;

export interface VitTrackResult {
  cx: number;
  cy: number;
  bw: number;
  bh: number;
  confidence: number;
}

let ortModule: any = null;
let sessionPromise: Promise<boolean> | null = null;
let cachedSession: any = null;
let modelState: VitTrackModelState = { status: "idle", progress: 0 };
const statusListeners = new Set<(state: VitTrackModelState) => void>();

function updateModelState(next: VitTrackModelState) {
  modelState = next;
  statusListeners.forEach((fn) => {
    try {
      fn(modelState);
    } catch {}
  });
}

export function getVitTrackStatus(): VitTrackModelState {
  return modelState;
}

export function subscribeVitTrackStatus(
  listener: (state: VitTrackModelState) => void,
): () => void {
  statusListeners.add(listener);
  listener(modelState);
  return () => statusListeners.delete(listener);
}

async function getOrt(): Promise<any> {
  if (ortModule) return ortModule;
  if (typeof window === "undefined") return null;
  if ((window as any).ort) {
    ortModule = (window as any).ort;
    return ortModule;
  }

  return new Promise((resolve) => {
    const existing = document.querySelector(
      'script[src*="ort.wasm.min.js"], script[src*="ort.all.min.js"]',
    );
    if (existing) {
      if ((window as any).ort) {
        ortModule = (window as any).ort;
        return resolve(ortModule);
      }
      existing.addEventListener("load", () => {
        ortModule = (window as any).ort || null;
        resolve(ortModule);
      });
      existing.addEventListener("error", () => resolve(null));
      return;
    }

    const script = document.createElement("script");
    script.src = resolveAssetUrl("/onnxruntime/ort.wasm.min.js");
    script.onload = () => {
      const ort = (window as any).ort;
      if (ort) {
        ort.env.logLevel = "error";
        ort.env.wasm.wasmPaths = resolveAssetUrl("/onnxruntime/");
        ort.env.wasm.simd = true;
        ort.env.wasm.proxy = false;
        ort.env.wasm.numThreads = 1;
        ortModule = ort;
      }
      resolve(ort || null);
    };
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
}

async function loadSessionFromBytes(modelBytes: Uint8Array): Promise<boolean> {
  const ort = await getOrt();
  if (!ort) {
    updateModelState({
      status: "error",
      progress: 0,
      error: "ONNX Runtime failed to load",
    });
    return false;
  }
  if (ort?.env?.wasm) {
    ort.env.logLevel = "error";
    ort.env.wasm.wasmPaths = resolveAssetUrl("/onnxruntime/");
  }
  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  cachedSession = session;
  updateModelState({
    status: "ready",
    progress: 100,
    downloadedBytes: modelBytes.byteLength,
    totalBytes: modelBytes.byteLength,
  });
  return true;
}

export async function checkVitTrackModelAvailability(): Promise<boolean> {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  if (cachedSession) {
    if (modelState.status !== "ready") {
      updateModelState({ status: "ready", progress: 100 });
    }
    return true;
  }
  if (sessionPromise) return sessionPromise;

  try {
    updateModelState({ status: "checking", progress: 10 });
    const modelUrl = resolveAssetUrl(MODEL_URL);
    if (typeof caches !== "undefined" && typeof caches.open === "function") {
      const cache = await caches.open(CACHE_NAME);
      const cachedResp = await cache.match(modelUrl);
      if (cachedResp && cachedResp.ok) {
        const buf = await cachedResp.arrayBuffer();
        if (buf.byteLength >= 500_000) {
          return await loadSessionFromBytes(new Uint8Array(buf));
        }
      }
    }
    updateModelState({
      status: "needs_download",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: APPROX_MODEL_BYTES,
    });
    return false;
  } catch {
    updateModelState({
      status: "needs_download",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: APPROX_MODEL_BYTES,
    });
    return false;
  }
}

export async function initVitTrack(forceRetry = false): Promise<boolean> {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  if (cachedSession) {
    if (modelState.status !== "ready") {
      updateModelState({ status: "ready", progress: 100 });
    }
    return true;
  }
  if (!forceRetry && modelState.status === "error") return false;
  if (sessionPromise) return sessionPromise;

  sessionPromise = (async () => {
    try {
      updateModelState({
        status: "downloading",
        progress: 8,
        downloadedBytes: 0,
        totalBytes: APPROX_MODEL_BYTES,
      });
      const modelUrl = resolveAssetUrl(MODEL_URL);

      // Check cache first
      if (typeof caches !== "undefined" && typeof caches.open === "function") {
        try {
          const cache = await caches.open(CACHE_NAME);
          const cachedResp = await cache.match(modelUrl);
          if (cachedResp && cachedResp.ok) {
            const buf = await cachedResp.arrayBuffer();
            if (buf.byteLength >= 500_000) {
              return await loadSessionFromBytes(new Uint8Array(buf));
            }
          }
        } catch {}
      }

      const resp = await fetch(modelUrl);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const contentLength = Number(resp.headers.get("content-length") || APPROX_MODEL_BYTES);
      let modelBytes: Uint8Array;

      if (resp.body && typeof resp.body.getReader === "function") {
        const reader = resp.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            if (contentLength > 0) {
              const pct = Math.min(92, Math.round(10 + (received / contentLength) * 82));
              updateModelState({
                status: "downloading",
                progress: pct,
                downloadedBytes: received,
                totalBytes: contentLength,
              });
            }
          }
        }
        modelBytes = new Uint8Array(received);
        let offset = 0;
        for (const c of chunks) {
          modelBytes.set(c, offset);
          offset += c.byteLength;
        }
      } else {
        const buf = await resp.arrayBuffer();
        modelBytes = new Uint8Array(buf);
      }

      // Persist in Cache Storage for instant offline reuse
      if (typeof caches !== "undefined" && typeof caches.open === "function") {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(
            modelUrl,
            new Response(modelBytes.buffer.slice(0) as ArrayBuffer, {
              headers: { "Content-Type": "application/octet-stream" },
            }),
          );
        } catch {}
      }

      updateModelState({
        status: "downloading",
        progress: 96,
        downloadedBytes: modelBytes.byteLength,
        totalBytes: modelBytes.byteLength,
      });
      return await loadSessionFromBytes(modelBytes);
    } catch (err: any) {
      console.warn("[VitTrack] Could not initialize vittrack.onnx:", err);
      updateModelState({
        status: "error",
        progress: 0,
        error: err?.message || "Failed to load tracking model",
      });
      return false;
    } finally {
      sessionPromise = null;
    }
  })();

  return sessionPromise;
}

/**
 * Crops a square region around (cx, cy) of side `cropSize` from `imgData` (clamped at edges)
 * and resizes bilinearly into an ImageNet-normalized CHW Float32Array of `outSize x outSize`.
 */
function cropAndNormalize(
  imgData: ImageData,
  cx: number,
  cy: number,
  cropSize: number,
  outSize: number
): Float32Array {
  const { width: fw, height: fh, data } = imgData;
  const out = new Float32Array(3 * outSize * outSize);
  const planeSize = outSize * outSize;
  const halfCrop = cropSize / 2;
  const x0 = cx - halfCrop;
  const y0 = cy - halfCrop;
  const step = cropSize / outSize;

  for (let oy = 0; oy < outSize; oy++) {
    const sy = Math.max(0, Math.min(fh - 1, y0 + (oy + 0.5) * step));
    const iy0 = Math.floor(sy);
    const iy1 = Math.min(fh - 1, iy0 + 1);
    const fy = sy - iy0;
    const rowOut = oy * outSize;

    for (let ox = 0; ox < outSize; ox++) {
      const sx = Math.max(0, Math.min(fw - 1, x0 + (ox + 0.5) * step));
      const ix0 = Math.floor(sx);
      const ix1 = Math.min(fw - 1, ix0 + 1);
      const fx = sx - ix0;

      const idx00 = (iy0 * fw + ix0) * 4;
      const idx10 = (iy0 * fw + ix1) * 4;
      const idx01 = (iy1 * fw + ix0) * 4;
      const idx11 = (iy1 * fw + ix1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const r = (data[idx00] * w00 + data[idx10] * w10 + data[idx01] * w01 + data[idx11] * w11) / 255;
      const g = (data[idx00 + 1] * w00 + data[idx10 + 1] * w10 + data[idx01 + 1] * w01 + data[idx11 + 1] * w11) / 255;
      const b = (data[idx00 + 2] * w00 + data[idx10 + 2] * w10 + data[idx01 + 2] * w01 + data[idx11 + 2] * w11) / 255;

      const p = rowOut + ox;
      out[p] = (r - MEAN_R) / STD_R;
      out[planeSize + p] = (g - MEAN_G) / STD_G;
      out[planeSize * 2 + p] = (b - MEAN_B) / STD_B;
    }
  }

  return out;
}

function computeContextSize(bw: number, bh: number, scaleFactor: number): number {
  const pad = (bw + bh) * 0.5;
  const s = Math.sqrt((bw + pad) * (bh + pad));
  return Math.max(16, s * scaleFactor);
}

export async function createVitTrackTemplate(
  imgData: ImageData,
  cx: number,
  cy: number,
  bw: number,
  bh: number
): Promise<any | null> {
  const ready = await initVitTrack();
  if (!ready || !ortModule) return null;
  const cropSize = computeContextSize(bw, bh, 2.0);
  const data = cropAndNormalize(imgData, cx, cy, cropSize, TEMPLATE_SIZE);
  return new ortModule.Tensor("float32", data, [1, 3, TEMPLATE_SIZE, TEMPLATE_SIZE]);
}

export async function runVitTrackFrame(
  imgData: ImageData,
  templateTensor: any,
  prevCx: number,
  prevCy: number,
  prevBw: number,
  prevBh: number
): Promise<VitTrackResult | null> {
  if (!cachedSession || !ortModule || !templateTensor) return null;

  try {
    const searchCropSize = computeContextSize(prevBw, prevBh, 4.0);
    const searchData = cropAndNormalize(
      imgData,
      prevCx,
      prevCy,
      searchCropSize,
      SEARCH_SIZE
    );
    const searchTensor = new ortModule.Tensor("float32", searchData, [
      1,
      3,
      SEARCH_SIZE,
      SEARCH_SIZE,
    ]);

    const outputs = await cachedSession.run({
      template: templateTensor,
      search: searchTensor,
    });

    const scores = outputs.output1.data as Float32Array;
    const sizes = outputs.output2.data as Float32Array;
    const offsets = outputs.output3.data as Float32Array;

    const plane = GRID_SIZE * GRID_SIZE;
    let bestIdx = 0;
    let bestPenalized = -Infinity;
    let bestRawScore = 0;

    for (let i = 0; i < plane; i++) {
      const sig = 1 / (1 + Math.exp(-scores[i]));
      const penalized = sig * 0.72 + HANNING_WINDOW[i] * 0.28;
      if (penalized > bestPenalized) {
        bestPenalized = penalized;
        bestIdx = i;
        bestRawScore = sig;
      }
    }

    const gy = Math.floor(bestIdx / GRID_SIZE);
    const gx = bestIdx % GRID_SIZE;

    const dxNorm = offsets[bestIdx];
    const dyNorm = offsets[plane + bestIdx];
    const wNorm = Math.max(0.02, Math.min(0.95, sizes[bestIdx]));
    const hNorm = Math.max(0.02, Math.min(0.95, sizes[plane + bestIdx]));

    // Convert grid + offset back to crop-relative [0..1] -> frame pixel coords
    const relCx = (gx + dxNorm) / GRID_SIZE;
    const relCy = (gy + dyNorm) / GRID_SIZE;

    const newCx = prevCx + (relCx - 0.5) * searchCropSize;
    const newCy = prevCy + (relCy - 0.5) * searchCropSize;
    const newBw = wNorm * searchCropSize;
    const newBh = hNorm * searchCropSize;

    return {
      cx: Math.max(0, Math.min(imgData.width, newCx)),
      cy: Math.max(0, Math.min(imgData.height, newCy)),
      bw: Math.max(8, newBw),
      bh: Math.max(8, newBh),
      confidence: bestRawScore,
    };
  } catch (err) {
    console.warn("[VitTrack] Inference frame error:", err);
    return null;
  }
}
