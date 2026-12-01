import React, { useMemo, useEffect, useState } from "react";
import { View, Text, StyleSheet, ActivityIndicator, Platform } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Svg, Path } from "react-native-svg";
import { UnifiedClipItem } from "./timelineTypes";
import {
  clipHasAudio,
  mediaHasAudioTrack,
  getClipWaveformPeaks,
  extractRealMediaAudioPeaks,
  isMediaAudioDecoding,
  subscribeMediaAudioChange,
} from "../../utils/mediaAudioDetector";

interface TimelineClipWaveformProps {
  clip: UnifiedClipItem;
  width: number;
  isSelected?: boolean;
}

interface WebWaveformCanvasProps {
  peaks: number[];
  availableWidth: number;
  height: number;
  barColor: string;
  isBottomAnchored?: boolean;
}

const WebWaveformCanvasTile: React.FC<{
  tilePeaks: number[];
  tileWidth: number;
  height: number;
  barColor: string;
  isBottomAnchored: boolean;
  barWidth: number;
  barGap: number;
}> = React.memo(
  ({
    tilePeaks,
    tileWidth,
    height,
    barColor,
    isBottomAnchored,
    barWidth,
    barGap,
  }) => {
    const canvasRef = React.useRef<any>(null);

    React.useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext ? canvas.getContext("2d") : null;
      if (!ctx) return;

      const dpr =
        typeof window !== "undefined"
          ? Math.min(
              typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches
                ? 1.5
                : 2,
              window.devicePixelRatio || 1,
            )
          : 1;
      canvas.width = Math.max(1, Math.floor(tileWidth * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.scale(dpr, dpr);

      ctx.clearRect(0, 0, tileWidth, height);
      ctx.fillStyle = barColor;

      const numBars = tilePeaks.length;
      const minH = 2.5;

      for (let i = 0; i < numBars; i++) {
        const h = Math.max(
          minH,
          Math.min(height, Math.round(tilePeaks[i] * height)),
        );
        const x = i * (barWidth + barGap);
        const y = isBottomAnchored ? height - h : (height - h) / 2;
        const r = Math.min(1.0, barWidth / 2);
        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, h, r);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, barWidth, h);
        }
      }
    }, [
      tilePeaks,
      tileWidth,
      height,
      barColor,
      isBottomAnchored,
      barWidth,
      barGap,
    ]);

    return (
      <canvas
        ref={canvasRef}
        style={{
          width: tileWidth,
          height,
          display: "block",
          pointerEvents: "none",
          flexShrink: 0,
        }}
      />
    );
  },
);
WebWaveformCanvasTile.displayName = "WebWaveformCanvasTile";

const WebWaveformCanvasComponent: React.FC<WebWaveformCanvasProps> = ({
  peaks,
  availableWidth,
  height,
  barColor,
  isBottomAnchored = false,
}) => {
  const numBars = peaks.length;
  const barWidth = 2.0;
  const dynamicGap =
    numBars > 1
      ? Math.max(0.5, (availableWidth - numBars * barWidth) / (numBars - 1))
      : 1.0;
  const barStep = barWidth + dynamicGap;

  const tileEntries = React.useMemo(() => {
    if (availableWidth <= 1536) return null;
    const TILE_WIDTH = 1024;
    const numTiles = Math.ceil(availableWidth / TILE_WIDTH);
    const barsPerTile = Math.max(
      1,
      Math.round(TILE_WIDTH / Math.max(0.1, barStep)),
    );
    const list: { tilePeaks: number[]; tileWidth: number }[] = [];
    for (let t = 0; t < numTiles; t++) {
      const tileStartBar = t * barsPerTile;
      const tileEndBar = Math.min(numBars, (t + 1) * barsPerTile);
      list.push({
        tilePeaks: peaks.slice(tileStartBar, tileEndBar),
        tileWidth: t === numTiles - 1 ? availableWidth - t * TILE_WIDTH : TILE_WIDTH,
      });
    }
    return list;
  }, [peaks, availableWidth, numBars, barStep]);

  // Single tile fast-path when within safe GPU texture dimensions
  if (availableWidth <= 1536 || !tileEntries) {
    return (
      <WebWaveformCanvasTile
        tilePeaks={peaks}
        tileWidth={availableWidth}
        height={height}
        barColor={barColor}
        isBottomAnchored={isBottomAnchored}
        barWidth={barWidth}
        barGap={dynamicGap}
      />
    );
  }

  return (
    <View
      style={{
        flexDirection: "row",
        width: availableWidth,
        height,
        overflow: "hidden",
      }}
      pointerEvents="none"
    >
      {tileEntries.map((entry, t) => (
        <WebWaveformCanvasTile
          key={`tile-${t}`}
          tilePeaks={entry.tilePeaks}
          tileWidth={entry.tileWidth}
          height={height}
          barColor={barColor}
          isBottomAnchored={isBottomAnchored}
          barWidth={barWidth}
          barGap={dynamicGap}
        />
      ))}
    </View>
  );
};

const WebWaveformCanvas = React.memo(WebWaveformCanvasComponent);
WebWaveformCanvas.displayName = "WebWaveformCanvas";

const TimelineClipWaveformComponent: React.FC<TimelineClipWaveformProps> = ({
  clip,
  width,
  isSelected,
}) => {
  const isAudio = clip.type === "audio";
  const isVideo = clip.type === "video";
  const hasAudioTrack = mediaHasAudioTrack(clip);

  const raw = clip.rawClip || {};
  const isMuted = raw.volume === 0 || raw.muted === true;
  // Render waveform if the media contains an audio track, even if muted or extracted
  const shouldRenderWaveform = hasAudioTrack && raw.type !== "photo" && !raw.isEnding;

  const duration = clip.duration || 5;
  const trimIn = raw.trimIn || 0;
  const speed = raw.speed || 1.0;
  const volume = raw.volume ?? 1.0;
  const url = raw.url;
  const isDenoised = Boolean(raw.denoise);
  const clipPeaks = raw.peaks;
  const clipMediaDuration = raw.mediaDuration;

  // Re-render when background audio peak decoding completes
  const [, setTick] = useState(0);
  useEffect(() => {
    return subscribeMediaAudioChange((changedKey) => {
      if (!changedKey || changedKey === clip.id || changedKey === url) {
        setTick((t) => t + 1);
      }
    });
  }, [clip.id, url]);

  // Trigger real audio extraction as soon as clip mounts or URL changes
  useEffect(() => {
    if (
      (isAudio || isVideo) &&
      url &&
      raw.type !== "photo" &&
      !raw.isEnding
    ) {
      extractRealMediaAudioPeaks(url, clip.id).then((extracted) => {
        if (extracted && extracted.length > 0 && !raw.peaks) {
          raw.peaks = extracted;
        }
      });
    }
  }, [isAudio, isVideo, url, clip.id, raw.type, raw.isEnding]);

  // Compute waveform peaks based on real decoded PCM audio data
  const barWidth = 2.0;
  const barGap = 1.0;
  // Identical 4px horizontal insets on both video and audio
  const horizontalInset = 4;
  // Quantize available width to nearest integer to avoid sub-pixel canvas redraw thrashing
  const availableWidth = Math.max(10, Math.round(width - horizontalInset * 2));

  const [peaks, setPeaks] = useState<number[]>([]);
  useEffect(() => {
    let active = true;
    if (!shouldRenderWaveform) {
      return () => { active = false; };
    }
    void getClipWaveformPeaks(
      clip.id, url, availableWidth, duration, trimIn, speed,
      barWidth, barGap, isDenoised, clipPeaks, clipMediaDuration,
    ).then((value) => {
      if (active) setPeaks(value);
    }).catch((error) => {
      console.warn("[TimelineClipWaveform] Rust waveform processing failed:", error);
      if (active) setPeaks([]);
    });
    return () => { active = false; };
  }, [
    shouldRenderWaveform,
    clip.id,
    url,
    availableWidth,
    duration,
    trimIn,
    speed,
    barWidth,
    barGap,
    isDenoised,
    clipPeaks,
    clipMediaDuration,
  ]);

  // On Native, generate dense, high-detail peaks with tight spacing
  const effectivePeaks = useMemo(() => {
    if (!shouldRenderWaveform) return [];
    if (Platform.OS === "web" || peaks.length <= 48) return peaks;
    const maxNativeBars = Math.min(
      peaks.length,
      Math.max(24, Math.min(100, Math.floor(availableWidth / 3.0))),
    );
    if (maxNativeBars >= peaks.length) return peaks;

    const bucketSize = peaks.length / maxNativeBars;
    const sampled: number[] = new Array(maxNativeBars);
    for (let i = 0; i < maxNativeBars; i++) {
      const start = Math.floor(i * bucketSize);
      const end = Math.min(peaks.length, Math.floor((i + 1) * bucketSize));
      let maxP = 0;
      for (let j = start; j < end; j++) {
        if (peaks[j] > maxP) maxP = peaks[j];
      }
      sampled[i] = maxP;
    }
    return sampled;
  }, [peaks, availableWidth]);

  // Maximum bar height in audio track: 34px (fills track beautifully with headroom)
  const maxBarHeight = 34;
  const minBarHeight = 2.5;

  const numBars = effectivePeaks.length;
  const effectiveBarWidth =
    Platform.OS === "web"
      ? barWidth
      : Math.min(
          2.5,
          Math.max(
            1.5,
            (availableWidth / Math.max(1, numBars)) * 0.65,
          ),
        );
  const dynamicGap =
    numBars > 1
      ? Math.max(
          0.5,
          (availableWidth - numBars * effectiveBarWidth) / (numBars - 1),
        )
      : 1.0;

  const nativeSvgPath = useMemo(() => {
    if (Platform.OS === "web" || effectivePeaks.length === 0) return "";
    const len = effectivePeaks.length;
    const targetH = isAudio ? maxBarHeight : 16;
    const isBottom = !isAudio;
    let d = "";
    const r = Math.min(1.0, effectiveBarWidth / 2);
    for (let i = 0; i < len; i++) {
      const p = effectivePeaks[i];
      const h = Math.max(minBarHeight, Math.min(targetH, Math.round(p * targetH)));
      const x = i * (effectiveBarWidth + dynamicGap);
      const y = isBottom ? targetH - h : (targetH - h) / 2;
      if (r > 0.2 && h > 2 * r && effectiveBarWidth > 2 * r) {
        d += `M${(x + r).toFixed(1)},${y.toFixed(1)} h${(effectiveBarWidth - 2 * r).toFixed(1)} a${r},${r} 0 0 1 ${r},${r} v${(h - 2 * r).toFixed(1)} a${r},${r} 0 0 1 -${r},${r} h-${(effectiveBarWidth - 2 * r).toFixed(1)} a${r},${r} 0 0 1 -${r},-${r} v-${(h - 2 * r).toFixed(1)} a${r},${r} 0 0 1 ${r},-${r} Z `;
      } else {
        d += `M${x.toFixed(1)},${y.toFixed(1)} h${effectiveBarWidth.toFixed(1)} v${h.toFixed(1)} h-${effectiveBarWidth.toFixed(1)} Z `;
      }
    }
    return d;
  }, [isAudio, effectivePeaks, effectiveBarWidth, dynamicGap]);

  const isDecoding = isMediaAudioDecoding(url);

  // If peaks are still decoding in the background, show clean processing skeleton
  if (peaks.length === 0) {
    if (shouldRenderWaveform && (isDecoding || Boolean(url))) {
      return (
        <View
          style={isAudio ? styles.audioLoadingOverlay : styles.videoLoadingOverlay}
          pointerEvents="none"
        >
          <View style={styles.loadingPulseRow}>
            <ActivityIndicator
              size="small"
              color={isDenoised ? "#10B981" : isAudio ? "#34D399" : "#FFFFFF"}
            />
            {availableWidth > 80 && (
              <Text
                style={[
                  styles.loadingAudioText,
                  {
                    color: isDenoised
                      ? "#10B981"
                      : isAudio
                        ? "#34D399"
                        : "#FFFFFF",
                  },
                ]}
                numberOfLines={1}
              >
                Analyzing Audio...
              </Text>
            )}
            <View style={styles.shimmerBarsRow}>
              {[0.35, 0.75, 0.5, 0.9, 0.6, 0.8, 0.45].map((h, i) => (
                <View
                  key={i}
                  style={[
                    styles.loadingBar,
                    {
                      height: Math.round(h * 20),
                      backgroundColor: isDenoised
                        ? "#10B981"
                        : isAudio
                          ? "#34D399"
                          : "#FFFFFF",
                      opacity: 0.35 + (i % 3) * 0.25,
                    },
                  ]}
                />
              ))}
            </View>
          </View>
        </View>
      );
    }
    return null;
  }

  // Audio clip: full-height centered waveform across the whole clip
  if (isAudio) {
    const barColor = isDenoised
      ? isSelected
        ? "#34D399"
        : "#10B981"
      : isSelected
        ? "#6EE7B7"
        : "#34D399";

    return (
      <View style={styles.audioWaveformOverlay} pointerEvents="none">
        {/* Denoised Status Indicator */}
        {isDenoised && availableWidth > 60 && (
          <View style={styles.denoiseBadge}>
            <Ionicons name="sparkles" size={8} color="#10B981" />
            <Text style={styles.denoiseBadgeText}>AI Denoise</Text>
          </View>
        )}

        {Platform.OS === "web" ? (
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
            <WebWaveformCanvas
              peaks={peaks}
              availableWidth={availableWidth}
              height={maxBarHeight}
              barColor={barColor}
            />
          </View>
        ) : (
          <View style={[styles.barsRow, { width: availableWidth, height: maxBarHeight, justifyContent: "center", alignItems: "center" }]}>
            <Svg width={availableWidth} height={maxBarHeight} pointerEvents="none">
              <Path d={nativeSvgPath} fill={barColor} />
            </Svg>
          </View>
        )}
      </View>
    );
  }

  // Video clip: genuine audio waveform across the clip body in the same centered way
  if (isVideo) {
    const videoBarColor = isDenoised
      ? isSelected
        ? "#34D399"
        : "#10B981"
      : isMuted
        ? isSelected
          ? "rgba(56, 189, 248, 0.7)"
          : "rgba(148, 163, 184, 0.55)"
        : isSelected
          ? "rgba(56, 189, 248, 0.98)"
          : "rgba(255, 255, 255, 0.85)";

    return (
      <View style={styles.videoWaveformOverlay} pointerEvents="none">
        {/* Transparent bottom-anchored band so video preview remains 100% visible */}
        <View style={styles.videoBackdropBand}>
          {isDenoised && availableWidth > 70 && (
            <View style={styles.videoDenoiseTag}>
              <Ionicons name="sparkles" size={7} color="#10B981" />
              <Text style={styles.videoDenoiseTagText}>Denoised</Text>
            </View>
          )}

          {isMuted && !isDenoised && availableWidth > 65 && (
            <View style={styles.videoMutedTag}>
              <Ionicons name="volume-mute" size={8} color="#8E8E93" />
              <Text style={styles.videoMutedTagText}>Muted</Text>
            </View>
          )}

          {Platform.OS === "web" ? (
            <View style={{ height: 16, justifyContent: "flex-end", alignItems: "center" }}>
              <WebWaveformCanvas
                peaks={peaks}
                availableWidth={availableWidth}
                height={16}
                barColor={videoBarColor}
                isBottomAnchored={true}
              />
            </View>
          ) : (
            <View style={[styles.barsRowBottom, { width: availableWidth, height: 16, justifyContent: "flex-end" }]}>
              <Svg width={availableWidth} height={16} pointerEvents="none">
                <Path d={nativeSvgPath} fill={videoBarColor} opacity={isMuted ? 0.6 : 0.95} />
              </Svg>
            </View>
          )}
        </View>
      </View>
    );
  }

  return null;
};

const styles = StyleSheet.create({
  audioWaveformOverlay: {
    position: "absolute",
    left: 4,
    right: 4,
    top: 2,
    bottom: 2,
    justifyContent: "center",
    overflow: "hidden",
    zIndex: 2,
  },
  videoWaveformOverlay: {
    position: "absolute",
    left: 4,
    right: 4,
    bottom: 2,
    height: 18,
    justifyContent: "flex-end",
    overflow: "hidden",
    zIndex: 2,
  },
  videoBackdropBand: {
    width: "100%",
    height: 18,
    backgroundColor: "transparent",
    justifyContent: "flex-end",
    alignItems: "flex-end",
  },
  barsRow: {
    flexDirection: "row",
    alignItems: "center",
    height: "100%",
    width: "100%",
  },
  barsRowBottom: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 16,
    width: "100%",
  },
  waveBar: {
    width: 2.0,
    borderRadius: 1,
  },
  denoiseBadge: {
    position: "absolute",
    top: 2,
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "rgba(6, 78, 59, 0.85)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.4)",
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
    zIndex: 4,
  },
  denoiseBadgeText: {
    color: "#6EE7B7",
    fontSize: 8,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  videoDenoiseTag: {
    position: "absolute",
    top: 2,
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: 2,
    zIndex: 4,
  },
  videoDenoiseTagText: {
    color: "#10B981",
    fontSize: 7,
    fontWeight: "800",
  },
  videoMutedTag: {
    position: "absolute",
    top: 2,
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: "rgba(15, 23, 42, 0.75)",
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: 2,
    zIndex: 4,
  },
  videoMutedTagText: {
    color: "#8E8E93",
    fontSize: 7,
    fontWeight: "700",
  },
  audioLoadingOverlay: {
    position: "absolute",
    left: 4,
    right: 4,
    top: 4,
    bottom: 4,
    justifyContent: "center",
    overflow: "hidden",
    zIndex: 1,
  },
  videoLoadingOverlay: {
    position: "absolute",
    left: 4,
    right: 4,
    bottom: 2,
    height: 12,
    justifyContent: "flex-end",
    overflow: "hidden",
    zIndex: 1,
  },
  loadingPulseRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    opacity: 0.85,
    paddingBottom: 2,
  },
  loadingAudioText: {
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  shimmerBarsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 1.5,
    marginLeft: 2,
  },
  loadingBar: {
    width: 2,
    borderRadius: 1,
  },
});

export const TimelineClipWaveform = React.memo(TimelineClipWaveformComponent);
export default TimelineClipWaveform;
