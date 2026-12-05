import { VideoClip } from "../../types/project";
import { getClipBakedFps, getCutoutQualityFps } from "../../services/selfieSegmentationService";
import { getInterpolatedTransform, getInterpolatedMask } from "../keyframeEngine";
import { globalActiveVideoElements } from "./rendererMediaSync";
import {
  applyMaskPath,
  drawClipWithMask,
  drawClipWithCutout,
  drawLoadingPreview,
  applyColorFilter,
  applyEffectOverlay,
  applyMotionTracking,
  resolveTrackedBoxCenter,
  detRand,
  evaluateSpeedCurve,
} from "./rendererEffects";
import { webglShaderPipeline, hasActiveColorGrading } from "./webglShaderPipeline";

export interface ClipRenderContext {
  videoElements: Map<string, any>;
  thumbnailElements: Map<string, HTMLImageElement>;
  previewCropClipId: string | null;
  offscreenCanvas: HTMLCanvasElement | null;
  offscreenCtx: CanvasRenderingContext2D | null;
  canvas: HTMLCanvasElement | null;
  onFrameNeeded?: () => void;
  preloadClip: (clip: VideoClip) => Promise<HTMLVideoElement | HTMLImageElement | null>;
  ensureOffscreen: (cw: number, ch: number) => HTMLCanvasElement | null;
  isScrubbing?: boolean;
  isPlaying?: boolean;
  isExporting?: boolean;
}

export interface TransitionRenderState {
  role: "outgoing" | "incoming";
  type: string;
  progress: number;
}

export function resolveCompositeOperation(blendMode?: string): GlobalCompositeOperation {
  if (!blendMode) return "source-over";
  const clean = String(blendMode).toLowerCase().replace(/[\-_]/g, "");
  switch (clean) {
    case "normal":
      return "source-over";
    case "screen":
      return "screen";
    case "multiply":
      return "multiply";
    case "overlay":
      return "overlay";
    case "darken":
      return "darken";
    case "lighten":
      return "lighten";
    case "add":
    case "plus":
    case "lighter":
      return "lighter";
    case "colordodge":
      return "color-dodge";
    case "colorburn":
      return "color-burn";
    case "softlight":
      return "soft-light";
    case "hardlight":
      return "hard-light";
    case "difference":
      return "difference";
    case "exclusion":
      return "exclusion";
    case "hue":
      return "hue";
    case "saturation":
      return "saturation";
    case "color":
      return "color";
    case "luminosity":
      return "luminosity";
    default:
      return "source-over";
  }
}

export function computeAutoReframeCrop(
  autoReframe: { targetRatio: string; trackingSpeed?: 'slow' | 'default' | 'fast'; enabled?: boolean } | undefined,
  mw: number,
  mh: number,
  motionTrack?: any
): { x: number; y: number; width: number; height: number } | null {
  if (!autoReframe || !autoReframe.enabled || !autoReframe.targetRatio || mw <= 0 || mh <= 0) {
    return null;
  }
  let targetAspect = 9 / 16;
  const r = autoReframe.targetRatio;
  if (r === "9:16") targetAspect = 9 / 16;
  else if (r === "1:1") targetAspect = 1.0;
  else if (r === "4:5") targetAspect = 4 / 5;
  else if (r === "16:9") targetAspect = 16 / 9;
  else if (r === "2.35:1") targetAspect = 2.35;
  else {
    const parts = r.split(":");
    if (parts.length === 2) {
      const num = parseFloat(parts[0]);
      const den = parseFloat(parts[1]);
      if (num > 0 && den > 0) targetAspect = num / den;
    }
  }

  const sourceAspect = mw / mh;
  if (Math.abs(sourceAspect - targetAspect) < 0.01) {
    return { x: 0, y: 0, width: 100, height: 100 };
  }

  if (sourceAspect > targetAspect) {
    // Source is wider than target: crop horizontally
    const targetNormW = Math.max(10, Math.min(100, (targetAspect / sourceAspect) * 100));
    let centerX = 50;
    if (motionTrack && motionTrack.enabled && motionTrack.targetRect) {
      const tr = motionTrack.targetRect;
      centerX = tr.x + tr.width / 2;
    }
    const halfW = targetNormW / 2;
    const cropX = Math.max(0, Math.min(100 - targetNormW, centerX - halfW));
    return { x: cropX, y: 0, width: targetNormW, height: 100 };
  } else {
    // Source is taller than target: crop vertically
    const targetNormH = Math.max(10, Math.min(100, (sourceAspect / targetAspect) * 100));
    let centerY = 50;
    if (motionTrack && motionTrack.enabled && motionTrack.targetRect) {
      const tr = motionTrack.targetRect;
      centerY = tr.y + tr.height / 2;
    }
    const halfH = targetNormH / 2;
    const cropY = Math.max(0, Math.min(100 - targetNormH, centerY - halfH));
    return { x: 0, y: cropY, width: 100, height: targetNormH };
  }
}

const BLEND_MAP: Record<string, GlobalCompositeOperation> = {
  normal: "source-over",
  screen: "screen",
  multiply: "multiply",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
  "color-dodge": "color-dodge",
  colordodge: "color-dodge",
  color_dodge: "color-dodge",
  "color-burn": "color-burn",
  colorburn: "color-burn",
  color_burn: "color-burn",
  "soft-light": "soft-light",
  softlight: "soft-light",
  soft_light: "soft-light",
  "hard-light": "hard-light",
  hardlight: "hard-light",
  hard_light: "hard-light",
  difference: "difference",
  exclusion: "exclusion",
};

export function drawClip(
  ctx: CanvasRenderingContext2D,
  clip: VideoClip,
  time: number,
  w: number,
  h: number,
  renderCtx: ClipRenderContext,
  transitionState?: TransitionRenderState | null,
) {
  ctx.save();
  let clipLocalTime = Math.min(clip.duration, Math.max(0, time - clip.startTime));
  if (transitionState?.role === "incoming" && time < clip.startTime) {
    const transDur = clip.transition?.duration || 0.5;
    clipLocalTime = Math.max(0, Math.min(clip.duration, (transitionState.progress ?? 0) * transDur));
  }
  const timeLeft = Math.max(0, clip.duration - clipLocalTime);
  const trans = clip.transition;
  let alpha = 1.0;
  let scaleModifier = 1.0;
  let xOffset = 0;
  let yOffset = 0;
  let motionRot = 0;

  // Resolve transition type and progress
  let activeTransType: string | null = null;
  let activeProgress = 0;
  let activeRole: "outgoing" | "incoming" = "outgoing";

  if (transitionState) {
    activeTransType = transitionState.type;
    activeProgress = Math.max(0, Math.min(1, transitionState.progress));
    activeRole = transitionState.role;
  } else if (trans && trans.duration > 0 && trans.type && trans.type !== "none" && timeLeft <= trans.duration) {
    activeTransType = trans.type;
    activeProgress = Math.max(0, Math.min(1, 1 - timeLeft / trans.duration));
    activeRole = "outgoing";
  }

  if (activeTransType && activeTransType !== "none" && activeTransType !== "cut") {
    const progress = activeProgress;
    if (activeRole === "outgoing") {
      if (activeTransType === "dissolve") {
        alpha = 1 - progress;
      } else if (activeTransType === "zoom_in") {
        scaleModifier = 1 + progress * 0.5;
        alpha = 1 - progress;
      } else if (activeTransType === "zoom_out") {
        scaleModifier = 1 - progress * 0.45;
        alpha = 1 - progress;
      } else if (activeTransType === "slide_left") {
        xOffset = -progress * w;
      } else if (activeTransType === "slide_right") {
        xOffset = progress * w;
      } else if (activeTransType === "push_up") {
        yOffset = -progress * h;
      } else if (activeTransType === "push_down") {
        yOffset = progress * h;
      } else if (activeTransType === "flash_white") {
        if (progress > 0.5) alpha = 0;
      } else if (activeTransType === "fade_black") {
        alpha = Math.max(0, 1 - progress * 2);
      } else if (activeTransType === "spin_cw") {
        motionRot += progress * 180;
        scaleModifier = 1 - progress * 0.4;
        alpha = 1 - progress;
      } else if (activeTransType === "spin_ccw") {
        motionRot -= progress * 180;
        scaleModifier = 1 - progress * 0.4;
        alpha = 1 - progress;
      } else if (activeTransType === "light_leak") {
        alpha = 1 - progress;
        scaleModifier = 1 + progress * 0.15;
      } else if (activeTransType === "glitch_transition") {
        const gtSeed = Math.floor(progress * 30);
        if (detRand(gtSeed * 41 + 1) > 0.3) xOffset = (detRand(gtSeed * 41 + 2) - 0.5) * 60;
        alpha = 1 - progress;
      }
    } else {
      // Incoming clip transitioning IN
      if (activeTransType === "dissolve") {
        alpha = progress;
      } else if (activeTransType === "zoom_in") {
        scaleModifier = 0.8 + progress * 0.2;
        alpha = progress;
      } else if (activeTransType === "zoom_out") {
        scaleModifier = 1.3 - progress * 0.3;
        alpha = progress;
      } else if (activeTransType === "slide_left") {
        xOffset = (1 - progress) * w;
      } else if (activeTransType === "slide_right") {
        xOffset = -(1 - progress) * w;
      } else if (activeTransType === "push_up") {
        yOffset = (1 - progress) * h;
      } else if (activeTransType === "push_down") {
        yOffset = -(1 - progress) * h;
      } else if (activeTransType === "flash_white") {
        if (progress < 0.5) alpha = 0;
      } else if (activeTransType === "fade_black") {
        alpha = Math.max(0, (progress - 0.5) * 2);
      } else if (activeTransType === "spin_cw") {
        motionRot += -(1 - progress) * 180;
        scaleModifier = 0.6 + progress * 0.4;
        alpha = progress;
      } else if (activeTransType === "spin_ccw") {
        motionRot -= -(1 - progress) * 180;
        scaleModifier = 0.6 + progress * 0.4;
        alpha = progress;
      } else if (activeTransType === "light_leak") {
        alpha = progress;
      } else if (activeTransType === "glitch_transition") {
        const gtInSeed = Math.floor(progress * 30);
        if (detRand(gtInSeed * 53 + 1) > 0.4) xOffset = (detRand(gtInSeed * 53 + 2) - 0.5) * 35;
        alpha = progress;
      }
    }
  }

  // ─── CLIP ANIMATION (IN / OUT / COMBO) ───
  const anim = (clip as any).animation || (clip as any).transform?.animation;
  if (anim) {
    const inPreset = anim.inPreset || (anim.type === 'in' ? anim.preset : (typeof anim.preset === 'string' && anim.preset.endsWith('_in') ? anim.preset : null));
    const inDur = Math.max(0.05, anim.inDuration || anim.duration || 0.5);

    const outPreset = anim.outPreset || (anim.type === 'out' ? anim.preset : (typeof anim.preset === 'string' && anim.preset.endsWith('_out') ? anim.preset : null));
    const outDur = Math.max(0.05, anim.outDuration || anim.duration || 0.5);

    const comboPreset = anim.comboPreset || (anim.type === 'combo' ? anim.preset : null);

    // 1. IN Animation
    if (inPreset && inPreset !== 'none' && clipLocalTime < inDur) {
      const p = Math.max(0, Math.min(1, clipLocalTime / inDur));
      const easeOutQuad = 1 - (1 - p) * (1 - p);
      const easeOutBack = 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2);

      if (inPreset === 'fade_in') {
        alpha *= p;
      } else if (inPreset === 'zoom_in') {
        scaleModifier *= (0.2 + 0.8 * easeOutQuad);
        alpha *= p;
      } else if (inPreset === 'zoom_in_2') {
        scaleModifier *= Math.max(0.01, easeOutBack);
        alpha *= p;
      } else if (inPreset === 'slide_right') {
        xOffset -= (1 - easeOutQuad) * w;
      } else if (inPreset === 'slide_left') {
        xOffset += (1 - easeOutQuad) * w;
      } else if (inPreset === 'slide_up') {
        yOffset += (1 - easeOutQuad) * h;
      } else if (inPreset === 'slide_down') {
        yOffset -= (1 - easeOutQuad) * h;
      } else if (inPreset === 'spin_in') {
        motionRot += (1 - easeOutQuad) * 360;
        scaleModifier *= (0.3 + 0.7 * easeOutQuad);
        alpha *= p;
      } else if (inPreset === 'bounce_in') {
        scaleModifier *= Math.max(0.01, easeOutBack);
      } else if (inPreset === 'wipe_right') {
        xOffset -= (1 - p) * (w * 0.5);
        alpha *= p;
      } else if (inPreset === 'shake_in') {
        if (p < 0.8) xOffset += (detRand(Math.floor(clipLocalTime * 30) * 67 + 1) - 0.5) * (1 - p) * 30;
        alpha *= p;
      } else if (inPreset === 'blur_in') {
        alpha *= p;
        scaleModifier *= (0.9 + 0.1 * p);
      }
    }

    // 2. OUT Animation
    if (outPreset && outPreset !== 'none' && timeLeft < outDur) {
      const p = Math.max(0, Math.min(1, timeLeft / outDur));
      const easeInQuad = p * p;

      if (outPreset === 'fade_out') {
        alpha *= p;
      } else if (outPreset === 'zoom_out') {
        scaleModifier *= (0.3 + 0.7 * easeInQuad);
        alpha *= p;
      } else if (outPreset === 'slide_left') {
        xOffset -= (1 - easeInQuad) * w;
      } else if (outPreset === 'slide_right') {
        xOffset += (1 - easeInQuad) * w;
      } else if (outPreset === 'slide_down') {
        yOffset += (1 - easeInQuad) * h;
      } else if (outPreset === 'slide_up') {
        yOffset -= (1 - easeInQuad) * h;
      } else if (outPreset === 'spin_out') {
        motionRot -= (1 - easeInQuad) * 360;
        scaleModifier *= (0.3 + 0.7 * easeInQuad);
        alpha *= p;
      } else if (outPreset === 'shrink_out') {
        scaleModifier *= easeInQuad;
      } else if (outPreset === 'wipe_left') {
        xOffset += (1 - p) * (w * 0.5);
        alpha *= p;
      } else if (outPreset === 'shake_out') {
        if (p > 0.2) xOffset += (detRand(Math.floor(clipLocalTime * 30) * 79 + 1) - 0.5) * (1 - p) * 30;
        alpha *= p;
      } else if (outPreset === 'dissolve') {
        alpha *= p;
      }
    }

    // 3. COMBO Animation (continuous motion loop)
    if (comboPreset && comboPreset !== 'none') {
      if (comboPreset === 'pulse' || comboPreset === 'zoom_pulse') {
        scaleModifier *= (1.0 + 0.06 * Math.sin(clipLocalTime * 5));
      } else if (comboPreset === 'wobble') {
        motionRot += Math.sin(clipLocalTime * 7) * 4;
      } else if (comboPreset === 'heartbeat') {
        const beat = (clipLocalTime * 2) % 1;
        const bScale = beat < 0.2 ? Math.sin(beat * Math.PI * 5) * 0.08 : 0;
        scaleModifier *= (1.0 + bScale);
      } else if (comboPreset === 'pendulum' || comboPreset === 'swing') {
        motionRot += Math.sin(clipLocalTime * 4) * 6;
      } else if (comboPreset === 'float') {
        yOffset += Math.sin(clipLocalTime * 3) * 12;
      } else if (comboPreset === 'wave') {
        xOffset += Math.sin(clipLocalTime * 4) * 10;
        yOffset += Math.cos(clipLocalTime * 4) * 8;
      } else if (comboPreset === 'jitter') {
        const jitSeed = Math.floor(clipLocalTime * 30);
        xOffset += (detRand(jitSeed * 97 + 1) - 0.5) * 4;
        yOffset += (detRand(jitSeed * 97 + 2) - 0.5) * 4;
      }
    }
  }

  const t = getInterpolatedTransform(clip, time, "video");

  if (clip.motionTrack && clip.motionTrack.enabled && clip.motionTrack.actionType !== 'mosaic_censor') {
    const motion = applyMotionTracking(time, clip.startTime, clip.duration, clip.motionTrack);
    xOffset += (motion.dx / 100) * w;
    yOffset += (motion.dy / 100) * h;
    scaleModifier *= motion.dScale;
    motionRot += motion.dRot || 0;
  }

  const clipOpacity =
    t?.opacity !== undefined
      ? t.opacity
      : clip.opacity !== undefined
        ? clip.opacity
        : (clip.transform?.opacity !== undefined ? clip.transform.opacity : 1.0);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha * clipOpacity));

  const rawBlend =
    (clip as any).blendMode ||
    clip.transform?.blendMode ||
    (t as any)?.blendMode ||
    "normal";
  ctx.globalCompositeOperation = resolveCompositeOperation(rawBlend);

  ctx.translate(w / 2 + t.x + xOffset, h / 2 + t.y + yOffset);
  ctx.rotate((((t.rotation || 0) + motionRot) * Math.PI) / 180);

  const stretchX = t.scaleX !== undefined ? t.scaleX : 1.0;
  const stretchY = t.scaleY !== undefined ? t.scaleY : 1.0;
  const scaleX = (t.flipX ? -1 : 1) * (t.scale || 1) * stretchX * scaleModifier;
  const scaleY = (t.flipY ? -1 : 1) * (t.scale || 1) * stretchY * scaleModifier;

  const rotX = t.rotateX || 0;
  const rotY = t.rotateY || 0;
  const skewX = t.skewX || 0;
  const skewY = t.skewY || 0;

  if (rotX !== 0 || rotY !== 0 || skewX !== 0 || skewY !== 0) {
    const radRotX = (rotX * Math.PI) / 180;
    const radRotY = (rotY * Math.PI) / 180;
    const radSkewX = (skewX * Math.PI) / 180;
    const radSkewY = (skewY * Math.PI) / 180;
    const cosX = Math.max(0.05, Math.cos(radRotX));
    const cosY = Math.max(0.05, Math.cos(radRotY));
    ctx.scale(cosY, cosX);
    if (skewX !== 0 || skewY !== 0) {
      ctx.transform(1, Math.tan(radSkewY), Math.tan(radSkewX), 1, 0, 0);
    }
  }

  ctx.scale(scaleX, scaleY);

  applyColorFilter(
    ctx,
    clip.filter,
    clip.customLut,
    clip.hslAdjustments,
    clip.filterIntensity !== undefined ? clip.filterIntensity : 1.0,
  );

  let mediaEl: any = null;
  if (renderCtx.isExporting) {
    // In export mode, each timeline clip has its own isolated, pre-cued media element keyed by clip.id.
    // Never fall back to globalActiveVideoElements or cross-clip URL aliases to prevent multi-clip cut stalls.
    mediaEl =
      (clip.id ? renderCtx.videoElements.get(clip.id) : null) ||
      (clip.id ? null : (clip.sourceMediaId ? renderCtx.videoElements.get(clip.sourceMediaId) : null)) ||
      (clip.id ? null : (clip.url ? renderCtx.videoElements.get(clip.url) : null));
  } else {
    mediaEl =
      (clip.id ? renderCtx.videoElements.get(clip.id) : null) ||
      (clip.sourceMediaId ? renderCtx.videoElements.get(clip.sourceMediaId) : null) ||
      (clip.url ? renderCtx.videoElements.get(clip.url) : null) ||
      (clip.id ? globalActiveVideoElements.get(clip.id) : null) ||
      (clip.sourceMediaId ? globalActiveVideoElements.get(clip.sourceMediaId) : null) ||
      (clip.url ? globalActiveVideoElements.get(clip.url) : null);
  }

  // If not found directly, perform suffix/prefix matching on cached elements to handle blob or relative URL variances
  if (!mediaEl && clip.url && !renderCtx.isExporting) {
    for (const [key, el] of renderCtx.videoElements.entries()) {
      if (el && (key.endsWith(clip.url) || clip.url.endsWith(key))) {
        mediaEl = el;
        break;
      }
    }
    if (!mediaEl) {
      for (const [key, el] of globalActiveVideoElements.entries()) {
        if (el && (key.endsWith(clip.url) || clip.url.endsWith(key))) {
          mediaEl = el;
          break;
        }
      }
    }
  }

  // Synchronously populate renderCtx so subsequent frames hit O(1) cache
  if (mediaEl) {
    if (clip.id && !renderCtx.videoElements.has(clip.id)) {
      renderCtx.videoElements.set(clip.id, mediaEl);
    }
    if (!renderCtx.isExporting) {
      if (clip.sourceMediaId && !renderCtx.videoElements.has(clip.sourceMediaId)) {
        renderCtx.videoElements.set(clip.sourceMediaId, mediaEl);
      }
      if (clip.url && !renderCtx.videoElements.has(clip.url)) {
        renderCtx.videoElements.set(clip.url, mediaEl);
      }
    }
  } else {
    renderCtx.preloadClip(clip);
  }
  const isImage = mediaEl instanceof HTMLImageElement || (mediaEl && (mediaEl as any).tagName === "IMG");
  const isVideo = mediaEl instanceof HTMLVideoElement || (mediaEl && (mediaEl as any).tagName === "VIDEO");
  const isCanvas = typeof HTMLCanvasElement !== "undefined" && mediaEl instanceof HTMLCanvasElement;
  const isVideoFrame = typeof VideoFrame !== "undefined" && mediaEl instanceof VideoFrame;

  const isVideoReady =
    isVideo &&
    ((mediaEl as HTMLVideoElement).videoWidth > 0 || (mediaEl as HTMLVideoElement).readyState >= 1);
  const isImageReady =
    isImage &&
    (mediaEl as HTMLImageElement).complete &&
    (mediaEl as HTMLImageElement).naturalWidth > 0;
  const isCanvasReady =
    isCanvas &&
    (mediaEl as HTMLCanvasElement).width > 0 &&
    (mediaEl as HTMLCanvasElement).height > 0;
  const isVideoFrameReady =
    isVideoFrame &&
    (((mediaEl as any).displayWidth || (mediaEl as any).codedWidth) > 0);

  // Always use the genuine full-resolution video element (1080p/4K) whenever ready.
  // NEVER downgrade or replace the video element with a low-res thumbnail during player preview or export!
  let activeMedia: any = (isVideoReady || isImageReady || isCanvasReady || isVideoFrameReady) ? mediaEl : null;

  if (!activeMedia && isVideo && mediaEl && !(mediaEl as any).error) {
    // Prefer true video element over a low-res thumbnail to keep player preview and export crisp
    activeMedia = mediaEl;
  }

  if (!activeMedia && clip.thumbnail && !renderCtx.isExporting) {
    let thumbEl = renderCtx.thumbnailElements.get(clip.id);
    if (!thumbEl) {
      thumbEl = new Image();
      thumbEl.onload = () => {
        if (renderCtx.onFrameNeeded) renderCtx.onFrameNeeded();
      };
      thumbEl.src = clip.thumbnail;
      renderCtx.thumbnailElements.set(clip.id, thumbEl);
    }
    if (thumbEl.complete && thumbEl.naturalWidth > 0) {
      activeMedia = thumbEl;
    }
  } else if (!activeMedia && isVideo && mediaEl && (mediaEl as HTMLVideoElement).videoWidth > 0) {
    activeMedia = mediaEl;
  }

  let clipEffectApplied = false;

  if (activeMedia) {
    const mw = (activeMedia as any).videoWidth || (activeMedia as any).naturalWidth || (activeMedia as any).displayWidth || (activeMedia as any).codedWidth || (activeMedia as any).width || clip.width || clip.naturalWidth || 1920;
    const mh = (activeMedia as any).videoHeight || (activeMedia as any).naturalHeight || (activeMedia as any).displayHeight || (activeMedia as any).codedHeight || (activeMedia as any).height || clip.height || clip.naturalHeight || 1080;

    const isPreviewCropping = renderCtx.previewCropClipId === clip.id;
    const crop = isPreviewCropping
      ? null
      : (clip.crop || clip.transform?.crop || computeAutoReframeCrop(clip.autoReframe, mw, mh, clip.motionTrack));

    // Compute base display dimensions of the full video on canvas
    const baseAspect = mw / mh;
    let baseDW = w;
    let baseDH = w / baseAspect;
    const fitMode = clip.fit || "contain";

    if (fitMode === "cover") {
      if (baseDH < h) {
        baseDH = h;
        baseDW = h * baseAspect;
      }
    } else {
      // Default "contain" mode: keep the full video visible and reveal canvas background
      if (baseDH > h) {
        baseDH = h;
        baseDW = h * baseAspect;
      }
    }

    let sx = 0;
    let sy = 0;
    let sw = mw;
    let sh = mh;
    let dw = baseDW;
    let dh = baseDH;

    if (
      !isPreviewCropping &&
      crop &&
      crop.width > 0 &&
      crop.height > 0 &&
      (crop.width < 100 || crop.height < 100 || crop.x > 0 || crop.y > 0)
    ) {
      sx = Math.max(0, (crop.x / 100) * mw);
      sy = Math.max(0, (crop.y / 100) * mh);
      sw = Math.min(mw - sx, (crop.width / 100) * mw);
      sh = Math.min(mh - sy, (crop.height / 100) * mh);
      dw = baseDW * (crop.width / 100);
      dh = baseDH * (crop.height / 100);
    }

    const mask = getInterpolatedMask(clip, time) || clip.mask || clip.transform?.mask;
    let effectiveSpeed = Math.max(0.1, Math.min(16, clip.speed || 1.0));
    if (clip.speedCurve) {
      effectiveSpeed = evaluateSpeedCurve(
        clip.speedCurve,
        clipLocalTime / Math.max(0.1, clip.duration),
      );
    }
    const elapsedClipTime = clip.reverse
      ? Math.max(0, (clip.duration || 0) - clipLocalTime * effectiveSpeed)
      : clipLocalTime * effectiveSpeed;

    const rawCutout = clip.cutout || clip.transform?.cutout;
    const isScrubbing = renderCtx.isScrubbing || false;
    const clipFps = clip.sourceFrameRate || clip.frameRate || 30;
    const bakedFps =
      rawCutout?.bakedFps ||
      getClipBakedFps(clip.id) ||
      (clip.sourceMediaId ? getClipBakedFps(clip.sourceMediaId) : null) ||
      getCutoutQualityFps(rawCutout?.quality, clipFps);
    const sourceMediaTime = clip.reverse
      ? Math.max(
          0,
          (clip.trimOut || (clip.trimIn || 0) + (clip.duration || 0) * effectiveSpeed) -
            clipLocalTime * effectiveSpeed,
        )
      : (clip.trimIn || 0) + elapsedClipTime;

    const cutout = rawCutout
      ? {
          ...rawCutout,
          clipId: clip.id,
          sourceMediaId: clip.sourceMediaId,
          clipTime: clipLocalTime,
          sourceTime: sourceMediaTime,
          isScrubbing,
          fps: bakedFps,
          isImage: clip.type === "photo",
          isPlaying: renderCtx.isPlaying || false,
          clipReverse: Boolean(clip.reverse),
        }
      : rawCutout;

    const hasClipGrading = hasActiveColorGrading(clip);
    const hasColorGrade = Boolean(
      (clip.filter && clip.filter !== "none" && clip.filter !== "normal") ||
      clip.customLut?.cssFilter ||
      clip.hslAdjustments ||
      hasClipGrading,
    );
    const filterSignature = hasColorGrade
      ? [
          clip.filter || "",
          clip.filterIntensity ?? 1,
          clip.customLut?.name || (clip.customLut?.cssFilter ? "lut" : ""),
          clip.hslAdjustments ? JSON.stringify(clip.hslAdjustments) : "",
          hasClipGrading
            ? [
                clip.brightness ?? 0,
                clip.contrast ?? 0,
                clip.saturation ?? 0,
                clip.exposure ?? 0,
                clip.temperature ?? 0,
                clip.tint ?? 0,
                clip.highlights ?? 0,
                clip.shadows ?? 0,
                clip.whites ?? 0,
                clip.blacks ?? 0,
                clip.vibrance ?? 0,
                clip.fade ?? 0,
                clip.sharpness ?? 0,
                clip.vignette ?? 0,
                clip.colorWheels ? JSON.stringify(clip.colorWheels) : "",
                clip.toneCurves ? JSON.stringify(clip.toneCurves) : "",
              ].join(",")
            : "",
        ].join("|")
      : "";
    if (cutout) {
      (cutout as any).filterSignature = filterSignature;
    }
    const canGpuChroma = Boolean(
      cutout?.enabled &&
      cutout.mode === "chroma",
    );

    let drawMedia: any = activeMedia;
    let drawSx = sx;
    let drawSy = sy;
    let drawSw = sw;
    let drawSh = sh;
    let chromaHandledByGpu = false;

    if (hasColorGrade || canGpuChroma) {
      const previewLongSide = renderCtx.canvas
        ? Math.max(renderCtx.canvas.width || 0, renderCtx.canvas.height || 0)
        : 0;
      const previewCap =
        previewLongSide > 0
          ? Math.max(360, Math.min(renderCtx.isScrubbing ? 640 : 1080, previewLongSide))
          : (renderCtx.isScrubbing ? 640 : 1080);
      const targetMaxDim = renderCtx.isExporting ? 1920 : previewCap;
      const cropScale = Math.min(1.0, targetMaxDim / Math.max(1, sw, sh));
      const gpuW = Math.max(2, Math.round(sw * cropScale));
      const gpuH = Math.max(2, Math.round(sh * cropScale));
      const gpuCanvas = webglShaderPipeline.processFrame(activeMedia as TexImageSource, {
        mw,
        mh,
        sx,
        sy,
        sw,
        sh,
        outW: gpuW,
        outH: gpuH,
        filterId: clip.filter,
        customLut: clip.customLut,
        hslAdjustments: clip.hslAdjustments,
        filterIntensity: clip.filterIntensity !== undefined ? clip.filterIntensity : 1.0,
        grading: hasClipGrading ? clip : null,
        chroma: canGpuChroma
          ? {
              keyColor: cutout.keyColor,
              intensity: cutout.intensity,
              shadow: cutout.shadow,
              strokeColor: cutout.strokeColor,
              strokeWidth: cutout.strokeWidth,
            }
          : null,
      });

      if (gpuCanvas) {
        ctx.filter = "none";
        drawMedia = gpuCanvas;
        drawSx = 0;
        drawSy = 0;
        drawSw = gpuCanvas.width;
        drawSh = gpuCanvas.height;
        if (cutout && (sx !== 0 || sy !== 0 || sw !== mw || sh !== mh)) {
          (cutout as any).sourceCrop = { sx, sy, sw, sh, mw, mh };
        }
        if (canGpuChroma) chromaHandledByGpu = true;
      }
    }

    const rawClipEff = (clip as any).effect;
    const clipEffType = typeof rawClipEff === "string" ? rawClipEff : (rawClipEff?.type || rawClipEff?.id);
    const hasClipEffect = Boolean(clipEffType && clipEffType !== "none" && clipEffType !== "None");

    const drawVisualTarget = (targetCtx: CanvasRenderingContext2D) => {
      if (mask && mask.shape && mask.shape !== "none") {
        drawClipWithMask(
          targetCtx,
          drawMedia,
          drawSx,
          drawSy,
          drawSw,
          drawSh,
          dw,
          dh,
          mask,
          chromaHandledByGpu ? undefined : cutout,
          clip,
          renderCtx,
        );
      } else {
        targetCtx.imageSmoothingEnabled = true;
        targetCtx.imageSmoothingQuality = "high";

        if (chromaHandledByGpu) {
          if (cutout.bgColor && cutout.bgColor !== "none" && cutout.bgColor !== "transparent") {
            targetCtx.save();
            if ("filter" in targetCtx) targetCtx.filter = "none";
            targetCtx.fillStyle = cutout.bgColor;
            targetCtx.fillRect(-dw / 2, -dh / 2, dw, dh);
            targetCtx.restore();
          }
          targetCtx.drawImage(drawMedia, drawSx, drawSy, drawSw, drawSh, -dw / 2, -dh / 2, dw, dh);
        } else if (cutout && cutout.enabled) {
          drawClipWithCutout(
            targetCtx,
            drawMedia,
            drawSx,
            drawSy,
            drawSw,
            drawSh,
            -dw / 2,
            -dh / 2,
            dw,
            dh,
            { ...cutout, isExporting: Boolean(renderCtx.isExporting) },
            renderCtx.offscreenCanvas,
            renderCtx.offscreenCtx,
          );
        } else {
          targetCtx.drawImage(drawMedia, drawSx, drawSy, drawSw, drawSh, -dw / 2, -dh / 2, dw, dh);
        }
      }
    };

    if (cutout?.enabled && hasClipEffect && renderCtx.canvas && typeof document !== "undefined") {
      const cw = renderCtx.canvas.width;
      const ch = renderCtx.canvas.height;
      if (cw > 0 && ch > 0) {
        const fxCanvas = (drawClip as any)._fxCanvas || ((drawClip as any)._fxCanvas = document.createElement("canvas"));
        const fxSnap = (drawClip as any)._fxSnap || ((drawClip as any)._fxSnap = document.createElement("canvas"));
        if (fxCanvas.width !== cw || fxCanvas.height !== ch) {
          fxCanvas.width = cw;
          fxCanvas.height = ch;
        }
        if (fxSnap.width !== cw || fxSnap.height !== ch) {
          fxSnap.width = cw;
          fxSnap.height = ch;
        }
        const fxCtx = fxCanvas.getContext("2d");
        const fxSnapCtx = fxSnap.getContext("2d");
        if (fxCtx && fxSnapCtx) {
          fxCtx.save();
          fxCtx.setTransform(1, 0, 0, 1, 0, 0);
          fxCtx.clearRect(0, 0, cw, ch);
          fxCtx.setTransform(ctx.getTransform());
          if ("filter" in fxCtx && "filter" in ctx) fxCtx.filter = ctx.filter;
          fxCtx.globalAlpha = 1.0;
          fxCtx.globalCompositeOperation = "source-over";
          drawVisualTarget(fxCtx);
          fxCtx.restore();

          fxSnapCtx.setTransform(1, 0, 0, 1, 0, 0);
          fxSnapCtx.clearRect(0, 0, cw, ch);
          fxSnapCtx.drawImage(fxCanvas, 0, 0);

          fxCtx.save();
          fxCtx.setTransform(cw / Math.max(1, w), 0, 0, ch / Math.max(1, h), 0, 0);
          applyEffectOverlay(
            fxCtx,
            {
              id: "clip-eff-" + clip.id,
              type: clipEffType,
              name: typeof rawClipEff === "object" && rawClipEff?.name ? rawClipEff.name : clipEffType,
              startTime: clip.startTime,
              duration: clip.duration,
              intensity: (clip as any).effectIntensity !== undefined ? (clip as any).effectIntensity : 0.8,
            },
            time,
            w,
            h,
            fxCanvas,
            () => fxSnap,
          );
          fxCtx.restore();

          const normEff = String(clipEffType).toLowerCase();
          const isSpatialFx =
            normEff === "glitch" ||
            normEff === "glitch_shake" ||
            normEff === "glitchshake" ||
            normEff === "shake" ||
            normEff === "zoom_pulse" ||
            normEff === "mirror" ||
            normEff === "blur" ||
            normEff === "blur_cinematic" ||
            normEff === "gaussian_blur" ||
            normEff === "motion_blur" ||
            normEff === "radial_blur" ||
            normEff === "mosaic_blur" ||
            normEff === "fisheye" ||
            normEff === "water_ripple" ||
            normEff === "kaleidoscope" ||
            normEff === "tilt_shift";
          if (!isSpatialFx) {
            fxCtx.save();
            fxCtx.setTransform(1, 0, 0, 1, 0, 0);
            fxCtx.globalCompositeOperation = "destination-in";
            fxCtx.drawImage(fxSnap, 0, 0);
            fxCtx.restore();
          }

          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          if ("filter" in ctx) ctx.filter = "none";
          ctx.drawImage(fxCanvas, 0, 0);
          ctx.restore();
          clipEffectApplied = true;
        }
      }
    }

    if (!clipEffectApplied) {
      drawVisualTarget(ctx);
    }

    if (!(mask && mask.shape && mask.shape !== "none")) {
      if (
        !cutout?.enabled &&
        (clip.smoothSlowMo === "blend" || clip.smoothSlowMo === "optical_flow") &&
        (clip.speed || 1.0) < 1.0
      ) {
        ctx.save();
        if (clip.smoothSlowMo === "optical_flow") {
          // Multi-frame bidirectional motion vector blend emulation
          const flowShiftX = Math.sin(time * 24) * 1.5;
          const flowShiftY = Math.cos(time * 24) * 0.75;
          ctx.globalAlpha = 0.38;
          ctx.drawImage(drawMedia, drawSx, drawSy, drawSw, drawSh, -dw / 2 + flowShiftX, -dh / 2 + flowShiftY, dw, dh);
          ctx.globalAlpha = 0.18;
          ctx.drawImage(drawMedia, drawSx, drawSy, drawSw, drawSh, -dw / 2 - flowShiftX * 0.5, -dh / 2 - flowShiftY * 0.5, dw, dh);
        } else {
          ctx.globalAlpha = 0.25;
          ctx.drawImage(drawMedia, drawSx, drawSy, drawSw, drawSh, -dw / 2 + 1, -dh / 2, dw, dh);
        }
        ctx.restore();
      }

      // Censor Blur & Pixelate Mosaic tracking overlay
      if (clip.motionTrack && clip.motionTrack.enabled && clip.motionTrack.actionType === 'mosaic_censor') {
        const track = clip.motionTrack;
        const rect = track.targetRect || { x: 35, y: 30, width: 30, height: 30 };
        const { centerNormX, centerNormY, dScale } = resolveTrackedBoxCenter(
          time,
          clip.startTime,
          clip.duration,
          track,
        );
        const boxNormW = Math.max(0.04, Math.min(1, (rect.width / 100) * dScale));
        const boxNormH = Math.max(0.04, Math.min(1, (rect.height / 100) * dScale));

        const boxPixelW = Math.max(16, Math.round(dw * boxNormW));
        const boxPixelH = Math.max(16, Math.round(dh * boxNormH));
        const boxX = -dw / 2 + Math.round(dw * centerNormX) - boxPixelW / 2;
        const boxY = -dh / 2 + Math.round(dh * centerNormY) - boxPixelH / 2;

        ctx.save();
        const radius = track.mosaicRadius ?? 16;
        const isPixelate = track.mosaicStyle !== 'blur';

        if (isPixelate) {
          const blockSize = Math.max(6, Math.round(radius * 0.75));
          const smallW = Math.max(2, Math.round(boxPixelW / blockSize));
          const smallH = Math.max(2, Math.round(boxPixelH / blockSize));
          const off = renderCtx.ensureOffscreen(smallW, smallH);
          const offCtx = off.getContext('2d');
          if (offCtx) {
            offCtx.imageSmoothingEnabled = false;
            offCtx.drawImage(activeMedia, sx, sy, sw, sh, 0, 0, smallW, smallH);
            ctx.save();
            ctx.beginPath();
            const isCircle = track.mosaicShape === 'circle';
            if (isCircle) {
              if (ctx.ellipse) {
                ctx.ellipse(boxX + boxPixelW / 2, boxY + boxPixelH / 2, boxPixelW / 2, boxPixelH / 2, 0, 0, Math.PI * 2);
              } else {
                ctx.arc(boxX + boxPixelW / 2, boxY + boxPixelH / 2, Math.min(boxPixelW, boxPixelH) / 2, 0, Math.PI * 2);
              }
            } else if ((ctx as any).roundRect) {
              (ctx as any).roundRect(boxX, boxY, boxPixelW, boxPixelH, 4);
            } else {
              ctx.rect(boxX, boxY, boxPixelW, boxPixelH);
            }
            ctx.clip();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(off, 0, 0, smallW, smallH, boxX, boxY, boxPixelW, boxPixelH);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
            ctx.fillRect(boxX, boxY, boxPixelW, boxPixelH);
            ctx.restore();
          } else {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.fillRect(boxX, boxY, boxPixelW, boxPixelH);
          }
        } else {
          ctx.save();
          ctx.beginPath();
          const isCircle = track.mosaicShape === 'circle';
          if (isCircle) {
            if (ctx.ellipse) {
              ctx.ellipse(boxX + boxPixelW / 2, boxY + boxPixelH / 2, boxPixelW / 2, boxPixelH / 2, 0, 0, Math.PI * 2);
            } else {
              ctx.arc(boxX + boxPixelW / 2, boxY + boxPixelH / 2, Math.min(boxPixelW, boxPixelH) / 2, 0, Math.PI * 2);
            }
          } else {
            const cornerR = Math.round(Math.min(boxPixelW, boxPixelH) / 4);
            if ((ctx as any).roundRect) {
              (ctx as any).roundRect(boxX, boxY, boxPixelW, boxPixelH, cornerR);
            } else {
              ctx.rect(boxX, boxY, boxPixelW, boxPixelH);
            }
          }
          ctx.clip();
          ctx.filter = `blur(${radius}px)`;
          ctx.drawImage(activeMedia, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
        }
        ctx.restore();
      }
    }
  } else {
    // If media element is still decoding or buffering during active playback or paused, never draw the loading
    // placeholder with borders and text if any candidate media element or thumbnail is available.
    if (!renderCtx.isPlaying) {
      const hasAnyCandidate =
        mediaEl ||
        (clip.id && (renderCtx.videoElements.has(clip.id) || globalActiveVideoElements.has(clip.id))) ||
        (clip.url && (renderCtx.videoElements.has(clip.url) || globalActiveVideoElements.has(clip.url))) ||
        (clip.sourceMediaId && (renderCtx.videoElements.has(clip.sourceMediaId) || globalActiveVideoElements.has(clip.sourceMediaId)));

      if (!hasAnyCandidate) {
        const hasError = Boolean(mediaEl && (mediaEl as any).error);
        const aspect = 16 / 9;
        let dw = w;
        let dh = w / aspect;
        const fitMode = clip.fit || "contain";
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
        drawLoadingPreview(ctx, clip, clipLocalTime, dw, dh, hasError);
      }
    }
  }

  ctx.filter = "none";
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1.0;
  ctx.restore();
  ctx.filter = "none";
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1.0;

  const rawEff = (clip as any).effect;
  const effType = typeof rawEff === "string" ? rawEff : (rawEff?.type || rawEff?.id);
  if (!clipEffectApplied && effType && effType !== "none" && effType !== "None") {
    applyEffectOverlay(
      ctx,
      {
        id: "clip-eff-" + clip.id,
        type: effType,
        name: typeof rawEff === "object" && rawEff?.name ? rawEff.name : effType,
        startTime: clip.startTime,
        duration: clip.duration,
        intensity: (clip as any).effectIntensity !== undefined ? (clip as any).effectIntensity : 0.8,
      },
      time,
      w,
      h,
      renderCtx.canvas,
      renderCtx.ensureOffscreen,
    );
  }

  if (activeTransType === "flash_white") {
    ctx.save();
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.sin(activeProgress * Math.PI) * 0.95})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else if (activeTransType === "light_leak") {
    ctx.save();
    const leakGrad = ctx.createLinearGradient(0, 0, w, h);
    const leakIntensity = Math.sin(activeProgress * Math.PI) * 0.85;
    leakGrad.addColorStop(0, `rgba(255, 120, 0, ${leakIntensity * 0.6})`);
    leakGrad.addColorStop(0.5, `rgba(255, 240, 180, ${leakIntensity * 0.9})`);
    leakGrad.addColorStop(1, `rgba(255, 0, 120, ${leakIntensity * 0.5})`);
    ctx.globalCompositeOperation = "screen";
    ctx.fillStyle = leakGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else if (activeTransType === "glitch_transition" || activeTransType === "glitch") {
    ctx.save();
    const glitchIntensity = Math.sin(activeProgress * Math.PI);
    if (glitchIntensity > 0.04) {
      ctx.globalCompositeOperation = "screen";
      const gShift = Math.sin(time * 55) * (w * 0.035) * glitchIntensity;
      ctx.fillStyle = `rgba(0, 242, 254, ${0.45 * glitchIntensity})`;
      ctx.fillRect(gShift, 0, w, h);
      ctx.fillStyle = `rgba(255, 0, 80, ${0.45 * glitchIntensity})`;
      ctx.fillRect(-gShift, 0, w, h);

      ctx.fillStyle = `rgba(255, 255, 255, ${0.65 * glitchIntensity})`;
      for (let bi = 0; bi < 4; bi++) {
        const barY = (time * 120 + bi * (h / 4)) % h;
        const barH = 3 + (bi % 2) * 4;
        const bShift = (bi % 2 === 0 ? 1 : -1) * 20 * glitchIntensity;
        ctx.fillRect(bShift, barY, w, barH);
      }
    }
    ctx.restore();
  }
}
