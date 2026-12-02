import React from "react";
import {
  View,
  Text,
  StyleSheet,
  StyleProp,
  ViewStyle,
  TextStyle,
  ActivityIndicator,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { TactileTouchable } from "./TactileTouchable";

export interface ModalHeaderProps {
  title?: string;
  subtitle?: string;
  iconName?: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  onClose?: () => void;
  closeAriaLabel?: string;
  closeIconName?: keyof typeof Ionicons.glyphMap;
  onDone?: () => void;
  doneAriaLabel?: string;
  doneIconName?: keyof typeof Ionicons.glyphMap;
  doneText?: string;
  doneDisabled?: boolean;
  doneLoading?: boolean;
  onReset?: () => void;
  resetText?: string;
  leftNode?: React.ReactNode;
  rightNode?: React.ReactNode;
  centerNode?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  titleStyle?: StyleProp<TextStyle>;
  hideBorder?: boolean;
}

export function ModalHeader({
  title,
  subtitle,
  iconName,
  iconColor = "#A1A1AA",
  onClose,
  closeAriaLabel = "Cancel",
  closeIconName = "close",
  onDone,
  doneAriaLabel = "Apply",
  doneIconName = "checkmark",
  doneText,
  doneDisabled = false,
  doneLoading = false,
  onReset,
  resetText = "Reset",
  leftNode,
  rightNode,
  centerNode,
  style,
  titleStyle,
  hideBorder = false,
}: ModalHeaderProps) {
  // Clear visual hierarchy: When onDone is present, default to showing "Apply" text pill unless explicitly empty
  const showApplyText = doneText !== "";
  const displayDoneText = doneText ?? "Apply";

  return (
    <View style={[styles.headerBar, hideBorder && styles.noBorder, style]}>
      {/* Left section: Cancel / Dismiss action */}
      <View style={styles.leftSection}>
        {leftNode ? (
          leftNode
        ) : onClose ? (
          <TactileTouchable
            onPress={onClose}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.cancelButton}
            accessibilityLabel={closeAriaLabel}
            accessibilityRole="button"
          >
            <Ionicons name={closeIconName} size={17} color="#E4E4E7" />
          </TactileTouchable>
        ) : (
          <View style={styles.leftSpacer} />
        )}

        {onReset && (
          <TactileTouchable
            onPress={onReset}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.resetChip}
            pointerEvents="box-only"
            accessibilityLabel={resetText}
            accessibilityRole="button"
          >
            <Ionicons name="refresh-outline" size={12} color="#FFFFFF" style={{ marginRight: 3 }} />
            <Text style={styles.resetChipText} selectable={false}>
              {resetText}
            </Text>
          </TactileTouchable>
        )}
      </View>

      {/* Center section: Clean, space-optimized Title */}
      <View style={styles.centerSection}>
        {centerNode ? (
          centerNode
        ) : (
          <View style={styles.titleRow}>
            {iconName && (
              <Ionicons
                name={iconName}
                size={12}
                color={iconColor}
                style={styles.headerIcon}
              />
            )}
            <Text
              style={[styles.titleText, titleStyle]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {title}
            </Text>
            {subtitle && (
              <Text style={styles.subtitleText} numberOfLines={1}>
                {subtitle}
              </Text>
            )}
          </View>
        )}
      </View>

      {/* Right section: High-prominence affirmative Apply Action Pill */}
      <View style={styles.rightSection}>
        {rightNode ? (
          rightNode
        ) : onDone ? (
          <TactileTouchable
            onPress={doneDisabled || doneLoading ? undefined : onDone}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={[
              showApplyText ? styles.applyPillButton : styles.applyIconButton,
              doneDisabled && styles.disabledButton,
            ]}
            pointerEvents="box-only"
            disabled={doneDisabled || doneLoading}
            accessibilityLabel={doneAriaLabel}
            accessibilityRole="button"
          >
            {doneLoading ? (
              <ActivityIndicator
                size="small"
                color="#000000"
              />
            ) : (
              <>
                <Ionicons
                  name={doneIconName}
                  size={showApplyText ? 15 : 17}
                  color="#000000"
                />
                {showApplyText && (
                  <Text style={styles.applyButtonText}>{displayDoneText}</Text>
                )}
              </>
            )}
          </TactileTouchable>
        ) : (
          <View style={styles.rightSpacer} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBar: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    backgroundColor: "#0A0A0C",
    borderBottomWidth: 1,
    borderBottomColor: "#1C1C1E",
    zIndex: 10,
  },
  noBorder: {
    borderBottomWidth: 0,
  },
  leftSection: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 40,
    gap: 6,
  },
  centerSection: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  rightSection: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    minWidth: 40,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "100%",
  },
  headerIcon: {
    marginRight: 5,
  },
  titleText: {
    color: "#EDEDED",
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0,
  },
  subtitleText: {
    color: "#71717A",
    fontSize: 10,
    marginLeft: 4,
    fontWeight: "400",
  },
  cancelButton: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  leftSpacer: {
    width: 32,
    height: 32,
  },
  rightSpacer: {
    width: 32,
    height: 32,
  },
  applyPillButton: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#00E5FF",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  applyIconButton: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "#00E5FF",
    alignItems: "center",
    justifyContent: "center",
  },
  applyButtonText: {
    color: "#000000",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0,
  },
  resetChip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 9,
    height: 28,
    borderRadius: 7,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
  },
  resetChipText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "500",
  },
  disabledButton: {
    opacity: 0.35,
  },
});
