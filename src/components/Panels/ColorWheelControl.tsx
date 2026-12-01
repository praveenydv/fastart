import React, { useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  PanResponder,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  RadialGradient,
  Stop,
  Line,
  Path,
} from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { TactileTouchable as TouchableOpacity } from '../Common/TactileTouchable';
import { CompactSliderInput } from '../Common/CompactSliderInput';
import { ColorWheelValue } from '../../types/project';

export interface ColorWheelControlProps {
  label: string;
  value: ColorWheelValue;
  onChange: (next: ColorWheelValue) => void;
  onReset: () => void;
  onDragStateChange?: (dragging: boolean) => void;
  size?: number;
}

const WHEEL_SEGMENTS = 18;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeWedge(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
}

export const ColorWheelControl = React.memo(function ColorWheelControl({
  label,
  value,
  onChange,
  onReset,
  onDragStateChange,
  size = 112,
}: ColorWheelControlProps) {
  const radius = size / 2;
  const maxOffset = radius - 8;
  const valueRef = useRef(value);
  valueRef.current = value;

  const isModified =
    (value.x || 0) !== 0 || (value.y || 0) !== 0 || (value.luma || 0) !== 0;

  const updateFromLocalCoords = (lx: number, ly: number) => {
    const dx = lx - radius;
    const dy = ly - radius;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxOffset);
    const angle = Math.atan2(dy, dx);
    const nx = Math.round(((Math.cos(angle) * clampedDist) / maxOffset) * 100);
    const ny = Math.round(((Math.sin(angle) * clampedDist) / maxOffset) * 100);

    onChange({
      ...valueRef.current,
      x: Math.max(-100, Math.min(100, nx)),
      y: Math.max(-100, Math.min(100, ny)),
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        onDragStateChange?.(true);
        const { locationX, locationY } = evt.nativeEvent;
        updateFromLocalCoords(locationX, locationY);
      },
      onPanResponderMove: (evt) => {
        const { locationX, locationY } = evt.nativeEvent;
        updateFromLocalCoords(locationX, locationY);
      },
      onPanResponderRelease: () => {
        onDragStateChange?.(false);
      },
      onPanResponderTerminate: () => {
        onDragStateChange?.(false);
      },
    }),
  ).current;

  const wedges = useMemo(() => {
    const list: { d: string; color: string }[] = [];
    const step = 360 / WHEEL_SEGMENTS;
    for (let i = 0; i < WHEEL_SEGMENTS; i++) {
      const a0 = i * step - step / 2;
      const a1 = a0 + step + 0.8; // slight overlap avoids hairline seams
      const hue = Math.round((360 - i * step) % 360);
      list.push({
        d: describeWedge(radius, radius, radius - 2, a0, a1),
        color: `hsl(${hue}, 82%, 52%)`,
      });
    }
    return list;
  }, [radius]);

  const puckX = radius + ((value.x || 0) / 100) * maxOffset;
  const puckY = radius + ((value.y || 0) / 100) * maxOffset;
  const puckHue = Math.round(((Math.atan2(-(value.y || 0), value.x || 0) * 180) / Math.PI + 360) % 360);
  const puckSat = Math.min(100, Math.round(Math.hypot(value.x || 0, value.y || 0)));
  const puckFill = puckSat > 3 ? `hsl(${puckHue}, 90%, 62%)` : '#FFFFFF';

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={[styles.label, isModified && styles.labelActive]}>{label}</Text>
        <TouchableOpacity
          onPress={onReset}
          disabled={!isModified}
          style={[styles.resetIconBtn, !isModified && { opacity: 0.3 }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="refresh" size={11} color="#A1A1AA" />
        </TouchableOpacity>
      </View>

      <View
        style={[styles.wheelWrap, { width: size, height: size, borderRadius: radius }]}
        {...panResponder.panHandlers}
      >
        <Svg width={size} height={size}>
          <Defs>
            <RadialGradient id={`centerFade-${label}`} cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor="#18181B" stopOpacity="0.96" />
              <Stop offset="45%" stopColor="#18181B" stopOpacity="0.52" />
              <Stop offset="100%" stopColor="#18181B" stopOpacity="0.06" />
            </RadialGradient>
            <LinearGradient id={`ringBorder-${label}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
              <Stop offset="100%" stopColor="rgba(255,255,255,0.08)" />
            </LinearGradient>
          </Defs>

          {wedges.map((w, idx) => (
            <Path key={idx} d={w.d} fill={w.color} />
          ))}

          <Circle
            cx={radius}
            cy={radius}
            r={radius - 2}
            fill={`url(#centerFade-${label})`}
            stroke={`url(#ringBorder-${label})`}
            strokeWidth={1.5}
          />

          {/* Subtle crosshair */}
          <Line
            x1={radius}
            y1={8}
            x2={radius}
            y2={size - 8}
            stroke="rgba(255,255,255,0.14)"
            strokeWidth={1}
          />
          <Line
            x1={8}
            y1={radius}
            x2={size - 8}
            y2={radius}
            stroke="rgba(255,255,255,0.14)"
            strokeWidth={1}
          />

          {/* Offset vector line */}
          {puckSat > 3 && (
            <Line
              x1={radius}
              y1={radius}
              x2={puckX}
              y2={puckY}
              stroke="rgba(255,255,255,0.55)"
              strokeWidth={1.2}
            />
          )}

          {/* Control puck */}
          <Circle
            cx={puckX}
            cy={puckY}
            r={6.5}
            fill={puckFill}
            stroke="#FFFFFF"
            strokeWidth={1.75}
          />
        </Svg>
      </View>

      <View style={styles.lumaWrap}>
        <CompactSliderInput
          label="Luma"
          value={value.luma || 0}
          min={-100}
          max={100}
          step={1}
          decimals={0}
          defaultValue={0}
          accentColor="#E4E4E7"
          showSteppers={false}
          onDragStart={() => onDragStateChange?.(true)}
          onDragEnd={() => onDragStateChange?.(false)}
          onChange={(val) =>
            onChange({
              ...value,
              luma: Math.round(val),
            })
          }
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minWidth: 118,
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.07)',
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  headerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  label: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  labelActive: {
    color: '#F59E0B',
  },
  resetIconBtn: {
    padding: 2,
  },
  wheelWrap: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#18181B',
  },
  lumaWrap: {
    width: '100%',
    marginTop: 6,
  },
});
