// FastArt C-Style Hardware-Optimized GIF89a Encoder (TypeScript)
// Utilizes:
// 1. Preallocated contiguous Uint8Array buffers (Zero GC re-allocations)
// 2. 32-bit integer register pixel unpacking (RGB332 quantization in 3 bit shifts)
// 3. Classic CompuServe / C UNIX LZW fixed integer hash table (Int32Array(5003))

export interface GifFrame {
  imageData: ImageData;
  delayMs: number;
}

export function createGif(
  width: number,
  height: number,
  frames: GifFrame[],
  loopCount: number = 0 // 0 = infinite loop
): Uint8Array {
  // Preallocate initial buffer (expands automatically by doubling if needed)
  let capacity = Math.max(1024 * 64, width * height * frames.length * 2);
  let buffer = new Uint8Array(capacity);
  let ptr = 0;

  const ensureCapacity = (extra: number) => {
    if (ptr + extra > capacity) {
      capacity = Math.max(capacity * 2, ptr + extra + 65536);
      const newBuf = new Uint8Array(capacity);
      newBuf.set(buffer);
      buffer = newBuf;
    }
  };

  const writeByte = (b: number) => {
    ensureCapacity(1);
    buffer[ptr++] = b & 0xff;
  };

  const writeShort = (s: number) => {
    ensureCapacity(2);
    buffer[ptr++] = s & 0xff;
    buffer[ptr++] = (s >> 8) & 0xff;
  };

  const writeString = (str: string) => {
    ensureCapacity(str.length);
    for (let i = 0; i < str.length; i++) {
      buffer[ptr++] = str.charCodeAt(i) & 0xff;
    }
  };

  // 1. GIF Header
  writeString("GIF89a");

  // 2. Logical Screen Descriptor
  writeShort(width);
  writeShort(height);
  // Packed: No Global Color Table, color res 8, not sorted
  writeByte(0x70);
  writeByte(0); // Background color index
  writeByte(0); // Pixel aspect ratio

  // 3. Netscape 2.0 Looping Application Extension
  writeByte(0x21); // Extension Introducer
  writeByte(0xff); // Application Extension Label
  writeByte(0x0b); // Block Size: 11 bytes
  writeString("NETSCAPE2.0");
  writeByte(0x03); // Sub-block length: 3 bytes
  writeByte(0x01); // Sub-block ID
  writeByte(loopCount & 0xff);
  writeByte((loopCount >> 8) & 0xff);
  writeByte(0x00); // Block Terminator

  // Reusable RGB555 adaptive palette & lookup tables (eliminates RGB332 color banding with zero per-frame GC)
  const totalPixels = width * height;
  const indexedPixels = new Uint8Array(totalPixels);
  const palette = new Uint8Array(768);
  const HIST_SIZE = 32768; // 5-5-5 RGB histogram buckets
  const histCount = new Int32Array(HIST_SIZE);
  const histR = new Uint32Array(HIST_SIZE);
  const histG = new Uint32Array(HIST_SIZE);
  const histB = new Uint32Array(HIST_SIZE);
  const nonEmptyBuckets = new Int32Array(HIST_SIZE);
  const palR = new Uint8Array(256);
  const palG = new Uint8Array(256);
  const palB = new Uint8Array(256);
  const lut555 = new Int16Array(HIST_SIZE);

  // Pre-allocate LZW fixed hash tables once (reused across all frames)
  const HSIZE = 5003; // Prime number > 4096 for optimal hash distribution
  const htab = new Int32Array(HSIZE);
  const codetab = new Int16Array(HSIZE);
  const subBlock = new Uint8Array(256);

  for (const frame of frames) {
    const { imageData, delayMs } = frame;
    const delayUnits = Math.max(2, Math.round(delayMs / 10)); // in 1/100s

    // Graphic Control Extension
    writeByte(0x21); // Extension Introducer
    writeByte(0xf9); // Graphic Control Label
    writeByte(0x04); // Block Size: 4 bytes
    writeByte(0x04); // Disposal method: overwrite
    writeShort(delayUnits); // Delay time
    writeByte(0); // Transparent color index
    writeByte(0x00); // Block Terminator

    // Image Descriptor
    writeByte(0x2c); // Image Separator ','
    writeShort(0); // Left
    writeShort(0); // Top
    writeShort(width);
    writeShort(height);
    // Packed: Local Color Table present (0x80), 256 colors (0x07) -> 0x87
    writeByte(0x87);

    // Build adaptive 256-color palette for this frame from RGB555 histogram centroids
    const pxBytes = imageData.data;
    const sampleStep = totalPixels > 160_000 ? 4 : totalPixels > 40_000 ? 2 : 1;
    histCount.fill(0);
    let uniqueCount = 0;
    for (let i = 0; i < totalPixels; i += sampleStep) {
      const si = i * 4;
      const r = pxBytes[si];
      const g = pxBytes[si + 1];
      const b = pxBytes[si + 2];
      const bIdx = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      if (histCount[bIdx] === 0) {
        histR[bIdx] = 0;
        histG[bIdx] = 0;
        histB[bIdx] = 0;
        nonEmptyBuckets[uniqueCount++] = bIdx;
      }
      histCount[bIdx]++;
      histR[bIdx] += r;
      histG[bIdx] += g;
      histB[bIdx] += b;
    }

    // Select top 256 populated buckets via partial selection sort (fast in typed arrays)
    const palLimit = Math.min(256, uniqueCount);
    for (let k = 0; k < palLimit; k++) {
      let bestPos = k;
      let bestCnt = histCount[nonEmptyBuckets[k]];
      for (let m = k + 1; m < uniqueCount; m++) {
        const cnt = histCount[nonEmptyBuckets[m]];
        if (cnt > bestCnt) {
          bestCnt = cnt;
          bestPos = m;
        }
      }
      if (bestPos !== k) {
        const tmp = nonEmptyBuckets[k];
        nonEmptyBuckets[k] = nonEmptyBuckets[bestPos];
        nonEmptyBuckets[bestPos] = tmp;
      }
      const win = nonEmptyBuckets[k];
      const cnt = Math.max(1, histCount[win]);
      const rAvg = Math.min(255, Math.round(histR[win] / cnt));
      const gAvg = Math.min(255, Math.round(histG[win] / cnt));
      const bAvg = Math.min(255, Math.round(histB[win] / cnt));
      palR[k] = rAvg;
      palG[k] = gAvg;
      palB[k] = bAvg;
      palette[k * 3] = rAvg;
      palette[k * 3 + 1] = gAvg;
      palette[k * 3 + 2] = bAvg;
    }
    for (let k = palLimit; k < 256; k++) {
      palR[k] = 0; palG[k] = 0; palB[k] = 0;
      palette[k * 3] = 0; palette[k * 3 + 1] = 0; palette[k * 3 + 2] = 0;
    }

    // Write Local Color Table (768 bytes)
    ensureCapacity(768);
    buffer.set(palette, ptr);
    ptr += 768;

    // Quantize pixels via cached O(1) RGB555 -> adaptive palette LUT
    lut555.fill(-1);
    for (let i = 0; i < totalPixels; i++) {
      const si = i * 4;
      const r = pxBytes[si];
      const g = pxBytes[si + 1];
      const b = pxBytes[si + 2];
      const bIdx = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let palIdx = lut555[bIdx];
      if (palIdx < 0) {
        const qr = (r & 0xf8) + 4;
        const qg = (g & 0xf8) + 4;
        const qb = (b & 0xf8) + 4;
        let bestIdx = 0;
        let bestDist = 0x7fffffff;
        for (let k = 0; k < palLimit; k++) {
          const dr = qr - palR[k];
          const dg = qg - palG[k];
          const db = qb - palB[k];
          const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = k;
            if (d === 0) break;
          }
        }
        palIdx = bestIdx;
        lut555[bIdx] = palIdx;
      }
      indexedPixels[i] = palIdx;
    }

    // High-Performance C-Style LZW Compression
    encodeLzwFast(
      indexedPixels,
      8,
      writeByte,
      htab,
      codetab,
      subBlock
    );
  }

  // 5. GIF Trailer
  writeByte(0x3b); // ';'

  // Return exact slice of Uint8Array without copying
  return buffer.subarray(0, ptr);
}

// C UNIX / CompuServe Fast LZW Compression
function encodeLzwFast(
  pixels: Uint8Array,
  minCodeSize: number,
  writeByte: (b: number) => void,
  htab: Int32Array,
  codetab: Int16Array,
  subBlock: Uint8Array
) {
  writeByte(minCodeSize); // Minimum code size (8)

  const clearCode = 1 << minCodeSize; // 256
  const endCode = clearCode + 1; // 257

  let codeSize = minCodeSize + 1; // 9
  let nextCode = clearCode + 2; // 258

  // Clear hash table (fill with -1)
  htab.fill(-1);

  let curAccum = 0;
  let curBits = 0;
  let subBlockLen = 0;

  const flushBits = () => {
    while (curBits >= 8) {
      subBlock[subBlockLen++] = curAccum & 0xff;
      curAccum >>= 8;
      curBits -= 8;
      if (subBlockLen === 254) {
        flushSubBlock();
      }
    }
  };

  const flushSubBlock = () => {
    if (subBlockLen > 0) {
      writeByte(subBlockLen);
      for (let i = 0; i < subBlockLen; i++) {
        writeByte(subBlock[i]);
      }
      subBlockLen = 0;
    }
  };

  const writeCode = (code: number) => {
    curAccum |= code << curBits;
    curBits += codeSize;
    flushBits();
  };

  const resetDict = () => {
    htab.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = clearCode + 2;
  };

  // Start with Clear Code
  writeCode(clearCode);

  let prefix = pixels[0];
  const HSIZE = htab.length;

  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i];
    const fcode = (prefix << 8) | k;

    // Fast hash index probe
    let h = ((k << 4) ^ prefix) % HSIZE;
    if (h < 0) h += HSIZE;

    if (htab[h] === fcode) {
      prefix = codetab[h];
      continue;
    }

    let found = false;
    if (htab[h] >= 0) {
      const disp = h === 0 ? 1 : HSIZE - h;
      while (true) {
        h -= disp;
        if (h < 0) h += HSIZE;
        if (htab[h] === fcode) {
          prefix = codetab[h];
          found = true;
          break;
        }
        if (htab[h] < 0) break;
      }
    }

    if (found) continue;

    writeCode(prefix);

    if (nextCode < 4096) {
      codetab[h] = nextCode++;
      htab[h] = fcode;
      if (nextCode > (1 << codeSize) && codeSize < 12) {
        codeSize++;
      }
    } else {
      writeCode(clearCode);
      resetDict();
    }

    prefix = k;
  }

  writeCode(prefix);
  writeCode(endCode);

  // Flush remaining bits
  if (curBits > 0) {
    subBlock[subBlockLen++] = curAccum & 0xff;
    curAccum = 0;
    curBits = 0;
  }

  flushSubBlock();
  writeByte(0x00); // Block terminator
}
