import React, { useState, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  PanResponder,
  LayoutChangeEvent,
} from 'react-native';
import Svg, {
  Defs,
  LinearGradient,
  Stop,
  Line,
  Path,
  Circle,
} from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { TactileTouchable as TouchableOpacity } from '../Common/TactileTouchable';
import {
  CurvePoint,
  ToneCurveChannel,
  ToneCurvesConfig,
} from '../../types/project';
import {
  DEFAULT_CURVE_POINTS,
  evaluateMonotoneSpline,
  isChannelCurveModified,
  sortAndClampCurvePoints,
} from '../../utils/toneCurve';

export interface ToneCurveGraphProps {
  curves: ToneCurvesConfig;
  onChange: (next: ToneCurvesConfig) => void;
  onDragStateChange?: (dragging: boolean) => void;
}

const CHANNELS: { id: ToneCurveChannel; label: string; color: string }[] = [
  { id: 'rgb', label: 'RGB', color: '#F4F4F5' },
  { id: 'r', label: 'Red', color: '#EF4444' },
  { id: 'g', label: 'Green', color: '#22C55E' },
  { id: 'b', label: 'Blue', color: '#3B82F6' },
];

const CURVE_PRESETS: { id: string; label: string; pts: CurvePoint[] }[] = [
  {
    id: 'linear',
    label: 'Linear',
    pts: DEFAULT_CURVE_POINTS,
  },
  {
    id: 'scurve',
    label: 'S-Curve',
    pts: [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.19 },
      { x: 0.75, y: 0.82 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: 'matte',
    label: 'Matte Lift',
    pts: [
      { x: 0, y: 0.09 },
      { x: 0.25, y: 0.27 },
      { x: 0.75, y: 0.76 },
      { x: 1, y: 0.96 },
    ],
  },
  {
    id: 'punch',
    label: 'Punch',
    pts: [
      { x: 0.04, y: 0 },
      { x: 0.28, y: 0.17 },
      { x: 0.72, y: 0.85 },
      { x: 0.96, y: 1 },
    ],
  },
];

const GRAPH_HEIGHT = 176;
const PAD = 10;

function buildSvgCurvePaths(
  points: CurvePoint[],
  innerW: number,
  innerH: number,
): { linePath: string; areaPath: string } {
  const samples = 60;
  let linePath = '';
  let areaPath = '';
  for (let i = 0; i <= samples; i++) {
    const nx = i / samples;
    const ny = evaluateMonotoneSpline(points, nx);
    const px = PAD + nx * innerW;
    const py = PAD + (1 - ny) * innerH;
    if (i === 0) {
      linePath = `M ${px.toFixed(1)} ${py.toFixed(1)}`;
      areaPath = `M ${px.toFixed(1)} ${(PAD + innerH).toFixed(1)} L ${px.toFixed(1)} ${py.toFixed(1)}`;
    } else {
      linePath += ` L ${px.toFixed(1)} ${py.toFixed(1)}`;
      areaPath += ` L ${px.toFixed(1)} ${py.toFixed(1)}`;
    }
  }
  areaPath += ` L ${(PAD + innerW).toFixed(1)} ${(PAD + innerH).toFixed(1)} Z`;
  return { linePath, areaPath };
}

export const ToneCurveGraph = React.memo(function ToneCurveGraph({
  curves,
  onChange,
  onDragStateChange,
}: ToneCurveGraphProps) {
  const [activeChannel, setActiveChannel] = useState<ToneCurveChannel>('rgb');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [graphWidth, setGraphWidth] = useState<number>(280);

  const innerW = Math.max(120, graphWidth - PAD * 2);
  const innerH = GRAPH_HEIGHT - PAD * 2;

  const activePoints = useMemo(
    () => sortAndClampCurvePoints(curves[activeChannel]),
    [curves, activeChannel],
  );

  const stateRef = useRef({
    activeChannel,
    curves,
    activePoints,
    innerW,
    innerH,
    selectedIdx,
  });
  stateRef.current = {
    activeChannel,
    curves,
    activePoints,
    innerW,
    innerH,
    selectedIdx,
  };

  const dragIdxRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ idx: number; time: number } | null>(null);

  const commitChannelPoints = (ch: ToneCurveChannel, pts: CurvePoint[]) => {
    const cleaned = sortAndClampCurvePoints(pts);
    onChange({
      ...stateRef.current.curves,
      [ch]: cleaned,
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        onDragStateChange?.(true);
        const { locationX, locationY } = evt.nativeEvent;
        const { activeChannel: ch, activePoints: pts, innerW: iw, innerH: ih } = stateRef.current;

        const nx = Math.max(0, Math.min(1, (locationX - PAD) / iw));
        const ny = Math.max(0, Math.min(1, 1 - (locationY - PAD) / ih));

        // Hit-test existing control points (18px radius)
        let hitIdx = -1;
        let bestDist = 19;
        for (let i = 0; i < pts.length; i++) {
          const px = PAD + pts[i].x * iw;
          const py = PAD + (1 - pts[i].y) * ih;
          const d = Math.hypot(locationX - px, locationY - py);
          if (d < bestDist) {
            bestDist = d;
            hitIdx = i;
          }
        }

        if (hitIdx >= 0) {
          const now = Date.now();
          if (
            lastTapRef.current &&
            lastTapRef.current.idx === hitIdx &&
            now - lastTapRef.current.time < 280 &&
            hitIdx > 0 &&
            hitIdx < pts.length - 1
          ) {
            // Double-tap removes interior point
            const nextPts = pts.filter((_, i) => i !== hitIdx);
            dragIdxRef.current = null;
            setSelectedIdx(null);
            lastTapRef.current = null;
            commitChannelPoints(ch, nextPts);
            return;
          }
          lastTapRef.current = { idx: hitIdx, time: now };
          dragIdxRef.current = hitIdx;
          setSelectedIdx(hitIdx);
        } else {
          // Insert new point sorted by x
          const clampedX = Math.max(0.02, Math.min(0.98, nx));
          const newPt: CurvePoint = { x: clampedX, y: ny };
          const nextPts = [...pts, newPt].sort((a, b) => a.x - b.x);
          const insertedIdx = nextPts.findIndex((p) => p === newPt);
          dragIdxRef.current = insertedIdx;
          setSelectedIdx(insertedIdx);
          lastTapRef.current = null;
          commitChannelPoints(ch, nextPts);
        }
      },
      onPanResponderMove: (evt) => {
        const idx = dragIdxRef.current;
        if (idx === null || idx < 0) return;
        const { locationX, locationY } = evt.nativeEvent;
        const { activeChannel: ch, activePoints: pts, innerW: iw, innerH: ih } = stateRef.current;
        if (idx >= pts.length) return;

        const rawX = Math.max(0, Math.min(1, (locationX - PAD) / iw));
        const rawY = Math.max(0, Math.min(1, 1 - (locationY - PAD) / ih));

        const minX = idx === 0 ? 0 : pts[idx - 1].x + 0.02;
        const maxX = idx === pts.length - 1 ? 1 : pts[idx + 1].x - 0.02;
        const clampedX = Math.max(minX, Math.min(maxX, rawX));

        const nextPts = pts.map((p, i) =>
          i === idx ? { x: clampedX, y: rawY } : p,
        );
        commitChannelPoints(ch, nextPts);
      },
      onPanResponderRelease: () => {
        dragIdxRef.current = null;
        onDragStateChange?.(false);
      },
      onPanResponderTerminate: () => {
        dragIdxRef.current = null;
        onDragStateChange?.(false);
      },
    }),
  ).current;

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 40 && Math.abs(w - graphWidth) > 1) {
      setGraphWidth(w);
    }
  };

  const activeDef = CHANNELS.find((c) => c.id === activeChannel)!;
  const activeModified = isChannelCurveModified(curves[activeChannel]);
  const selectedPoint =
    selectedIdx !== null && selectedIdx < activePoints.length
      ? activePoints[selectedIdx]
      : null;
  const canDeleteSelected =
    selectedIdx !== null && selectedIdx > 0 && selectedIdx < activePoints.length - 1;

  const { linePath, areaPath } = useMemo(
    () => buildSvgCurvePaths(activePoints, innerW, innerH),
    [activePoints, innerW, innerH],
  );

  const ghostPaths = useMemo(() => {
    return CHANNELS.filter(
      (c) => c.id !== activeChannel && isChannelCurveModified(curves[c.id]),
    ).map((c) => ({
      id: c.id,
      color: c.color,
      path: buildSvgCurvePaths(sortAndClampCurvePoints(curves[c.id]), innerW, innerH).linePath,
    }));
  }, [curves, activeChannel, innerW, innerH]);

  return (
    <View style={styles.container}>
      {/* Channel Selector + Actions */}
      <View style={styles.topRow}>
        <View style={styles.channelRow}>
          {CHANNELS.map((ch) => {
            const isSel = ch.id === activeChannel;
            const mod = isChannelCurveModified(curves[ch.id]);
            return (
              <TouchableOpacity
                key={ch.id}
                style={[
                  styles.channelPill,
                  isSel && {
                    backgroundColor: 'rgba(255,255,255,0.12)',
                    borderColor: ch.color,
                  },
                ]}
                onPress={() => {
                  setActiveChannel(ch.id);
                  setSelectedIdx(null);
                }}
                activeOpacity={0.75}
              >
                <View style={[styles.channelDot, { backgroundColor: ch.color }]} />
                <Text style={[styles.channelText, isSel && { color: '#FFFFFF' }]}>
                  {ch.label}
                </Text>
                {mod && <View style={styles.modDot} />}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.graphActions}>
          {canDeleteSelected && (
            <TouchableOpacity
              style={styles.iconActionBtn}
              onPress={() => {
                const next = activePoints.filter((_, i) => i !== selectedIdx);
                setSelectedIdx(null);
                commitChannelPoints(activeChannel, next);
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="trash-outline" size={13} color="#F87171" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.resetChBtn, !activeModified && { opacity: 0.35 }]}
            disabled={!activeModified}
            onPress={() => {
              setSelectedIdx(null);
              commitChannelPoints(activeChannel, DEFAULT_CURVE_POINTS);
            }}
            activeOpacity={0.7}
          >
            <Ionicons name="refresh" size={12} color="#A1A1AA" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Interactive SVG Curve Graph */}
      <View
        style={styles.graphBox}
        onLayout={handleLayout}
        {...panResponder.panHandlers}
      >
        <Svg width={graphWidth} height={GRAPH_HEIGHT}>
          <Defs>
            <LinearGradient id={`curveGrad-${activeChannel}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={activeDef.color} stopOpacity="0.22" />
              <Stop offset="100%" stopColor={activeDef.color} stopOpacity="0.01" />
            </LinearGradient>
          </Defs>

          {/* 4x4 Studio Grid */}
          {[0.25, 0.5, 0.75].map((f) => (
            <React.Fragment key={f}>
              <Line
                x1={PAD + f * innerW}
                y1={PAD}
                x2={PAD + f * innerW}
                y2={PAD + innerH}
                stroke="rgba(255,255,255,0.07)"
                strokeWidth={1}
              />
              <Line
                x1={PAD}
                y1={PAD + f * innerH}
                x2={PAD + innerW}
                y2={PAD + f * innerH}
                stroke="rgba(255,255,255,0.07)"
                strokeWidth={1}
              />
            </React.Fragment>
          ))}

          {/* Identity Baseline */}
          <Line
            x1={PAD}
            y1={PAD + innerH}
            x2={PAD + innerW}
            y2={PAD}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth={1}
            strokeDasharray="3,3"
          />

          {/* Ghost Curves for other active channels */}
          {ghostPaths.map((g) => (
            <Path
              key={g.id}
              d={g.path}
              fill="none"
              stroke={g.color}
              strokeOpacity={0.3}
              strokeWidth={1.5}
            />
          ))}

          {/* Shaded Area + Active Spline */}
          <Path d={areaPath} fill={`url(#curveGrad-${activeChannel})`} />
          <Path
            d={linePath}
            fill="none"
            stroke={activeDef.color}
            strokeWidth={2.2}
          />

          {/* Control Points */}
          {activePoints.map((pt, idx) => {
            const cx = PAD + pt.x * innerW;
            const cy = PAD + (1 - pt.y) * innerH;
            const isSel = idx === selectedIdx;
            return (
              <Circle
                key={idx}
                cx={cx}
                cy={cy}
                r={isSel ? 6 : 4.5}
                fill={isSel ? activeDef.color : '#18181B'}
                stroke="#FFFFFF"
                strokeWidth={isSel ? 2 : 1.6}
              />
            );
          })}
        </Svg>

        {/* Live In/Out Coordinate Readout */}
        <View style={styles.readoutBadge} pointerEvents="none">
          <Text style={styles.readoutText}>
            {selectedPoint
              ? `In ${Math.round(selectedPoint.x * 255)} · Out ${Math.round(selectedPoint.y * 255)}`
              : 'Tap to add · Double-tap point to remove'}
          </Text>
        </View>
      </View>

      {/* Quick Curve Presets */}
      <View style={styles.presetRow}>
        {CURVE_PRESETS.map((p) => (
          <TouchableOpacity
            key={p.id}
            style={styles.presetChip}
            onPress={() => {
              setSelectedIdx(null);
              commitChannelPoints(activeChannel, p.pts);
            }}
            activeOpacity={0.75}
          >
            <Text style={styles.presetChipText}>{p.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  channelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  channelDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  channelText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  modDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#F59E0B',
  },
  graphActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  iconActionBtn: {
    padding: 5,
    borderRadius: 6,
    backgroundColor: 'rgba(248, 113, 113, 0.14)',
  },
  resetChBtn: {
    padding: 5,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  graphBox: {
    width: '100%',
    height: GRAPH_HEIGHT,
    backgroundColor: '#111114',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
    position: 'relative',
  },
  readoutBadge: {
    position: 'absolute',
    bottom: 6,
    right: 8,
    backgroundColor: 'rgba(9, 9, 11, 0.78)',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  readoutText: {
    color: '#A1A1AA',
    fontSize: 9.5,
    fontWeight: '500',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  presetChipText: {
    color: '#D4D4D8',
    fontSize: 10.5,
    fontWeight: '600',
  },
});
