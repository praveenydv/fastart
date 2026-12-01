import React, { useMemo, useRef, useLayoutEffect } from "react";
import { View, Text, Platform } from "react-native";
import { styles } from "./TimelineStyles";

export interface TimelineRulerProps {
  width: number;
  height?: number;
  ticks: { time: number; label: string; isMajor: boolean }[];
  pxPerSec: number;
  beatMarkers?: number[];
}

const RULER_HEIGHT = 24;
const RULER_TILE_WIDTH = 1536;

const WebRulerCanvasTile: React.FC<{
  tileStartX: number;
  tileWidth: number;
  height: number;
  ticks: { time: number; label: string; isMajor: boolean }[];
  pxPerSec: number;
  beatMarkers?: number[];
}> = React.memo(({ tileStartX, tileWidth, height, ticks, pxPerSec, beatMarkers }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(tileWidth * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, tileWidth, height);

    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.font = "400 8.5px monospace";

    for (let i = 0; i < ticks.length; i++) {
      const tk = ticks[i];
      const absX = Math.round(tk.time * pxPerSec);
      const localX = absX - tileStartX;
      if (localX < -48 || localX > tileWidth + 4) continue;

      ctx.fillStyle = tk.isMajor ? "#52525B" : "#27272A";
      ctx.fillRect(localX, 0, 1, tk.isMajor ? 7 : 4);

      if (tk.label) {
        ctx.fillStyle = tk.isMajor ? "#A1A1AA" : "#71717A";
        ctx.fillText(tk.label, localX + 2, 6);
      }
    }

    if (beatMarkers && beatMarkers.length > 0) {
      ctx.fillStyle = "#FFE600";
      for (let i = 0; i < beatMarkers.length; i++) {
        const localBeatX = Math.round(beatMarkers[i] * pxPerSec) - tileStartX;
        if (localBeatX < -6 || localBeatX > tileWidth + 6) continue;
        ctx.beginPath();
        ctx.arc(localBeatX, 6, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [tileStartX, tileWidth, height, ticks, pxPerSec, beatMarkers]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute",
        left: tileStartX,
        top: 0,
        width: tileWidth,
        height,
        display: "block",
        pointerEvents: "none",
      }}
    />
  );
});
WebRulerCanvasTile.displayName = "WebRulerCanvasTile";

const TimelineWebRuler: React.FC<{
  width: number;
  height: number;
  ticks: { time: number; label: string; isMajor: boolean }[];
  pxPerSec: number;
  beatMarkers?: number[];
}> = React.memo(({ width, height, ticks, pxPerSec, beatMarkers }) => {
  const span = useMemo(() => {
    let minX = width;
    let maxX = 0;
    for (let i = 0; i < ticks.length; i++) {
      const x = Math.round(ticks[i].time * pxPerSec);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    if (beatMarkers) {
      for (let i = 0; i < beatMarkers.length; i++) {
        const x = Math.round(beatMarkers[i] * pxPerSec);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (ticks.length === 0 && (!beatMarkers || beatMarkers.length === 0)) {
      return { startX: 0, endX: Math.min(width, RULER_TILE_WIDTH) };
    }
    const startX = Math.max(0, Math.floor((minX - 16) / RULER_TILE_WIDTH) * RULER_TILE_WIDTH);
    const endX = Math.min(Math.max(width, startX + 64), maxX + 96);
    return { startX, endX };
  }, [width, ticks, pxPerSec, beatMarkers]);

  const tiles = useMemo(() => {
    const out: { start: number; tileWidth: number }[] = [];
    for (let x = span.startX; x < span.endX; x += RULER_TILE_WIDTH) {
      out.push({
        start: x,
        tileWidth: Math.min(RULER_TILE_WIDTH, span.endX - x),
      });
    }
    return out;
  }, [span]);

  return (
    <>
      {tiles.map((t) => (
        <WebRulerCanvasTile
          key={t.start}
          tileStartX={t.start}
          tileWidth={t.tileWidth}
          height={height}
          ticks={ticks}
          pxPerSec={pxPerSec}
          beatMarkers={beatMarkers}
        />
      ))}
    </>
  );
});
TimelineWebRuler.displayName = "TimelineWebRuler";

const TimelineNativeRuler: React.FC<{
  ticks: { time: number; label: string; isMajor: boolean }[];
  pxPerSec: number;
  beatMarkers?: number[];
}> = React.memo(({ ticks, pxPerSec, beatMarkers }) => {
  return (
    <>
      {ticks.map((tk, i) => (
        <View
          key={`tick-${i}-${tk.time}`}
          style={[styles.tickWrapper, { left: Math.round(tk.time * pxPerSec) }]}
        >
          <View
            style={[
              styles.tickLine,
              tk.isMajor ? styles.tickLineMajor : null,
            ]}
          />
          <Text
            style={[
              styles.tickText,
              tk.isMajor && styles.tickTextMajor,
            ]}
          >
            {tk.label}
          </Text>
        </View>
      ))}
      {beatMarkers &&
        beatMarkers.map((beatTime, idx) => (
          <View
            key={`beat-${idx}`}
            style={{
              position: "absolute",
              left: Math.round(beatTime * pxPerSec) - 3,
              top: 3,
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: "#FFE600",
              zIndex: 10,
            }}
          />
        ))}
    </>
  );
});
TimelineNativeRuler.displayName = "TimelineNativeRuler";

export const TimelineRuler: React.FC<TimelineRulerProps> = ({
  width,
  height = RULER_HEIGHT,
  ticks,
  pxPerSec,
  beatMarkers,
}) => {
  if (Platform.OS === "web" && typeof document !== "undefined") {
    return (
      <TimelineWebRuler
        width={width}
        height={height}
        ticks={ticks}
        pxPerSec={pxPerSec}
        beatMarkers={beatMarkers}
      />
    );
  }
  return (
    <TimelineNativeRuler
      ticks={ticks}
      pxPerSec={pxPerSec}
      beatMarkers={beatMarkers}
    />
  );
};

export default React.memo(TimelineRuler);
