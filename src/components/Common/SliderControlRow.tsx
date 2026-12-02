import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  StyleProp,
  ViewStyle,
  Platform,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { TactileTouchable } from "./TactileTouchable";
import Slider from "@react-native-community/slider";

if (Platform.OS === "web" && typeof document !== "undefined") {
  const styleId = "capcut-slider-styles";
  if (!document.getElementById(styleId)) {
    const styleEl = document.createElement("style");
    styleEl.id = styleId;
    styleEl.textContent = `
      .capcut-thin-slider {
        -webkit-appearance: none;
        appearance: none;
        width: 100%;
        height: 18px;
        background-color: transparent !important;
        background-repeat: no-repeat !important;
        background-size: 100% 2px !important;
        background-position: center !important;
        outline: none;
        margin: 0;
        padding: 0;
        cursor: pointer;
      }
      .capcut-thin-slider:focus,
      .capcut-thin-slider:active {
        outline: none;
        background-size: 100% 2px !important;
      }
      .capcut-thin-slider::-webkit-slider-runnable-track {
        height: 2px !important;
        max-height: 2px !important;
        border-radius: 1px;
        background: transparent !important;
        border: none;
      }
      .capcut-thin-slider::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: #FFFFFF;
        margin-top: -4px;
        cursor: pointer;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
        border: none;
      }
      .capcut-thin-slider::-webkit-slider-thumb:active {
        width: 10px;
        height: 10px;
        background: #FFFFFF;
      }
      .capcut-thin-slider::-moz-range-track {
        height: 2px !important;
        max-height: 2px !important;
        border-radius: 1px;
        background: transparent !important;
        border: none;
      }
      .capcut-thin-slider::-moz-range-thumb {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: #FFFFFF;
        border: none;
        cursor: pointer;
      }
      .capcut-thin-slider::-moz-range-thumb:active {
        width: 10px;
        height: 10px;
        background: #FFFFFF;
      }
    `;
    document.head.appendChild(styleEl);
  }
}

export interface SliderControlRowProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  formatValue?: (val: number) => string;
  icon?: keyof typeof Ionicons.glyphMap;
  onValueChange: (val: number) => void;
  onValueChangeComplete?: (val: number) => void;
  onReset?: () => void;
  defaultValue?: number;
  style?: StyleProp<ViewStyle>;
}

// Precision-safe step snapper that eliminates IEEE 754 floating point drift
const snapToStep = (
  val: number,
  minVal: number,
  maxVal: number,
  stepVal?: number,
): number => {
  const clamped = Math.max(minVal, Math.min(maxVal, val));
  if (!stepVal || stepVal <= 0) {
    return parseFloat(clamped.toFixed(2));
  }
  const steps = Math.round((clamped - minVal) / stepVal);
  const rawSnapped = minVal + steps * stepVal;
  const bounded = Math.max(minVal, Math.min(maxVal, rawSnapped));
  const precision = stepVal < 1 ? Math.max(1, (stepVal.toString().split(".")[1] || "").length) : 0;
  return parseFloat(bounded.toFixed(precision));
};

export function SliderControlRow({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
  formatValue,
  icon,
  onValueChange,
  onValueChangeComplete,
  onReset,
  defaultValue,
  style,
}: SliderControlRowProps) {
  const [localVal, setLocalVal] = useState<number>(() =>
    snapToStep(value, min, max, step),
  );
  const isDraggingRef = useRef<boolean>(false);
  const latestValueRef = useRef<number>(value);
  const lastCommittedValueRef = useRef<number>(value);
  const lastEmitTimeRef = useRef<number>(0);
  const lastDragEndTimeRef = useRef<number>(0);
  const throttleTimerRef = useRef<any>(null);
  const webTrackRef = useRef<any>(null);
  const [nativeDragStartVal, setNativeDragStartVal] = useState<number | null>(null);
  const touchRafRef = useRef<number | null>(null);
  const touchStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    rectLeft: number;
    rectWidth: number;
    intent: "undecided" | "drag" | "scroll";
    lastVal: number;
    latestClientX: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    rectLeft: 0,
    rectWidth: 0,
    intent: "undecided",
    lastVal: localVal,
    latestClientX: 0,
  });

  const computeTouchValue = (clientX: number, rectLeft?: number, rectWidth?: number): number => {
    let left = rectLeft ?? 0;
    let width = rectWidth ?? 0;
    if (width <= 0) {
      const el = webTrackRef.current;
      if (!el || typeof el.getBoundingClientRect !== "function") return localVal;
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width <= 0) return localVal;
      left = rect.left;
      width = rect.width;
    }
    const ratio = Math.max(0, Math.min(1, (clientX - left) / width));
    return snapToStep(min + ratio * (max - min), min, max, step);
  };

  // Clean up any pending throttle timer or touch RAF on unmount
  useEffect(() => {
    return () => {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      if (touchRafRef.current !== null) {
        cancelAnimationFrame(touchRafRef.current);
        touchRafRef.current = null;
      }
    };
  }, []);

  // Sync internal slider value only when user is NOT dragging & not from stale backlog
  useEffect(() => {
    if (isDraggingRef.current) return;
    if (value === lastCommittedValueRef.current) return;

    const timeSinceDragEnd = Date.now() - lastDragEndTimeRef.current;
    if (timeSinceDragEnd < 600) {
      return;
    }

    const snapped = snapToStep(value, min, max, step);
    setLocalVal(snapped);
    latestValueRef.current = snapped;
    lastCommittedValueRef.current = snapped;
  }, [value, min, max, step]);

  const handleChange = useCallback(
    (raw: number) => {
      const snapped = snapToStep(raw, min, max, step);
      latestValueRef.current = snapped;
      setLocalVal(snapped);

      const now = Date.now();
      const elapsed = now - lastEmitTimeRef.current;

      if (elapsed >= 40) {
        lastEmitTimeRef.current = now;
        if (throttleTimerRef.current) {
          clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = null;
        }
        onValueChange(snapped);
      } else if (!throttleTimerRef.current) {
        throttleTimerRef.current = setTimeout(() => {
          throttleTimerRef.current = null;
          lastEmitTimeRef.current = Date.now();
          if (isDraggingRef.current) {
            onValueChange(latestValueRef.current);
          }
        }, 40 - elapsed);
      }
    },
    [min, max, step, onValueChange],
  );

  const handleComplete = useCallback(
    (raw?: number) => {
      isDraggingRef.current = false;
      lastDragEndTimeRef.current = Date.now();

      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }

      const finalVal =
        typeof raw === "number" && !isNaN(raw)
          ? snapToStep(raw, min, max, step)
          : latestValueRef.current;

      latestValueRef.current = finalVal;
      lastCommittedValueRef.current = finalVal;
      lastEmitTimeRef.current = Date.now();

      setLocalVal(finalVal);
      onValueChange(finalVal);
      onValueChangeComplete?.(finalVal);
    },
    [min, max, step, onValueChange, onValueChangeComplete],
  );

  const displayVal = formatValue
    ? formatValue(localVal)
    : `${Math.round(localVal)}${unit}`;
  const canReset =
    onReset ||
    (defaultValue !== undefined && Math.abs(localVal - defaultValue) > 0.001);

  const rangePercent =
    max > min
      ? Math.max(0, Math.min(100, ((localVal - min) / (max - min)) * 100))
      : 0;

  return (
    <View style={[styles.container, style]}>
      <View style={styles.labelRow}>
        <View style={styles.titleWrapper}>
          {icon && (
            <Ionicons
              name={icon}
              size={12}
              color="#8E8E93"
              style={styles.labelIcon}
            />
          )}
          <Text style={styles.labelText}>{label}</Text>
        </View>

        <View style={styles.valueRow}>
          <View style={styles.valueBadge}>
            <Text style={styles.valueText}>{displayVal}</Text>
          </View>
          {canReset && (
            <TactileTouchable
              onPress={() => {
                if (onReset) onReset();
                else if (defaultValue !== undefined) {
                  handleChange(defaultValue);
                  handleComplete(defaultValue);
                }
              }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.resetBtn}
              accessibilityLabel={`Reset ${label}`}
              accessibilityRole="button"
            >
              <Ionicons name="refresh-outline" size={12} color="#FFFFFF" />
            </TactileTouchable>
          )}
        </View>
      </View>

      <View
        ref={webTrackRef}
        style={[
          styles.sliderWrapper,
          Platform.OS === "web" ? ({ touchAction: "pan-y" } as any) : null,
        ]}
        {...(Platform.OS === "web"
          ? {
              onTouchStart: (e: any) => {
                const touch = e.nativeEvent?.touches?.[0] || e.touches?.[0];
                if (!touch) return;
                const rect =
                  webTrackRef.current &&
                  typeof webTrackRef.current.getBoundingClientRect === "function"
                    ? webTrackRef.current.getBoundingClientRect()
                    : null;
                touchStateRef.current = {
                  active: true,
                  startX: touch.clientX,
                  startY: touch.clientY,
                  rectLeft: rect?.left ?? 0,
                  rectWidth: rect?.width ?? 0,
                  intent: "undecided",
                  lastVal: localVal,
                  latestClientX: touch.clientX,
                };
              },
              onTouchMove: (e: any) => {
                const st = touchStateRef.current;
                if (!st.active || st.intent === "scroll") return;
                const touch = e.nativeEvent?.touches?.[0] || e.touches?.[0];
                if (!touch) return;
                st.latestClientX = touch.clientX;
                const dx = touch.clientX - st.startX;
                const dy = touch.clientY - st.startY;
                if (st.intent === "undecided") {
                  if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
                  if (Math.abs(dy) >= Math.abs(dx)) {
                    st.intent = "scroll";
                    return;
                  }
                  st.intent = "drag";
                  isDraggingRef.current = true;
                }
                if (touchRafRef.current === null) {
                  touchRafRef.current = requestAnimationFrame(() => {
                    touchRafRef.current = null;
                    const cur = touchStateRef.current;
                    if (!cur.active || cur.intent !== "drag") return;
                    const nextVal = computeTouchValue(
                      cur.latestClientX,
                      cur.rectLeft,
                      cur.rectWidth,
                    );
                    if (nextVal !== cur.lastVal) {
                      cur.lastVal = nextVal;
                      handleChange(nextVal);
                    }
                  });
                }
              },
              onTouchEnd: (e: any) => {
                if (touchRafRef.current !== null) {
                  cancelAnimationFrame(touchRafRef.current);
                  touchRafRef.current = null;
                }
                const st = touchStateRef.current;
                if (!st.active) return;
                st.active = false;
                if (st.intent === "scroll") return;
                if (st.intent === "undecided") {
                  const touch =
                    e.nativeEvent?.changedTouches?.[0] || e.changedTouches?.[0];
                  if (touch) {
                    const tappedVal = computeTouchValue(
                      touch.clientX,
                      st.rectLeft,
                      st.rectWidth,
                    );
                    handleChange(tappedVal);
                    handleComplete(tappedVal);
                  }
                } else {
                  const finalVal = computeTouchValue(
                    st.latestClientX,
                    st.rectLeft,
                    st.rectWidth,
                  );
                  st.lastVal = finalVal;
                  handleComplete(finalVal);
                }
              },
              onTouchCancel: () => {
                if (touchRafRef.current !== null) {
                  cancelAnimationFrame(touchRafRef.current);
                  touchRafRef.current = null;
                }
                touchStateRef.current.active = false;
                touchStateRef.current.intent = "scroll";
                isDraggingRef.current = false;
              },
            }
          : {})}
      >
        {Platform.OS === "web" ? (
          <input
            type="range"
            className="capcut-thin-slider"
            min={min}
            max={max}
            step={step || 1}
            value={localVal}
            onMouseDown={() => {
              isDraggingRef.current = true;
            }}
            onChange={(e: any) => {
              const raw = parseFloat(e.target.value);
              if (!isNaN(raw)) {
                handleChange(raw);
              }
            }}
            onInput={(e: any) => {
              const raw = parseFloat(e.target.value);
              if (!isNaN(raw)) {
                handleChange(raw);
              }
            }}
            onMouseUp={(e: any) => {
              const raw = parseFloat(e.target.value);
              handleComplete(!isNaN(raw) ? raw : undefined);
            }}
            style={
              {
                width: "100%",
                height: 18,
                cursor: "pointer",
                touchAction: "pan-y",
                backgroundImage: `linear-gradient(to right, #FFFFFF 0%, #FFFFFF ${rangePercent}%, #27272A ${rangePercent}%, #27272A 100%)`,
                backgroundRepeat: "no-repeat",
                backgroundSize: "100% 2px",
                backgroundPosition: "center",
                backgroundColor: "transparent",
                outline: "none",
                margin: 0,
                padding: 0,
              } as any
            }
          />
        ) : (
          <Slider
            value={nativeDragStartVal !== null ? nativeDragStartVal : localVal}
            minimumValue={min}
            maximumValue={max}
            step={step}
            minimumTrackTintColor="#FFFFFF"
            maximumTrackTintColor="#27272A"
            thumbTintColor="#FFFFFF"
            onSlidingStart={() => {
              setNativeDragStartVal(localVal);
              isDraggingRef.current = true;
            }}
            onValueChange={handleChange}
            onSlidingComplete={(val) => {
              setNativeDragStartVal(null);
              handleComplete(val);
            }}
            style={styles.slider}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
    zIndex: 2,
  },
  titleWrapper: {
    flexDirection: "row",
    alignItems: "center",
  },
  labelIcon: {
    marginRight: 4,
  },
  labelText: {
    color: "#E4E4E7",
    fontSize: 10.5,
    fontWeight: "400",
  },
  valueRow: {
    flexDirection: "row",
    alignItems: "center",
    zIndex: 2,
  },
  valueBadge: {
    backgroundColor: "#141416",
    borderWidth: 1,
    borderColor: "#26262B",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 3,
  },
  valueText: {
    color: "#FFFFFF",
    fontSize: 9.5,
    fontWeight: "400",
  },
  resetBtn: {
    marginLeft: 6,
    width: 22,
    height: 22,
    borderRadius: 4,
    backgroundColor: "#18181A",
    borderWidth: 1,
    borderColor: "#00E5FF",
    alignItems: "center",
    justifyContent: "center",
  },
  sliderWrapper: {
    height: 18,
    justifyContent: "center",
    zIndex: 1,
  },
  slider: {
    width: "100%",
    height: 18,
  },
});

