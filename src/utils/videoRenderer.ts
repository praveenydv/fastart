// FastArt Real-time Canvas Rendering & Video Export Engine (TypeScript)
import {
  FastArtProject,
  VideoClip,
  TextClip,
  CaptionClip,
  StickerClip,
  EffectClip,
} from "../types/project";

import {
  ExportFormat,
  ExportOptions,
  ExportResult,
  exportVideo,
} from "./renderer/videoExporter";
import { webglShaderPipeline } from "./renderer/webglShaderPipeline";
import {
  evaluateSpeedCurve,
  applyMotionTracking,
  applyMaskPath,
  drawLoadingPreview,
  applyColorFilter,
  drawClipWithCutout,
  applyEffectOverlay,
  supportsCanvasFilter,
} from "./renderer/rendererEffects";
import {
  drawSticker,
  drawTextOverlay,
  drawCaptionOverlay,
  drawProceduralPlaceholder,
} from "./renderer/rendererTextStickers";
import {
  cleanupMedia,
  pruneUnusedMedia,
  preloadClip,
  syncPlayback,
  pauseAllMedia,
  MediaSyncContext,
  isMotionTrackingActive,
  setMotionTrackingActive,
  globalActiveVideoElements,
} from "./renderer/rendererMediaSync";
import { drawClip as renderClipItem, TransitionRenderState } from "./renderer/rendererClip";
import { setOnMaskUpdated, registerMediaProvider, isCutoutProcessingActive, cancelLiveSegmentation } from "../services/selfieSegmentationService";

export type { ExportFormat, ExportOptions, ExportResult };

export { isMotionTrackingActive, setMotionTrackingActive };

let activeVideoRenderer: VideoRenderer | null = null;
let latestLiveSnapshot: string | null = null;
let liveSnapshotThumbCanvas: HTMLCanvasElement | null = null;

export function getActiveVideoRenderer(): VideoRenderer | null {
  return activeVideoRenderer;
}

export function setActiveVideoRenderer(renderer: VideoRenderer | null) {
  activeVideoRenderer = renderer;
}

export function pauseActiveVideoRenderer() {
  if (activeVideoRenderer) {
    activeVideoRenderer.pauseAll();
  }
}

export function getLivePlayerCanvasSnapshot(): string | null {
  if (latestLiveSnapshot) return latestLiveSnapshot;
  const source = activeVideoRenderer?.canvas ||
    (typeof document !== "undefined"
      ? (document.querySelector(".canvas-box canvas, canvas") as HTMLCanvasElement | null)
      : null);
  if (source && source.width > 0 && source.height > 0) {
    try {
      const maxDim = 480;
      const scale = Math.min(1, maxDim / Math.max(source.width, source.height));
      if (scale < 0.99 && typeof document !== "undefined") {
        if (!liveSnapshotThumbCanvas) {
          liveSnapshotThumbCanvas = document.createElement("canvas");
        }
        const snap = liveSnapshotThumbCanvas;
        const tw = Math.max(1, Math.round(source.width * scale));
        const th = Math.max(1, Math.round(source.height * scale));
        if (snap.width !== tw || snap.height !== th) {
          snap.width = tw;
          snap.height = th;
        }
        const sCtx = snap.getContext("2d");
        if (sCtx) {
          sCtx.drawImage(source, 0, 0, tw, th);
          const url = snap.toDataURL("image/jpeg", 0.78);
          if (activeVideoRenderer) latestLiveSnapshot = url;
          return url;
        }
      }
      const url = source.toDataURL("image/jpeg", 0.78);
      if (activeVideoRenderer) latestLiveSnapshot = url;
      return url;
    } catch {}
  }
  return null;
}

export function setLivePlayerCanvasSnapshot(uri: string | null) {
  latestLiveSnapshot = uri;
}

export function getActiveMediaElement(urlOrId: string): HTMLVideoElement | HTMLImageElement | null {
  if (!urlOrId) return null;
  if (activeVideoRenderer) {
    const fromExact = activeVideoRenderer.videoElements.get(urlOrId);
    if (fromExact) return fromExact;
    for (const [key, el] of activeVideoRenderer.videoElements.entries()) {
      if (key.includes(urlOrId) || urlOrId.includes(key)) {
        return el;
      }
    }
  }
  const globalExact = globalActiveVideoElements.get(urlOrId);
  if (globalExact) return globalExact;
  for (const [key, el] of globalActiveVideoElements.entries()) {
    if (key.includes(urlOrId) || urlOrId.includes(key)) {
      return el;
    }
  }
  return null;
}

if (typeof window !== "undefined") {
  registerMediaProvider(getActiveMediaElement);
}

export class VideoRenderer {
  public canvas: HTMLCanvasElement | null;
  public ctx: CanvasRenderingContext2D | null;
  public videoElements: Map<string, any>;
  public thumbnailElements: Map<string, HTMLImageElement> = new Map();
  public bgImageElements: Map<string, HTMLImageElement> = new Map();
  public lastUsedTimestamp: Map<string, number> = new Map();
  public onFrameNeeded?: () => void;
  public offscreenCanvas: HTMLCanvasElement | null = null;
  public offscreenCtx: CanvasRenderingContext2D | null = null;
  public effectOffscreenCanvas: HTMLCanvasElement | null = null;
  public effectOffscreenCtx: CanvasRenderingContext2D | null = null;
  private maxDecoders =
    typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
      ? 5
      : 12;
  private _clipRenderContext: any = null;
  private _boundPreloadClip = (c: VideoClip) => this.preloadClip(c);
  private _boundEnsureOffscreen = (cw: number, ch: number) => this.ensureOffscreen(cw, ch);
  public previewCropClipId: string | null = null;
  public isPlaying: boolean = false;
  public isScrubbing: boolean = false;
  public isExporting: boolean = false;
  private _mediaSyncCtx: MediaSyncContext | null = null;
  private maskFramePending: boolean = false;
  private blurCanvas: HTMLCanvasElement | null = null;
  private blurCtx: CanvasRenderingContext2D | null = null;
  private _activeVideoItems: {
    clip: VideoClip;
    trackIndex: number;
    transitionState?: TransitionRenderState | null;
  }[] = [];
  private _handledVideoIds = new Set<string>();
  private _clipsByTrack = new Map<number, VideoClip[]>();
  private _trackListsPool: VideoClip[][] = [];
  private _upcomingClipsScratch: VideoClip[] = [];
  private _activeVideosScratch: VideoClip[] = [];
  private _activeCaptionsScratch: any[] = [];
  private _activeTextsScratch: any[] = [];
  private _activeStickersScratch: any[] = [];
  private _activeEffectsScratch: any[] = [];
  private _visualItems: {
    kind: "video" | "caption" | "text" | "sticker" | "effect";
    clip: any;
    trackIndex: number;
    transitionState?: TransitionRenderState | null;
  }[] = [];
  private _visualItemPool: {
    kind: "video" | "caption" | "text" | "sticker" | "effect";
    clip: any;
    trackIndex: number;
    transitionState?: TransitionRenderState | null;
  }[] = [];
  private snapshotCanvas: HTMLCanvasElement | null = null;
  private snapshotCtx: CanvasRenderingContext2D | null = null;

  constructor(canvas: HTMLCanvasElement | null, options?: { registerAsActive?: boolean }) {
    this.canvas = canvas;
    this.ctx = canvas
      ? ((canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D | null) ||
         (canvas.getContext("2d") as CanvasRenderingContext2D | null))
      : null;
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.imageSmoothingQuality = "high";
    }
    this.videoElements = new Map();
    if (options?.registerAsActive !== false) {
      activeVideoRenderer = this;
    }

    setOnMaskUpdated(() => {
      // If background frame extraction is in progress, skip intermediate mask updates
      // so the player preview stays steady without flashing or hijacking the display!
      if (isCutoutProcessingActive() || isMotionTrackingActive()) {
        return;
      }
      // If video is playing, animation loop already renders at 60fps; do NOT re-trigger!
      // When paused, debounce with requestAnimationFrame to prevent recursion lockup.
      if (this.onFrameNeeded && !this.isPlaying) {
        if (!this.maskFramePending) {
          this.maskFramePending = true;
          requestAnimationFrame(() => {
            this.maskFramePending = false;
            if (!this.isPlaying && this.onFrameNeeded) {
              this.onFrameNeeded();
            }
          });
        }
      }
    });
  }

  setCanvas(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    this.ctx = canvas
      ? ((canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D | null) ||
         (canvas.getContext("2d") as CanvasRenderingContext2D | null))
      : null;
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.imageSmoothingQuality = "high";
      if (this.snapshotCanvas && canvas && canvas.width > 0 && canvas.height > 0) {
        try {
          this.ctx.drawImage(this.snapshotCanvas, 0, 0, canvas.width, canvas.height);
        } catch (_) {}
      }
    }
  }

  setPreviewCropMode(clipId: string | null) {
    this.previewCropClipId = clipId;
  }

  getMediaNaturalDimensions(clipUrl: string): { width: number; height: number } | null {
    const el = this.videoElements.get(clipUrl);
    if (el) {
      const w = (el as any).videoWidth || (el as any).naturalWidth || (el as any).displayWidth || (el as any).codedWidth || (el as any).width || 0;
      const h = (el as any).videoHeight || (el as any).naturalHeight || (el as any).displayHeight || (el as any).codedHeight || (el as any).height || 0;
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    for (const thumb of this.thumbnailElements.values()) {
      if (thumb.naturalWidth > 0 && thumb.naturalHeight > 0) {
        return { width: thumb.naturalWidth, height: thumb.naturalHeight };
      }
    }
    return null;
  }

  getClipRenderDimensions(
    clip: any,
    logicalWidth?: number,
    logicalHeight?: number
  ): { dw: number; dh: number; sw: number; sh: number } {
    const w = logicalWidth && logicalWidth > 0 ? logicalWidth : (this.canvas?.clientWidth || 360);
    const h = logicalHeight && logicalHeight > 0 ? logicalHeight : (this.canvas?.clientHeight || 640);

    const natural = this.getMediaNaturalDimensions(clip?.url);
    const mw = natural?.width || clip?.naturalWidth || clip?.width || 1920;
    const mh = natural?.height || clip?.naturalHeight || clip?.height || 1080;

    const crop = clip?.crop || clip?.transform?.crop;
    let sw = mw;
    let sh = mh;
    if (crop && crop.width > 0 && crop.height > 0) {
      sw = Math.min(mw, (crop.width / 100) * mw);
      sh = Math.min(mh, (crop.height / 100) * mh);
    }

    const aspect = (sw / sh) || (16 / 9);
    let dw = w;
    let dh = w / aspect;
    const fitMode = clip?.fit || "contain";

    if (fitMode === "cover") {
      if (dh < h) {
        dh = h;
        dw = h * aspect;
      }
    } else {
      if (dh > h) {
        dh = h;
        dw = h * aspect;
      }
    }

    return { dw, dh, sw, sh };
  }

  ensureOffscreen(w?: number, h?: number): HTMLCanvasElement | null {
    if (typeof document === "undefined" || !this.canvas) return null;
    if (!this.effectOffscreenCanvas) {
      this.effectOffscreenCanvas = document.createElement("canvas");
      this.effectOffscreenCtx = this.effectOffscreenCanvas.getContext("2d");
    }
    const targetW = w && w > 0 ? Math.round(w) : this.canvas.width;
    const targetH = h && h > 0 ? Math.round(h) : this.canvas.height;
    if (this.effectOffscreenCanvas.width !== targetW || this.effectOffscreenCanvas.height !== targetH) {
      this.effectOffscreenCanvas.width = targetW;
      this.effectOffscreenCanvas.height = targetH;
    }
    if (this.effectOffscreenCtx && this.canvas) {
      this.effectOffscreenCtx.imageSmoothingEnabled = true;
      this.effectOffscreenCtx.imageSmoothingQuality = "high";
      this.effectOffscreenCtx.clearRect(0, 0, targetW, targetH);
      this.effectOffscreenCtx.drawImage(this.canvas, 0, 0, targetW, targetH);
    }
    return this.effectOffscreenCanvas;
  }

  private getMediaSyncContext(): MediaSyncContext {
    if (!this._mediaSyncCtx) {
      this._mediaSyncCtx = {
        videoElements: this.videoElements,
        thumbnailElements: this.thumbnailElements,
        lastUsedTimestamp: this.lastUsedTimestamp,
        maxDecoders: this.maxDecoders,
        onFrameNeeded: this.onFrameNeeded,
        isPlaying: this.isPlaying,
        isScrubbing: this.isScrubbing,
      };
    } else {
      this._mediaSyncCtx.maxDecoders = this.maxDecoders;
      this._mediaSyncCtx.onFrameNeeded = this.onFrameNeeded;
      this._mediaSyncCtx.isPlaying = this.isPlaying;
      this._mediaSyncCtx.isScrubbing = this.isScrubbing;
    }
    return this._mediaSyncCtx;
  }

  cleanup() {
    if (activeVideoRenderer === this) {
      activeVideoRenderer = null;
    }
    cleanupMedia(this.getMediaSyncContext(), this.offscreenCanvas);
    this.bgImageElements.clear();
    this.offscreenCanvas = null;
    this.offscreenCtx = null;
    this.blurCanvas = null;
    this.blurCtx = null;
    this.snapshotCanvas = null;
    this.snapshotCtx = null;
    this._activeVideoItems.length = 0;
    this._handledVideoIds.clear();
    this._clipsByTrack.clear();
    this._trackListsPool.length = 0;
    this._upcomingClipsScratch.length = 0;
    this._visualItems.length = 0;
    this._visualItemPool.length = 0;
    this._activeVideosScratch.length = 0;
    this._activeCaptionsScratch.length = 0;
    this._activeTextsScratch.length = 0;
    this._activeStickersScratch.length = 0;
    this._activeEffectsScratch.length = 0;
    this.canvas = null;
    this.ctx = null;
  }

  pruneUnusedMedia(activeUrls: Set<string>) {
    pruneUnusedMedia(this.getMediaSyncContext(), activeUrls);
  }

  async preloadClip(clip: VideoClip): Promise<HTMLVideoElement | HTMLImageElement | null> {
    return preloadClip(this.getMediaSyncContext(), clip);
  }

  syncPlayback(activeClips: VideoClip[], time: number, isPlaying: boolean, upcomingClips: VideoClip[] = []) {
    syncPlayback(this.getMediaSyncContext(), activeClips, time, isPlaying, upcomingClips);
  }

  pauseAll() {
    this.isPlaying = false;
    cancelLiveSegmentation();
    pauseAllMedia(this.getMediaSyncContext());
  }

  evaluateSpeedCurve(curve: any[], progress: number): number {
    return evaluateSpeedCurve(curve, progress);
  }

  applyMotionTracking(
    time: number,
    clipStartTime: number,
    clipDuration: number,
    motionTrack?: any,
  ): { dx: number; dy: number; dScale: number; dRot: number } {
    return applyMotionTracking(time, clipStartTime, clipDuration, motionTrack);
  }

  applyMaskPath(ctx: CanvasRenderingContext2D, mask: any, dw: number, dh: number) {
    applyMaskPath(ctx, mask, dw, dh);
  }

  drawLoadingPreview(ctx: CanvasRenderingContext2D, clip: VideoClip, localTime: number, w: number, h: number) {
    const mediaEl = this.videoElements.get(clip.url);
    const hasError = Boolean(mediaEl && (mediaEl as any).error);
    drawLoadingPreview(ctx, clip, localTime, w, h, hasError);
  }

  applyColorFilter(ctx: CanvasRenderingContext2D, filterId?: string, customLut?: any, hslAdjustments?: any) {
    applyColorFilter(ctx, filterId, customLut, hslAdjustments);
  }

  drawClipWithCutout(
    ctx: CanvasRenderingContext2D,
    mediaEl: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    cutout: any,
  ) {
    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement("canvas");
      this.offscreenCtx = this.offscreenCanvas.getContext("2d");
    }
    drawClipWithCutout(ctx, mediaEl, sx, sy, sw, sh, dx, dy, dw, dh, cutout, this.offscreenCanvas, this.offscreenCtx);
  }

  applyEffectOverlay(ctx: CanvasRenderingContext2D, eff: EffectClip, time: number, w: number, h: number) {
    applyEffectOverlay(ctx, eff, time, w, h, this.canvas, (cw, ch) => this.ensureOffscreen(cw, ch));
  }

  drawSticker(ctx: CanvasRenderingContext2D, stk: StickerClip, time: number, w: number, h: number) {
    drawSticker(ctx, stk, time, w, h);
  }

  drawTextOverlay(
    ctx: CanvasRenderingContext2D,
    txt: TextClip,
    time: number,
    w: number,
    h: number,
    isPlaying: boolean = false,
  ) {
    drawTextOverlay(ctx, txt, time, w, h, isPlaying);
  }

  drawCaptionOverlay(
    ctx: CanvasRenderingContext2D,
    cap: CaptionClip,
    time: number,
    w: number,
    h: number,
    isPlaying: boolean = false,
  ) {
    drawCaptionOverlay(ctx, cap, time, w, h, isPlaying);
  }

  drawProceduralPlaceholder(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    title: string,
    time: number,
    canvasBackground?: string,
  ) {
    drawProceduralPlaceholder(ctx, w, h, title, time, canvasBackground);
  }

  renderFrame(
    project: FastArtProject,
    time: number,
    isPlaying: boolean = false,
    logicalWidth?: number,
    logicalHeight?: number,
    transientOverride?: {
      clipId: string;
      x?: number;
      y?: number;
      scale?: number;
      rotation?: number;
      mask?: any;
    } | null,
  ) {
    if (!this.canvas || !this.ctx) return;
    if (isMotionTrackingActive()) return;
    this.isPlaying = isPlaying;
    const ctx = this.ctx;
    const canvasW = this.canvas.width;
    const canvasH = this.canvas.height;

    const w = logicalWidth && logicalWidth > 0 ? logicalWidth : (this.canvas.clientWidth || canvasW);
    const h = logicalHeight && logicalHeight > 0 ? logicalHeight : (this.canvas.clientHeight || canvasH);

    const canvasBg = (project.canvasBackground && project.canvasBackground.trim()) || "#000000";
    if (canvasBg.toLowerCase() === "transparent") {
      ctx.clearRect(0, 0, canvasW, canvasH);
    }

    ctx.save();
    try {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.scale(canvasW / w, canvasH / h);
      ctx.filter = "none";
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1.0;

      const videoClips = project.tracks.video || [];
      const captionClips = project.tracks.captions || [];
      const textClips = project.tracks.text || [];
      const stickerClips = project.tracks.stickers || [];
      const effectClips = project.tracks.effects || [];

      // Collect active video clips and detect any active cross-clip transitions using preallocated buffers
      const activeVideoItems = this._activeVideoItems;
      activeVideoItems.length = 0;
      const handledVideoIds = this._handledVideoIds;
      handledVideoIds.clear();

      // Fast track partitioning for O(1) adjacent clip lookups with zero allocation
      const hiddenTracks = project.hiddenTracks || [];
      const clipsByTrack = this._clipsByTrack;
      clipsByTrack.clear();
      for (let i = 0; i < videoClips.length; i++) {
        const c = videoClips[i];
        if (hiddenTracks.includes(c.trackIndex || 0)) continue;
        const tIdx = c.trackIndex || 0;
        let trackList = clipsByTrack.get(tIdx);
        if (!trackList) {
          trackList = this._trackListsPool.pop() || [];
          trackList.length = 0;
          clipsByTrack.set(tIdx, trackList);
        }
        trackList.push(c);
      }

      // Check transitions between adjacent clips on the same track
      for (let i = 0; i < videoClips.length; i++) {
        const c = videoClips[i];
        if (hiddenTracks.includes(c.trackIndex || 0)) continue;
        const cEnd = c.startTime + c.duration;
        const trans = c.transition;
        const transDur =
          trans && trans.type && trans.type !== "none" && trans.type !== "cut"
            ? trans.duration || 0.5
            : 0;

        const sameTrackClips = clipsByTrack.get(c.trackIndex || 0) || videoClips;

        // Is clip c currently in an active transition window leading into next clip?
        if (transDur > 0 && time >= cEnd - transDur && time <= cEnd) {
          let nextClip: VideoClip | undefined;
          for (let j = 0; j < sameTrackClips.length; j++) {
            const other = sameTrackClips[j];
            if (other.id !== c.id && Math.abs(other.startTime - cEnd) < 0.35) {
              nextClip = other;
              break;
            }
          }
          const p = Math.max(0, Math.min(1, (time - (cEnd - transDur)) / transDur));

          if (nextClip) {
            // 1. Draw incoming nextClip first (underneath / entering)
            activeVideoItems.push({
              clip: nextClip,
              trackIndex: (nextClip.trackIndex || 0) * 100,
              transitionState: { role: "incoming", type: trans.type, progress: p },
            });
            handledVideoIds.add(nextClip.id);

            // 2. Draw outgoing clip c on top (exiting / fading / wiping)
            activeVideoItems.push({
              clip: c,
              trackIndex: (c.trackIndex || 0) * 100 + 1,
              transitionState: { role: "outgoing", type: trans.type, progress: p },
            });
            handledVideoIds.add(c.id);
            continue;
          }
        }

        // Standard active video playback window (exclusive end boundary when adjacent next clip exists to prevent cut bleed)
        let hasAdjacentNext = false;
        for (let j = 0; j < sameTrackClips.length; j++) {
          const other = sameTrackClips[j];
          if (other.id !== c.id && Math.abs(other.startTime - cEnd) < 0.035) {
            hasAdjacentNext = true;
            break;
          }
        }
        const isActiveAtTime = hasAdjacentNext
          ? time >= c.startTime && time < cEnd
          : time >= c.startTime && time <= cEnd;

        if (!handledVideoIds.has(c.id) && isActiveAtTime) {
          activeVideoItems.push({
            clip: c,
            trackIndex: (c.trackIndex || 0) * 100,
          });
          handledVideoIds.add(c.id);
        }
      }

      // Safety Fallback: If a track had clips, but due to floating-point precision at an exact split/cut
      // point no clip was selected on that track, pick the adjacent clip on that track within 0.05s
      // so the canvas never drops a frame or flashes blank!
      clipsByTrack.forEach((trackClips, tIdx) => {
        const hasTrackItem = activeVideoItems.some((item) => (item.clip.trackIndex || 0) === tIdx);
        if (!hasTrackItem && trackClips.length > 0) {
          let closestClip: VideoClip | null = null;
          let minDistance = 0.05;
          for (let i = 0; i < trackClips.length; i++) {
            const tc = trackClips[i];
            const distStart = Math.abs(time - tc.startTime);
            const distEnd = Math.abs(time - (tc.startTime + tc.duration));
            const dist = Math.min(distStart, distEnd);
            if (dist < minDistance) {
              minDistance = dist;
              closestClip = tc;
            }
          }
          if (closestClip && !handledVideoIds.has(closestClip.id)) {
            activeVideoItems.push({
              clip: closestClip,
              trackIndex: (closestClip.trackIndex || 0) * 100,
            });
            handledVideoIds.add(closestClip.id);
          }
        }
      });

      // Pre-warm and pre-seek upcoming video clips within 1.2s lookahead window with zero allocation
      const upcomingVideoClips = this._upcomingClipsScratch;
      upcomingVideoClips.length = 0;
      if (isPlaying && !this.isExporting) {
        for (let i = 0; i < videoClips.length; i++) {
          const c = videoClips[i];
          if (c.type === "video" && c.startTime > time && (c.startTime - time) <= 1.2) {
            upcomingVideoClips.push(c);
            this.preloadClip(c);
          }
        }
      }

      const activeVideos = this._activeVideosScratch;
      activeVideos.length = 0;
      for (let i = 0; i < activeVideoItems.length; i++) {
        activeVideos.push(activeVideoItems[i].clip);
      }

      const activeCaptions = this._activeCaptionsScratch;
      activeCaptions.length = 0;
      for (let i = 0; i < captionClips.length; i++) {
        const c = captionClips[i];
        if (time >= c.startTime && time <= c.startTime + c.duration) {
          activeCaptions.push(c);
        }
      }

      const activeTexts = this._activeTextsScratch;
      activeTexts.length = 0;
      for (let i = 0; i < textClips.length; i++) {
        const t = textClips[i];
        if (time >= t.startTime && time <= t.startTime + t.duration) {
          activeTexts.push(t);
        }
      }

      const activeStickers = this._activeStickersScratch;
      activeStickers.length = 0;
      for (let i = 0; i < stickerClips.length; i++) {
        const s = stickerClips[i];
        if (time >= s.startTime && time <= s.startTime + s.duration) {
          activeStickers.push(s);
        }
      }

      const activeEffects = this._activeEffectsScratch;
      activeEffects.length = 0;
      for (let i = 0; i < effectClips.length; i++) {
        const e = effectClips[i];
        if (time >= e.startTime && time <= e.startTime + e.duration) {
          activeEffects.push(e);
        }
      }

      const activeFilterClip = activeEffects.find((e) => e.filter || e.type?.startsWith("filter_"));
      const canvasBg = (project.canvasBackground && project.canvasBackground.trim()) || "#000000";

      const drawBackground = () => {
        if (canvasBg.startsWith("image:")) {
          const imgUrl = canvasBg.replace("image:", "");
          let imgEl = this.bgImageElements.get(imgUrl);
          if (!imgEl) {
            imgEl = new Image();
            if (!imgUrl.startsWith("blob:") && !imgUrl.startsWith("data:")) {
              imgEl.crossOrigin = "anonymous";
            }
            imgEl.onload = () => {
              if (this.onFrameNeeded) this.onFrameNeeded();
            };
            imgEl.onerror = () => {
              if (imgEl && imgEl.crossOrigin) {
                imgEl.removeAttribute("crossorigin");
                imgEl.src = imgUrl;
              }
            };
            imgEl.src = imgUrl;
            this.bgImageElements.set(imgUrl, imgEl);
          }

          if (imgEl.complete && imgEl.naturalWidth > 0) {
            const imgAspect = imgEl.naturalWidth / imgEl.naturalHeight;
            const canvasAspect = w / h;
            let sx = 0, sy = 0, sw = imgEl.naturalWidth, sh = imgEl.naturalHeight;
            if (imgAspect > canvasAspect) {
              sw = imgEl.naturalHeight * canvasAspect;
              sx = (imgEl.naturalWidth - sw) / 2;
            } else {
              sh = imgEl.naturalWidth / canvasAspect;
              sy = (imgEl.naturalHeight - sh) / 2;
            }
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, w, h);
            ctx.restore();
            return;
          }
          ctx.fillStyle = "#121620";
          ctx.fillRect(0, 0, w, h);
          return;
        }

        if (canvasBg.startsWith("blur:")) {
          const blurPx = parseInt(canvasBg.split(":")[1]) || 25;
          const findReadyMedia = (
            clips: any[],
            skipCutout: boolean,
          ): { media: any; clip: any } | null => {
            for (const vid of clips) {
              if (skipCutout && vid.cutout?.enabled) continue;
              const el: any = this.videoElements.get(vid.id) || this.videoElements.get(vid.url);
              if (el) {
                if (el instanceof HTMLVideoElement && (el.readyState >= 1 || el.videoWidth > 0)) {
                  return { media: el, clip: vid };
                } else if (el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) {
                  return { media: el, clip: vid };
                } else if (
                  (typeof VideoFrame !== "undefined" && el instanceof VideoFrame) ||
                  (typeof HTMLCanvasElement !== "undefined" && el instanceof HTMLCanvasElement && el.width > 0)
                ) {
                  return { media: el, clip: vid };
                }
              }
              const thumb = this.thumbnailElements.get(vid.id);
              if (thumb && thumb.complete && thumb.naturalWidth > 0) {
                return { media: thumb, clip: vid };
              }
            }
            return null;
          };

          // Prefer non-cutout clips first, then fall back to any active/project clip (e.g. cutout with blurred bg)
          const found =
            findReadyMedia(activeVideos, true) ||
            findReadyMedia(activeVideos, false) ||
            findReadyMedia(videoClips, true) ||
            findReadyMedia(videoClips, false);
          const media = found?.media;
          const bgClip = found?.clip;

          if (media) {
            const mw = (media as any).videoWidth || (media as any).naturalWidth || (media as any).displayWidth || (media as any).codedWidth || (media as any).width || w;
            const mh = (media as any).videoHeight || (media as any).naturalHeight || (media as any).displayHeight || (media as any).codedHeight || (media as any).height || h;
            const mediaAspect = mw / mh;
            const canvasAspect = w / h;

            let drawW = w;
            let drawH = h;
            if (mediaAspect > canvasAspect) {
              drawH = h;
              drawW = h * mediaAspect;
            } else {
              drawW = w;
              drawH = w / mediaAspect;
            }

            const finalW = drawW;
            const finalH = drawH;
            const finalX = (w - finalW) / 2;
            const finalY = (h - finalH) / 2;

            // High-resolution offscreen blur buffer (480px long side) so blur is silky smooth, never pixelated
            const maxThumb = 480;
            const thumbW = mediaAspect >= 1
              ? maxThumb
              : Math.max(120, Math.round(maxThumb * mediaAspect));
            const thumbH = mediaAspect >= 1
              ? Math.max(120, Math.round(maxThumb / mediaAspect))
              : maxThumb;

            // Match the playing clip's active color filter / LUT / HSL / adjustments
            const effectiveFilter =
              bgClip?.filter ||
              activeFilterClip?.filter ||
              (activeFilterClip ? activeFilterClip.type.replace(/^filter_/, "") : undefined) ||
              project.filter;
            const effectiveCustomLut =
              bgClip?.customLut || activeFilterClip?.customLut || project.customLut;

            // True Gaussian blur via Canvas 2D filter (smooth, non-pixelated, preserves clip filters & adjustments)
            if (typeof document !== "undefined") {
              if (!this.blurCanvas) {
                this.blurCanvas = document.createElement("canvas");
                this.blurCtx = this.blurCanvas.getContext("2d");
              }
              if (this.blurCanvas.width !== thumbW || this.blurCanvas.height !== thumbH) {
                this.blurCanvas.width = thumbW;
                this.blurCanvas.height = thumbH;
              }
              const bCtx = this.blurCtx;
              if (bCtx && supportsCanvasFilter(bCtx)) {
                bCtx.save();
                bCtx.imageSmoothingEnabled = true;
                bCtx.imageSmoothingQuality = "high";
                bCtx.clearRect(0, 0, thumbW, thumbH);

                // Apply clip color filter / LUT / HSL first so we can read its filter string
                applyColorFilter(
                  bCtx,
                  effectiveFilter,
                  effectiveCustomLut,
                  bgClip?.hslAdjustments,
                  bgClip?.filterIntensity !== undefined ? bgClip.filterIntensity : 1.0,
                );
                const clipFilterStr =
                  bCtx.filter && bCtx.filter !== "none" ? `${bCtx.filter} ` : "";

                const adj = bgClip?.adjustments;
                const adjParts: string[] = [];
                if (adj) {
                  if (adj.brightness) adjParts.push(`brightness(${Math.max(0.1, 1 + adj.brightness / 100)})`);
                  if (adj.contrast) adjParts.push(`contrast(${Math.max(0.1, 1 + adj.contrast / 100)})`);
                  if (adj.saturation) adjParts.push(`saturate(${Math.max(0, 1 + adj.saturation / 100)})`);
                }
                const adjStr = adjParts.length > 0 ? `${adjParts.join(" ")} ` : "";

                const scaledBlur = Math.max(2, Math.round(blurPx * (thumbW / Math.max(1, finalW))));
                bCtx.filter = `${clipFilterStr}${adjStr}blur(${scaledBlur}px) brightness(0.78) saturate(1.12)`;
                bCtx.drawImage(media as any, 0, 0, thumbW, thumbH);
                bCtx.restore();

                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";
                ctx.drawImage(this.blurCanvas, finalX, finalY, finalW, finalH);
                ctx.restore();
                return;
              }
            }

            // Safari/WebKit fallback: multi-pass WebGL2 blur at 480px (no ctx.filter needed, no grid artifacts)
            const pass1 = webglShaderPipeline.processEffectPass(
              media as any,
              "blur_bg",
              Math.max(0.4, blurPx / 10),
              0,
              thumbW,
              thumbH,
            );
            const gpuBlurredBg = pass1
              ? webglShaderPipeline.processEffectPass(
                  pass1 as any,
                  "blur",
                  Math.max(0.4, blurPx / 12),
                  0,
                  thumbW,
                  thumbH,
                ) || pass1
              : null;
            if (gpuBlurredBg) {
              ctx.save();
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = "high";
              ctx.drawImage(gpuBlurredBg, finalX, finalY, finalW, finalH);
              ctx.restore();
              return;
            }

            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(media as any, finalX, finalY, finalW, finalH);
            ctx.restore();
            return;
          }

          ctx.fillStyle = "#0B0D13";
          ctx.fillRect(0, 0, w, h);
        } else if (canvasBg.startsWith("gradient:")) {
          const parts = canvasBg.replace("gradient:", "").split(",");
          const c1 = parts[0] || "#1E293B";
          const c2 = parts[parts.length - 1] || "#0B0D13";
          const grad = ctx.createLinearGradient(0, 0, 0, h);
          grad.addColorStop(0, c1);
          grad.addColorStop(1, c2);
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
        } else if (canvasBg.toLowerCase() !== "transparent") {
          ctx.fillStyle = canvasBg;
          ctx.fillRect(0, 0, w, h);
        }
      };

      drawBackground();

      if (!this.isExporting) {
        this.syncPlayback(activeVideos, time, isPlaying, upcomingVideoClips);
      }

      const hasAnyTrackContent = Boolean(
        videoClips.length > 0 ||
        captionClips.length > 0 ||
        textClips.length > 0 ||
        stickerClips.length > 0 ||
        effectClips.length > 0 ||
        (project.tracks.audio && project.tracks.audio.length > 0)
      );

      if (activeVideos.length === 0 && !hasAnyTrackContent) {
        return;
      }

      const visualItems = this._visualItems;
      visualItems.length = 0;
      let poolIdx = 0;

      for (let i = 0; i < activeVideoItems.length; i++) {
        const item = activeVideoItems[i];
        let p = this._visualItemPool[poolIdx];
        const tIdx = item.trackIndex !== undefined
          ? item.trackIndex
          : (typeof item.clip.trackIndex === "number" ? item.clip.trackIndex : 0) * 100;
        if (!p) {
          p = {
            kind: "video",
            clip: item.clip,
            trackIndex: tIdx,
            transitionState: item.transitionState,
          };
          this._visualItemPool[poolIdx] = p;
        } else {
          p.kind = "video";
          p.clip = item.clip;
          p.trackIndex = tIdx;
          p.transitionState = item.transitionState;
        }
        visualItems.push(p);
        poolIdx++;
      }
      for (let i = 0; i < activeCaptions.length; i++) {
        const c = activeCaptions[i];
        const rawTrk = typeof c.trackIndex === "number" ? c.trackIndex : 2;
        if (hiddenTracks.includes(rawTrk)) continue;
        let p = this._visualItemPool[poolIdx];
        const tIdx = rawTrk * 100 + 2;
        if (!p) {
          p = { kind: "caption", clip: c, trackIndex: tIdx };
          this._visualItemPool[poolIdx] = p;
        } else {
          p.kind = "caption";
          p.clip = c;
          p.trackIndex = tIdx;
          p.transitionState = undefined;
        }
        visualItems.push(p);
        poolIdx++;
      }
      for (let i = 0; i < activeTexts.length; i++) {
        const t = activeTexts[i];
        const rawTrk = typeof t.trackIndex === "number" ? t.trackIndex : 2;
        if (hiddenTracks.includes(rawTrk)) continue;
        let p = this._visualItemPool[poolIdx];
        const tIdx = rawTrk * 100 + 3;
        if (!p) {
          p = { kind: "text", clip: t, trackIndex: tIdx };
          this._visualItemPool[poolIdx] = p;
        } else {
          p.kind = "text";
          p.clip = t;
          p.trackIndex = tIdx;
          p.transitionState = undefined;
        }
        visualItems.push(p);
        poolIdx++;
      }
      for (let i = 0; i < activeStickers.length; i++) {
        const s = activeStickers[i];
        const rawTrk = typeof s.trackIndex === "number" ? s.trackIndex : 3;
        if (hiddenTracks.includes(rawTrk)) continue;
        let p = this._visualItemPool[poolIdx];
        const tIdx = rawTrk * 100 + 4;
        if (!p) {
          p = { kind: "sticker", clip: s, trackIndex: tIdx };
          this._visualItemPool[poolIdx] = p;
        } else {
          p.kind = "sticker";
          p.clip = s;
          p.trackIndex = tIdx;
          p.transitionState = undefined;
        }
        visualItems.push(p);
        poolIdx++;
      }
      for (let i = 0; i < activeEffects.length; i++) {
        const e = activeEffects[i];
        const rawTrk = typeof e.trackIndex === "number" ? e.trackIndex : 4;
        if (hiddenTracks.includes(rawTrk)) continue;
        let p = this._visualItemPool[poolIdx];
        const tIdx = rawTrk * 100 + 5;
        if (!p) {
          p = { kind: "effect", clip: e, trackIndex: tIdx };
          this._visualItemPool[poolIdx] = p;
        } else {
          p.kind = "effect";
          p.clip = e;
          p.trackIndex = tIdx;
          p.transitionState = undefined;
        }
        visualItems.push(p);
        poolIdx++;
      }

      visualItems.sort((a, b) => a.trackIndex - b.trackIndex);

      const projectVideoClips = project.tracks.video || [];

      for (let i = 0; i < visualItems.length; i++) {
        const item = visualItems[i];
        const isOverridden = Boolean(transientOverride && transientOverride.clipId === item.clip.id);
        if (item.kind === "video") {
          const clipOwnFilter =
            item.clip.filter && item.clip.filter !== "none" && item.clip.filter !== "normal"
              ? item.clip.filter
              : undefined;
          const effectiveFilter =
            clipOwnFilter ||
            activeFilterClip?.filter ||
            (activeFilterClip ? activeFilterClip.type.replace(/^filter_/, "") : undefined) ||
            project.filter;
          const effectiveCustomLut = item.clip.customLut || activeFilterClip?.customLut || project.customLut;
          const effectiveFilterIntensity =
            clipOwnFilter || item.clip.customLut
              ? item.clip.filterIntensity
              : (activeFilterClip?.filterIntensity ?? item.clip.filterIntensity ?? project.filterIntensity);
          const needsFilterOverride =
            effectiveFilter !== item.clip.filter ||
            effectiveCustomLut !== item.clip.customLut ||
            effectiveFilterIntensity !== item.clip.filterIntensity;
          const clipToDraw: VideoClip = isOverridden
            ? {
                ...item.clip,
                filter: effectiveFilter,
                customLut: effectiveCustomLut,
                filterIntensity: effectiveFilterIntensity,
                transform: {
                  ...(item.clip.transform || {}),
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.transform?.x || 0),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.transform?.y || 0),
                  scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.transform?.scale ?? 1.0),
                  rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.transform?.rotation ?? 0),
                  mask: transientOverride!.mask !== undefined ? transientOverride!.mask : (item.clip.transform?.mask || item.clip.mask),
                },
                mask: transientOverride!.mask !== undefined ? transientOverride!.mask : (item.clip.mask || item.clip.transform?.mask),
                keyframes: undefined,
                maskKeyframes: undefined,
              }
            : needsFilterOverride
              ? {
                  ...item.clip,
                  filter: effectiveFilter,
                  customLut: effectiveCustomLut,
                  filterIntensity: effectiveFilterIntensity,
                }
              : item.clip;
          this.drawClip(ctx, clipToDraw, time, w, h, item.transitionState || null);
        } else if (item.kind === "caption") {
          const effectiveTrack = item.clip.motionTrack?.enabled
            ? item.clip.motionTrack
            : projectVideoClips.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === item.clip.id)?.motionTrack;
          const clipToDraw: CaptionClip = isOverridden
            ? {
                ...item.clip,
                position: {
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.position?.x ?? 50),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.position?.y ?? 82),
                },
                scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.scale ?? 1.0),
                rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.rotation ?? 0),
                transform: {
                  ...(item.clip.transform || {}),
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.transform?.x ?? item.clip.position?.x ?? 50),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.transform?.y ?? item.clip.position?.y ?? 82),
                  scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.transform?.scale ?? item.clip.scale ?? 1.0),
                  rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.transform?.rotation ?? item.clip.rotation ?? 0),
                },
                keyframes: undefined,
                motionTrack: effectiveTrack || item.clip.motionTrack,
              }
            : effectiveTrack && effectiveTrack !== item.clip.motionTrack
              ? {
                  ...item.clip,
                  motionTrack: effectiveTrack,
                }
              : item.clip;
          this.drawCaptionOverlay(ctx, clipToDraw, time, w, h, isPlaying);
        } else if (item.kind === "text") {
          const effectiveTrack = item.clip.motionTrack?.enabled
            ? item.clip.motionTrack
            : projectVideoClips.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === item.clip.id)?.motionTrack;
          const clipToDraw: TextClip = isOverridden
            ? {
                ...item.clip,
                position: {
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.position?.x ?? 50),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.position?.y ?? 35),
                },
                scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.scale ?? 1.0),
                rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.rotation ?? 0),
                transform: {
                  ...(item.clip.transform || {}),
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.transform?.x ?? item.clip.position?.x ?? 50),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.transform?.y ?? item.clip.position?.y ?? 35),
                  scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.transform?.scale ?? item.clip.scale ?? 1.0),
                  rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.transform?.rotation ?? item.clip.rotation ?? 0),
                },
                keyframes: undefined,
                motionTrack: effectiveTrack || item.clip.motionTrack,
              }
            : effectiveTrack && effectiveTrack !== item.clip.motionTrack
              ? {
                  ...item.clip,
                  motionTrack: effectiveTrack,
                }
              : item.clip;
          this.drawTextOverlay(ctx, clipToDraw, time, w, h, isPlaying);
        } else if (item.kind === "sticker") {
          const effectiveTrack = item.clip.motionTrack?.enabled
            ? item.clip.motionTrack
            : projectVideoClips.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === item.clip.id)?.motionTrack;
          const clipToDraw: StickerClip = isOverridden
            ? {
                ...item.clip,
                position: {
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.position?.x ?? 50),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.position?.y ?? 50),
                },
                scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.scale ?? 1.0),
                rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.rotation ?? 0),
                transform: {
                  ...(item.clip.transform || {}),
                  x: transientOverride!.x !== undefined ? transientOverride!.x : (item.clip.transform?.x ?? item.clip.position?.x ?? 50),
                  y: transientOverride!.y !== undefined ? transientOverride!.y : (item.clip.transform?.y ?? item.clip.position?.y ?? 50),
                  scale: transientOverride!.scale !== undefined ? transientOverride!.scale : (item.clip.transform?.scale ?? item.clip.scale ?? 1.0),
                  rotation: transientOverride!.rotation !== undefined ? transientOverride!.rotation : (item.clip.transform?.rotation ?? item.clip.rotation ?? 0),
                },
                keyframes: undefined,
                motionTrack: effectiveTrack || item.clip.motionTrack,
              }
            : effectiveTrack && effectiveTrack !== item.clip.motionTrack
              ? {
                  ...item.clip,
                  motionTrack: effectiveTrack,
                }
              : item.clip;
          this.drawSticker(ctx, clipToDraw, time, w, h);
        } else if (item.kind === "effect") {
          if (item.clip && item.clip.type && item.clip.type !== "none" && item.clip.type !== "None") {
            this.applyEffectOverlay(ctx, item.clip, time, w, h);
          }
        }
      }

    // Only retain backup frame snapshot when paused/settled (avoids full-frame GPU copy 60x/sec during playback)
    if (!this.isExporting && !this.isPlaying && this.canvas && canvasW > 0 && canvasH > 0 && typeof document !== "undefined") {
      try {
        if (!this.snapshotCanvas) {
          this.snapshotCanvas = document.createElement("canvas");
          this.snapshotCtx = this.snapshotCanvas.getContext("2d");
        }
        if (this.snapshotCanvas && this.snapshotCtx) {
          if (this.snapshotCanvas.width !== canvasW || this.snapshotCanvas.height !== canvasH) {
            this.snapshotCanvas.width = canvasW;
            this.snapshotCanvas.height = canvasH;
          }
          this.snapshotCtx.drawImage(this.canvas, 0, 0);
        }
      } catch (_) {}
    }

    } catch (err) {
      console.error("[VideoRenderer] renderFrame error:", err);
    } finally {
      this._clipsByTrack.forEach((list) => {
        list.length = 0;
        this._trackListsPool.push(list);
      });
      this._clipsByTrack.clear();
      this._upcomingClipsScratch.length = 0;
      const hasFilterSupport = supportsCanvasFilter(ctx);
      if (hasFilterSupport) ctx.filter = "none";
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1.0;
      ctx.restore();
      if (hasFilterSupport) ctx.filter = "none";
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1.0;
      latestLiveSnapshot = null;
    }
  }

  drawClip(
    ctx: CanvasRenderingContext2D,
    clip: VideoClip,
    time: number,
    w: number,
    h: number,
    transitionState?: TransitionRenderState | null,
  ) {
    if (!this.offscreenCanvas && typeof document !== "undefined") {
      this.offscreenCanvas = document.createElement("canvas");
      this.offscreenCtx = this.offscreenCanvas.getContext("2d");
    }
    if (!this._clipRenderContext) {
      this._clipRenderContext = {
        videoElements: this.videoElements,
        thumbnailElements: this.thumbnailElements,
        previewCropClipId: this.previewCropClipId,
        offscreenCanvas: this.offscreenCanvas,
        offscreenCtx: this.offscreenCtx,
        canvas: this.canvas,
        onFrameNeeded: this.onFrameNeeded,
        preloadClip: this._boundPreloadClip,
        ensureOffscreen: this._boundEnsureOffscreen,
        isScrubbing: this.isScrubbing,
        isPlaying: this.isPlaying,
        isExporting: this.isExporting,
      };
    } else {
      const rc = this._clipRenderContext;
      rc.previewCropClipId = this.previewCropClipId;
      rc.offscreenCanvas = this.offscreenCanvas;
      rc.offscreenCtx = this.offscreenCtx;
      rc.canvas = this.canvas;
      rc.onFrameNeeded = this.onFrameNeeded;
      rc.isScrubbing = this.isScrubbing;
      rc.isPlaying = this.isPlaying;
      rc.isExporting = this.isExporting;
    }
    renderClipItem(
      ctx,
      clip,
      time,
      w,
      h,
      this._clipRenderContext,
      transitionState,
    );
  }

  async exportVideo(
    project: FastArtProject,
    options: ExportOptions = {},
    onProgress?: (percent: number, currentTime: number, duration: number) => void,
  ): Promise<ExportResult> {
    return exportVideo(this, project, options, onProgress, (c) => new VideoRenderer(c));
  }
}
