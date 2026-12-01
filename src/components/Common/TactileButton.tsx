import React from "react";
import {
  Pressable,
  PressableProps,
  StyleProp,
  ViewStyle,
  StyleSheet,
  Platform,
  GestureResponderEvent,
} from "react-native";
import { triggerHaptic, HapticType } from "../../utils/haptics";

export interface TactileButtonProps extends Omit<PressableProps, "style"> {
  /** Style for the button (object, array, or function based on pressed state) */
  style?:
    | StyleProp<ViewStyle>
    | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  /** Active opacity on press (default: 0.8) */
  activeOpacity?: number;
  /** Active scale multiplier on press (default: 0.95 for snappy micro-press feel; set 1.0 to disable scale) */
  activeScale?: number;
  /** Android material ripple color (default: 'rgba(255, 255, 255, 0.22)') */
  rippleColor?: string;
  /** Whether the ripple expands beyond bounds (true for circular icon buttons) */
  rippleBorderless?: boolean;
  /** Haptic feedback type on press (default: 'selection'; false to disable) */
  haptic?: HapticType | boolean;
  /** Hit slop padding for easier mobile tapping (default: 8px on all sides if not specified) */
  hitSlop?: PressableProps["hitSlop"];
  /** Children (ReactNode or function based on pressed state) */
  children?:
    | React.ReactNode
    | ((state: { pressed: boolean }) => React.ReactNode);
}

const DEFAULT_RIPPLE_COLOR = "rgba(255, 255, 255, 0.22)";
const DEFAULT_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 };
const DEFAULT_PRESS_RETENTION = { top: 20, bottom: 20, left: 20, right: 20 };

/**
 * TactileButton: High-performance, tactile pressable with native Android ripple,
 * zero-delay visual response, micro-scale spring bounce, and instant mechanical haptics.
 */
function normalizeTactileBaseStyle(resolvedStyle: any, disabled?: boolean | null): ViewStyle {
  const flatStyle: any = {
    ...((StyleSheet.flatten(resolvedStyle) || {}) as ViewStyle),
  };
  if (Platform.OS === "web") {
    flatStyle.cursor = disabled ? "default" : "pointer";
    flatStyle.touchAction = "manipulation";
    flatStyle.userSelect = "none";
    flatStyle.WebkitTapHighlightColor = "transparent";
  }
  if (flatStyle.transform === null || flatStyle.transform === undefined) {
    delete flatStyle.transform;
  } else if (Array.isArray(flatStyle.transform)) {
    flatStyle.transform = flatStyle.transform.filter(Boolean);
    if (flatStyle.transform.length === 0) {
      delete flatStyle.transform;
    }
  }
  return flatStyle as ViewStyle;
}

const TactileButtonBase = React.forwardRef<any, TactileButtonProps>(
  (
    {
      style,
      activeOpacity = 0.8,
      activeScale = 0.95,
      rippleColor = DEFAULT_RIPPLE_COLOR,
      rippleBorderless = false,
      haptic = "selection",
      hitSlop = DEFAULT_HIT_SLOP,
      disabled,
      onPress,
      onPressIn,
      onPressOut,
      children,
      ...restProps
    },
    ref,
  ) => {
    const handlePressIn = React.useCallback(
      (e: GestureResponderEvent) => {
        onPressIn?.(e);
      },
      [onPressIn],
    );

    const handlePress = React.useCallback(
      (e: GestureResponderEvent) => {
        if (!disabled && haptic !== false) {
          const hapticType = typeof haptic === "string" ? haptic : "selection";
          triggerHaptic(hapticType);
        }
        onPress?.(e);
      },
      [disabled, haptic, onPress],
    );

    const staticBaseStyle = React.useMemo(() => {
      if (typeof style === "function") return null;
      return normalizeTactileBaseStyle(style, disabled);
    }, [style, disabled]);

    const androidRippleConfig = React.useMemo(
      () =>
        disabled
          ? null
          : {
              color: rippleColor,
              borderless: rippleBorderless,
              foreground: Platform.OS === "android",
            },
      [disabled, rippleColor, rippleBorderless],
    );

    const resolveStyle = React.useCallback(
      (state: { pressed: boolean }) => {
        const flatStyle =
          staticBaseStyle ||
          normalizeTactileBaseStyle(
            typeof style === "function" ? style(state) : style,
            disabled,
          );

        if (disabled) {
          return [flatStyle, { opacity: (flatStyle.opacity ?? 1) * 0.45 }];
        }

        if (state.pressed) {
          const existingTransforms = Array.isArray(flatStyle.transform)
            ? flatStyle.transform
            : [];
          const hasScale = activeScale !== 1;
          const combinedTransforms = hasScale
            ? [...existingTransforms, { scale: activeScale }]
            : existingTransforms;

          return [
            flatStyle,
            {
              opacity: (flatStyle.opacity ?? 1) * activeOpacity,
              ...(combinedTransforms.length > 0
                ? { transform: combinedTransforms }
                : {}),
            },
          ];
        }

        return flatStyle;
      },
      [staticBaseStyle, style, disabled, activeScale, activeOpacity],
    );

    return (
      <Pressable
        ref={ref}
        disabled={disabled}
        hitSlop={hitSlop}
        pressRetentionOffset={DEFAULT_PRESS_RETENTION}
        unstable_pressDelay={0}
        android_ripple={androidRippleConfig}
        onPressIn={handlePressIn}
        onPressOut={onPressOut}
        onPress={handlePress}
        style={resolveStyle as any}
        {...restProps}
      >
        {typeof children === "function" ? (state) => children(state) : children}
      </Pressable>
    );
  },
);

TactileButtonBase.displayName = "TactileButton";

export const TactileButton = React.memo(TactileButtonBase);

export default TactileButton;
