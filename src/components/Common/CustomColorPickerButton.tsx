import React, { useState, useRef, useEffect } from "react";
import {
  View,
  Text,
  Modal,
  TextInput,
  ScrollView,
  StyleSheet,
  Platform,
  Pressable,
  PanResponder,
  useWindowDimensions,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { TactileTouchable as TouchableOpacity } from "./TactileTouchable";
import { CompactSliderInput } from "./CompactSliderInput";
import Ionicons from "@expo/vector-icons/Ionicons";

// Curated 24-color quick palette (3 rows of 8)
const QUICK_PALETTE = [
  "#FF0050", "#EF4444", "#FF6B00", "#F59E0B", "#FFE600", "#84CC16", "#22C55E", "#10B981",
  "#00F2FE", "#06B6D4", "#3B82F6", "#0047FF", "#6366F1", "#8B5CF6", "#A855F7", "#D946EF",
  "#EC4899", "#FF00FF", "#FFFFFF", "#CBD5E1", "#94A3B8", "#475569", "#1E293B", "#000000",
];

function normalizeHexColor(hex: string): string {
  if (!hex || !hex.startsWith("#")) return "#00F2FE";
  if (hex.length === 4) {
    return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`.toUpperCase();
  }
  if (/^#[0-9A-Fa-f]{6}$/.test(hex)) {
    return hex.toUpperCase();
  }
  return "#00F2FE";
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = normalizeHexColor(hex);
  const r = parseInt(clean.slice(1, 3), 16) / 255;
  const g = parseInt(clean.slice(3, 5), 16) / 255;
  const b = parseInt(clean.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (hn < 60) {
    r = c; g = x; b = 0;
  } else if (hn < 120) {
    r = x; g = c; b = 0;
  } else if (hn < 180) {
    r = 0; g = c; b = x;
  } else if (hn < 240) {
    r = 0; g = x; b = c;
  } else if (hn < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }

  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export interface CustomColorPickerButtonProps {
  value: string;
  presets?: (string | { color?: string; value?: string; id?: string })[];
  onColorChange: (color: string) => void;
  size?: number;
  shape?: "circle" | "square";
  iconSize?: number;
  accessibilityLabel?: string;
  style?: any;
  onPickFromScreen?: () => void;
}

export const CustomColorPickerButton: React.FC<CustomColorPickerButtonProps> = ({
  value,
  presets = [],
  onColorChange,
  size = 24,
  shape = "circle",
  iconSize,
  accessibilityLabel = "Pick custom color",
  style,
  onPickFromScreen,
}) => {
  const { width: windowWidth } = useWindowDimensions();
  const isCompactMobile = windowWidth < 640;

  const [modalVisible, setModalVisible] = useState(false);
  const [hexInput, setHexInput] = useState(value || "#00F2FE");
  const [tempColor, setTempColor] = useState(value || "#00F2FE");
  const [hsl, setHsl] = useState<{ h: number; s: number; l: number }>(() =>
    hexToHsl(value || "#00F2FE"),
  );
  const webInputRef = useRef<any>(null);
  const spectrumStripRef = useRef<any>(null);
  const spectrumWidthRef = useRef<number>(0);
  const spectrumDragStartHueRef = useRef<number>(hsl.h);
  const isDraggingSpectrumWebRef = useRef<boolean>(false);
  const hslRef = useRef(hsl);
  hslRef.current = hsl;

  const curVal = (value || "").trim().toUpperCase();

  const isPreset =
    curVal === "NONE" ||
    curVal === "TRANSPARENT" ||
    !curVal ||
    presets.some((p) => {
      const hex = typeof p === "string" ? p : p.color || p.value || p.id || "";
      return hex.trim().toUpperCase() === curVal;
    });

  const isCustomActive = !isPreset && curVal.startsWith("#");

  const isLightColor = (hex: string): boolean => {
    if (!hex || !hex.startsWith("#")) return false;
    let r = 0, g = 0, b = 0;
    if (hex.length === 4) {
      r = parseInt(hex[1] + hex[1], 16);
      g = parseInt(hex[2] + hex[2], 16);
      b = parseInt(hex[3] + hex[3], 16);
    } else if (hex.length >= 7) {
      r = parseInt(hex.slice(1, 3), 16);
      g = parseInt(hex.slice(3, 5), 16);
      b = parseInt(hex.slice(5, 7), 16);
    }
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum > 160;
  };

  const calculatedIconSize = iconSize || Math.max(11, Math.round(size * 0.52));

  const syncFromHex = (nextHex: string) => {
    const normalized = normalizeHexColor(nextHex);
    setTempColor(normalized);
    setHexInput(normalized);
    setHsl(hexToHsl(normalized));
  };

  const handleOpen = () => {
    if (Platform.OS === "web") {
      const isTouchOrNarrow =
        isCompactMobile ||
        (typeof window !== "undefined" &&
          window.matchMedia?.("(pointer: coarse)")?.matches);
      if (!isTouchOrNarrow && webInputRef.current && !onPickFromScreen) {
        webInputRef.current.click();
        return;
      }
    }
    syncFromHex(value && value.startsWith("#") ? value : "#00F2FE");
    setModalVisible(true);
  };

  const handleSelectColor = (col: string) => {
    syncFromHex(col);
  };

  const handleHslChange = (next: Partial<{ h: number; s: number; l: number }>) => {
    const updated = { ...hslRef.current, ...next };
    hslRef.current = updated;
    setHsl(updated);
    const nextHex = hslToHex(updated.h, updated.s, updated.l);
    setTempColor(nextHex);
    setHexInput(nextHex);
  };

  const updateHueFromWebClientX = (clientX: number) => {
    const el = spectrumStripRef.current;
    if (!el || typeof el.getBoundingClientRect !== "function") return;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    handleHslChange({ h: Math.round(ratio * 360) });
  };

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onMove = (e: MouseEvent) => {
      if (isDraggingSpectrumWebRef.current) {
        updateHueFromWebClientX(e.clientX);
      }
    };
    const onUp = () => {
      isDraggingSpectrumWebRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  });

  const spectrumPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        const w = spectrumWidthRef.current;
        if (w > 0) {
          const x = evt.nativeEvent?.locationX ?? 0;
          const ratio = Math.max(0, Math.min(1, x / w));
          const nextHue = Math.round(ratio * 360);
          spectrumDragStartHueRef.current = nextHue;
          handleHslChange({ h: nextHue });
        } else {
          spectrumDragStartHueRef.current = hslRef.current.h;
        }
      },
      onPanResponderMove: (_, gestureState) => {
        const w = spectrumWidthRef.current;
        if (w <= 0) return;
        const startX = (spectrumDragStartHueRef.current / 360) * w;
        const ratio = Math.max(0, Math.min(1, (startX + gestureState.dx) / w));
        handleHslChange({ h: Math.round(ratio * 360) });
      },
    }),
  ).current;

  const handleHexChange = (text: string) => {
    let clean = text.replace(/[^0-9A-Fa-f#]/g, "").toUpperCase();
    if (!clean.startsWith("#") && clean.length > 0) clean = `#${clean}`;
    setHexInput(clean);
    if (/^#[0-9A-Fa-f]{6}$/.test(clean)) {
      setTempColor(clean);
      setHsl(hexToHsl(clean));
    }
  };

  const handleApply = () => {
    let finalColor = hexInput;
    if (!finalColor.startsWith("#")) finalColor = `#${finalColor}`;
    if (/^#[0-9A-Fa-f]{3,8}$/.test(finalColor)) {
      onColorChange(finalColor);
    } else if (tempColor) {
      onColorChange(tempColor);
    }
    setModalVisible(false);
  };

  const borderRadius = shape === "circle" ? size / 2 : 6;
  const dynamicStyle = {
    width: size,
    height: size,
    borderRadius,
    ...(isCustomActive
      ? {
          backgroundColor: value,
          borderWidth: 1.5,
          borderColor: "#FFFFFF",
          transform: [{ scale: 1.05 }],
        }
      : {}),
  };

  const iconColor = isCustomActive
    ? isLightColor(value)
      ? "#121214"
      : "#FFFFFF"
    : "#EDEDED";

  const pureHueColor = hslToHex(hsl.h, 100, 50);

  return (
    <View style={s.container}>
      <TouchableOpacity
        style={[s.btn, dynamicStyle, style]}
        onPress={handleOpen}
        activeOpacity={0.8}
        accessibilityLabel={accessibilityLabel}
      >
        <Ionicons
          name="color-palette-outline"
          size={calculatedIconSize}
          color={iconColor}
        />
      </TouchableOpacity>

      {/* Hidden input for desktop web browser native picker */}
      {Platform.OS === "web" && (
        <input
          ref={webInputRef}
          type="color"
          value={value && value.startsWith("#") ? value : "#00F2FE"}
          onChange={(e: any) => {
            if (e?.target?.value) {
              onColorChange(e.target.value);
            }
          }}
          style={s.hiddenInput as any}
        />
      )}

      {/* Clean Cross-Platform Color Picker Modal (Mobile-first bottom sheet / Desktop dialog) */}
      <Modal
        visible={modalVisible}
        transparent={true}
        animationType={isCompactMobile ? "slide" : "fade"}
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={[s.modalBackdrop, isCompactMobile && s.modalBackdropMobile]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
            accessibilityLabel="Dismiss color picker"
          />
          <View style={[s.modalSheet, isCompactMobile && s.modalSheetMobile]}>
            {/* Header */}
            <View style={s.modalHeader}>
              <View style={s.headerTitleRow}>
                <Ionicons name="color-palette" size={16} color="#00E5FF" />
                <Text style={s.modalTitle}>Custom Color</Text>
              </View>
              <View style={s.headerRightRow}>
                {onPickFromScreen && (
                  <TouchableOpacity
                    style={s.pickFromScreenBtn}
                    onPress={() => {
                      setModalVisible(false);
                      onPickFromScreen();
                    }}
                    activeOpacity={0.8}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="eyedrop" size={13} color="#EDEDED" />
                    <Text style={s.pickFromScreenBtnText}>Sample</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => setModalVisible(false)}
                  style={s.closeBtn}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityLabel="Close color picker"
                >
                  <Ionicons name="close" size={18} color="#E4E4E7" />
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={s.sheetScrollContent}
            >
              {/* Live Preview & Hex Input */}
              <View style={s.previewRow}>
                <View style={[s.livePreviewSwatch, { backgroundColor: tempColor }]} />
                <View style={s.hexInputColumn}>
                  <Text style={s.sectionLabel}>HEX CODE</Text>
                  <View style={s.hexInputContainer}>
                    <Text style={s.hexPrefix}>#</Text>
                    <TextInput
                      style={s.hexTextInput}
                      value={hexInput.replace("#", "")}
                      onChangeText={handleHexChange}
                      placeholder="00F2FE"
                      placeholderTextColor="#64748B"
                      maxLength={6}
                      autoCapitalize="characters"
                      autoCorrect={false}
                    />
                  </View>
                </View>
              </View>

              {/* Interactive HSL Color Sliders */}
              <View style={s.slidersCard}>
                <View style={s.hueHeaderRow}>
                  <Text style={s.hueLabel}>Hue</Text>
                  <Text style={s.hueValue}>{hsl.h}°</Text>
                </View>
                <View
                  ref={spectrumStripRef}
                  onLayout={(e) => {
                    spectrumWidthRef.current = e.nativeEvent.layout.width;
                  }}
                  style={[
                    s.hueSpectrumTouchArea,
                    Platform.OS === "web"
                      ? ({ cursor: "pointer", touchAction: "none" } as any)
                      : null,
                  ]}
                  {...(Platform.OS === "web"
                    ? {
                        onMouseDown: (e: any) => {
                          isDraggingSpectrumWebRef.current = true;
                          updateHueFromWebClientX(e.clientX);
                        },
                        onTouchStart: (e: any) => {
                          const touch =
                            e.nativeEvent?.touches?.[0] || e.touches?.[0];
                          if (touch) updateHueFromWebClientX(touch.clientX);
                        },
                        onTouchMove: (e: any) => {
                          const touch =
                            e.nativeEvent?.touches?.[0] || e.touches?.[0];
                          if (touch) updateHueFromWebClientX(touch.clientX);
                        },
                      }
                    : spectrumPanResponder.panHandlers)}
                >
                  <LinearGradient
                    colors={[
                      "#FF0000",
                      "#FFFF00",
                      "#00FF00",
                      "#00FFFF",
                      "#0000FF",
                      "#FF00FF",
                      "#FF0000",
                    ]}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={s.hueSpectrumStrip}
                  />
                  <View
                    pointerEvents="none"
                    style={[
                      s.hueSpectrumThumb,
                      {
                        left: `${Math.max(0, Math.min(100, (hsl.h / 360) * 100))}%`,
                        backgroundColor: pureHueColor,
                      },
                    ]}
                  />
                </View>
                <CompactSliderInput
                  label="Saturation"
                  value={hsl.s}
                  min={0}
                  max={100}
                  step={1}
                  unit="%"
                  accentColor={pureHueColor}
                  onChange={(sVal) => handleHslChange({ s: sVal })}
                />
                <CompactSliderInput
                  label="Brightness"
                  value={hsl.l}
                  min={0}
                  max={100}
                  step={1}
                  unit="%"
                  accentColor={tempColor}
                  onChange={(l) => handleHslChange({ l })}
                />
              </View>

              {/* Single Clean Quick Colors Grid */}
              <Text style={s.sectionLabel}>QUICK COLORS</Text>
              <View style={s.swatchesGrid}>
                {QUICK_PALETTE.map((col) => {
                  const isSelected = tempColor.toUpperCase() === col.toUpperCase();
                  return (
                    <TouchableOpacity
                      key={col}
                      style={[
                        s.paletteSwatch,
                        { backgroundColor: col },
                        isSelected && s.paletteSwatchSelected,
                      ]}
                      onPress={() => handleSelectColor(col)}
                      activeOpacity={0.8}
                      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                      pointerEvents="box-only"
                      accessibilityLabel={`Select color ${col}`}
                    >
                      {isSelected && (
                        <Ionicons
                          name="checkmark"
                          size={14}
                          color={isLightColor(col) ? "#000000" : "#FFFFFF"}
                        />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            {/* Footer Action Buttons */}
            <View style={s.actionsRow}>
              <TouchableOpacity
                style={s.cancelBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.8}
                pointerEvents="box-only"
              >
                <Text style={s.cancelBtnText} selectable={false}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={s.applyBtn}
                onPress={handleApply}
                activeOpacity={0.8}
                pointerEvents="box-only"
              >
                <Ionicons name="checkmark" size={16} color="#000000" />
                <Text style={s.applyBtnText} selectable={false}>
                  Apply Color
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const s = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
  },
  btn: {
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  hiddenInput: {
    position: "absolute",
    opacity: 0,
    width: 1,
    height: 1,
    pointerEvents: "none",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalBackdropMobile: {
    justifyContent: "flex-end",
    padding: 0,
  },
  modalSheet: {
    width: "100%",
    maxWidth: 340,
    maxHeight: "85%",
    backgroundColor: "#141416",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#27272A",
    padding: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 20,
  },
  modalSheetMobile: {
    maxWidth: "100%",
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 22,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  headerRightRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  modalTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
    letterSpacing: 0.1,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  pickFromScreenBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#27272A",
    borderWidth: 1,
    borderColor: "#3F3F46",
    paddingHorizontal: 10,
    height: 30,
    borderRadius: 8,
  },
  pickFromScreenBtnText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#EDEDED",
  },
  sheetScrollContent: {
    paddingBottom: 8,
  },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 12,
  },
  livePreviewSwatch: {
    width: 48,
    height: 48,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "rgba(255, 255, 255, 0.2)",
  },
  hexInputColumn: {
    flex: 1,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: "600",
    color: "#8E8E93",
    letterSpacing: 0.5,
    marginBottom: 5,
  },
  hexInputContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0A0A0C",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#27272A",
    paddingHorizontal: 10,
    height: 36,
  },
  hexPrefix: {
    fontSize: 13,
    fontWeight: "600",
    color: "#71717A",
    marginRight: 3,
  },
  hexTextInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: "#FFFFFF",
    letterSpacing: 0.8,
    padding: 0,
    outlineStyle: "none" as any,
  },
  slidersCard: {
    backgroundColor: "#1A1A1E",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#27272A",
    padding: 10,
    gap: 6,
    marginBottom: 12,
  },
  hueHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  hueLabel: {
    color: "#8E8E93",
    fontSize: 10.5,
    fontWeight: "500",
  },
  hueValue: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "500",
  },
  hueSpectrumTouchArea: {
    height: 28,
    width: "100%",
    justifyContent: "center",
    position: "relative",
    marginBottom: 4,
  },
  hueSpectrumStrip: {
    height: 14,
    borderRadius: 7,
    width: "100%",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
  },
  hueSpectrumThumb: {
    position: "absolute",
    width: 20,
    height: 20,
    borderRadius: 10,
    marginLeft: -10,
    borderWidth: 2.5,
    borderColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.6,
    shadowRadius: 3,
    elevation: 4,
  },
  swatchesGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 8,
  },
  paletteSwatch: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  paletteSwatchSelected: {
    borderColor: "#FFFFFF",
    borderWidth: 2,
    transform: [{ scale: 1.08 }],
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
  },
  cancelBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: "#27272A",
    borderWidth: 1,
    borderColor: "#3F3F46",
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#E4E4E7",
  },
  applyBtn: {
    flex: 1.5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    height: 40,
    borderRadius: 10,
    backgroundColor: "#00E5FF",
  },
  applyBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#000000",
  },
});
