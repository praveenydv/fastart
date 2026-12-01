import React, { useMemo } from "react";
import { View, Text, StyleSheet, Platform, useWindowDimensions } from "react-native";
import Svg, { Rect } from "react-native-svg";
import { TactileTouchable as TouchableOpacity } from "../Common/TactileTouchable";
import Ionicons from "@expo/vector-icons/Ionicons";
import { styles } from "./PlayerStyles";
import { ActiveTransformItem } from "./playerTypes";
import { applyMotionTracking } from "../../utils/renderer/rendererEffects";
import { evaluateClipAnimation } from "../../utils/animationEngine";

interface PlayerTransformOverlayProps {
  selectedClipId?: string | null;
  activeVideos: any[];
  activeCaptions?: any[];
  activeTexts: any[];
  activeStickers: any[];
  activeTransformItem: ActiveTransformItem | null;
  boxWidth: number;
  canvasHeight: number;
  currentTime: number;
  isPlaying?: boolean;
  onSelectClip?: (id: string | null, type?: string) => void;
  onOpenEditModal?: (clipId: string, clipType: string) => void;
  onOpenMaskModal?: (clipId: string) => void;
  onOpenAnimationModal?: () => void;
  onDuplicateClip?: (clipId: string, clipType: string) => void;
  onDeleteClip?: (clipId: string, clipType: string) => void;
  handleEnterCropMode: (clipId?: string) => void;
  handleStartDrag: (
    e: any,
    mode: "move" | "scale" | "rotate",
    corner?: "tl" | "tr" | "bl" | "br",
    customItem?: any,
  ) => void;
  canvasMultiTouchPanResponder: any;
  nativeBoxPanResponder: any;
  nativeRotPanResponder: any;
  scaleTLResponder: any;
  scaleTRResponder: any;
  scaleBLResponder: any;
  scaleBRResponder: any;
  getItemBaseDimensions: (
    type: "text" | "sticker" | "video" | "caption",
    clip: any,
  ) => { baseW: number; baseH: number };
  getInterpolatedTransform: (
    clip: any,
    curTime: number,
    clipType?: string,
  ) => any;
}

const PlayerTransformOverlayComponent: React.FC<PlayerTransformOverlayProps> = ({
  selectedClipId,
  activeVideos,
  activeCaptions,
  activeTexts,
  activeStickers,
  activeTransformItem,
  boxWidth,
  canvasHeight,
  currentTime,
  isPlaying,
  onSelectClip,
  onOpenEditModal,
  onOpenMaskModal,
  onOpenAnimationModal,
  onDuplicateClip,
  onDeleteClip,
  handleEnterCropMode,
  handleStartDrag,
  canvasMultiTouchPanResponder,
  nativeBoxPanResponder,
  nativeRotPanResponder,
  scaleTLResponder,
  scaleTRResponder,
  scaleBLResponder,
  scaleBRResponder,
  getItemBaseDimensions,
  getInterpolatedTransform,
}) => {
  const { width: windowWidth } = useWindowDimensions();
  const safeBoxW = Math.max(1, boxWidth || 360);
  const safeCanvasH = Math.max(1, canvasHeight || 640);
  const isSmallScreen = windowWidth < 600 || safeBoxW < 440;

  const unselectedHitboxes = useMemo(() => {
    // Fast-path: When video is actively playing, drag hitboxes are inert.
    // Completely bypasses O(N) keyframe interpolation & virtual DOM allocations at 60 FPS.
    if (isPlaying) return null;
    return (
      <>
        {/* Unselected Clickable & Immediately Draggable Hit Areas for Active Videos */}
        {activeVideos.map((vid) => {
          if (selectedClipId === vid.id) return null;
          const vidLyr = typeof vid.layer === "number" && vid.layer > 0 ? vid.layer : undefined;
          const vidTrackZ = vidLyr
            ? vidLyr * 1000 + 10
            : (typeof vid.trackIndex === "number" ? vid.trackIndex : 0) * 100 + 10;
          const kfT = getInterpolatedTransform(vid, currentTime, "video");
          let motionX = 0;
          let motionY = 0;
          let motionScale = 1.0;
          let motionRot = 0;
          const effectiveTrack = vid.motionTrack?.enabled
            ? vid.motionTrack
            : activeVideos.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === vid.id)?.motionTrack;

          if (effectiveTrack && effectiveTrack.enabled) {
            const isCameraCenter = effectiveTrack.actionType === 'camera_center' && vid.motionTrack?.actionType === 'camera_center';
            const isPinned = effectiveTrack.pinnedClipId === vid.id;
            if (isCameraCenter || isPinned) {
              const motion = applyMotionTracking(
                currentTime,
                vid.startTime,
                vid.duration,
                effectiveTrack,
              );
              motionX = (motion.dx / 100) * boxWidth;
              motionY = (motion.dy / 100) * canvasHeight;
              motionScale = motion.dScale;
              motionRot = motion.dRot;
            }
          }
          const s = (kfT?.scale ?? vid.transform?.scale ?? vid.scale ?? 1.0) * motionScale;
          const rot = (kfT?.rotation ?? vid.transform?.rotation ?? vid.rotation ?? 0) + motionRot;
          const rawX = kfT ? kfT.x : (vid.transform?.x || 0);
          const rawY = kfT ? kfT.y : (vid.transform?.y || 0);
          const cx = boxWidth / 2 + rawX + motionX;
          const cy = canvasHeight / 2 + rawY + motionY;
          const { baseW, baseH } = getItemBaseDimensions("video", vid);
          const w = Math.round(baseW * s);
          const h = Math.round(baseH * s);
          const itemObj = {
            id: vid.id,
            type: "video" as const,
            label: vid.title,
            pos: {
              x: 50 + ((rawX + motionX) / safeBoxW) * 100,
              y: 50 + ((rawY + motionY) / safeCanvasH) * 100,
            },
            scale: s,
            rotation: rot,
            width: w,
            height: h,
          };
          return (
            <TouchableOpacity
              key={vid.id}
              activeOpacity={0.85}
              onPress={() => onSelectClip?.(vid.id, vid.type || "video")}
              style={[
                styles.unselectedHitBox,
                {
                  left: cx - w / 2,
                  top: cy - h / 2,
                  width: w,
                  height: h,
                  zIndex: vidTrackZ,
                  transform: [{ rotate: `${rot}deg` }],
                },
              ]}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => {
                      onSelectClip?.(vid.id, vid.type || "video");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                    onTouchStart: (e: any) => {
                      onSelectClip?.(vid.id, vid.type || "video");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                  } as any)
                : {})}
            />
          );
        })}

        {/* Unselected Clickable & Immediately Draggable Hit Boxes for Active Captions */}
        {(activeCaptions || []).map((cap) => {
          if (cap.id === selectedClipId) return null;
          const capLyr = typeof cap.layer === "number" && cap.layer > 0 ? cap.layer : undefined;
          const capTrackZ = capLyr
            ? capLyr * 1000 + 15
            : (typeof cap.trackIndex === "number" ? cap.trackIndex : 2) * 100 + 15;
          const kfT = getInterpolatedTransform(cap, currentTime, "caption");
          const elapsed = Math.max(0, currentTime - cap.startTime);
          const animEval = evaluateClipAnimation(
            cap.animation,
            elapsed,
            cap.duration || 3.0,
            boxWidth,
            canvasHeight,
            1.0,
            cap.text
          );
          const animScale = (animEval.scaleX + animEval.scaleY) / 2;
          const animOffsetX = animEval.offsetX;
          const animOffsetY = animEval.offsetY;
          const animRot = animEval.rotation;
          let motionX = 0;
          let motionY = 0;
          let motionScale = 1.0;
          let motionRot = 0;
          const effectiveTrack = cap.motionTrack?.enabled
            ? cap.motionTrack
            : activeVideos.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === cap.id)?.motionTrack;

          if (effectiveTrack && effectiveTrack.enabled) {
            const motion = applyMotionTracking(
              currentTime,
              cap.startTime,
              cap.duration,
              effectiveTrack,
            );
            motionX = (motion.dx / 100) * boxWidth;
            motionY = (motion.dy / 100) * canvasHeight;
            motionScale = motion.dScale;
            motionRot = motion.dRot;
          }
          const s = (kfT?.scale ?? cap.scale ?? 1.0) * animScale * motionScale;
          const rot = (kfT?.rotation ?? cap.rotation ?? 0) + motionRot + animRot;
          const rawX = kfT ? kfT.x : (cap.position?.x ?? 50);
          const rawY = kfT ? kfT.y : (cap.position?.y ?? 80);
          const cx = (rawX / 100) * boxWidth + animOffsetX + motionX;
          const cy = (rawY / 100) * canvasHeight + animOffsetY + motionY;
          const { baseW, baseH } = getItemBaseDimensions("caption", cap);
          const w = Math.round(baseW * s);
          const h = Math.round(baseH * s);
          const itemObj = {
            id: cap.id,
            type: "caption" as const,
            label: cap.text,
            pos: {
              x: rawX + ((animOffsetX + motionX) / safeBoxW) * 100,
              y: rawY + ((animOffsetY + motionY) / safeCanvasH) * 100,
            },
            scale: s,
            rotation: rot,
            width: w,
            height: h,
          };
          return (
            <TouchableOpacity
              key={cap.id}
              activeOpacity={0.85}
              onPress={() => onSelectClip?.(cap.id, "caption")}
              style={[
                styles.unselectedHitBox,
                {
                  left: cx - w / 2,
                  top: cy - h / 2,
                  width: w,
                  height: h,
                  zIndex: capTrackZ,
                  transform: [{ rotate: `${rot}deg` }],
                },
              ]}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => {
                      onSelectClip?.(cap.id, "caption");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                    onTouchStart: (e: any) => {
                      onSelectClip?.(cap.id, "caption");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                  } as any)
                : {})}
            />
          );
        })}

        {/* Unselected Clickable & Immediately Draggable Hit Boxes for Active Texts */}
        {activeTexts.map((txt) => {
          if (txt.id === selectedClipId) return null;
          const txtLyr = typeof txt.layer === "number" && txt.layer > 0 ? txt.layer : undefined;
          const txtTrackZ = txtLyr
            ? txtLyr * 1000 + 20
            : (typeof txt.trackIndex === "number" ? txt.trackIndex : 2) * 100 + 20;
          const kfT = getInterpolatedTransform(txt, currentTime, "text");
          const elapsed = Math.max(0, currentTime - (txt.startTime || 0));
          const animEval = evaluateClipAnimation(
            txt.animation,
            elapsed,
            txt.duration || 3.0,
            boxWidth,
            canvasHeight,
            1.0,
            txt.text
          );
          const animScale = (animEval.scaleX + animEval.scaleY) / 2;
          const animOffsetX = animEval.offsetX;
          const animOffsetY = animEval.offsetY;
          const animRot = animEval.rotation;
          let motionX = 0;
          let motionY = 0;
          let motionScale = 1.0;
          let motionRot = 0;
          const effectiveTrack = txt.motionTrack?.enabled
            ? txt.motionTrack
            : activeVideos.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === txt.id)?.motionTrack;

          if (effectiveTrack && effectiveTrack.enabled) {
            const motion = applyMotionTracking(
              currentTime,
              txt.startTime,
              txt.duration,
              effectiveTrack,
            );
            motionX = (motion.dx / 100) * boxWidth;
            motionY = (motion.dy / 100) * canvasHeight;
            motionScale = motion.dScale;
            motionRot = motion.dRot;
          }
          const s = (kfT?.scale ?? txt.scale ?? 1.0) * animScale * motionScale;
          const rot = (kfT?.rotation ?? txt.rotation ?? 0) + motionRot + animRot;
          const rawX = kfT ? kfT.x : (txt.position?.x ?? 50);
          const rawY = kfT ? kfT.y : (txt.position?.y ?? 35);
          const cx = (rawX / 100) * boxWidth + animOffsetX + motionX;
          const cy = (rawY / 100) * canvasHeight + animOffsetY + motionY;
          const { baseW, baseH } = getItemBaseDimensions("text", txt);
          const w = Math.round(baseW * s);
          const h = Math.round(baseH * s);
          const itemObj = {
            id: txt.id,
            type: "text" as const,
            label: txt.text,
            pos: {
              x: rawX + ((animOffsetX + motionX) / safeBoxW) * 100,
              y: rawY + ((animOffsetY + motionY) / safeCanvasH) * 100,
            },
            scale: s,
            rotation: rot,
            width: w,
            height: h,
          };
          return (
            <TouchableOpacity
              key={txt.id}
              activeOpacity={0.85}
              onPress={() => onSelectClip?.(txt.id, "text")}
              style={[
                styles.unselectedHitBox,
                {
                  left: cx - w / 2,
                  top: cy - h / 2,
                  width: w,
                  height: h,
                  zIndex: txtTrackZ,
                  transform: [{ rotate: `${rot}deg` }],
                },
              ]}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => {
                      onSelectClip?.(txt.id, "text");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                    onTouchStart: (e: any) => {
                      onSelectClip?.(txt.id, "text");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                  } as any)
                : {})}
            />
          );
        })}

        {/* Unselected Clickable & Immediately Draggable Hit Boxes for Active Stickers */}
        {activeStickers.map((stk) => {
          if (stk.id === selectedClipId) return null;
          const stkLyr = typeof stk.layer === "number" && stk.layer > 0 ? stk.layer : undefined;
          const stkTrackZ = stkLyr
            ? stkLyr * 1000 + 25
            : (typeof stk.trackIndex === "number" ? stk.trackIndex : 3) * 100 + 25;
          const kfT = getInterpolatedTransform(stk, currentTime, "sticker");
          const elapsed = Math.max(0, currentTime - (stk.startTime || 0));
          const animEval = evaluateClipAnimation(
            stk.animation,
            elapsed,
            stk.duration || 3.0,
            boxWidth,
            canvasHeight,
            1.0
          );
          const animScale = (animEval.scaleX + animEval.scaleY) / 2;
          const animOffsetX = animEval.offsetX;
          const animOffsetY = animEval.offsetY;
          const animRot = animEval.rotation;
          let motionX = 0;
          let motionY = 0;
          let motionScale = 1.0;
          let motionRot = 0;
          const effectiveTrack = stk.motionTrack?.enabled
            ? stk.motionTrack
            : activeVideos.find((v) => v.motionTrack?.enabled && v.motionTrack.pinnedClipId === stk.id)?.motionTrack;

          if (effectiveTrack && effectiveTrack.enabled) {
            const motion = applyMotionTracking(
              currentTime,
              stk.startTime,
              stk.duration,
              effectiveTrack,
            );
            motionX = (motion.dx / 100) * boxWidth;
            motionY = (motion.dy / 100) * canvasHeight;
            motionScale = motion.dScale;
            motionRot = motion.dRot;
          }
          const s = (kfT?.scale ?? stk.scale ?? 1.2) * animScale * motionScale;
          const rot = (kfT?.rotation ?? stk.rotation ?? 0) + motionRot + animRot;
          const rawX = kfT ? kfT.x : (stk.position?.x ?? 50);
          const rawY = kfT ? kfT.y : (stk.position?.y ?? 50);
          const cx = (rawX / 100) * boxWidth + animOffsetX + motionX;
          const cy = (rawY / 100) * canvasHeight + animOffsetY + motionY;
          const { baseW, baseH } = getItemBaseDimensions("sticker", stk);
          const w = Math.round(baseW * s);
          const h = Math.round(baseH * s);
          const itemObj = {
            id: stk.id,
            type: "sticker" as const,
            label: stk.char,
            pos: {
              x: rawX + ((animOffsetX + motionX) / safeBoxW) * 100,
              y: rawY + ((animOffsetY + motionY) / safeCanvasH) * 100,
            },
            scale: s,
            rotation: rot,
            width: w,
            height: h,
          };
          return (
            <TouchableOpacity
              key={stk.id}
              activeOpacity={0.85}
              onPress={() => onSelectClip?.(stk.id, "sticker")}
              style={[
                styles.unselectedHitBox,
                {
                  left: cx - w / 2,
                  top: cy - h / 2,
                  width: w,
                  height: h,
                  zIndex: stkTrackZ,
                  transform: [{ rotate: `${rot}deg` }],
                },
              ]}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => {
                      onSelectClip?.(stk.id, "sticker");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                    onTouchStart: (e: any) => {
                      onSelectClip?.(stk.id, "sticker");
                      handleStartDrag(e, "move", undefined, itemObj);
                    },
                  } as any)
                : {})}
            />
          );
        })}
      </>
    );
  }, [
    isPlaying,
    activeVideos,
      activeCaptions,
      activeTexts,
      activeStickers,
      selectedClipId,
      boxWidth,
      canvasHeight,
      currentTime,
      safeBoxW,
      safeCanvasH,
      onSelectClip,
      handleStartDrag,
      getItemBaseDimensions,
      getInterpolatedTransform,
    ],
  );

  return (
    <>
      <View
        style={StyleSheet.absoluteFill}
        {...canvasMultiTouchPanResponder.panHandlers}
      >
        {/* Background Tap on empty canvas area to cleanly Deselect */}
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={() => {
            if (selectedClipId) onSelectClip?.(null);
          }}
        />

        {/* Unselected Clickable & Immediately Draggable Hit Areas */}
        {unselectedHitboxes}

        {/* Magnetic Center Alignment Guidelines (when item is snapped to center) */}
        {activeTransformItem && Math.abs(activeTransformItem.pos.x - 50) < 0.25 && (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: Math.round(boxWidth / 2),
              width: 1,
              backgroundColor: "#00F2FE",
              zIndex: 9999,
              opacity: 0.85,
            }}
          />
        )}
        {activeTransformItem && Math.abs(activeTransformItem.pos.y - 50) < 0.25 && (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: Math.round(canvasHeight / 2),
              height: 1,
              backgroundColor: "#00F2FE",
              zIndex: 9999,
              opacity: 0.85,
            }}
          />
        )}

        {/* Active Selected Transform Bounding Box with Hand Drag, Resize & Rotate Handles */}
        {activeTransformItem && (
          <View
            style={[
              styles.activeTransformBox,
              {
                zIndex: 10000,
                left: 0,
                top: 0,
                width: activeTransformItem.width,
                height: activeTransformItem.height,
                transform: [
                  {
                    translateX:
                      (activeTransformItem.pos.x / 100) * boxWidth -
                      activeTransformItem.width / 2,
                  },
                  {
                    translateY:
                      (activeTransformItem.pos.y / 100) * canvasHeight -
                      activeTransformItem.height / 2,
                  },
                  { rotate: `${activeTransformItem.rotation}deg` },
                ],
              },
            ]}
            {...(Platform.OS === "web"
              ? ({
                  onMouseDown: (e: any) => handleStartDrag(e, "move"),
                  onTouchStart: (e: any) => handleStartDrag(e, "move"),
                  onDoubleClick: (e: any) => {
                    e.stopPropagation?.();
                    if (
                      activeTransformItem.type === "text" ||
                      activeTransformItem.type === "caption" ||
                      activeTransformItem.type === "sticker"
                    ) {
                      onOpenEditModal?.(
                        activeTransformItem.id,
                        activeTransformItem.type,
                      );
                    } else if (activeTransformItem.type === "video") {
                      handleEnterCropMode(activeTransformItem.id);
                    }
                  },
                } as any)
              : nativeBoxPanResponder.panHandlers)}
          >
            {/* Crisp, widely spaced dashed bounding box */}
            <Svg
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              width={activeTransformItem.width}
              height={activeTransformItem.height}
            >
              {/* Dark backing dashes for contrast against bright scenes */}
              <Rect
                x={1}
                y={1}
                width={Math.max(0, activeTransformItem.width - 2)}
                height={Math.max(0, activeTransformItem.height - 2)}
                rx={4}
                ry={4}
                fill="none"
                stroke="rgba(0, 0, 0, 0.65)"
                strokeWidth={2.4}
                strokeDasharray={[6, 9]}
              />
              {/* Crisp white dashes clearly separated with generous 9px gaps */}
              <Rect
                x={1}
                y={1}
                width={Math.max(0, activeTransformItem.width - 2)}
                height={Math.max(0, activeTransformItem.height - 2)}
                rx={4}
                ry={4}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={1.8}
                strokeDasharray={[6, 9]}
              />
            </Svg>

            {/* Top Rotation Stem Line & Handle Knob */}
            <>
              <View style={styles.rotStem} pointerEvents="none" />
              <View
                style={styles.rotKnob}
                hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                {...(Platform.OS === "web"
                  ? ({
                      onMouseDown: (e: any) => handleStartDrag(e, "rotate"),
                      onTouchStart: (e: any) => handleStartDrag(e, "rotate"),
                    } as any)
                  : nativeRotPanResponder.panHandlers)}
              >
                <Ionicons name="sync-outline" size={16} color="#000000" />
              </View>
            </>

            {/* 4 Corner Resize Handles */}
            <View
              style={[styles.cornerHandle, styles.handleTL]}
              hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => handleStartDrag(e, "scale", "tl"),
                    onTouchStart: (e: any) => handleStartDrag(e, "scale", "tl"),
                  } as any)
                : scaleTLResponder.panHandlers)}
            />
            <View
              style={[styles.cornerHandle, styles.handleTR]}
              hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => handleStartDrag(e, "scale", "tr"),
                    onTouchStart: (e: any) => handleStartDrag(e, "scale", "tr"),
                  } as any)
                : scaleTRResponder.panHandlers)}
            />
            <View
              style={[styles.cornerHandle, styles.handleBL]}
              hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => handleStartDrag(e, "scale", "bl"),
                    onTouchStart: (e: any) => handleStartDrag(e, "scale", "bl"),
                  } as any)
                : scaleBLResponder.panHandlers)}
            />
            <View
              style={[styles.cornerHandle, styles.handleBR]}
              hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
              {...(Platform.OS === "web"
                ? ({
                    onMouseDown: (e: any) => handleStartDrag(e, "scale", "br"),
                    onTouchStart: (e: any) => handleStartDrag(e, "scale", "br"),
                  } as any)
                : scaleBRResponder.panHandlers)}
            />
          </View>
        )}
      </View>

      {/* Quick Action HUD Bar for Selected Item */}
      {activeTransformItem && (
        <View style={styles.floatingHudContainer} pointerEvents="box-none">
          <View
            style={[
              styles.floatingHudContentCompact,
              isSmallScreen && { paddingHorizontal: 6, paddingVertical: 4, gap: 4 },
            ]}
            pointerEvents="auto"
          >
            {/* Edit Action (for text, captions and stickers only; videos use Crop) */}
            {(activeTransformItem.type === "text" ||
              activeTransformItem.type === "caption" ||
              activeTransformItem.type === "sticker") && (
              <TouchableOpacity
                style={[
                  styles.floatingActionBtn,
                  isSmallScreen && styles.floatingActionBtnIconOnly,
                ]}
                onPress={() => {
                  onOpenEditModal?.(
                    activeTransformItem.id,
                    activeTransformItem.type,
                  );
                }}
                {...(Platform.OS === "web"
                  ? ({
                      onClick: (e: any) => {
                        e.stopPropagation?.();
                        onOpenEditModal?.(
                          activeTransformItem.id,
                          activeTransformItem.type,
                        );
                      },
                      onMouseDown: (e: any) => e.stopPropagation?.(),
                    } as any)
                  : {})}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Edit"
              >
                <Ionicons name="pencil" size={isSmallScreen ? 14 : 13} color="#FFFFFF" />
                {!isSmallScreen && <Text style={styles.floatingBtnText}>Edit</Text>}
              </TouchableOpacity>
            )}

            {/* Video Crop Action */}
            {activeTransformItem.type === "video" && (
              <TouchableOpacity
                style={[
                  styles.floatingActionBtn,
                  isSmallScreen && styles.floatingActionBtnIconOnly,
                ]}
                onPress={() => {
                  handleEnterCropMode(activeTransformItem.id);
                }}
                {...(Platform.OS === "web"
                  ? ({
                      onClick: (e: any) => {
                        e.stopPropagation?.();
                        handleEnterCropMode(activeTransformItem.id);
                      },
                      onMouseDown: (e: any) => e.stopPropagation?.(),
                    } as any)
                  : {})}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Crop"
              >
                <Ionicons name="crop" size={isSmallScreen ? 14 : 13} color="#FFFFFF" />
                {!isSmallScreen && <Text style={styles.floatingBtnText}>Crop</Text>}
              </TouchableOpacity>
            )}

            {/* Video Mask Action */}
            {activeTransformItem.type === "video" && (
              <TouchableOpacity
                style={[
                  styles.floatingActionBtn,
                  isSmallScreen && styles.floatingActionBtnIconOnly,
                ]}
                onPress={() => {
                  onOpenMaskModal?.(activeTransformItem.id);
                }}
                {...(Platform.OS === "web"
                  ? ({
                      onClick: (e: any) => {
                        e.stopPropagation?.();
                        onOpenMaskModal?.(activeTransformItem.id);
                      },
                      onMouseDown: (e: any) => e.stopPropagation?.(),
                    } as any)
                  : {})}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Mask"
              >
                <Ionicons name="shapes-outline" size={isSmallScreen ? 14 : 13} color="#00F2FE" />
                {!isSmallScreen && (
                  <Text style={[styles.floatingBtnText, { color: "#00F2FE" }]}>
                    Mask
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {/* Animation Action */}
            {onOpenAnimationModal && (
              <TouchableOpacity
                style={[
                  styles.floatingActionBtn,
                  isSmallScreen && styles.floatingActionBtnIconOnly,
                ]}
                onPress={() => {
                  onOpenAnimationModal();
                }}
                {...(Platform.OS === "web"
                  ? ({
                      onClick: (e: any) => {
                        e.stopPropagation?.();
                        onOpenAnimationModal();
                      },
                      onMouseDown: (e: any) => e.stopPropagation?.(),
                    } as any)
                  : {})}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Animation"
              >
                <Ionicons name="play-circle-outline" size={isSmallScreen ? 14 : 13} color="#A78BFA" />
                {!isSmallScreen && (
                  <Text style={[styles.floatingBtnText, { color: "#A78BFA" }]}>
                    Anim
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {/* Duplicate / Copy Action */}
            {onDuplicateClip && (
              <TouchableOpacity
                style={[
                  styles.floatingActionBtn,
                  isSmallScreen && styles.floatingActionBtnIconOnly,
                ]}
                onPress={() => {
                  onDuplicateClip(
                    activeTransformItem.id,
                    activeTransformItem.type,
                  );
                }}
                {...(Platform.OS === "web"
                  ? ({
                      onClick: (e: any) => {
                        e.stopPropagation?.();
                        onDuplicateClip(
                          activeTransformItem.id,
                          activeTransformItem.type,
                        );
                      },
                      onMouseDown: (e: any) => e.stopPropagation?.(),
                    } as any)
                  : {})}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Copy"
              >
                <Ionicons name="copy-outline" size={isSmallScreen ? 14 : 13} color="#00F2FE" />
                {!isSmallScreen && (
                  <Text style={[styles.floatingBtnText, { color: "#00F2FE" }]}>
                    Copy
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {/* Delete */}
            <TouchableOpacity
              style={[
                styles.floatingActionBtn,
                styles.floatingDeleteBtn,
                isSmallScreen && styles.floatingActionBtnIconOnly,
              ]}
              onPress={() => {
                onDeleteClip?.(activeTransformItem.id, activeTransformItem.type);
              }}
              {...(Platform.OS === "web"
                ? ({
                    onClick: (e: any) => {
                      e.stopPropagation?.();
                      onDeleteClip?.(activeTransformItem.id, activeTransformItem.type);
                    },
                    onMouseDown: (e: any) => e.stopPropagation?.(),
                  } as any)
                : {})}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Delete"
            >
              <Ionicons name="trash-outline" size={isSmallScreen ? 14 : 13} color="#FB7185" />
              {!isSmallScreen && (
                <Text style={[styles.floatingBtnText, { color: "#FB7185" }]}>
                  Delete
                </Text>
              )}
            </TouchableOpacity>

            {/* Done */}
            <TouchableOpacity
              style={[
                styles.floatingActionBtn,
                styles.floatingDoneBtn,
                isSmallScreen && styles.floatingActionBtnIconOnly,
              ]}
              onPress={() => {
                onSelectClip?.(null);
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Done"
            >
              <Ionicons
                name="checkmark-circle-outline"
                size={isSmallScreen ? 15 : 14}
                color="#10B981"
              />
              {!isSmallScreen && (
                <Text style={[styles.floatingBtnText, { color: "#10B981" }]}>
                  Done
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}
    </>
  );
};

export const PlayerTransformOverlay = React.memo(PlayerTransformOverlayComponent);
export default PlayerTransformOverlay;
