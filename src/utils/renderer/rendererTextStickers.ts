import { StickerClip, TextClip, CaptionClip } from "../../types/project";
import { applyMotionTracking } from "./rendererEffects";
import { generateWordTimings } from "../srtParser";
import { evaluateClipAnimation } from "../animationEngine";
import { getInterpolatedTransform } from "../keyframeEngine";
import { resolveCompositeOperation } from "./rendererClip";
import { getContextualEmoji } from "../karaokeEngine";

// Fast bounded cache for multi-line wrapped text measurements and badge shaping
const textLinesCache = new Map<string, { lines: string[]; textWidth: number; textHeight: number }>();
const wordWidthCache = new Map<string, number>();

function getCachedWordWidth(
  ctx: CanvasRenderingContext2D,
  word: string,
  fontSize: number,
  fontFamily: string,
  fontWeight: string,
  fontStyle: string = "normal",
): number {
  const key = `${word}_${fontSize}_${fontFamily}_${fontWeight}_${fontStyle}`;
  const cached = wordWidthCache.get(key);
  if (cached !== undefined) return cached;
  const w = ctx.measureText(word).width;
  if (wordWidthCache.size >= 500) {
    const firstKey = wordWidthCache.keys().next().value;
    if (firstKey) wordWidthCache.delete(firstKey);
  }
  wordWidthCache.set(key, w);
  return w;
}

export function drawSticker(
  ctx: CanvasRenderingContext2D,
  stk: StickerClip,
  time: number,
  w: number,
  h: number,
) {
  ctx.save();
  const previewScale = Math.max(0.2, (w || 360) / 360);
  const motion = applyMotionTracking(
    time,
    stk.startTime,
    stk.duration,
    stk.motionTrack,
  );

  // Authoritative Keyframe Interpolation for Stickers
  const kf = getInterpolatedTransform(stk, time, "sticker");
  const px = (kf.x ?? 50) * (w / 100) + (motion.dx / 100) * w;
  const py = (kf.y ?? 50) * (h / 100) + (motion.dy / 100) * h;
  const elapsed = Math.max(0, time - stk.startTime);
  const duration = Math.max(0.5, stk.duration || 3.0);

  const animEval = evaluateClipAnimation(
    stk.animation,
    elapsed,
    duration,
    60 * previewScale,
    60 * previewScale,
    previewScale
  );

  const animScale = (animEval.scaleX + animEval.scaleY) / 2;
  const scale = (kf.scale ?? 1.0) * (kf.scaleX ?? 1.0) * motion.dScale * animScale;
  const rot = (kf.rotation ?? 0) + motion.dRot + animEval.rotation;
  const alpha = (kf.opacity ?? 1.0) * animEval.alpha;
  const offsetX = animEval.offsetX;
  const offsetY = animEval.offsetY;

  const rawBlend = (stk as any).blendMode || (stk as any).transform?.blendMode || "normal";
  ctx.globalCompositeOperation = resolveCompositeOperation(rawBlend);

  ctx.translate(px + offsetX, py + offsetY);
  ctx.rotate((rot * Math.PI) / 180);

  // 3D rotation / skew / perspective
  const rotX = kf.rotateX || 0;
  const rotY = kf.rotateY || 0;
  const skewX = kf.skewX || 0;
  const skewY = kf.skewY || 0;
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

  const flipFactorX = kf.flipX ? -1 : 1;
  const flipFactorY = kf.flipY ? -1 : 1;
  ctx.scale(scale * flipFactorX, scale * flipFactorY);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  const charText = stk.char || "🔥";
  const isBadge = charText.length > 2;

  if (isBadge) {
    const badgeFontSize = Math.round(20 * previewScale);
    ctx.font =
      `bold ${badgeFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto`;
    const badgeTextWidth = getCachedWordWidth(ctx, charText, badgeFontSize, "badge-system", "bold");
    const badgeW = badgeTextWidth + 24 * previewScale;
    const badgeH = 38 * previewScale;

    ctx.shadowColor = "rgba(0, 242, 254, 0.4)";
    ctx.shadowBlur = 12 * previewScale;

    ctx.fillStyle = "rgba(11, 13, 19, 0.9)";
    if ((ctx as any).roundRect) {
      ctx.beginPath();
      (ctx as any).roundRect(-badgeW / 2, -badgeH / 2, badgeW, badgeH, 19 * previewScale);
      ctx.fill();
      ctx.strokeStyle = "#00F2FE";
      ctx.lineWidth = Math.max(1, 2 * previewScale);
      ctx.stroke();
    } else {
      ctx.fillRect(-badgeW / 2, -badgeH / 2, badgeW, badgeH);
    }

    ctx.shadowBlur = 0;
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(charText, 0, 0);
  } else {
    const stickerFontSize = Math.round(64 * previewScale);
    ctx.font = `${stickerFontSize}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(charText, 0, 0);
  }

  ctx.restore();
}

interface CachedSubtitleWord {
  word: string;
  width: number;
  start: number;
  end: number;
}

interface CachedSubtitleLine {
  words: CachedSubtitleWord[];
  lineWidth: number;
}

interface CachedCaptionLayout {
  lines: CachedSubtitleLine[];
  maxLineWidth: number;
  totalTextHeight: number;
  lineHeight: number;
}

const captionLayoutCache = new Map<string, CachedCaptionLayout>();

function getWrappedLines(
  ctx: CanvasRenderingContext2D,
  displayText: string,
  fontSize: number,
  fontFamily: string,
  fontWeight: string,
  maxAllowedW: number,
  fontStyle: string = "normal",
): { lines: string[]; textWidth: number; textHeight: number } {
  const cacheKey = `${displayText}_${fontSize}_${fontFamily}_${fontWeight}_${fontStyle}_${Math.round(maxAllowedW)}`;
  const cached = textLinesCache.get(cacheKey);
  if (cached) return cached;

  const rawParagraphs = displayText.split("\n");
  const lines: string[] = [];

  for (const para of rawParagraphs) {
    const words = para.split(" ");
    let curLine = "";

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const testLine = curLine ? `${curLine} ${word}` : word;
      const testMetrics = ctx.measureText(testLine);

      if (testMetrics.width > maxAllowedW && curLine) {
        lines.push(curLine);
        curLine = word;
      } else {
        curLine = testLine;
      }
    }
    if (curLine) {
      lines.push(curLine);
    }
  }

  const effectiveLines = lines.length > 0 ? lines : [displayText];
  const lineHeight = fontSize * 1.35;
  const totalTextHeight = effectiveLines.length * lineHeight;

  let maxLineWidth = 0;
  for (const line of effectiveLines) {
    const lw = ctx.measureText(line).width;
    if (lw > maxLineWidth) maxLineWidth = lw;
  }

  const result = {
    lines: effectiveLines,
    textWidth: maxLineWidth,
    textHeight: totalTextHeight,
  };

  if (textLinesCache.size >= 250) {
    const firstKey = textLinesCache.keys().next().value;
    if (firstKey) textLinesCache.delete(firstKey);
  }
  textLinesCache.set(cacheKey, result);
  return result;
}

export function drawTextOverlay(
  ctx: CanvasRenderingContext2D,
  txt: TextClip,
  time: number,
  w: number,
  h: number,
  isPlaying: boolean = false,
) {
  ctx.save();
  const previewScale = Math.max(0.2, (w || 360) / 360);
  const motion = applyMotionTracking(
    time,
    txt.startTime,
    txt.duration,
    txt.motionTrack,
  );
  // Authoritative Keyframe Interpolation for Text
  const kf = getInterpolatedTransform(txt, time, "text");
  const px = (kf.x ?? 50) * (w / 100) + (motion.dx / 100) * w;
  const py = (kf.y ?? 50) * (h / 100) + (motion.dy / 100) * h;
  const elapsed = Math.max(0, time - txt.startTime);
  const duration = Math.max(0.5, txt.duration || 3.0);
  const timeLeft = Math.max(0, duration - elapsed);
  const animEval = evaluateClipAnimation(
    txt.animation,
    elapsed,
    duration,
    150 * previewScale,
    50 * previewScale,
    previewScale,
    txt.text || ""
  );

  let displayText = animEval.displayText ?? (txt.text || "");
  const animScale = (animEval.scaleX + animEval.scaleY) / 2;
  let scale = (kf.scale ?? 1.0) * (kf.scaleX ?? 1.0) * motion.dScale * animScale;
  let alpha = (kf.opacity ?? 1.0) * animEval.alpha;
  let xOffset = animEval.offsetX;
  let yOffset = animEval.offsetY;
  let rot = (kf.rotation ?? 0) + (motion ? motion.dRot : 0) + animEval.rotation;

  // When paused in editor, guarantee full visibility and clean frame alignment
  if (!isPlaying && (!txt.animation || txt.animation === "none")) {
    alpha = kf.opacity ?? 1.0;
  }

  const rawBlend = (txt as any).blendMode || (txt as any).transform?.blendMode || "normal";
  ctx.globalCompositeOperation = resolveCompositeOperation(rawBlend);

  ctx.translate(px + xOffset, py + yOffset);
  ctx.rotate((rot * Math.PI) / 180);

  // 3D rotation / skew / perspective
  const rotX = kf.rotateX || 0;
  const rotY = kf.rotateY || 0;
  const skewX = kf.skewX || 0;
  const skewY = kf.skewY || 0;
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

  const flipFactorX = kf.flipX ? -1 : 1;
  const flipFactorY = kf.flipY ? -1 : 1;
  ctx.scale(scale * flipFactorX, scale * flipFactorY);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  const style = txt.style || {};
  const rawFontSize = style.fontSize || 24;
  const fontSize = Math.round(rawFontSize * previewScale);
  const fontWeight = style.fontWeight || "800";
  const fontStyle = style.fontStyle || "normal";
  const align = style.textAlign || "center";
  const fontFamily =
    style.fontFamily || '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto';
  ctx.font = `${fontStyle === "italic" ? "italic " : ""}${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textAlign = align as CanvasTextAlign;
  ctx.textBaseline = "middle";

  // Fast cached multi-line word wrapping matching container boundary
  const maxAllowedW = Math.max(100 * previewScale, w * 0.88);
  const { lines: effectiveLines, textWidth, textHeight } = getWrappedLines(
    ctx,
    displayText,
    fontSize,
    fontFamily,
    fontWeight,
    maxAllowedW,
    fontStyle,
  );
  const lineHeight = fontSize * 1.35;

  // Draw Background Pill or Box if present
  const hasBg = Boolean(style.backgroundColor && style.backgroundColor !== "transparent" && style.backgroundColor !== "none");
  const hasBorder = Boolean(
    style.borderColor &&
    style.borderColor !== "transparent" &&
    style.borderColor !== "none" &&
    style.borderWidth !== undefined &&
    style.borderWidth > 0
  );
  if (hasBg || hasBorder) {
    const padX = (style.paddingHorizontal || 14) * previewScale;
    const padY = (style.paddingVertical || 8) * previewScale;
    const radius = (style.borderRadius !== undefined ? style.borderRadius : 8) * previewScale;

    ctx.beginPath();
    if ((ctx as any).roundRect) {
      (ctx as any).roundRect(
        -textWidth / 2 - padX,
        -textHeight / 2 - padY,
        textWidth + padX * 2,
        textHeight + padY * 2,
        radius,
      );
    } else {
      ctx.rect(
        -textWidth / 2 - padX,
        -textHeight / 2 - padY,
        textWidth + padX * 2,
        textHeight + padY * 2,
      );
    }
    if (hasBg) {
      ctx.fillStyle = style.backgroundColor!;
      ctx.fill();
    }

    if (hasBorder) {
      ctx.strokeStyle = style.borderColor!;
      ctx.lineWidth = Math.max(1, (style.borderWidth || 1) * previewScale);
      ctx.stroke();
    }
  }

  // Text Effects & Shadows Setup (applied strictly to text glyphs)
  const effect = style.textEffect || "none";

  if (effect === "neon") {
    const glowColor = style.color || "#00F2FE";
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 20 * previewScale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  } else if (effect === "3d") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
    ctx.shadowBlur = 4 * previewScale;
    ctx.shadowOffsetX = 4 * previewScale;
    ctx.shadowOffsetY = 4 * previewScale;
  } else if (effect === "shadow") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
    ctx.shadowBlur = 12 * previewScale;
    ctx.shadowOffsetX = 3 * previewScale;
    ctx.shadowOffsetY = 5 * previewScale;
  } else if (effect === "gold") {
    ctx.shadowColor = "#FFE600";
    ctx.shadowBlur = 18 * previewScale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  } else if (effect === "fire") {
    ctx.shadowColor = "#FF3300";
    ctx.shadowBlur = 22 * previewScale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = -2 * previewScale;
  } else if (effect === "frost") {
    ctx.shadowColor = "#00E5FF";
    ctx.shadowBlur = 20 * previewScale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  } else if (effect === "retro_box") {
    ctx.save();
    ctx.fillStyle = "#000000";
    ctx.fillRect(
      -textWidth / 2 - 8 * previewScale,
      -textHeight / 2 - 4 * previewScale,
      textWidth + 16 * previewScale,
      textHeight + 8 * previewScale,
    );
    ctx.restore();
  } else if (style.textShadowColor && (style.textShadowRadius || 0) > 0) {
    ctx.shadowColor = style.textShadowColor;
    ctx.shadowBlur = (style.textShadowRadius || 12) * previewScale;
    ctx.shadowOffsetX = (style.textShadowOffset?.width || 0) * previewScale;
    ctx.shadowOffsetY = (style.textShadowOffset?.height || 0) * previewScale;
  }

  // Render each wrapped line according to horizontal alignment
  const startY = -(effectiveLines.length - 1) * (lineHeight / 2);
  const lineX = align === "left" ? -textWidth / 2 : align === "right" ? textWidth / 2 : 0;

  effectiveLines.forEach((line, idx) => {
    const lineY = startY + idx * lineHeight;

    if (effect === "3d") {
      ctx.save();
      ctx.fillStyle = "rgba(0, 0, 0, 0.85)";
      for (let offset = Math.max(1, Math.round(4 * previewScale)); offset >= 1; offset--) {
        ctx.fillText(line, lineX + offset, lineY + offset);
      }
      ctx.restore();
    } else if (effect === "cyber") {
      ctx.save();
      ctx.fillStyle = "rgba(255, 0, 80, 0.85)";
      ctx.fillText(line, lineX + 3 * previewScale, lineY + 2 * previewScale);
      ctx.fillStyle = "rgba(0, 242, 254, 0.85)";
      ctx.fillText(line, lineX - 2 * previewScale, lineY - 2 * previewScale);
      ctx.restore();
    } else if (effect === "glitch") {
      ctx.save();
      ctx.fillStyle = "rgba(255, 0, 80, 0.8)";
      ctx.fillText(line, lineX + 3 * previewScale, lineY);
      ctx.fillStyle = "rgba(0, 242, 254, 0.8)";
      ctx.fillText(line, lineX - 3 * previewScale, lineY);
      ctx.restore();
    } else if (effect === "hologram") {
      ctx.save();
      ctx.fillStyle = "rgba(0, 242, 254, 0.6)";
      ctx.fillText(line, lineX - 2 * previewScale, lineY);
      ctx.fillStyle = "rgba(255, 0, 128, 0.6)";
      ctx.fillText(line, lineX + 2 * previewScale, lineY);
      ctx.restore();
    }

    // Optional Stroke / Outline (strictly on text letters)
    const hasStroke = Boolean(
      effect === "stroke" ||
      (style.strokeColor &&
        style.strokeColor !== "none" &&
        style.strokeColor !== "transparent" &&
        style.strokeWidth !== undefined &&
        style.strokeWidth > 0)
    );
    if (hasStroke) {
      ctx.strokeStyle = style.strokeColor || "#000000";
      ctx.lineWidth = Math.max(0.5, (style.strokeWidth || 3) * previewScale);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.miterLimit = 2;
      ctx.strokeText(line, lineX, lineY);
    }

    ctx.fillStyle = style.color || "#FFFFFF";
    ctx.fillText(line, lineX, lineY);
  });

  ctx.restore();
}

/**
 * Dedicated Subtitle & Caption renderer with live speaking word highlighting (Karaoke mode),
 * custom subtitle presets, outline strokes, shadow glow, and multi-line word wrapping.
 */
export function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  cap: CaptionClip,
  time: number,
  w: number,
  h: number,
  isPlaying: boolean = false,
) {
  ctx.save();
  const previewScale = Math.max(0.2, (w || 360) / 360);
  const motion = applyMotionTracking(
    time,
    cap.startTime,
    cap.duration,
    cap.motionTrack,
  );

  // Authoritative Keyframe Interpolation for Captions
  const kf = getInterpolatedTransform(cap, time, "caption");
  // Default subtitle position is bottom center (y=82) if not specified
  const px = (kf.x ?? 50) * (w / 100) + (motion.dx / 100) * w;
  const py = (kf.y ?? 82) * (h / 100) + (motion.dy / 100) * h;
  const elapsed = Math.max(0, time - cap.startTime);
  const duration = Math.max(0.5, cap.duration || 3.0);
  const timeLeft = Math.max(0, duration - elapsed);

  const animEval = evaluateClipAnimation(
    cap.animation,
    elapsed,
    duration,
    150 * previewScale,
    40 * previewScale,
    previewScale,
    cap.text || ""
  );

  const animScale = (animEval.scaleX + animEval.scaleY) / 2;
  const scale = (kf.scale ?? 1.0) * (kf.scaleX ?? 1.0) * motion.dScale * animScale;
  const alpha = (kf.opacity ?? 1.0) * animEval.alpha;
  const xOffset = animEval.offsetX;
  const yOffset = animEval.offsetY;

  ctx.translate(px + xOffset, py + yOffset);
  const rot = (kf.rotation ?? 0) + motion.dRot + animEval.rotation;
  ctx.rotate((rot * Math.PI) / 180);

  // 3D rotation / skew / perspective
  const rotX = kf.rotateX || 0;
  const rotY = kf.rotateY || 0;
  const skewX = kf.skewX || 0;
  const skewY = kf.skewY || 0;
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

  const flipFactorX = kf.flipX ? -1 : 1;
  const flipFactorY = kf.flipY ? -1 : 1;
  ctx.scale(scale * flipFactorX, scale * flipFactorY);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  const style = cap.style || {};
  const rawFontSize = style.fontSize || 26;
  const fontSize = Math.round(rawFontSize * previewScale);
  const fontWeight = style.fontWeight || "900";
  const fontFamily =
    style.fontFamily || 'Impact, Arial Black, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  const isUppercase = Boolean((style as any)?.uppercase ?? (cap as any)?.uppercase);
  const rawText = isUppercase ? (cap.text || "").toUpperCase() : cap.text || "";
  const spaceWidth = getCachedWordWidth(ctx, " ", fontSize, fontFamily, fontWeight);
  const maxAllowedW = Math.max(140 * previewScale, w * 0.9);

  const cacheKey = `${cap.id}_${rawText}_${cap.startTime}_${cap.duration}_${fontSize}_${fontFamily}_${fontWeight}_${Math.round(maxAllowedW)}_${cap.words?.length || 0}`;
  let layout = captionLayoutCache.get(cacheKey);

  if (!layout) {
    const rawWords =
      cap.words && cap.words.length > 0
        ? cap.words
        : generateWordTimings(rawText, cap.startTime, cap.duration);
    const wordsList = isUppercase
      ? rawWords.map((item) => ({ ...item, word: item.word.toUpperCase() }))
      : rawWords;

    const lines: CachedSubtitleLine[] = [];
    let currentLineWords: CachedSubtitleWord[] = [];
    let currentLineWidth = 0;

    for (let i = 0; i < wordsList.length; i++) {
      const item = wordsList[i];
      const wWidth = getCachedWordWidth(ctx, item.word, fontSize, fontFamily, fontWeight);
      const additional = currentLineWords.length > 0 ? spaceWidth + wWidth : wWidth;

      if (currentLineWidth + additional > maxAllowedW && currentLineWords.length > 0) {
        lines.push({
          words: currentLineWords,
          lineWidth: currentLineWidth,
        });
        currentLineWords = [{ word: item.word, width: wWidth, start: item.start, end: item.end }];
        currentLineWidth = wWidth;
      } else {
        currentLineWords.push({
          word: item.word,
          width: wWidth,
          start: item.start,
          end: item.end,
        });
        currentLineWidth += additional;
      }
    }

    if (currentLineWords.length > 0) {
      lines.push({
        words: currentLineWords,
        lineWidth: currentLineWidth,
      });
    }

    const rawWidth = getCachedWordWidth(ctx, rawText, fontSize, fontFamily, fontWeight);
    const effectiveLines = lines.length > 0 ? lines : [{
      words: [{ word: rawText, width: rawWidth, start: cap.startTime, end: cap.startTime + cap.duration }],
      lineWidth: rawWidth,
    }];

    const lineHeight = fontSize * 1.35;
    const totalTextHeight = effectiveLines.length * lineHeight;
    let maxLineWidth = 0;
    for (const l of effectiveLines) {
      if (l.lineWidth > maxLineWidth) maxLineWidth = l.lineWidth;
    }

    layout = {
      lines: effectiveLines,
      maxLineWidth,
      totalTextHeight,
      lineHeight,
    };

    if (captionLayoutCache.size >= 250) {
      const firstKey = captionLayoutCache.keys().next().value;
      if (firstKey) captionLayoutCache.delete(firstKey);
    }
    captionLayoutCache.set(cacheKey, layout);
  }

  const { lines: effectiveLines, maxLineWidth, totalTextHeight, lineHeight } = layout;

  const enableWordHighlight =
    cap.enableWordHighlight !== false &&
    (cap.animation === "karaoke" ||
      cap.highlightColor !== undefined ||
      cap.style?.highlightColor !== undefined ||
      cap.presetId === "mrbeast" ||
      cap.presetId === "hormozi" ||
      cap.presetId === "karaoke");

  const highlightColor =
    cap.highlightColor || cap.style?.highlightColor || "#FFE600";
  const baseTextColor = style.color || "#FFFFFF";
  const hasStroke = Boolean(
    style.strokeColor &&
    style.strokeColor !== "none" &&
    style.strokeColor !== "transparent" &&
    style.strokeWidth !== undefined &&
    style.strokeWidth > 0
  );
  const strokeColor = style.strokeColor || "#000000";
  const strokeWidth = hasStroke ? Math.max(0.5, style.strokeWidth! * previewScale) : 0;

  // Draw Background Box / Pill if configured (e.g. Minimal subtitle box)
  const hasBg = Boolean(style.backgroundColor && style.backgroundColor !== "transparent" && style.backgroundColor !== "none");
  const hasBorder = Boolean(
    style.borderColor &&
    style.borderColor !== "transparent" &&
    style.borderColor !== "none" &&
    style.borderWidth !== undefined &&
    style.borderWidth > 0
  );
  if (hasBg || hasBorder) {
    const padX = (style.paddingHorizontal || 16) * previewScale;
    const padY = (style.paddingVertical || 8) * previewScale;
    const radius = (style.borderRadius !== undefined ? style.borderRadius : 10) * previewScale;

    ctx.beginPath();
    if ((ctx as any).roundRect) {
      (ctx as any).roundRect(
        -maxLineWidth / 2 - padX,
        -totalTextHeight / 2 - padY,
        maxLineWidth + padX * 2,
        totalTextHeight + padY * 2,
        radius,
      );
    } else {
      ctx.rect(
        -maxLineWidth / 2 - padX,
        -totalTextHeight / 2 - padY,
        maxLineWidth + padX * 2,
        totalTextHeight + padY * 2,
      );
    }
    if (hasBg) {
      ctx.fillStyle = style.backgroundColor!;
      ctx.fill();
    }

    if (hasBorder) {
      ctx.strokeStyle = style.borderColor!;
      ctx.lineWidth = Math.max(1, (style.borderWidth || 1) * previewScale);
      ctx.stroke();
    }
  }

  // Text Shadow / Glow Setup
  const effect = style.textEffect || "none";
  if (effect === "neon") {
    ctx.shadowColor = highlightColor || "#00F2FE";
    ctx.shadowBlur = 18 * previewScale;
  } else if (effect === "3d") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
    ctx.shadowBlur = 4 * previewScale;
    ctx.shadowOffsetX = 3 * previewScale;
    ctx.shadowOffsetY = 3 * previewScale;
  } else if (effect === "shadow") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
    ctx.shadowBlur = 10 * previewScale;
    ctx.shadowOffsetX = 2 * previewScale;
    ctx.shadowOffsetY = 4 * previewScale;
  }

  // Draw lines & words with live speaking word highlight
  const startY = -(effectiveLines.length - 1) * (lineHeight / 2);

  effectiveLines.forEach((lineObj, lineIdx) => {
    const lineY = startY + lineIdx * lineHeight;
    const align = style.textAlign || "center";
    let curX =
      align === "left"
        ? -maxLineWidth / 2
        : align === "right"
          ? maxLineWidth / 2 - lineObj.lineWidth
          : -lineObj.lineWidth / 2;

    for (let wIdx = 0; wIdx < lineObj.words.length; wIdx++) {
      const mw = lineObj.words[wIdx];
      const isHighlighted = enableWordHighlight && time >= mw.start && time < mw.end;
      const hlStyle = (cap as any).highlightStyle || (style as any).highlightStyle || "color";

      ctx.save();

      // If active speaking word, apply specific highlight style
      if (isHighlighted) {
        if (hlStyle === "scale") {
          ctx.translate(curX + mw.width / 2, lineY);
          ctx.scale(1.18, 1.18);
          ctx.translate(-(curX + mw.width / 2), -lineY);
        } else if (hlStyle === "glow") {
          ctx.shadowColor = highlightColor;
          ctx.shadowBlur = 24 * previewScale;
        } else if (hlStyle === "box") {
          // Rounded background badge behind active word
          ctx.save();
          ctx.fillStyle = highlightColor;
          const hp = 6 * previewScale;
          const vp = 3 * previewScale;
          const bw = mw.width + hp * 2;
          const bh = fontSize * 1.3 + vp * 2;
          const bx = curX - hp;
          const by = lineY - fontSize * 0.65 - vp;
          ctx.beginPath();
          if ((ctx as any).roundRect) {
            (ctx as any).roundRect(bx, by, bw, bh, 6 * previewScale);
          } else {
            ctx.rect(bx, by, bw, bh);
          }
          ctx.fill();
          ctx.restore();
        } else if (hlStyle === "underline") {
          // Underline bar beneath the active word
          ctx.save();
          ctx.fillStyle = highlightColor;
          ctx.fillRect(curX, lineY + fontSize * 0.55, mw.width, Math.max(1, 4 * previewScale));
          ctx.restore();
        }
      }

      // 1. Draw outline stroke
      if (strokeWidth > 0 && !(isHighlighted && hlStyle === "box")) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isHighlighted ? strokeWidth + 1 : strokeWidth;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.miterLimit = 2;
        ctx.strokeText(mw.word, curX, lineY);
      }

      // 2. Draw fill text
      if (isHighlighted && hlStyle === "box") {
        ctx.fillStyle = "#000000";
      } else {
        ctx.fillStyle = isHighlighted ? highlightColor : baseTextColor;
      }
      ctx.fillText(mw.word, curX, lineY);

      // 3. Draw Contextual Auto-Emoji Badge above highlighted word (CapCut Kinetic Style)
      if (isHighlighted && (cap as any).autoEmoji !== false) {
        const emoji = getContextualEmoji(mw.word);
        if (emoji) {
          ctx.save();
          ctx.font = `${Math.round(fontSize * 0.95)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(emoji, curX + mw.width / 2, lineY - fontSize * 0.65);
          ctx.restore();
        }
      }

      ctx.restore();

      curX += mw.width + spaceWidth;
    }
  });

  ctx.restore();
}


export function drawProceduralPlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  time: number,
  canvasBackground?: string,
) {
  const bg = canvasBackground || "#000000";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cleanHex = bg.replace("#", "").trim();
  let isLight = false;
  if (cleanHex.length === 3 || cleanHex.length === 6) {
    const full =
      cleanHex.length === 3
        ? cleanHex[0] +
          cleanHex[0] +
          cleanHex[1] +
          cleanHex[1] +
          cleanHex[2] +
          cleanHex[2]
        : cleanHex;
    const r = parseInt(full.substring(0, 2), 16);
    const g = parseInt(full.substring(2, 4), 16);
    const b = parseInt(full.substring(4, 6), 16);
    isLight = (r * 299 + g * 587 + b * 114) / 1000 > 155;
  }

  ctx.strokeStyle = isLight
    ? "rgba(0, 0, 0, 0.12)"
    : "rgba(255, 255, 255, 0.1)";
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, w - 40, h - 40);

  ctx.font = 'bold 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto';
  ctx.fillStyle = isLight ? "#1E293B" : "#8E95A5";
  ctx.textAlign = "center";
  ctx.fillText(title, w / 2, h / 2 - 10);

  ctx.font = '13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto';
  ctx.fillStyle = isLight ? "#64748B" : "#4B5563";
  ctx.fillText("Tap + to add video clips or audio tracks", w / 2, h / 2 + 25);
}
