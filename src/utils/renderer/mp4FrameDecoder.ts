// FastArt Streaming ISOBMFF + WebCodecs VideoDecoder Frame Source
// Decodes MP4/MOV video clips sequentially in O(1) per frame without flushing hardware decoders
// via HTMLVideoElement.currentTime = t seeking (which scales as O(GOP^2) on real H.264 footage).

import { getMediaBinaryBuffer, getMediaBlobDirect } from "../largeMediaStorage";

interface ChunkByteSource {
  readonly size: number;
  readRange(start: number, end: number): Promise<ArrayBuffer>;
}

class BlobChunkSource implements ChunkByteSource {
  readonly size: number;
  private blob: Blob;
  constructor(blob: Blob) {
    this.blob = blob;
    this.size = blob.size;
  }
  readRange(start: number, end: number): Promise<ArrayBuffer> {
    return this.blob.slice(start, Math.min(this.size, end)).arrayBuffer();
  }
}

class HttpRangeChunkSource implements ChunkByteSource {
  readonly size: number;
  private url: string;
  constructor(url: string, size: number) {
    this.url = url;
    this.size = size;
  }
  async readRange(start: number, end: number): Promise<ArrayBuffer> {
    const clampedEnd = Math.min(this.size - 1, Math.max(start, end - 1));
    const resp = await fetch(this.url, {
      headers: { Range: `bytes=${start}-${clampedEnd}` },
    });
    if (!resp.ok && resp.status !== 206) {
      throw new Error(`HTTP range request failed (${resp.status})`);
    }
    return await resp.arrayBuffer();
  }
}

interface Mp4Sample {
  offset: number;
  size: number;
  dtsUs: number;
  ptsUs: number;
  durationUs: number;
  isKey: boolean;
}

interface ParsedVideoTrack {
  codec: string;
  width: number;
  height: number;
  rotationDeg: number;
  description: Uint8Array;
  samples: Mp4Sample[];
  hasCtts: boolean;
  avgDurationUs: number;
}

function readAscii(bytes: Uint8Array, start: number, len = 4): string {
  let out = "";
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

function readUint64AsNumber(dv: DataView, offset: number): number {
  const hi = dv.getUint32(offset);
  const lo = dv.getUint32(offset + 4);
  return hi * 4294967296 + lo;
}

function getMatrixRotationDeg(dv: DataView, matrixOffset: number): number {
  // ISOBMFF fixed-point 16.16 matrix [a, b, u, c, d, v, x, y, w]
  const a = dv.getInt32(matrixOffset) / 65536;
  const b = dv.getInt32(matrixOffset + 4) / 65536;
  const angle = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  const norm = ((angle % 360) + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

function hexByte(b: number): string {
  return (b & 0xff).toString(16).padStart(2, "0");
}

function parseStsdVideo(
  bytes: Uint8Array,
  dv: DataView,
  stsdStart: number,
  stsdEnd: number,
): { codec: string; width: number; height: number; description: Uint8Array } | null {
  if (stsdStart + 16 > stsdEnd) return null;
  const entryCount = dv.getUint32(stsdStart + 12);
  let cur = stsdStart + 16;

  for (let i = 0; i < entryCount && cur + 8 <= stsdEnd; i++) {
    const entrySize = dv.getUint32(cur);
    const entryType = readAscii(bytes, cur + 4);
    if (entrySize < 86 || cur + entrySize > stsdEnd) break;

    const width = dv.getUint16(cur + 32);
    const height = dv.getUint16(cur + 34);
    let child = cur + 86;
    const entryEnd = cur + entrySize;

    while (child + 8 <= entryEnd) {
      const boxSize = dv.getUint32(child);
      const boxType = readAscii(bytes, child + 4);
      if (boxSize < 8 || child + boxSize > entryEnd) break;

      if ((entryType === "avc1" || entryType === "avc3") && boxType === "avcC") {
        const desc = bytes.slice(child + 8, child + boxSize);
        if (desc.length >= 4) {
          const codec = `avc1.${hexByte(desc[1])}${hexByte(desc[2])}${hexByte(desc[3])}`;
          return { codec, width, height, description: desc };
        }
      } else if ((entryType === "hvc1" || entryType === "hev1") && boxType === "hvcC") {
        const desc = bytes.slice(child + 8, child + boxSize);
        if (desc.length >= 13) {
          const profileSpace = (desc[1] >> 6) & 0x03;
          const tierFlag = (desc[1] >> 5) & 0x01;
          const profileIdc = desc[1] & 0x1f;
          const levelIdc = desc[12];
          const spaceChar = ["", "A", "B", "C"][profileSpace] || "";
          const tierChar = tierFlag ? "H" : "L";
          const compat = dv.getUint32(child + 10);
          const codec = `${entryType}.${spaceChar}${profileIdc}.${compat.toString(16)}.${tierChar}${levelIdc}.B0`;
          return { codec, width, height, description: desc };
        }
      } else if (entryType === "vp09" && boxType === "vpcC") {
        const desc = bytes.slice(child + 8, child + boxSize);
        if (desc.length >= 6) {
          const profile = desc[4].toString().padStart(2, "0");
          const level = desc[5].toString().padStart(2, "0");
          const bitDepth = ((desc[6] >> 4) & 0x0f).toString().padStart(2, "0");
          return { codec: `vp09.${profile}.${level}.${bitDepth}`, width, height, description: desc };
        }
      } else if (entryType === "av01" && boxType === "av1C") {
        const desc = bytes.slice(child + 8, child + boxSize);
        if (desc.length >= 4) {
          const seqProfile = (desc[1] >> 5) & 0x07;
          const seqLevelIdx = desc[1] & 0x1f;
          const bitDepth = (desc[2] & 0x40) ? "10" : "08";
          return {
            codec: `av01.${seqProfile}.${seqLevelIdx.toString().padStart(2, "0")}M.${bitDepth}`,
            width,
            height,
            description: desc,
          };
        }
      }

      child += boxSize;
    }
    cur += entrySize;
  }

  return null;
}

function iterChildBoxes(
  bytes: Uint8Array,
  dv: DataView,
  start: number,
  end: number,
  onBox: (type: string, boxStart: number, headerLen: number, boxEnd: number) => void,
) {
  let cur = start;
  while (cur + 8 <= end) {
    let bSize = dv.getUint32(cur);
    const bType = readAscii(bytes, cur + 4);
    let headerLen = 8;
    if (bSize === 1 && cur + 16 <= end) {
      bSize = readUint64AsNumber(dv, cur + 8);
      headerLen = 16;
    } else if (bSize === 0) {
      bSize = end - cur;
    }
    if (bSize < headerLen || cur + bSize > end) break;
    onBox(bType, cur, headerLen, cur + bSize);
    cur += bSize;
  }
}

function parseMoovVideoTrack(moovBytes: Uint8Array): ParsedVideoTrack | null {
  const dv = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);
  let hasMvex = false;
  const trakRanges: Array<{ start: number; end: number }> = [];

  iterChildBoxes(moovBytes, dv, 8, moovBytes.length, (type, boxStart, headerLen, boxEnd) => {
    if (type === "mvex") hasMvex = true;
    else if (type === "trak") trakRanges.push({ start: boxStart + headerLen, end: boxEnd });
  });

  // Fragmented MP4 tracks need moof parsing; fall back to HTMLVideoElement for mvex streams
  if (hasMvex) return null;

  for (const trak of trakRanges) {
    let rotationDeg = 0;
    let mdiaStart = -1;
    let mdiaEnd = -1;

    iterChildBoxes(moovBytes, dv, trak.start, trak.end, (type, bs, hl, be) => {
      if (type === "tkhd") {
        const version = moovBytes[bs + hl];
        const matrixOff = bs + hl + (version === 1 ? 52 : 40);
        if (matrixOff + 36 <= be) {
          rotationDeg = getMatrixRotationDeg(dv, matrixOff);
        }
      } else if (type === "mdia") {
        mdiaStart = bs + hl;
        mdiaEnd = be;
      }
    });

    if (mdiaStart < 0) continue;

    let isVideo = false;
    let timescale = 1000;
    let stblStart = -1;
    let stblEnd = -1;

    iterChildBoxes(moovBytes, dv, mdiaStart, mdiaEnd, (type, bs, hl, be) => {
      if (type === "mdhd") {
        const version = moovBytes[bs + hl];
        const tsOff = bs + hl + (version === 1 ? 20 : 12);
        if (tsOff + 4 <= be) {
          const ts = dv.getUint32(tsOff);
          if (ts > 0) timescale = ts;
        }
      } else if (type === "hdlr") {
        if (bs + hl + 12 <= be && readAscii(moovBytes, bs + hl + 8) === "vide") {
          isVideo = true;
        }
      } else if (type === "minf") {
        iterChildBoxes(moovBytes, dv, bs + hl, be, (mt, mbs, mhl, mbe) => {
          if (mt === "stbl") {
            stblStart = mbs + mhl;
            stblEnd = mbe;
          }
        });
      }
    });

    if (!isVideo || stblStart < 0) continue;

    let stsdInfo: { codec: string; width: number; height: number; description: Uint8Array } | null = null;
    const sttsEntries: Array<{ count: number; delta: number }> = [];
    const cttsEntries: Array<{ count: number; offset: number }> = [];
    let cttsVersion = 0;
    let stssKeys: Set<number> | null = null;
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    const sampleSizes: number[] = [];
    const chunkOffsets: number[] = [];

    iterChildBoxes(moovBytes, dv, stblStart, stblEnd, (type, bs, hl, be) => {
      const p = bs + hl;
      if (type === "stsd") {
        stsdInfo = parseStsdVideo(moovBytes, dv, bs, be);
      } else if (type === "stts" && p + 8 <= be) {
        const count = dv.getUint32(p + 4);
        for (let i = 0; i < count && p + 8 + (i + 1) * 8 <= be; i++) {
          sttsEntries.push({
            count: dv.getUint32(p + 8 + i * 8),
            delta: dv.getUint32(p + 12 + i * 8),
          });
        }
      } else if (type === "ctts" && p + 8 <= be) {
        cttsVersion = moovBytes[p];
        const count = dv.getUint32(p + 4);
        for (let i = 0; i < count && p + 8 + (i + 1) * 8 <= be; i++) {
          const off =
            cttsVersion === 0
              ? dv.getUint32(p + 12 + i * 8)
              : dv.getInt32(p + 12 + i * 8);
          cttsEntries.push({ count: dv.getUint32(p + 8 + i * 8), offset: off });
        }
      } else if (type === "stss" && p + 8 <= be) {
        stssKeys = new Set<number>();
        const count = dv.getUint32(p + 4);
        for (let i = 0; i < count && p + 8 + (i + 1) * 4 <= be; i++) {
          stssKeys.add(dv.getUint32(p + 8 + i * 4));
        }
      } else if (type === "stsc" && p + 8 <= be) {
        const count = dv.getUint32(p + 4);
        for (let i = 0; i < count && p + 8 + (i + 1) * 12 <= be; i++) {
          stscEntries.push({
            firstChunk: dv.getUint32(p + 8 + i * 12),
            samplesPerChunk: dv.getUint32(p + 12 + i * 12),
          });
        }
      } else if (type === "stsz" && p + 12 <= be) {
        const fixedSz = dv.getUint32(p + 4);
        const count = dv.getUint32(p + 8);
        if (fixedSz > 0) {
          for (let i = 0; i < count; i++) sampleSizes.push(fixedSz);
        } else {
          for (let i = 0; i < count && p + 12 + (i + 1) * 4 <= be; i++) {
            sampleSizes.push(dv.getUint32(p + 12 + i * 4));
          }
        }
      } else if (type === "stco" && p + 8 <= be) {
        const count = dv.getUint32(p + 4);
        for (let i = 0; i < count && p + 8 + (i + 1) * 4 <= be; i++) {
          chunkOffsets.push(dv.getUint32(p + 8 + i * 4));
        }
      } else if (type === "co64" && p + 8 <= be) {
        const count = dv.getUint32(p + 4);
        for (let i = 0; i < count && p + 8 + (i + 1) * 8 <= be; i++) {
          chunkOffsets.push(readUint64AsNumber(dv, p + 8 + i * 8));
        }
      }
    });

    if (!stsdInfo || sampleSizes.length === 0 || chunkOffsets.length === 0 || stscEntries.length === 0) {
      continue;
    }

    const n = sampleSizes.length;
    const samples: Mp4Sample[] = new Array(n);

    // Build chunk -> offset mapping via stsc + stco/co64 in O(N)
    let sampleIdx = 0;
    let stscIdx = 0;
    for (let cIdx = 0; cIdx < chunkOffsets.length && sampleIdx < n; cIdx++) {
      const chunkNum = cIdx + 1;
      while (stscIdx + 1 < stscEntries.length && chunkNum >= stscEntries[stscIdx + 1].firstChunk) {
        stscIdx++;
      }
      const spc = stscEntries[stscIdx].samplesPerChunk;
      let offset = chunkOffsets[cIdx];
      for (let k = 0; k < spc && sampleIdx < n; k++) {
        const size = sampleSizes[sampleIdx];
        samples[sampleIdx] = {
          offset,
          size,
          dtsUs: 0,
          ptsUs: 0,
          durationUs: 33333,
          isKey: stssKeys ? stssKeys.has(sampleIdx + 1) : true,
        };
        offset += size;
        sampleIdx++;
      }
    }
    if (sampleIdx < n) continue;

    // Assign DTS and duration from stts
    let curDts = 0;
    let sCursor = 0;
    let totalDurUs = 0;
    for (const entry of sttsEntries) {
      const durUs = Math.max(1, Math.round((entry.delta * 1_000_000) / timescale));
      for (let k = 0; k < entry.count && sCursor < n; k++) {
        samples[sCursor].dtsUs = Math.round((curDts * 1_000_000) / timescale);
        samples[sCursor].ptsUs = samples[sCursor].dtsUs;
        samples[sCursor].durationUs = durUs;
        curDts += entry.delta;
        totalDurUs += durUs;
        sCursor++;
      }
    }

    // Apply ctts composition offsets if present
    let hasCtts = false;
    if (cttsEntries.length > 0) {
      hasCtts = true;
      let cCursor = 0;
      let minPtsUs = Number.POSITIVE_INFINITY;
      for (const entry of cttsEntries) {
        const offUs = Math.round((entry.offset * 1_000_000) / timescale);
        for (let k = 0; k < entry.count && cCursor < n; k++) {
          samples[cCursor].ptsUs = samples[cCursor].dtsUs + offUs;
          if (samples[cCursor].ptsUs < minPtsUs) minPtsUs = samples[cCursor].ptsUs;
          cCursor++;
        }
      }
      if (Number.isFinite(minPtsUs) && minPtsUs !== 0) {
        for (let i = 0; i < n; i++) {
          samples[i].ptsUs = Math.max(0, samples[i].ptsUs - minPtsUs);
        }
      }
    }

    const avgDurationUs = n > 0 ? Math.max(1000, Math.round(totalDurUs / n)) : 33333;
    const videoMeta = stsdInfo as { codec: string; width: number; height: number; description: Uint8Array };
    return {
      codec: videoMeta.codec,
      width: videoMeta.width,
      height: videoMeta.height,
      rotationDeg,
      description: videoMeta.description,
      samples,
      hasCtts,
      avgDurationUs,
    };
  }

  return null;
}

async function resolveClipSource(url: string, clipId?: string): Promise<ChunkByteSource | null> {
  // 1. Prefer zero-copy File / Blob from in-memory handle or IndexedDB before fetching URL
  try {
    const directBlob = await getMediaBlobDirect(url, clipId);
    if (directBlob && directBlob.size > 0) {
      return new BlobChunkSource(directBlob);
    }
  } catch {}

  // 2. For remote HTTP(S) MP4s, probe HTTP byte-range support so large 4K clips never download into RAM at once
  if (typeof fetch === "function" && url && /^https?:\/\//i.test(url)) {
    try {
      const head = await fetch(url, { method: "HEAD" });
      const acceptRanges = (head.headers.get("accept-ranges") || "").toLowerCase();
      const len = Number(head.headers.get("content-length"));
      if (head.ok && acceptRanges.includes("bytes") && Number.isFinite(len) && len > 64) {
        return new HttpRangeChunkSource(url, len);
      }
    } catch {}
  }

  // 3. Fallback to fetch(blob:/...) or bounded buffer read
  if (typeof fetch === "function" && url) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return new BlobChunkSource(await resp.blob());
    } catch {}
  }
  if (url || clipId) {
    try {
      const buf = await getMediaBinaryBuffer(url, clipId, 256 * 1024 * 1024);
      if (buf && buf.byteLength > 0) return new BlobChunkSource(new Blob([buf]));
    } catch {}
  }
  return null;
}

async function locateMoovBox(source: ChunkByteSource): Promise<Uint8Array | null> {
  if (source.size < 32) return null;
  const headBuf = await source.readRange(0, Math.min(32, source.size));
  const head = new Uint8Array(headBuf);
  if (readAscii(head, 4) !== "ftyp") return null;

  let offset = 0;
  while (offset + 8 <= source.size) {
    const hdrBuf = await source.readRange(offset, Math.min(offset + 16, source.size));
    if (hdrBuf.byteLength < 8) break;
    const hdr = new Uint8Array(hdrBuf);
    const dv = new DataView(hdrBuf);
    let size = dv.getUint32(0);
    const type = readAscii(hdr, 4);
    if (size === 1 && hdrBuf.byteLength >= 16) {
      size = readUint64AsNumber(dv, 8);
    } else if (size === 0) {
      size = source.size - offset;
    }
    if (size < 8 || offset + size > source.size) break;
    if (type === "moof") return null; // Fragmented MP4 fallback
    if (type === "moov") {
      if (size > 64 * 1024 * 1024) return null;
      const moovBuf = await source.readRange(offset, offset + size);
      return new Uint8Array(moovBuf);
    }
    offset += size;
  }
  return null;
}

export class Mp4VideoDecoderSource {
  private source: ChunkByteSource;
  private track: ParsedVideoTrack;
  private decoderConfig: any;
  private decoder: any = null;
  private nextSampleIdx = 0;
  private decodedQueue: Array<{ frame: any; timestampUs: number }> = [];
  private activeFrame: any = null;
  private rotatedCanvas: HTMLCanvasElement | null = null;
  private rotatedCtx: CanvasRenderingContext2D | null = null;
  private decodeError: any = null;
  private hasStarted = false;
  private waitResolver: (() => void) | null = null;
  private lastRequestedTimeUs = -1;
  private readBufStart = 0;
  private readBufBytes: Uint8Array | null = null;

  constructor(source: ChunkByteSource, track: ParsedVideoTrack, decoderConfig: any) {
    this.source = source;
    this.track = track;
    this.decoderConfig = decoderConfig;
  }

  private async readSampleBytes(offset: number, size: number): Promise<Uint8Array> {
    if (
      this.readBufBytes &&
      offset >= this.readBufStart &&
      offset + size <= this.readBufStart + this.readBufBytes.byteLength
    ) {
      const localOff = offset - this.readBufStart;
      return this.readBufBytes.subarray(localOff, localOff + size);
    }
    const windowSize = Math.max(size, 2 * 1024 * 1024);
    const end = Math.min(this.source.size, offset + windowSize);
    const ab = await this.source.readRange(offset, end);
    this.readBufStart = offset;
    this.readBufBytes = new Uint8Array(ab);
    return this.readBufBytes.subarray(0, Math.min(size, this.readBufBytes.byteLength));
  }

  private ensureDecoder(): void {
    if (this.decoder) return;
    const VideoDecoderClass = (window as any).VideoDecoder;
    this.decoder = new VideoDecoderClass({
      output: (frame: any) => {
        const timestampUs = Number.isFinite(frame.timestamp) ? frame.timestamp : 0;
        this.decodedQueue.push({ frame, timestampUs });
        if (this.track.hasCtts && this.decodedQueue.length > 1) {
          this.decodedQueue.sort((a, b) => a.timestampUs - b.timestampUs);
        }
        if (this.waitResolver) {
          const r = this.waitResolver;
          this.waitResolver = null;
          r();
        }
      },
      error: (err: any) => {
        this.decodeError = err;
        if (this.waitResolver) {
          const r = this.waitResolver;
          this.waitResolver = null;
          r();
        }
      },
    });
    this.decoder.configure(this.decoderConfig);
  }

  private clearFrames(): void {
    for (const item of this.decodedQueue) {
      try { item.frame.close(); } catch {}
    }
    this.decodedQueue.length = 0;
    if (this.activeFrame) {
      try { this.activeFrame.close(); } catch {}
      this.activeFrame = null;
    }
  }

  private findKeyframeBefore(targetUs: number): number {
    const samples = this.track.samples;
    let bestKey = 0;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].isKey && samples[i].ptsUs <= targetUs) {
        bestKey = i;
      }
      if (samples[i].ptsUs > targetUs && bestKey < i) {
        break;
      }
    }
    return bestKey;
  }

  private renderOutputMedia(frame: any): HTMLCanvasElement | any {
    const rot = this.track.rotationDeg;
    if (rot === 0) {
      return frame.clone();
    }
    const fw = frame.displayWidth || frame.codedWidth || this.track.width;
    const fh = frame.displayHeight || frame.codedHeight || this.track.height;
    const outW = rot === 90 || rot === 270 ? fh : fw;
    const outH = rot === 90 || rot === 270 ? fw : fh;
    if (!this.rotatedCanvas) {
      this.rotatedCanvas = document.createElement("canvas");
      this.rotatedCtx = this.rotatedCanvas.getContext("2d");
    }
    if (this.rotatedCanvas.width !== outW || this.rotatedCanvas.height !== outH) {
      this.rotatedCanvas.width = outW;
      this.rotatedCanvas.height = outH;
    }
    if (this.rotatedCtx) {
      const ctx = this.rotatedCtx;
      ctx.save();
      ctx.clearRect(0, 0, outW, outH);
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(frame, -fw / 2, -fh / 2, fw, fh);
      ctx.restore();
    }
    return this.rotatedCanvas;
  }

  public async getFrameAtTime(targetTimeSec: number): Promise<any | null> {
    if (this.decodeError) return null;
    const targetUs = Math.max(0, Math.round(targetTimeSec * 1_000_000));
    const samples = this.track.samples;
    if (samples.length === 0) return null;

    // Reset/seek only on initial start or a backward jump past active buffer
    const currentMinPts =
      this.activeFrame ? this.activeFrame.timestamp : this.decodedQueue[0]?.timestampUs ?? Number.POSITIVE_INFINITY;

    if (!this.hasStarted || (targetUs < currentMinPts - this.track.avgDurationUs * 0.5 && targetUs < this.lastRequestedTimeUs)) {
      this.hasStarted = true;
      this.clearFrames();
      if (this.decoder) {
        try { this.decoder.close(); } catch {}
        this.decoder = null;
      }
      this.ensureDecoder();
      this.nextSampleIdx = this.findKeyframeBefore(targetUs);
    }

    this.lastRequestedTimeUs = targetUs;
    this.ensureDecoder();

    const ChunkClass = (window as any).EncodedVideoChunk;
    const halfDur = Math.round(this.track.avgDurationUs * 0.55);
    const minWarmSamples = this.track.hasCtts ? 12 : 8;
    const reorderHorizonUs = targetUs + this.track.avgDurationUs * minWarmSamples;

    const feedSample = async () => {
      const queueWaitDeadline = performance.now() + 2000;
      while (this.decoder && this.decoder.decodeQueueSize > 14) {
        if (this.decodeError || this.decoder.state !== "configured") return;
        if (performance.now() >= queueWaitDeadline) {
          this.decodeError = new Error("VideoDecoder queue stalled");
          return;
        }
        await new Promise<void>((resolve) => {
          this.waitResolver = resolve;
          setTimeout(resolve, 10);
        });
      }
      if (!this.decoder || this.decodeError || this.decoder.state !== "configured") return;
      const s = samples[this.nextSampleIdx++];
      const chunkData = await this.readSampleBytes(s.offset, s.size);
      if (!this.decoder || this.decodeError || this.decoder.state !== "configured") return;
      this.decoder.decode(
        new ChunkClass({
          type: s.isKey ? "key" : "delta",
          timestamp: s.ptsUs,
          duration: s.durationUs,
          data: chunkData,
        }),
      );
    };

    const flushDecoderWithTimeout = async (timeoutMs = 2500) => {
      if (!this.decoder || this.decoder.state !== "configured") return;
      let timer: any = null;
      try {
        await Promise.race([
          this.decoder.flush(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } catch {}
      if (timer) clearTimeout(timer);
    };

    // Feed sequential encoded samples ahead to cover targetUs + hardware decoder pipeline depth
    while (
      this.nextSampleIdx < samples.length &&
      (samples[this.nextSampleIdx].ptsUs <= reorderHorizonUs ||
        samples[this.nextSampleIdx].dtsUs <= reorderHorizonUs)
    ) {
      await feedSample();
    }

    // If hardware decoder holds initial frames in its pipeline buffer without emitting yet, feed extra lookahead frames
    let extraFed = 0;
    while (
      !this.decodeError &&
      !this.activeFrame &&
      this.decodedQueue.length === 0 &&
      this.nextSampleIdx < samples.length &&
      extraFed < 24
    ) {
      await feedSample();
      extraFed++;
      await new Promise<void>((resolve) => {
        this.waitResolver = resolve;
        setTimeout(resolve, 8);
      });
    }

    if (this.nextSampleIdx >= samples.length && this.decoder.decodeQueueSize > 0) {
      await flushDecoderWithTimeout(2500);
    } else {
      // Wait cleanly until decoded frames catch up to targetUs (or queue drains)
      const waitDeadline = performance.now() + 2000;
      while (
        !this.decodeError &&
        (this.decoder.decodeQueueSize > 0 || (!this.activeFrame && this.decodedQueue.length === 0)) &&
        (this.decodedQueue.length === 0 ||
          this.decodedQueue[this.decodedQueue.length - 1].timestampUs < targetUs) &&
        performance.now() < waitDeadline
      ) {
        await new Promise<void>((resolve) => {
          this.waitResolver = resolve;
          setTimeout(resolve, 8);
        });
      }
      // If decoder still holds frames internally at targetUs and we still have no output frame, flush once
      if (!this.decodeError && !this.activeFrame && this.decodedQueue.length === 0 && this.decoder.decodeQueueSize > 0) {
        await flushDecoderWithTimeout(2500);
      }
    }

    if (this.decodeError) return null;

    // Select the latest decoded frame with timestamp <= targetUs + halfDur
    while (
      this.decodedQueue.length > 0 &&
      this.decodedQueue[0].timestampUs <= targetUs + halfDur
    ) {
      const next = this.decodedQueue.shift()!;
      if (this.activeFrame) {
        try { this.activeFrame.close(); } catch {}
      }
      this.activeFrame = next.frame;
    }

    if (!this.activeFrame && this.decodedQueue.length > 0) {
      const next = this.decodedQueue.shift()!;
      this.activeFrame = next.frame;
    }

    return this.activeFrame ? this.renderOutputMedia(this.activeFrame) : null;
  }

  public close(): void {
    this.clearFrames();
    this.readBufBytes = null;
    this.readBufStart = 0;
    if (this.decoder) {
      try { this.decoder.close(); } catch {}
      this.decoder = null;
    }
    if (this.rotatedCanvas) {
      this.rotatedCanvas.width = 1;
      this.rotatedCanvas.height = 1;
      this.rotatedCanvas = null;
      this.rotatedCtx = null;
    }
  }
}

export async function tryCreateMp4FrameSource(
  url: string,
  clipId?: string,
): Promise<Mp4VideoDecoderSource | null> {
  if (
    typeof window === "undefined" ||
    typeof (window as any).VideoDecoder !== "function" ||
    typeof (window as any).EncodedVideoChunk !== "function"
  ) {
    return null;
  }

  try {
    const source = await resolveClipSource(url, clipId);
    if (!source) return null;

    const moovBytes = await locateMoovBox(source);
    if (!moovBytes) return null;

    const track = parseMoovVideoTrack(moovBytes);
    if (!track || !track.width || !track.height) return null;

    const VideoDecoderClass = (window as any).VideoDecoder;
    const configs = [
      {
        codec: track.codec,
        codedWidth: track.width,
        codedHeight: track.height,
        description: track.description,
        hardwareAcceleration: "prefer-hardware",
      },
      {
        codec: track.codec,
        codedWidth: track.width,
        codedHeight: track.height,
        description: track.description,
      },
    ];

    for (const cfg of configs) {
      try {
        const sup = await VideoDecoderClass.isConfigSupported(cfg);
        if (sup && sup.supported) {
          return new Mp4VideoDecoderSource(source, track, sup.config || cfg);
        }
      } catch {}
    }
  } catch {}

  return null;
}
