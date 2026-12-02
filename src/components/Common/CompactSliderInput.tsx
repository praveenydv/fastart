import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Platform,
  StyleProp,
  ViewStyle,
  TextStyle,
} from 'react-native';
import { TactileTouchable as TouchableOpacity } from './TactileTouchable';
import Slider from '@react-native-community/slider';
import Ionicons from '@expo/vector-icons/Ionicons';

if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const styleId = 'capcut-slider-styles';
  let styleEl = document.getElementById(styleId);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `
    .capcut-thin-slider {
      -webkit-appearance: none;
      appearance: none;
      width: 100%;
      height: 18px;
      touch-action: pan-y;
      background-color: transparent !important;
      background-repeat: no-repeat !important;
      background-size: 100% 2px !important;
      background-position: center !important;
      outline: none;
      margin: 0;
      padding: 0;
      cursor: pointer;
    }
    @media (pointer: coarse) {
      .capcut-thin-slider {
        height: 28px;
        pointer-events: none;
      }
      .capcut-thin-slider::-webkit-slider-thumb {
        width: 16px !important;
        height: 16px !important;
        margin-top: -7px !important;
      }
      .capcut-thin-slider::-moz-range-thumb {
        width: 16px !important;
        height: 16px !important;
      }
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
}

export interface CompactSliderInputProps {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;                  // e.g. '°', '%', 'px', 'x', 's'
  decimals?: number;              // decimal places (default derived from step)
  prefix?: string;                // e.g. '+' for positive values
  defaultValue?: number;          // enables reset button
  showReset?: boolean;
  showSteppers?: boolean;         // adds - and + stepper buttons flanking the slider
  accentColor?: string;
  icon?: React.ReactNode;
  hint?: string;
  layout?: 'stack' | 'inline';    // 'stack' (label + input on top, full-width slider below) or 'inline'
  labelWidth?: number;            // custom width for inline label
  labelStyle?: StyleProp<TextStyle>;
  inputWidth?: number;            // width of numeric input box (default ~48)
  containerStyle?: StyleProp<ViewStyle>;
  disabled?: boolean;
  onChange: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onReset?: () => void;
}

// Precision-safe step snapper that eliminates IEEE 754 floating point drift
const snapToStep = (
  val: number,
  minVal: number,
  maxVal: number,
  stepVal?: number,
  prec: number = 0,
): number => {
  const clamped = Math.max(minVal, Math.min(maxVal, val));
  if (!stepVal || stepVal <= 0) {
    return parseFloat(clamped.toFixed(prec));
  }
  const steps = Math.round((clamped - minVal) / stepVal);
  const rawSnapped = minVal + steps * stepVal;
  const bounded = Math.max(minVal, Math.min(maxVal, rawSnapped));
  return parseFloat(bounded.toFixed(prec));
};

export const CompactSliderInput: React.FC<CompactSliderInputProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  decimals,
  prefix = '',
  defaultValue,
  showReset,
  showSteppers = false,
  accentColor = '#FFFFFF',
  icon,
  hint,
  layout = 'stack',
  labelWidth,
  labelStyle,
  inputWidth = 48,
  containerStyle,
  disabled = false,
  onChange,
  onChangeEnd,
  onDragStart,
  onDragEnd,
  onReset,
}) => {
  // Determine appropriate decimal precision
  const precision =
    decimals !== undefined
      ? decimals
      : step < 1
      ? Math.max(1, (step.toString().split('.')[1] || '').length)
      : 0;

  const formatNumber = useCallback(
    (num: number): string => {
      if (isNaN(num)) return '0';
      return precision > 0 ? num.toFixed(precision) : Math.round(num).toString();
    },
    [precision],
  );

  const [localVal, setLocalVal] = useState<number>(() =>
    snapToStep(value, min, max, step, precision),
  );
  const [textVal, setTextVal] = useState<string>(() => formatNumber(value));
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);
  const latestValueRef = useRef<number>(value);
  const lastCommittedValueRef = useRef<number>(value);
  const lastEmitTimeRef = useRef<number>(0);
  const lastDragEndTimeRef = useRef<number>(0);
  const throttleTimerRef = useRef<any>(null);

  const inputRef = useRef<any>(null);
  const webTrackRef = useRef<any>(null);
  const [nativeDragStartVal, setNativeDragStartVal] = useState<number | null>(null);
  const touchRafRef = useRef<number | null>(null);
  const touchStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    rectLeft: number;
    rectWidth: number;
    intent: 'undecided' | 'drag' | 'scroll';
    lastVal: number;
    latestClientX: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    rectLeft: 0,
    rectWidth: 0,
    intent: 'undecided',
    lastVal: localVal,
    latestClientX: 0,
  });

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

  // Sync internal text & slider when external value changes and not actively dragging/focused
  useEffect(() => {
    // If user is focused on numeric input, do NOT overwrite
    if (isFocused) return;
    // If user is actively dragging, do NOT overwrite with lagging parent render
    if (isDraggingRef.current) return;

    // If incoming value matches our last committed value, we are already in sync
    if (value === lastCommittedValueRef.current) return;

    // Guard against delayed backlog renders from parent.
    // If drag ended less than 600ms ago, the parent is still flushing old queued state updates
    // that were initiated BEFORE drag ended. Do NOT let those past values overwrite the user's final value!
    const timeSinceDragEnd = Date.now() - lastDragEndTimeRef.current;
    if (timeSinceDragEnd < 600) {
      return;
    }

    const snapped = snapToStep(value, min, max, step, precision);
    setLocalVal(snapped);
    latestValueRef.current = snapped;
    lastCommittedValueRef.current = snapped;
    setTextVal(formatNumber(snapped));
  }, [value, isFocused, precision, min, max, step, formatNumber]);

  const commitValue = useCallback(
    (raw: string) => {
      let parsed = parseFloat(raw);
      if (isNaN(parsed)) {
        parsed = defaultValue !== undefined ? defaultValue : value;
      }
      const snapped = snapToStep(parsed, min, max, step, precision);
      latestValueRef.current = snapped;
      lastCommittedValueRef.current = snapped;
      lastDragEndTimeRef.current = Date.now();
      setLocalVal(snapped);
      setTextVal(formatNumber(snapped));
      onChange(snapped);
      onChangeEnd?.(snapped);
    },
    [defaultValue, value, min, max, step, precision, formatNumber, onChange, onChangeEnd],
  );

  const handleSliderChange = useCallback(
    (raw: number) => {
      if (disabled) return;
      const snapped = snapToStep(raw, min, max, step, precision);
      latestValueRef.current = snapped;

      // 1. Immediately update local UI so the thumb & numeric text respond with 0ms latency
      setLocalVal(snapped);
      setTextVal(formatNumber(snapped));

      // 2. Throttle parent onChange updates (40ms interval = ~25fps)
      // This completely prevents congesting the JS thread with 120 heavy project/canvas renders per second
      const now = Date.now();
      const elapsed = now - lastEmitTimeRef.current;

      if (elapsed >= 40) {
        lastEmitTimeRef.current = now;
        if (throttleTimerRef.current) {
          clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = null;
        }
        onChange(snapped);
      } else if (!throttleTimerRef.current) {
        throttleTimerRef.current = setTimeout(() => {
          throttleTimerRef.current = null;
          lastEmitTimeRef.current = Date.now();
          if (isDraggingRef.current) {
            onChange(latestValueRef.current);
          }
        }, 40 - elapsed);
      }
    },
    [disabled, min, max, step, precision, formatNumber, onChange],
  );

  const handleSliderComplete = useCallback(
    (raw?: number) => {
      isDraggingRef.current = false;
      lastDragEndTimeRef.current = Date.now();
      onDragEnd?.();

      // Cancel any pending throttled timer
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }

      const finalVal =
        typeof raw === "number" && !isNaN(raw)
          ? snapToStep(raw, min, max, step, precision)
          : latestValueRef.current;

      latestValueRef.current = finalVal;
      lastCommittedValueRef.current = finalVal;
      lastEmitTimeRef.current = Date.now();

      setLocalVal(finalVal);
      setTextVal(formatNumber(finalVal));

      // Emit final value immediately without any throttle
      onChange(finalVal);
      onChangeEnd?.(finalVal);
    },
    [min, max, step, precision, formatNumber, onChange, onChangeEnd, onDragEnd],
  );

  const handleStepDelta = useCallback(
    (delta: number) => {
      if (disabled) return;
      const next = latestValueRef.current + delta;
      const snapped = snapToStep(next, min, max, step, precision);
      latestValueRef.current = snapped;
      lastCommittedValueRef.current = snapped;
      lastDragEndTimeRef.current = Date.now();
      setLocalVal(snapped);
      setTextVal(formatNumber(snapped));
      onChange(snapped);
      onChangeEnd?.(snapped);
    },
    [disabled, min, max, step, precision, formatNumber, onChange, onChangeEnd],
  );

  const handleReset = () => {
    if (disabled) return;
    isDraggingRef.current = false;
    if (throttleTimerRef.current) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
    if (onReset) {
      onReset();
    } else if (defaultValue !== undefined) {
      const snapped = snapToStep(defaultValue, min, max, step, precision);
      latestValueRef.current = snapped;
      lastCommittedValueRef.current = snapped;
      lastDragEndTimeRef.current = Date.now();
      setLocalVal(snapped);
      setTextVal(formatNumber(snapped));
      onChange(snapped);
      onChangeEnd?.(snapped);
    }
  };

  const canReset =
    (showReset || defaultValue !== undefined) &&
    defaultValue !== undefined &&
    Math.abs(value - defaultValue) > 0.0001;

  // Small size numeric input component
  const renderSmallInput = () => (
    <View
      style={[
        styles.inputWrapper,
        { width: inputWidth + (unit ? 16 : 0) },
        isFocused && styles.inputWrapperFocused,
        disabled && styles.disabledOpacity,
      ]}
    >
      <TextInput
        ref={inputRef}
        style={styles.textInput}
        value={textVal}
        keyboardType="numeric"
        editable={!disabled}
        selectTextOnFocus
        onFocus={() => setIsFocused(true)}
        onBlur={() => {
          setIsFocused(false);
          commitValue(textVal);
        }}
        onChangeText={(txt) => {
          setTextVal(txt);
          if (txt !== '-' && txt !== '.' && txt !== '-.' && !txt.endsWith('.')) {
            const parsed = parseFloat(txt);
            if (!isNaN(parsed) && parsed >= min && parsed <= max) {
              const snapped = snapToStep(parsed, min, max, step, precision);
              latestValueRef.current = snapped;
              lastCommittedValueRef.current = snapped;
              lastDragEndTimeRef.current = Date.now();
              setLocalVal(snapped);
              onChange(snapped);
            }
          }
        }}
        onSubmitEditing={() => {
          setIsFocused(false);
          commitValue(textVal);
        }}
        {...(Platform.OS === 'web'
          ? {
              onKeyDown: (e: any) => {
                if (e.key === 'Enter') {
                  e.target?.blur?.();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  handleStepDelta(step);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  handleStepDelta(-step);
                }
              },
            }
          : {})}
      />
      {unit ? <Text style={styles.unitText}>{unit}</Text> : null}
    </View>
  );

  const renderWebSlider = () => {
    const rangePercent =
      max > min
        ? Math.max(0, Math.min(100, ((localVal - min) / (max - min)) * 100))
        : 0;
    const effectiveStep =
      step && step > 0 ? step : precision > 0 ? Math.pow(10, -precision) : 1;
    const fillColor = accentColor || '#FFFFFF';

    const computeTouchValue = (clientX: number, rectLeft?: number, rectWidth?: number): number => {
      let left = rectLeft ?? 0;
      let width = rectWidth ?? 0;
      if (width <= 0) {
        const el = webTrackRef.current;
        if (!el || typeof el.getBoundingClientRect !== 'function') return localVal;
        const rect = el.getBoundingClientRect();
        if (!rect || rect.width <= 0) return localVal;
        left = rect.left;
        width = rect.width;
      }
      const ratio = Math.max(0, Math.min(1, (clientX - left) / width));
      return snapToStep(min + ratio * (max - min), min, max, step, precision);
    };

    return (
      <View
        ref={webTrackRef}
        style={[
          styles.sliderTrackContainer,
          Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as any) : null,
        ]}
        {...(Platform.OS === 'web'
          ? {
              onTouchStart: (e: any) => {
                if (disabled) return;
                const touch = e.nativeEvent?.touches?.[0] || e.touches?.[0];
                if (!touch) return;
                const rect =
                  webTrackRef.current &&
                  typeof webTrackRef.current.getBoundingClientRect === 'function'
                    ? webTrackRef.current.getBoundingClientRect()
                    : null;
                touchStateRef.current = {
                  active: true,
                  startX: touch.clientX,
                  startY: touch.clientY,
                  rectLeft: rect?.left ?? 0,
                  rectWidth: rect?.width ?? 0,
                  intent: 'undecided',
                  lastVal: localVal,
                  latestClientX: touch.clientX,
                };
              },
              onTouchMove: (e: any) => {
                const st = touchStateRef.current;
                if (!st.active || disabled || st.intent === 'scroll') return;
                const touch = e.nativeEvent?.touches?.[0] || e.touches?.[0];
                if (!touch) return;
                st.latestClientX = touch.clientX;
                const dx = touch.clientX - st.startX;
                const dy = touch.clientY - st.startY;
                if (st.intent === 'undecided') {
                  if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
                  if (Math.abs(dy) >= Math.abs(dx)) {
                    st.intent = 'scroll';
                    return;
                  }
                  st.intent = 'drag';
                  isDraggingRef.current = true;
                  onDragStart?.();
                }
                if (touchRafRef.current === null) {
                  touchRafRef.current = requestAnimationFrame(() => {
                    touchRafRef.current = null;
                    const cur = touchStateRef.current;
                    if (!cur.active || cur.intent !== 'drag') return;
                    const nextVal = computeTouchValue(
                      cur.latestClientX,
                      cur.rectLeft,
                      cur.rectWidth,
                    );
                    if (nextVal !== cur.lastVal) {
                      cur.lastVal = nextVal;
                      handleSliderChange(nextVal);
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
                if (st.intent === 'scroll' || disabled) return;
                if (st.intent === 'undecided') {
                  const touch =
                    e.nativeEvent?.changedTouches?.[0] || e.changedTouches?.[0];
                  if (touch) {
                    const tappedVal = computeTouchValue(
                      touch.clientX,
                      st.rectLeft,
                      st.rectWidth,
                    );
                    handleSliderChange(tappedVal);
                    handleSliderComplete(tappedVal);
                  }
                } else {
                  const finalVal = computeTouchValue(
                    st.latestClientX,
                    st.rectLeft,
                    st.rectWidth,
                  );
                  st.lastVal = finalVal;
                  handleSliderComplete(finalVal);
                }
              },
              onTouchCancel: () => {
                if (touchRafRef.current !== null) {
                  cancelAnimationFrame(touchRafRef.current);
                  touchRafRef.current = null;
                }
                touchStateRef.current.active = false;
                touchStateRef.current.intent = 'scroll';
                if (isDraggingRef.current) {
                  isDraggingRef.current = false;
                  onDragEnd?.();
                }
              },
            }
          : {})}
      >
        <input
          type="range"
          className="capcut-thin-slider"
          min={min}
          max={max}
          step={effectiveStep}
          value={localVal}
          disabled={disabled}
          onMouseDown={() => {
            isDraggingRef.current = true;
            onDragStart?.();
          }}
          onChange={(e: any) => {
            const raw = parseFloat(e.target.value);
            if (!isNaN(raw)) {
              handleSliderChange(raw);
            }
          }}
          onInput={(e: any) => {
            const raw = parseFloat(e.target.value);
            if (!isNaN(raw)) {
              handleSliderChange(raw);
            }
          }}
          onMouseUp={(e: any) => {
            const raw = parseFloat(e.target.value);
            handleSliderComplete(!isNaN(raw) ? raw : undefined);
          }}
          style={
            {
              width: "100%",
              cursor: disabled ? "not-allowed" : "pointer",
              touchAction: "pan-y",
              backgroundImage: `linear-gradient(to right, ${fillColor} 0%, ${fillColor} ${rangePercent}%, #27272A ${rangePercent}%, #27272A 100%)`,
              backgroundRepeat: "no-repeat",
              backgroundSize: "100% 2px",
              backgroundPosition: "center",
              backgroundColor: "transparent",
              outline: "none",
              margin: 0,
              padding: 0,
              opacity: disabled ? 0.35 : 1,
            } as any
          }
        />
      </View>
    );
  };

  const renderNativeSlider = () => (
    <View style={styles.sliderTrackContainer}>
      <Slider
        style={styles.nativeSlider}
        value={nativeDragStartVal !== null ? nativeDragStartVal : localVal}
        minimumValue={min}
        maximumValue={max}
        step={step}
        minimumTrackTintColor={accentColor || "#FFFFFF"}
        maximumTrackTintColor="#27272A"
        thumbTintColor="#FFFFFF"
        disabled={disabled}
        tapToSeek={false}
        onSlidingStart={() => {
          setNativeDragStartVal(localVal);
          isDraggingRef.current = true;
          onDragStart?.();
        }}
        onValueChange={(val) => {
          handleSliderChange(val);
        }}
        onSlidingComplete={(val) => {
          setNativeDragStartVal(null);
          handleSliderComplete(val);
        }}
      />
    </View>
  );

  const renderSliderTrack = () =>
    Platform.OS === "web" ? renderWebSlider() : renderNativeSlider();

  const renderTrackWithSteppers = () => {
    if (!showSteppers) return renderSliderTrack();

    return (
      <View style={styles.trackWithSteppersRow}>
        <TouchableOpacity
          style={[styles.stepperBtn, (disabled || value <= min) && styles.disabledOpacity]}
          onPress={() => handleStepDelta(-step)}
          disabled={disabled || value <= min}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel="Decrease"
        >
          <Ionicons name="remove" size={14} color="#E4E4E7" />
        </TouchableOpacity>

        <View style={{ flex: 1, marginHorizontal: 2 }}>{renderSliderTrack()}</View>

        <TouchableOpacity
          style={[styles.stepperBtn, (disabled || value >= max) && styles.disabledOpacity]}
          onPress={() => handleStepDelta(step)}
          disabled={disabled || value >= max}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          accessibilityLabel="Increase"
        >
          <Ionicons name="add" size={14} color="#E4E4E7" />
        </TouchableOpacity>
      </View>
    );
  };

  if (layout === 'inline') {
    return (
      <View style={[styles.inlineContainer, containerStyle]}>
        {label ? (
          <View
            style={[
              styles.inlineLabelBox,
              labelWidth != null
                ? { width: labelWidth, minWidth: labelWidth, maxWidth: labelWidth }
                : null,
            ]}
          >
            {icon ? <View style={styles.iconBox}>{icon}</View> : null}
            <Text
              style={[styles.labelTitle, labelStyle]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {label}
            </Text>
            {prefix && value > 0 ? (
              <Text style={styles.positivePrefix}>({prefix})</Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.inlineSliderFlex}>{renderTrackWithSteppers()}</View>

        <View style={styles.inlineRightControls}>
          {canReset ? (
            <TouchableOpacity
              onPress={handleReset}
              style={styles.tinyResetBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Reset"
              accessibilityRole="button"
            >
              <Ionicons name="refresh" size={12} color="#FFFFFF" />
            </TouchableOpacity>
          ) : null}
          {renderSmallInput()}
        </View>
      </View>
    );
  }

  // Fallback 'stack' layout (Label + Small Input on top, Slider below)
  return (
    <View style={[styles.stackContainer, containerStyle]}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          {icon ? <View style={styles.iconBox}>{icon}</View> : null}
          <Text style={[styles.labelTitle, labelStyle]}>{label}</Text>
          {prefix && value > 0 ? (
            <Text style={styles.positivePrefix}>({prefix})</Text>
          ) : null}
        </View>

        <View style={styles.headerRight}>
          {canReset ? (
            <TouchableOpacity
              onPress={handleReset}
              style={styles.resetBadgeBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              pointerEvents="box-only"
              accessibilityLabel="Reset to default"
              accessibilityRole="button"
            >
              <Ionicons name="refresh" size={11} color="#FFFFFF" />
              <Text style={styles.resetBadgeText} selectable={false}>
                Reset
              </Text>
            </TouchableOpacity>
          ) : null}
          {renderSmallInput()}
        </View>
      </View>

      <View style={styles.sliderRow}>{renderTrackWithSteppers()}</View>

      {hint ? <Text style={styles.hintText}>{hint}</Text> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  stackContainer: {
    width: '100%',
    paddingVertical: 3,
  },
  inlineContainer: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    zIndex: 2,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 2,
  },
  inlineLabelBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minWidth: 54,
    maxWidth: 95,
    flexShrink: 0,
  },
  iconBox: {
    marginRight: 2,
  },
  labelTitle: {
    color: '#8E8E93',
    fontSize: 10.5,
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  positivePrefix: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '400',
  },
  sliderRow: {
    width: '100%',
    marginTop: 2,
    zIndex: 1,
  },
  trackWithSteppersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    width: '100%',
  },
  stepperBtn: {
    width: 24,
    height: 24,
    borderRadius: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  inlineSliderFlex: {
    flex: 1,
    zIndex: 1,
  },
  inlineRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
    zIndex: 2,
  },
  // Small size numeric input box
  inputWrapper: {
    height: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#26262B',
    borderRadius: 3,
    paddingHorizontal: 3,
  },
  inputWrapperFocused: {
    borderColor: '#00E5FF',
    backgroundColor: '#18181B',
  },
  textInput: {
    flex: 1,
    height: '100%',
    padding: 0,
    margin: 0,
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '400',
    textAlign: 'center',
    outlineStyle: 'none' as any,
  },
  unitText: {
    color: '#71717A',
    fontSize: 8.5,
    fontWeight: '400',
    marginLeft: 1,
  },
  // Native slider container with comfortable height & hit targets
  sliderTrackContainer: {
    width: '100%',
    height: 22,
    justifyContent: 'center',
  },
  nativeSlider: {
    width: '100%',
    height: 22,
  },
  tinyResetBtn: {
    minWidth: 22,
    minHeight: 22,
    padding: 3,
    borderRadius: 4,
    backgroundColor: '#18181A',
    borderWidth: 1,
    borderColor: '#00E5FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minHeight: 24,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: '#18181A',
    borderWidth: 1,
    borderColor: '#00E5FF',
    zIndex: 3,
  },
  resetBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '600',
  },
  hintText: {
    color: '#636366',
    fontSize: 8.5,
    marginTop: 1,
  },
  disabledOpacity: {
    opacity: 0.35,
  },
});

export default CompactSliderInput;
