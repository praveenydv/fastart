import React, { useState, useRef, useMemo, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Image,
  PanResponder,
  Platform,
  useWindowDimensions,
} from "react-native";
import { TactileTouchable as TouchableOpacity } from "../../Common/TactileTouchable";
import Ionicons from "@expo/vector-icons/Ionicons";
import { rustCoreBridge } from "../../../services/rustCoreBridge";
import { getActiveMediaElement } from "../../../utils/videoRenderer";
import { CHROMA_QUICK_PRESETS } from "./CutoutConstants";
import { getMediaThumbnail, requestMediaThumbnail } from "../../../utils/mediaThumbnailGenerator";

interface CutoutColorDropperModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectColor: (hex: string) => void;
  initialColor?: string;
  selectedClip?: any;
  currentTime?: number;
}

export const CutoutColorDropperModal: React.FC<CutoutColorDropperModalProps> = ({
  visible,
  onClose,
  onSelectColor,
  initialColor = "#00FF00",
  selectedClip,
  currentTime = 0,
}) => {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [sampledColor, setSampledColor] = useState<string>(initialColor);
  const [reticlePos, setReticlePos] = useState<{ x: number; y: number }>({
    x: winWidth * 0.5,
    y: winHeight * 0.3,
  });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [capturedFrameUrl, setCapturedFrameUrl] = useState<string | null>(null);
  const [mediaDims, setMediaDims] = useState<{ w: number; h: number }>({
    w: 16,
    h: 9,
  });

  const canvasAreaRef = useRef<any>(null);
  const frameBoxRef = useRef<{ width: number; height: number }>({
    width: winWidth,
    height: winHeight * 0.6,
  });
  const windowOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const webSampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webSamplePixelsRef = useRef<{
    data: Uint8ClampedArray;
    w: number;
    h: number;
  } | null>(null);
  const isMouseDownWebRef = useRef<boolean>(false);
  const lastSampledTimeRef = useRef<number>(0);

  const clipUrl = selectedClip?.url || selectedClip?.thumbnail || "";

  // Reset sampledColor & capture current video frame when modal opens
  useEffect(() => {
    if (!visible) return;
    setSampledColor(initialColor || "#00FF00");

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const media =
        getActiveMediaElement(selectedClip?.id || "") ||
        getActiveMediaElement(clipUrl) ||
        null;
      if (media) {
        const mw =
          (media as any).videoWidth ||
          (media as any).naturalWidth ||
          (media as any).width ||
          0;
        const mh =
          (media as any).videoHeight ||
          (media as any).naturalHeight ||
          (media as any).height ||
          0;
        if (mw > 0 && mh > 0) {
          setMediaDims({ w: mw, h: mh });
          const maxDim = 640;
          const scale = Math.min(1, maxDim / Math.max(mw, mh));
          const cw = Math.max(1, Math.round(mw * scale));
          const ch = Math.max(1, Math.round(mh * scale));
          const c = webSampleCanvasRef.current || document.createElement("canvas");
          c.width = cw;
          c.height = ch;
          webSampleCanvasRef.current = c;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            try {
              ctx.drawImage(media as any, 0, 0, cw, ch);
              const imgData = ctx.getImageData(0, 0, cw, ch);
              webSamplePixelsRef.current = { data: imgData.data, w: cw, h: ch };
              setCapturedFrameUrl(c.toDataURL("image/jpeg", 0.85));
              return;
            } catch {}
          }
        }
      }
      webSamplePixelsRef.current = null;
      setCapturedFrameUrl(null);
    }
  }, [visible, initialColor, selectedClip?.id, clipUrl]);

  const computeNormCoords = useCallback(
    (relX: number, relY: number): { normX: number; normY: number } => {
      const box = frameBoxRef.current;
      const bw = Math.max(1, box.width);
      const bh = Math.max(1, box.height);
      const mediaAspect = mediaDims.w / Math.max(1, mediaDims.h);
      const boxAspect = bw / bh;

      let drawW = bw;
      let drawH = bh;
      let drawX = 0;
      let drawY = 0;
      if (mediaAspect > boxAspect) {
        drawW = bw;
        drawH = bw / mediaAspect;
        drawY = (bh - drawH) / 2;
      } else {
        drawH = bh;
        drawW = bh * mediaAspect;
        drawX = (bw - drawW) / 2;
      }

      const normX = Math.max(0, Math.min(1, (relX - drawX) / Math.max(1, drawW)));
      const normY = Math.max(0, Math.min(1, (relY - drawY) / Math.max(1, drawH)));
      return { normX, normY };
    },
    [mediaDims.w, mediaDims.h],
  );

  const sampleAtLocalPosition = useCallback(
    async (relX: number, relY: number) => {
      const { normX, normY } = computeNormCoords(relX, relY);

      // Fast synchronous pixel read on web from captured frame buffer
      const pix = webSamplePixelsRef.current;
      if (pix) {
        const px = Math.max(0, Math.min(pix.w - 1, Math.floor(normX * pix.w)));
        const py = Math.max(0, Math.min(pix.h - 1, Math.floor(normY * pix.h)));
        const idx = (py * pix.w + px) * 4;
        const r = pix.data[idx];
        const g = pix.data[idx + 1];
        const b = pix.data[idx + 2];
        const hex = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
        setSampledColor(hex);
        return;
      }

      const now = Date.now();
      if (now - lastSampledTimeRef.current < 25) return;
      lastSampledTimeRef.current = now;

      try {
        const mediaEl =
          Platform.OS === "web"
            ? getActiveMediaElement(selectedClip?.id || "") ||
              getActiveMediaElement(clipUrl)
            : undefined;
        const hex = await rustCoreBridge.sampleVideoPixel(
          clipUrl,
          currentTime,
          normX,
          normY,
          mediaEl,
        );
        if (hex) {
          setSampledColor(hex);
        }
      } catch {}
    },
    [computeNormCoords, selectedClip?.id, clipUrl, currentTime],
  );

  const updateFromWebClientCoords = useCallback(
    (clientX: number, clientY: number) => {
      const el = canvasAreaRef.current;
      if (!el || typeof el.getBoundingClientRect !== "function") return;
      const rect = el.getBoundingClientRect();
      const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
      setReticlePos({ x: relX, y: relY });
      void sampleAtLocalPosition(relX, relY);
    },
    [sampleAtLocalPosition],
  );

  const measureCanvasWindowOffset = useCallback(() => {
    if (
      Platform.OS !== "web" &&
      canvasAreaRef.current &&
      typeof canvasAreaRef.current.measureInWindow === "function"
    ) {
      canvasAreaRef.current.measureInWindow(
        (x: number, y: number, w: number, h: number) => {
          windowOffsetRef.current = { x, y };
          if (w > 0 && h > 0) {
            frameBoxRef.current = { width: w, height: h };
          }
        },
      );
    }
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          setIsDragging(true);
          measureCanvasWindowOffset();
          const { pageX, pageY, locationX, locationY } = evt.nativeEvent;
          const off = windowOffsetRef.current;
          const relX =
            off.x > 0 || off.y > 0
              ? Math.max(0, Math.min(frameBoxRef.current.width, pageX - off.x))
              : locationX;
          const relY =
            off.x > 0 || off.y > 0
              ? Math.max(0, Math.min(frameBoxRef.current.height, pageY - off.y))
              : locationY;
          setReticlePos({ x: relX, y: relY });
          void sampleAtLocalPosition(relX, relY);
        },
        onPanResponderMove: (evt) => {
          const { pageX, pageY } = evt.nativeEvent;
          const off = windowOffsetRef.current;
          const relX = Math.max(
            0,
            Math.min(frameBoxRef.current.width, pageX - off.x),
          );
          const relY = Math.max(
            0,
            Math.min(frameBoxRef.current.height, pageY - off.y),
          );
          setReticlePos({ x: relX, y: relY });
          void sampleAtLocalPosition(relX, relY);
        },
        onPanResponderRelease: (evt) => {
          setIsDragging(false);
          const { pageX, pageY } = evt.nativeEvent;
          const off = windowOffsetRef.current;
          const relX = Math.max(
            0,
            Math.min(frameBoxRef.current.width, pageX - off.x),
          );
          const relY = Math.max(
            0,
            Math.min(frameBoxRef.current.height, pageY - off.y),
          );
          void sampleAtLocalPosition(relX, relY);
        },
        onPanResponderTerminate: () => {
          setIsDragging(false);
        },
      }),
    [measureCanvasWindowOffset, sampleAtLocalPosition],
  );

  const handleApply = () => {
    onSelectColor(sampledColor);
    onClose();
  };

  const thumbUri = selectedClip?.thumbnail || getMediaThumbnail(selectedClip);
  useEffect(() => {
    if (visible && selectedClip && !thumbUri && !capturedFrameUrl) {
      requestMediaThumbnail(selectedClip);
    }
  }, [visible, selectedClip, thumbUri, capturedFrameUrl]);

  if (!visible) return null;

  const boxW = Math.max(1, frameBoxRef.current.width);
  const boxH = Math.max(1, frameBoxRef.current.height);
  const loupeX = Math.max(36, Math.min(boxW - 36, reticlePos.x));
  const loupeY = Math.max(36, Math.min(boxH - 36, reticlePos.y));

  const imageSource = capturedFrameUrl
    ? { uri: capturedFrameUrl }
    : thumbUri
      ? { uri: thumbUri }
      : selectedClip?.url &&
          (selectedClip.url.endsWith(".png") ||
            selectedClip.url.endsWith(".jpg") ||
            selectedClip.url.endsWith(".jpeg") ||
            selectedClip.url.endsWith(".webp") ||
            selectedClip.type === "image")
        ? { uri: selectedClip.url }
        : null;

  return (
    <Modal visible={visible} transparent={false} animationType="fade" onRequestClose={onClose}>
      <View style={s.container}>
        {/* Header Bar */}
        <View style={s.header}>
          <TouchableOpacity onPress={onClose} style={s.headerBtn} activeOpacity={0.8}>
            <Ionicons name="close" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={s.headerTitleWrap}>
            <Ionicons name="eyedrop" size={15} color="#FFFFFF" />
            <Text style={s.headerTitle}>Color Dropper</Text>
          </View>
          <TouchableOpacity onPress={handleApply} style={s.applyHeaderBtn} activeOpacity={0.8}>
            <Ionicons name="checkmark" size={16} color="#0A0A0C" />
            <Text style={s.applyHeaderBtnText}>Done</Text>
          </TouchableOpacity>
        </View>

        {/* Guidance Prompt */}
        <View style={s.guidanceBanner}>
          <Text style={s.guidanceText}>
            Touch and drag the crosshair over the video background to sample its color.
          </Text>
        </View>

        {/* Interactive Video Surface with Loupe */}
        <View
          ref={canvasAreaRef}
          style={[
            s.canvasArea,
            Platform.OS === "web" ? ({ touchAction: "none", cursor: "crosshair" } as any) : null,
          ]}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            frameBoxRef.current = { width, height };
            setReticlePos({ x: width * 0.5, y: height * 0.5 });
            measureCanvasWindowOffset();
          }}
          {...(Platform.OS === "web"
            ? {
                onMouseDown: (e: any) => {
                  isMouseDownWebRef.current = true;
                  setIsDragging(true);
                  updateFromWebClientCoords(e.clientX, e.clientY);
                },
                onMouseMove: (e: any) => {
                  if (isMouseDownWebRef.current) {
                    updateFromWebClientCoords(e.clientX, e.clientY);
                  }
                },
                onMouseUp: () => {
                  isMouseDownWebRef.current = false;
                  setIsDragging(false);
                },
                onTouchStart: (e: any) => {
                  setIsDragging(true);
                  const t = e.nativeEvent?.touches?.[0] || e.touches?.[0];
                  if (t) updateFromWebClientCoords(t.clientX, t.clientY);
                },
                onTouchMove: (e: any) => {
                  const t = e.nativeEvent?.touches?.[0] || e.touches?.[0];
                  if (t) updateFromWebClientCoords(t.clientX, t.clientY);
                },
                onTouchEnd: () => {
                  setIsDragging(false);
                },
              }
            : panResponder.panHandlers)}
        >
          {/* Frame Display */}
          {imageSource ? (
            <Image source={imageSource} style={s.frameImage} resizeMode="contain" />
          ) : (
            <View style={s.placeholderFrame}>
              <Ionicons name="videocam-outline" size={48} color="#334155" />
              <Text style={s.placeholderText}>Tap anywhere to sample color</Text>
            </View>
          )}

          {/* Single Draggable Loupe Circle */}
          <View
            pointerEvents="none"
            style={[
              s.loupeCircle,
              {
                left: loupeX - 36,
                top: loupeY - 36,
                borderColor: sampledColor,
                shadowColor: sampledColor,
              },
              isDragging && s.loupeDragging,
            ]}
          >
            {/* Loupe Color Core */}
            <View style={[s.loupeCore, { backgroundColor: sampledColor }]} />

            {/* Precision Crosshair */}
            <View style={s.crosshairV} />
            <View style={s.crosshairH} />
            <View style={[s.centerTargetDot, { borderColor: sampledColor }]} />

            {/* Hex Value Floating Pill */}
            <View style={s.hexPill}>
              <View style={[s.hexColorDot, { backgroundColor: sampledColor }]} />
              <Text style={s.hexPillText}>{sampledColor.toUpperCase()}</Text>
            </View>
          </View>
        </View>

        {/* Bottom Control Dock */}
        <View style={s.bottomDock}>
          {/* Quick Chroma Presets */}
          <View style={s.presetsRow}>
            <View style={s.swatchesList}>
              {CHROMA_QUICK_PRESETS.map((p) => {
                const isSelected = sampledColor.toUpperCase() === p.color.toUpperCase();
                return (
                  <TouchableOpacity
                    key={p.color}
                    style={[
                      s.swatchItem,
                      { backgroundColor: p.color },
                      isSelected && s.swatchItemSelected,
                    ]}
                    onPress={() => setSampledColor(p.color)}
                    activeOpacity={0.8}
                  >
                    {isSelected && (
                      <Ionicons
                        name="checkmark"
                        size={12}
                        color={p.color === "#FFFFFF" || p.color === "#00FF00" ? "#000000" : "#FFFFFF"}
                      />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Primary Action Button */}
          <TouchableOpacity style={s.setButton} onPress={handleApply} activeOpacity={0.85}>
            <View style={[s.btnColorPreview, { backgroundColor: sampledColor }]} />
            <Text style={s.setButtonText}>Set Chroma Color ({sampledColor.toUpperCase()})</Text>
            <Ionicons name="checkmark-circle" size={18} color="#0A0A0C" />
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0A0A0C",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: Platform.OS === "ios" ? 50 : 14,
    paddingBottom: 12,
    backgroundColor: "#0A0A0C",
    borderBottomWidth: 1,
    borderBottomColor: "#1C1C1E",
  },
  headerBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#18181A",
    borderWidth: 1,
    borderColor: "#27272A",
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  headerTitle: {
    fontSize: 14,
    fontWeight: "500",
    color: "#EDEDED",
  },
  applyHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  applyHeaderBtnText: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#0A0A0C",
  },
  guidanceBanner: {
    backgroundColor: "#18181A",
    paddingVertical: 6,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#1C1C1E",
  },
  guidanceText: {
    fontSize: 10.5,
    color: "#8E8E93",
    textAlign: "center",
  },
  canvasArea: {
    flex: 1,
    backgroundColor: "#000000",
    position: "relative",
    overflow: "hidden",
  },
  frameImage: {
    width: "100%",
    height: "100%",
  },
  placeholderFrame: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  placeholderText: {
    fontSize: 12,
    color: "#636366",
  },
  touchPoint: {
    position: "absolute",
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    borderWidth: 2,
    borderColor: "#000000",
    zIndex: 10,
  },
  connectorLine: {
    position: "absolute",
    width: 2,
    backgroundColor: "rgba(255, 255, 255, 0.4)",
    zIndex: 9,
  },
  loupeCircle: {
    position: "absolute",
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    backgroundColor: "rgba(10, 14, 23, 0.85)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 20,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 10,
    elevation: 8,
  },
  loupeDragging: {
    transform: [{ scale: 1.08 }],
  },
  loupeCore: {
    position: "absolute",
    width: 48,
    height: 48,
    borderRadius: 24,
    opacity: 0.95,
  },
  crosshairV: {
    position: "absolute",
    width: 1.5,
    height: 32,
    backgroundColor: "#FFFFFF",
    zIndex: 22,
  },
  crosshairH: {
    position: "absolute",
    width: 32,
    height: 1.5,
    backgroundColor: "#FFFFFF",
    zIndex: 22,
  },
  centerTargetDot: {
    position: "absolute",
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 2,
    backgroundColor: "#FFFFFF",
    zIndex: 23,
  },
  hexPill: {
    position: "absolute",
    top: -26,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#070A11",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#1E273A",
  },
  hexColorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  hexPillText: {
    fontSize: 9.5,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.3,
  },
  bottomDock: {
    backgroundColor: "#0A0D15",
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 48,
    borderTopWidth: 1,
    borderTopColor: "#1E273A",
    gap: 12,
  },
  presetsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  autoDetectBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  autoDetectBtnText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#10B981",
  },
  swatchesList: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  swatchItem: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  swatchItemSelected: {
    borderColor: "#FFFFFF",
    borderWidth: 2,
    transform: [{ scale: 1.1 }],
  },
  setButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#FFFFFF",
    paddingVertical: 10,
    borderRadius: 8,
  },
  btnColorPreview: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: "#0A0A0C",
  },
  setButtonText: {
    fontSize: 12,
    fontWeight: "500",
    color: "#0A0A0C",
  },
});
