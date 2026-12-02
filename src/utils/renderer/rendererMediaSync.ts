import { VideoClip } from "../../types/project";
import { getLiveMediaUrl } from "../largeMediaStorage";
import { setCachedMediaDuration } from "../mediaDuration";
import { evaluateSpeedCurve } from "./rendererEffects";
import { registerMediaDimensions } from "../../components/Player/playerUtils";

export interface MediaSyncContext {
  videoElements: Map<string, HTMLVideoElement | HTMLImageElement>;
  thumbnailElements: Map<string, HTMLImageElement>;
  lastUsedTimestamp: Map<string, number>;
  maxDecoders: number;
  onFrameNeeded?: () => void;
  isPlaying?: boolean;
  isScrubbing?: boolean;
}

// Global registry of active player video elements for 0ms frame extraction and split snapshots
export const globalActiveVideoElements = new Map<string, HTMLVideoElement>();

const IS_MOBILE_WEB_RUNTIME =
  typeof navigator !== "undefined" &&
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "");

let isTrackingProcessingActive = false;

export function isMotionTrackingActive(): boolean {
  return isTrackingProcessingActive;
}

export function setMotionTrackingActive(active: boolean): void {
  isTrackingProcessingActive = active;
}

export function getMediaContainer(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  let container = document.getElementById("fastart-media-sync-container");
  if (!container && document.body) {
    container = document.createElement("div");
    container.id = "fastart-media-sync-container";
    container.style.position = "fixed";
    container.style.left = "0px";
    container.style.top = "0px";
    container.style.width = "64px";
    container.style.height = "64px";
    container.style.opacity = "0.001";
    container.style.pointerEvents = "none";
    container.style.overflow = "hidden";
    container.style.zIndex = "-9999";
    container.setAttribute("aria-hidden", "true");
    document.body.appendChild(container);
  }
  return container;
}

export function cleanupMedia(
  ctx: MediaSyncContext,
  offscreenCanvas?: HTMLCanvasElement | null,
) {
  ctx.videoElements.forEach((el, key) => {
    if (el instanceof HTMLVideoElement) {
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
        if (el.parentNode) {
          el.parentNode.removeChild(el);
        }
      } catch (e) {}
    }
    if (globalActiveVideoElements.get(key) === el) {
      globalActiveVideoElements.delete(key);
    }
  });
  ctx.videoElements.clear();
  ctx.thumbnailElements.clear();
  ctx.lastUsedTimestamp.clear();
  if (offscreenCanvas) {
    offscreenCanvas.width = 1;
    offscreenCanvas.height = 1;
  }
}

export function pruneUnusedMedia(
  ctx: MediaSyncContext,
  activeKeys: Set<string>,
) {
  // Collect all elements that are still referenced by any active key
  const stillNeededElements = new Set<HTMLVideoElement | HTMLImageElement>();
  activeKeys.forEach((key) => {
    const el = ctx.videoElements.get(key);
    if (el) stillNeededElements.add(el);
  });

  ctx.videoElements.forEach((el, key) => {
    if (!activeKeys.has(key)) {
      if (!stillNeededElements.has(el)) {
        if (el instanceof HTMLVideoElement) {
          try {
            el.pause();
            el.removeAttribute("src");
            el.load();
            if (el.parentNode) {
              el.parentNode.removeChild(el);
            }
          } catch (e) {}
        }
      }
      ctx.videoElements.delete(key);
      globalActiveVideoElements.delete(key);
      ctx.lastUsedTimestamp.delete(key);
    }
  });
}

export async function preloadClip(
  ctx: MediaSyncContext,
  clip: VideoClip,
): Promise<HTMLVideoElement | HTMLImageElement | null> {
  if (typeof window === "undefined") return null;
  const elementKey = clip.id || clip.url;
  ctx.lastUsedTimestamp.set(elementKey, Date.now());

  // Preload clip thumbnail immediately for instant preview rendering & fallback
  if (clip.thumbnail && !ctx.thumbnailElements.has(clip.id)) {
    const thumb = new Image();
    thumb.onload = () => {
      if (ctx.onFrameNeeded) ctx.onFrameNeeded();
    };
    thumb.src = clip.thumbnail;
    ctx.thumbnailElements.set(clip.id, thumb);
  }

  const cachedEl =
    ctx.videoElements.get(elementKey) ||
    ctx.videoElements.get(clip.url) ||
    (clip.id ? globalActiveVideoElements.get(clip.id) : null) ||
    (clip.sourceMediaId ? globalActiveVideoElements.get(clip.sourceMediaId) : null) ||
    globalActiveVideoElements.get(clip.url);

  if (cachedEl) {
    // ALWAYS ensure the cached element is registered under elementKey, clip.id, sourceMediaId and clip.url
    ctx.videoElements.set(elementKey, cachedEl);
    if (cachedEl instanceof HTMLVideoElement) {
      if (clip.id) globalActiveVideoElements.set(clip.id, cachedEl);
      if (clip.sourceMediaId) globalActiveVideoElements.set(clip.sourceMediaId, cachedEl);
      if (clip.url) globalActiveVideoElements.set(clip.url, cachedEl);
    }

    if (clip.type === "video" && cachedEl instanceof HTMLVideoElement) {
      if (typeof document !== "undefined" && !cachedEl.parentNode) {
        const container = getMediaContainer();
        if (container) container.appendChild(cachedEl);
      }
      if (!cachedEl.muted) cachedEl.muted = true;
      if (!cachedEl.defaultMuted) cachedEl.defaultMuted = true;
      const currentSrc = cachedEl.src || cachedEl.currentSrc || "";
      const isDead = Boolean(cachedEl.error) || (cachedEl.networkState === 3);
      const urlChanged = Boolean(clip.url && currentSrc && !currentSrc.endsWith(clip.url) && currentSrc !== clip.url);

      if (clip.url && (urlChanged || isDead)) {
        try {
          cachedEl.pause();
          if (!clip.url.startsWith("blob:") && !clip.url.startsWith("data:")) {
            cachedEl.crossOrigin = "anonymous";
          } else {
            cachedEl.removeAttribute("crossorigin");
          }
          cachedEl.src = clip.url;
          cachedEl.load();
          ctx.videoElements.set(clip.url, cachedEl);
          globalActiveVideoElements.set(clip.url, cachedEl);
          ctx.videoElements.set(elementKey, cachedEl);
          globalActiveVideoElements.set(elementKey, cachedEl);
          if (clip.id) {
            ctx.videoElements.set(clip.id, cachedEl);
            globalActiveVideoElements.set(clip.id, cachedEl);
          }
        } catch (e) {}
      }
      return cachedEl;
    } else if (clip.type === "photo" && cachedEl instanceof HTMLImageElement) {
      const currentSrc = cachedEl.src || "";
      const urlChanged = Boolean(clip.url && currentSrc !== clip.url);
      if (clip.url && urlChanged) {
        cachedEl.src = clip.url;
        ctx.videoElements.set(clip.url, cachedEl);
        ctx.videoElements.set(elementKey, cachedEl);
      }
      return cachedEl;
    }
    return cachedEl;
  }

  if (clip.type === "video") {
    // LRU Eviction: enforce maximum concurrent hardware decoders
    if (ctx.videoElements.size >= ctx.maxDecoders) {
      let oldestUrl: string | null = null;
      let oldestScore = Infinity;
      ctx.videoElements.forEach((el, url) => {
        const t = ctx.lastUsedTimestamp.get(url) || 0;
        const isPaused = el instanceof HTMLVideoElement ? el.paused : true;
        const score = t + (isPaused ? 0 : 1000000);
        if (score < oldestScore) {
          oldestScore = score;
          oldestUrl = url;
        }
      });

      if (oldestUrl) {
        const oldEl = ctx.videoElements.get(oldestUrl);
        if (oldEl instanceof HTMLVideoElement) {
          try {
            oldEl.pause();
            oldEl.removeAttribute("src");
            oldEl.load();
            if (oldEl.parentNode) {
              oldEl.parentNode.removeChild(oldEl);
            }
          } catch (e) {}
        }
        ctx.videoElements.delete(oldestUrl);
        ctx.lastUsedTimestamp.delete(oldestUrl);
      }
    }

    const vid = document.createElement("video");
    const container = getMediaContainer();
    if (container && !vid.parentNode) {
      container.appendChild(vid);
    }
    if (!clip.url.startsWith("blob:") && !clip.url.startsWith("data:")) {
      vid.crossOrigin = "anonymous";
    }
    vid.muted = true;
    vid.defaultMuted = true;
    vid.playsInline = true;
    vid.setAttribute("playsinline", "true");
    vid.setAttribute("webkit-playsinline", "true");
    vid.setAttribute("x5-playsinline", "true");
    vid.setAttribute("disablePictureInPicture", "true");
    vid.setAttribute("disableRemotePlayback", "true");
    vid.setAttribute("controlsList", "nodownload nofullscreen noremoteplayback");
    vid.setAttribute("muted", "");
    vid.preload = "auto";
    vid.src = clip.url;

    const recordDecodedTime = () => {
      if (vid.readyState >= 2 && !vid.seeking && Number.isFinite(vid.currentTime)) {
        (vid as any)._lastDecodedTime = vid.currentTime;
      }
    };

    const trigger = () => {
      recordDecodedTime();
      if (!ctx.isPlaying && ctx.onFrameNeeded) ctx.onFrameNeeded();
    };

    // Hardware-synchronized video frame delivery (zero duplicate draws, locked vsync)
    const onRvfc = () => {
      recordDecodedTime();
      // During active playback, usePlaybackLoop RAF loop already drives frame rendering at 60fps.
      // Only request extra frames here if paused / scrubbing to avoid double-draw overhead.
      if (!ctx.isPlaying && ctx.onFrameNeeded) ctx.onFrameNeeded();
      if (!vid.paused && typeof (vid as any).requestVideoFrameCallback === "function") {
        (vid as any).requestVideoFrameCallback(onRvfc);
      }
    };

    vid.addEventListener("play", () => {
      if (typeof (vid as any).requestVideoFrameCallback === "function") {
        (vid as any).requestVideoFrameCallback(onRvfc);
      }
    });

    vid.addEventListener("loadeddata", trigger);
    vid.addEventListener("canplay", trigger);
    const onSeeked = () => {
      if (isMotionTrackingActive()) return;
      recordDecodedTime();
      trigger();
      if (ctx.isScrubbing) {
        (vid as any)._seekRetryCount = 0;
        return;
      }
      if (vid.paused && typeof (vid as any)._targetMediaTime === "number") {
        const target = (vid as any)._targetMediaTime;
        const delta = Math.abs(vid.currentTime - target);
        if (delta > 0.012) {
          const sameTarget = Math.abs(((vid as any)._seekRetryTarget ?? -1) - target) < 0.001;
          const retries = sameTarget ? ((vid as any)._seekRetryCount || 0) : 0;
          // Compressed mobile codecs quantize timestamps to 16-41ms frame steps; stop after 1 retry if close
          if (retries < 1 && delta > 0.03) {
            (vid as any)._seekRetryTarget = target;
            (vid as any)._seekRetryCount = retries + 1;
            recordDecodedTime();
            (vid as any)._lastHardSeek = Date.now();
            (vid as any)._seekStartTime = Date.now();
            try {
              vid.currentTime = Math.max(0, target);
            } catch {}
          } else {
            (vid as any)._seekRetryCount = 0;
          }
        } else {
          (vid as any)._seekRetryCount = 0;
        }
      }
    };
    vid.addEventListener("seeked", onSeeked);
    vid.addEventListener("loadedmetadata", () => {
      if (vid.videoWidth > 0 && vid.videoHeight > 0) {
        clip.width = vid.videoWidth;
        clip.height = vid.videoHeight;
        clip.naturalWidth = vid.videoWidth;
        clip.naturalHeight = vid.videoHeight;
        registerMediaDimensions(clip.url, vid.videoWidth, vid.videoHeight);
        if (clip.id) registerMediaDimensions(clip.id, vid.videoWidth, vid.videoHeight);
      }
      if (vid.duration && !isNaN(vid.duration) && isFinite(vid.duration) && vid.duration > 0) {
        setCachedMediaDuration(clip.url, vid.duration);
        if (clip.id) setCachedMediaDuration(clip.id, vid.duration);
        if (!clip.mediaDuration || (clip.mediaDuration <= 6.01 && vid.duration > 6.01)) {
          clip.mediaDuration = vid.duration;
        }
        if (
          Math.abs((clip.duration || 0) - 6.0) < 0.05 &&
          (clip.trimIn || 0) === 0 &&
          Math.abs((clip.trimOut || 0) - 6.0) < 0.05 &&
          vid.duration > 6.01
        ) {
          clip.duration = vid.duration;
          clip.trimOut = vid.duration;
        }
      }
      trigger();
    });
    vid.addEventListener("error", async () => {
      try {
        const lookupId = clip.sourceMediaId || clip.id;
        const freshUrl = await getLiveMediaUrl(lookupId, clip.title || (clip as any).name);
        const curSrc = vid.src || vid.currentSrc || "";
        if (freshUrl && (!curSrc.endsWith(freshUrl) && curSrc !== freshUrl)) {
          ctx.videoElements.delete(clip.url);
          globalActiveVideoElements.delete(clip.url);
          clip.url = freshUrl;
          ctx.videoElements.set(freshUrl, vid);
          globalActiveVideoElements.set(freshUrl, vid);
          ctx.videoElements.set(elementKey, vid);
          globalActiveVideoElements.set(elementKey, vid);
          if (clip.id) {
            ctx.videoElements.set(clip.id, vid);
            globalActiveVideoElements.set(clip.id, vid);
          }
          vid.src = freshUrl;
          vid.load();
          return;
        }
      } catch (e) {}
      if (ctx.onFrameNeeded) ctx.onFrameNeeded();
    });
    vid.load();

    ctx.videoElements.set(elementKey, vid);
    if (clip.id) {
      ctx.videoElements.set(clip.id, vid);
      globalActiveVideoElements.set(clip.id, vid);
    }
    if (clip.sourceMediaId) {
      ctx.videoElements.set(clip.sourceMediaId, vid);
      globalActiveVideoElements.set(clip.sourceMediaId, vid);
    }
    if (!ctx.videoElements.has(clip.url)) {
      ctx.videoElements.set(clip.url, vid);
    }
    globalActiveVideoElements.set(elementKey, vid);
    globalActiveVideoElements.set(clip.url, vid);
    return vid;
  } else {
    const img = new Image();
    if (!clip.url.startsWith("blob:") && !clip.url.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        clip.width = img.naturalWidth;
        clip.height = img.naturalHeight;
        clip.naturalWidth = img.naturalWidth;
        clip.naturalHeight = img.naturalHeight;
        registerMediaDimensions(clip.url, img.naturalWidth, img.naturalHeight);
        if (clip.id) registerMediaDimensions(clip.id, img.naturalWidth, img.naturalHeight);
      }
      if (ctx.onFrameNeeded) ctx.onFrameNeeded();
    };
    img.onerror = async () => {
      try {
        const lookupId = clip.sourceMediaId || clip.id;
        const freshUrl = await getLiveMediaUrl(lookupId);
        if (freshUrl && freshUrl !== clip.url) {
          ctx.videoElements.delete(elementKey);
          ctx.videoElements.delete(clip.url);
          clip.url = freshUrl;
          ctx.videoElements.set(elementKey, img);
          img.src = freshUrl;
          return;
        }
      } catch (e) {}
      if (clip.thumbnail && clip.thumbnail !== clip.url) {
        img.src = clip.thumbnail;
        return;
      }
      if (img.crossOrigin) {
        img.removeAttribute("crossorigin");
        img.src = clip.url;
      }
    };
    img.src = clip.url;
    ctx.videoElements.set(elementKey, img);
    if (!ctx.videoElements.has(clip.url)) {
      ctx.videoElements.set(clip.url, img);
    }
    return img;
  }
}

export function pauseAllMedia(ctx: MediaSyncContext) {
  if (typeof window === "undefined") return;
  ctx.isPlaying = false;
  const now = Date.now();
  ctx.videoElements.forEach((el) => {
    if (el instanceof HTMLVideoElement) {
      (el as any)._playSessionActive = false;
      (el as any)._wasPlayingBeforePause = true;
      (el as any)._pauseTimestamp = now;
      (el as any)._isPlayPending = false;
      if (!el.paused) {
        try {
          el.pause();
        } catch {}
      }
    }
  });
}

const activeElementsScratch = new Set<HTMLVideoElement | HTMLImageElement>();
const upcomingElementsScratch = new Set<HTMLVideoElement | HTMLImageElement>();

export function syncPlayback(
  ctx: MediaSyncContext,
  activeClips: VideoClip[],
  time: number,
  isPlaying: boolean,
  upcomingClips: VideoClip[] = [],
) {
  if (typeof window === "undefined") return;
  ctx.isPlaying = isPlaying;

  const activeElements = activeElementsScratch;
  activeElements.clear();
  for (let i = 0; i < activeClips.length; i++) {
    const c = activeClips[i];
    if (c.type === "video") {
      const el =
        (c.id ? ctx.videoElements.get(c.id) : null) ||
        (c.sourceMediaId ? ctx.videoElements.get(c.sourceMediaId) : null) ||
        ctx.videoElements.get(c.url) ||
        (c.id ? globalActiveVideoElements.get(c.id) : null) ||
        (c.sourceMediaId ? globalActiveVideoElements.get(c.sourceMediaId) : null) ||
        (c.url ? globalActiveVideoElements.get(c.url) : null);
      if (el) {
        activeElements.add(el);
        if (c.id && !ctx.videoElements.has(c.id)) {
          ctx.videoElements.set(c.id, el);
        }
      }
    }
  }

  const upcomingElements = upcomingElementsScratch;
  upcomingElements.clear();
  for (let i = 0; i < upcomingClips.length; i++) {
    const c = upcomingClips[i];
    if (c.type === "video") {
      const el =
        (c.id ? ctx.videoElements.get(c.id) : null) ||
        (c.sourceMediaId ? ctx.videoElements.get(c.sourceMediaId) : null) ||
        ctx.videoElements.get(c.url) ||
        (c.id ? globalActiveVideoElements.get(c.id) : null) ||
        (c.sourceMediaId ? globalActiveVideoElements.get(c.sourceMediaId) : null) ||
        (c.url ? globalActiveVideoElements.get(c.url) : null);
      if (el) {
        upcomingElements.add(el);
        if (c.id && !ctx.videoElements.has(c.id)) {
          ctx.videoElements.set(c.id, el);
        }
      }
    }
  }

  if (isMotionTrackingActive()) {
    return;
  }

  // 1. Pause any video element that is NOT active and NOT upcoming
  ctx.videoElements.forEach((el) => {
    if (el instanceof HTMLVideoElement && !activeElements.has(el) && !upcomingElements.has(el)) {
      // Safety: Never pause a video element that shares the URL or source of any currently active clip!
      const elSrc = el.src || el.currentSrc || "";
      for (let i = 0; i < activeClips.length; i++) {
        const ac = activeClips[i];
        if (ac.url && (elSrc.endsWith(ac.url) || ac.url.endsWith(elSrc))) {
          activeElements.add(el);
          return;
        }
      }

      if (!el.paused) {
        try {
          el.pause();
        } catch {}
      }
      (el as any)._playSessionActive = false;
      (el as any)._isPlayPending = false;
    }
  });

  // 1.5. Pre-warm & pre-seek upcoming video clips to their starting frame so they are ready at the cut!
  if (isPlaying) {
    upcomingClips.forEach((upClip) => {
      if (upClip.type !== "video") return;
      const mediaEl =
        (upClip.id ? ctx.videoElements.get(upClip.id) : null) ||
        (upClip.sourceMediaId ? ctx.videoElements.get(upClip.sourceMediaId) : null) ||
        ctx.videoElements.get(upClip.url);
      if (!mediaEl || !(mediaEl instanceof HTMLVideoElement)) return;
      const vid = mediaEl as HTMLVideoElement;

      // Never disturb a video element that is currently actively playing for an active clip (shared source media)
      if (activeElements.has(vid)) {
        return;
      }

      // Pre-seek upcoming video element while paused
      const targetTime = upClip.reverse
        ? (upClip.trimOut || (upClip.trimIn || 0) + (upClip.duration || 0))
        : (upClip.trimIn || 0);

      if (!vid.paused) {
        try {
          vid.pause();
        } catch {}
      }
      (vid as any)._playSessionActive = false;
      if (vid.readyState >= 1 && !vid.seeking && Math.abs(vid.currentTime - targetTime) > 0.04) {
        const nowPreSeek = Date.now();
        const samePreTarget = Math.abs(((vid as any)._lastPreSeekTarget ?? -1) - targetTime) < 0.01;
        const preAttempts = samePreTarget ? ((vid as any)._preSeekAttempts || 0) : 0;
        if (
          preAttempts < 2 &&
          nowPreSeek - ((vid as any)._lastPreSeekTime || 0) >= 250
        ) {
          (vid as any)._lastPreSeekTarget = targetTime;
          (vid as any)._preSeekAttempts = preAttempts + 1;
          (vid as any)._lastPreSeekTime = nowPreSeek;
          (vid as any)._seekStartTime = nowPreSeek;
          try {
            vid.currentTime = Math.max(0, targetTime);
          } catch {}
        }
      }
    });
  }

  // 2. Synchronize all active videos simultaneously
  activeClips.forEach((activeClip) => {
    if (activeClip.type !== "video") return;

    const mediaEl =
      (activeClip.id ? ctx.videoElements.get(activeClip.id) : null) ||
      (activeClip.sourceMediaId ? ctx.videoElements.get(activeClip.sourceMediaId) : null) ||
      ctx.videoElements.get(activeClip.url) ||
      (activeClip.id ? globalActiveVideoElements.get(activeClip.id) : null) ||
      (activeClip.sourceMediaId ? globalActiveVideoElements.get(activeClip.sourceMediaId) : null) ||
      (activeClip.url ? globalActiveVideoElements.get(activeClip.url) : null);

    if (mediaEl && activeClip.id && !ctx.videoElements.has(activeClip.id)) {
      ctx.videoElements.set(activeClip.id, mediaEl);
    }
    if (!mediaEl || !(mediaEl instanceof HTMLVideoElement)) return;
    const vid = mediaEl as HTMLVideoElement;

    // Ensure it remains attached to DOM container so Chromium/WebKit don't throttle decoders
    if (typeof document !== "undefined" && !vid.parentNode) {
      const container = getMediaContainer();
      if (container) container.appendChild(vid);
    }

    // Auto-heal URL mismatch or dead blob on active video element
    const curSrc = vid.src || vid.currentSrc || "";
    if (activeClip.url && (!curSrc.endsWith(activeClip.url) && curSrc !== activeClip.url)) {
      vid.src = activeClip.url;
      vid.load();
    }

    if (vid.duration && !isNaN(vid.duration) && isFinite(vid.duration) && vid.duration > 0) {
      if (!(vid as any)._durationCached) {
        (vid as any)._durationCached = true;
        setCachedMediaDuration(activeClip.url, vid.duration);
        if (activeClip.id) setCachedMediaDuration(activeClip.id, vid.duration);
      }
    }

    const clipLocalTime = Math.max(0, time - activeClip.startTime);
    let effectiveSpeed = Math.max(0.1, Math.min(16, activeClip.speed || 1.0));
    if (activeClip.speedCurve) {
      effectiveSpeed = evaluateSpeedCurve(
        activeClip.speedCurve,
        clipLocalTime / Math.max(0.1, activeClip.duration),
      );
    }

    const rawMediaTime = activeClip.reverse
      ? Math.max(
          0,
          (activeClip.trimOut || (activeClip.trimIn || 0) + activeClip.duration) -
            clipLocalTime * effectiveSpeed,
        )
      : (activeClip.trimIn || 0) + clipLocalTime * effectiveSpeed;

    const mediaTime = vid.duration && vid.duration > 0
      ? Math.min(vid.duration, Math.max(0, rawMediaTime))
      : Math.max(0, rawMediaTime);

    const speed = Math.max(0.1, Math.min(16, effectiveSpeed));
    const now = Date.now();
    const lastHardSeek = (vid as any)._lastHardSeek || 0;

    if (isPlaying && !activeClip.reverse) {
      (vid as any)._wasPlayingBeforePause = false;
      (vid as any)._pauseTimestamp = 0;

      // Ensure audio muted on canvas video element so autoplay policy never rejects playback
      if (!vid.muted) vid.muted = true;
      if (!vid.defaultMuted) vid.defaultMuted = true;

      // Startup synchronization: align position ONCE per play session or on clip switch
      const isNewClip = (vid as any)._activeClipId !== activeClip.id;
      if (!(vid as any)._playSessionActive || isNewClip) {
        const startDrift = Math.abs(vid.currentTime - mediaTime);
        const wasAlreadyPlaying = !vid.paused;
        (vid as any)._playSessionActive = true;
        (vid as any)._activeClipId = activeClip.id;

        // If the video was already playing and is within continuous range (< 1.0s drift, e.g. seamless cut/split),
        // DO NOT perform a hard seek! Just let it keep playing without decoder flush!
        const isContinuousSplitHandoff = wasAlreadyPlaying && startDrift < 1.0;
        if (!isContinuousSplitHandoff && vid.readyState >= 1 && startDrift > 0.05) {
          (vid as any)._lastHardSeek = now;
          (vid as any)._seekStartTime = now;
          try {
            vid.currentTime = Math.max(0, mediaTime);
          } catch (e) {}
        }
      }

      if (vid.paused) {
        // Start playback if not already pending (do not block play() on an in-flight pre-seek)
        if (!(vid as any)._isPlayPending) {
          (vid as any)._isPlayPending = true;
          vid.playbackRate = speed;
          const p = vid.play();
          if (p && typeof p.then === "function") {
            p.then(() => {
              (vid as any)._isPlayPending = false;
            }).catch(() => {
              (vid as any)._isPlayPending = false;
            });
          } else {
            (vid as any)._isPlayPending = false;
          }
        }
      } else if (!vid.seeking || now - ((vid as any)._seekStartTime || 0) >= 400) {
        (vid as any)._isPlayPending = false;
        const drift = vid.currentTime - mediaTime;

        // ONLY perform a hard seek during playback if drift is catastrophic (> 2.0s, e.g. timeline jump)
        // Hard seeking flushes hardware decoders and drops playback frames if called repeatedly!
        if (Math.abs(drift) > 2.0 && now - lastHardSeek > 2000) {
          (vid as any)._lastHardSeek = now;
          (vid as any)._seekStartTime = now;
          try {
            vid.currentTime = Math.max(0, mediaTime);
          } catch (e) {}
        } else if (Math.abs(drift) > (IS_MOBILE_WEB_RUNTIME ? 0.16 : 0.08)) {
          // Dynamic smooth micro-adjustment via playbackRate to eliminate drift smoothly without freezes:
          // Use a wider 160ms tolerance on mobile WebKit/Chrome to avoid audio/video resampler jitter.
          const compFactor = Math.max(0.75, Math.min(1.25, 1 - drift * 0.4));
          const compRate = speed * compFactor;
          if (Math.abs(vid.playbackRate - compRate) > 0.025) {
            vid.playbackRate = Math.max(0.2, Math.min(16, compRate));
          }
        } else {
          if (Math.abs(vid.playbackRate - speed) > 0.01) {
            vid.playbackRate = speed;
          }
        }
      }
    } else {
      // Paused, Scrubbing, or Reverse Playback state (HTMLVideoElement cannot natively play backwards)
      if ((vid as any)._playSessionActive || !vid.paused) {
        (vid as any)._playSessionActive = false;
        (vid as any)._isPlayPending = false;
        (vid as any)._pauseTimestamp = now;
        if (!vid.paused) {
          try {
            vid.pause();
          } catch {}
        }
        if (Math.abs(vid.playbackRate - speed) > 0.01) {
          vid.playbackRate = speed;
        }
      }

      (vid as any)._activeClipId = activeClip.id;
      (vid as any)._targetMediaTime = mediaTime;
      const diff = Math.abs(vid.currentTime - mediaTime);
      const isActivelyStepping = Boolean(ctx.isScrubbing || (isPlaying && activeClip.reverse));
      const minDelta = isActivelyStepping ? 0.025 : 0.008;

      if (diff > minDelta) {
        const timeSinceLastSeek = now - lastHardSeek;
        const minSeekIntervalMs = isPlaying && activeClip.reverse
          ? (IS_MOBILE_WEB_RUNTIME ? 50 : 33)
          : ctx.isScrubbing
            ? (IS_MOBILE_WEB_RUNTIME ? 55 : 24)
            : (IS_MOBILE_WEB_RUNTIME ? 32 : 16);

        const performSeek = (target: number) => {
          if (vid.readyState >= 2 && !vid.seeking && Number.isFinite(vid.currentTime)) {
            (vid as any)._lastDecodedTime = vid.currentTime;
          }
          (vid as any)._lastHardSeek = Date.now();
          (vid as any)._seekStartTime = Date.now();
          if ((vid as any)._pendingSeekTimer) {
            clearTimeout((vid as any)._pendingSeekTimer);
            (vid as any)._pendingSeekTimer = null;
          }
          try {
            const clampedTarget = Math.max(0, target);
            const isCutoutActive = Boolean(activeClip.cutout?.enabled);
            if (!isCutoutActive && ctx.isScrubbing && typeof (vid as any).fastSeek === "function") {
              (vid as any).fastSeek(clampedTarget);
            } else {
              vid.currentTime = clampedTarget;
            }
          } catch (e) {
            try {
              vid.currentTime = Math.max(0, target);
            } catch {}
          }
        };

        if (!vid.seeking && timeSinceLastSeek >= minSeekIntervalMs) {
          performSeek(mediaTime);
        } else {
          // Latest-frame-wins trailing seek
          if (!(vid as any)._pendingSeekTimer) {
            const settleDelay = Math.max(24, minSeekIntervalMs - timeSinceLastSeek);
            (vid as any)._pendingSeekTimer = setTimeout(() => {
              (vid as any)._pendingSeekTimer = null;
              if (vid.paused && typeof (vid as any)._targetMediaTime === "number") {
                const finalTarget = (vid as any)._targetMediaTime;
                if (Math.abs(vid.currentTime - finalTarget) > (ctx.isScrubbing ? 0.025 : 0.008)) {
                  performSeek(finalTarget);
                }
              }
            }, settleDelay);
          }
        }
      }
    }
    ctx.lastUsedTimestamp.set(activeClip.url, Date.now());
    if (activeClip.id) {
      ctx.lastUsedTimestamp.set(activeClip.id, Date.now());
    }
    if (activeClip.sourceMediaId) {
      ctx.lastUsedTimestamp.set(activeClip.sourceMediaId, Date.now());
    }
  });
}
