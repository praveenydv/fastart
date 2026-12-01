import React from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Platform,
} from "react-native";
import { TactileTouchable as TouchableOpacity } from "./Common/TactileTouchable";
import Ionicons from "@expo/vector-icons/Ionicons";
import { theme } from "../constants/theme";
import { mediaHasAudioTrack } from "../utils/mediaAudioDetector";
import FastArtLogo from "./FastArtLogo";

export interface ToolbarProps {
  selectedClip: any | null;
  selectedClipType?: string;
  project?: any;
  onDeselectClip: () => void;
  onSelectMainClip?: () => void;
  onSplitClip: () => void;
  onDeleteClip: () => void;
  onDuplicateClip: () => void;
  onRotateClip?: () => void;
  onToggleReverse?: () => void;
  onOpenSpeedModal: () => void;
  onOpenVolumeModal?: () => void;
  onOpenCropModal?: () => void;
  onOpenTransformModal?: (
    tab?: "crop" | "flip" | "rotate" | "stretch" | "angle",
  ) => void;
  onOpenMaskModal?: () => void;
  onOpenAudioModal: () => void;
  onOpenTextModal: () => void;
  onOpenFiltersModal: () => void;
  onOpenEffectsModal: () => void;
  onOpenStickersModal: () => void;
  onOpenMediaPicker: () => void;
  onOpenReplaceMedia?: () => void;
  onOpenEnhance?: () => void;
  onOpenAutoCut?: () => void;
  onOpenCutoutModal?: (mode?: "auto" | "chroma") => void;
  onOpenMotionTracking?: () => void;
  onOpenCanvasModal?: () => void;
  onOpenBackgroundModal?: () => void;
  onOpenKeyframeModal?: () => void;
  onOpenAutoCaptions?: () => void;
  onOpenTransitionsModal?: () => void;
  onToggleDenoise?: () => void;
  onExtractAudio?: () => void;
  onFreezeFrame?: () => void;
  onMoveClip?: (
    clipId: string,
    trackType: "text" | "video" | "audio" | "sticker" | "effects" | "caption",
    newStartTime: number,
    newTrackIndex?: number,
    isInsertNewTrack?: boolean,
  ) => void;
  onApplyFilter?: (filterId: string, intensity?: number) => void;
  onApplySpeed?: (speed: number) => void;
  onApplyVolume?: (volume: number) => void;
  onApplyRatio?: (ratio: string) => void;
  onApplyCanvasBg?: (bg: string) => void;
  onAddText?: (text: string, color?: string) => void;
  onAddSticker?: (label: string) => void;
  onAddEffect?: (effectId: string) => void;
  orientation?: "horizontal" | "vertical";
  onSelectDesktopTab?: (tab: "media" | "audio") => void;
  onOpenOpacityModal?: () => void;
  onOpenAnimationModal?: () => void;
  onOpenAudioEffectsModal?: () => void;
  onOpenBlendModal?: () => void;
  onOpenHSLModal?: () => void;
  onOpenAdjustModal?: () => void;
  onOpenAutoReframeModal?: () => void;
  onToggleCompoundClip?: () => void;
  /** ID of the currently-open modal/panel — used to highlight the active toolbar button */
  activeToolId?: string;
  onCloseModal?: () => void;
  onBackToHome?: () => void;
  settings?: any;
}

// Global tools for whole video (when no clip is selected) - Matches CapCut
const ROOT_TOOLS = [
  { id: "media", title: "Media", icon: "folder-open-outline" as const },
  { id: "audio", title: "Audio", icon: "musical-notes-outline" as const },
  { id: "text", title: "Text", icon: "text-outline" as const },
  { id: "captions", title: "Captions", icon: "chatbox-ellipses-outline" as const },
  { id: "adjust", title: "Adjust", icon: "options-outline" as const },
  { id: "effects", title: "Effects", icon: "sparkles-outline" as const },
  { id: "filters", title: "Filters", icon: "color-filter-outline" as const },
  { id: "stickers", title: "Stickers", icon: "happy-outline" as const },
  { id: "canvas", title: "Ratio", icon: "resize-outline" as const },
  { id: "background", title: "Background", icon: "image-outline" as const },
];

// Clip-specific tools (when video clip is selected) - Clean CapCut hierarchy
const VIDEO_CLIP_TOOLS = [
  { id: "split", title: "Split", icon: "cut-outline" as const },
  { id: "speed", title: "Speed", icon: "speedometer-outline" as const },
  {
    id: "volume",
    title: "Volume",
    icon: "volume-medium-outline" as const,
    requiresAudio: true,
  },
  { id: "animation", title: "Animation", icon: "play-circle-outline" as const },
  { id: "transform", title: "Transform", icon: "crop-outline" as const },
  { id: "reframe", title: "Reframe", icon: "scan-outline" as const },
  { id: "cutout", title: "Cutout", icon: "person-outline" as const },
  { id: "mask", title: "Mask", icon: "shapes-outline" as const },
  { id: "blend", title: "Blend", icon: "layers-outline" as const },
  { id: "adjust", title: "Adjust", icon: "options-outline" as const },
  { id: "filters", title: "Filters", icon: "color-filter-outline" as const },
  { id: "hsl", title: "HSL", icon: "color-palette-outline" as const },
  { id: "effects", title: "Effects", icon: "sparkles-outline" as const },
  { id: "transitions", title: "Transitions", icon: "swap-horizontal-outline" as const },
  { id: "keyframe", title: "Keyframe", icon: "diamond-outline" as const },
  {
    id: "audio_effects",
    title: "Voice FX",
    icon: "mic-outline" as const,
    requiresAudio: true,
  },
  { id: "tracking", title: "Tracking", icon: "locate-outline" as const },
  {
    id: "extract_audio",
    title: "Extract",
    icon: "musical-note-outline" as const,
    requiresAudio: true,
  },
  { id: "replace", title: "Replace", icon: "sync-outline" as const },
  { id: "reverse", title: "Reverse", icon: "play-back-outline" as const },
  { id: "freeze", title: "Freeze", icon: "snow-outline" as const },
  { id: "compound", title: "Compound", icon: "albums-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

// Photo/Image-specific tools (tailored for still graphics, removing audio/speed)
const PHOTO_CLIP_TOOLS = [
  { id: "animation", title: "Animation", icon: "play-circle-outline" as const },
  { id: "transform", title: "Transform", icon: "crop-outline" as const },
  { id: "cutout", title: "Cutout", icon: "person-outline" as const },
  { id: "mask", title: "Mask", icon: "shapes-outline" as const },
  { id: "blend", title: "Blend", icon: "layers-outline" as const },
  { id: "adjust", title: "Adjust", icon: "options-outline" as const },
  { id: "filters", title: "Filters", icon: "color-filter-outline" as const },
  { id: "hsl", title: "HSL", icon: "color-palette-outline" as const },
  { id: "effects", title: "Effects", icon: "sparkles-outline" as const },
  { id: "transitions", title: "Transitions", icon: "swap-horizontal-outline" as const },
  { id: "keyframe", title: "Keyframe", icon: "diamond-outline" as const },
  { id: "replace", title: "Replace", icon: "sync-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

const TEXT_CLIP_TOOLS = [
  { id: "text", title: "Edit", icon: "text-outline" as const },
  { id: "animation", title: "Animation", icon: "play-circle-outline" as const },
  { id: "tracking", title: "Track", icon: "locate-outline" as const },
  { id: "keyframe", title: "Keyframe", icon: "diamond-outline" as const },
  { id: "opacity", title: "Opacity", icon: "contrast-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

const CAPTION_CLIP_TOOLS = [
  { id: "captions", title: "Captions", icon: "chatbox-ellipses-outline" as const },
  { id: "text", title: "Style", icon: "text-outline" as const },
  { id: "animation", title: "Animation", icon: "play-circle-outline" as const },
  { id: "keyframe", title: "Keyframe", icon: "diamond-outline" as const },
  { id: "opacity", title: "Opacity", icon: "contrast-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

const STICKER_CLIP_TOOLS = [
  {
    id: "stickers",
    title: "Stickers",
    icon: "happy-outline" as const,
  },
  { id: "animation", title: "Animation", icon: "play-circle-outline" as const },
  { id: "tracking", title: "Track", icon: "locate-outline" as const },
  { id: "keyframe", title: "Keyframe", icon: "diamond-outline" as const },
  { id: "opacity", title: "Opacity", icon: "contrast-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

const AUDIO_CLIP_TOOLS = [
  { id: "split", title: "Split", icon: "cut-outline" as const },
  { id: "volume", title: "Volume", icon: "volume-high-outline" as const },
  { id: "beats", title: "Beats", icon: "pulse-outline" as const },
  { id: "speed", title: "Speed", icon: "speedometer-outline" as const },
  {
    id: "audio_effects",
    title: "Voice FX",
    icon: "mic-outline" as const,
  },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

const EFFECT_CLIP_TOOLS = [
  { id: "effects", title: "Effects", icon: "sparkles-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

const ADJUSTMENT_CLIP_TOOLS = [
  { id: "adjust", title: "Adjust", icon: "options-outline" as const },
  { id: "hsl", title: "HSL", icon: "color-palette-outline" as const },
  { id: "filters", title: "Filters", icon: "color-filter-outline" as const },
  { id: "opacity", title: "Opacity", icon: "contrast-outline" as const },
  { id: "split", title: "Split", icon: "cut-outline" as const },
  { id: "copy", title: "Copy", icon: "copy-outline" as const },
  { id: "delete", title: "Delete", icon: "trash-outline" as const },
];

function ToolbarComponent({
  selectedClip,
  selectedClipType = "video",
  project,
  onDeselectClip,
  onSelectMainClip,
  onSplitClip,
  onDeleteClip,
  onDuplicateClip,
  onRotateClip,
  onToggleReverse,
  onOpenSpeedModal,
  onOpenVolumeModal,
  onOpenCropModal,
  onOpenTransformModal,
  onOpenMaskModal,
  onOpenAudioModal,
  onOpenTextModal,
  onOpenFiltersModal,
  onOpenEffectsModal,
  onOpenStickersModal,
  onOpenMediaPicker,
  onOpenReplaceMedia,
  onOpenEnhance,
  onOpenCutoutModal,
  onOpenMotionTracking,
  onOpenCanvasModal,
  onOpenBackgroundModal,
  onOpenKeyframeModal,
  onOpenAutoCaptions,
  onOpenTransitionsModal,
  onToggleDenoise,
  onExtractAudio,
  onFreezeFrame,
  orientation = "horizontal",
  onSelectDesktopTab,
  onOpenOpacityModal,
  onOpenAnimationModal,
  onOpenAudioEffectsModal,
  onOpenBlendModal,
  onOpenHSLModal,
  onOpenAdjustModal,
  onOpenAutoReframeModal,
  onToggleCompoundClip,
  activeToolId,
  onCloseModal,
  onBackToHome,
  settings,
}: ToolbarProps) {
  const isVertical = orientation === "vertical";
  const hasAudio = selectedClip ? mediaHasAudioTrack(selectedClip) : false;

  const horizontalScrollRef = React.useRef<any>(null);

  // When selected clip changes (e.g. user goes back to root tools), reset scroll to start immediately
  React.useEffect(() => {
    horizontalScrollRef.current?.scrollTo({ x: 0, animated: false });
  }, [selectedClip?.id]);

  const clipCategoryLabel = React.useMemo(() => {
    if (!selectedClip) return "";
    switch (selectedClipType) {
      case "text":
        return "Text";
      case "caption":
      case "captions":
        return "Captions";
      case "sticker":
      case "stickers":
        return "Stickers";
      case "audio":
        return "Audio";
      case "effects":
      case "effect":
        return "Effects";
      case "video":
      default:
        return selectedClip.type === "photo" ? "Photo" : "Video";
    }
  }, [selectedClip, selectedClipType]);

  const handleToolAction = (toolId: string) => {
    // If user clicks the currently active tool, toggle it closed to make timeline visible again
    if (activeToolId === toolId && onCloseModal) {
      onCloseModal();
      return;
    }
    switch (toolId) {
      case "edit":
        if (!selectedClip) {
          if (onSelectMainClip) onSelectMainClip();
        } else if (
          selectedClipType === "sticker" ||
          selectedClipType === "stickers"
        ) {
          onOpenStickersModal();
        } else if (
          selectedClipType === "caption" ||
          selectedClipType === "captions"
        ) {
          if (onOpenAutoCaptions) onOpenAutoCaptions();
          else onOpenTextModal();
        } else if (selectedClipType === "text") {
          onOpenTextModal();
        } else {
          if (onOpenTransformModal) onOpenTransformModal("crop");
        }
        break;
      case "overlay":
      case "media":
        if (isVertical && onSelectDesktopTab) {
          onSelectDesktopTab("media");
        } else {
          onOpenMediaPicker();
        }
        break;
      case "audio":
        if (isVertical && onSelectDesktopTab) {
          onSelectDesktopTab("audio");
        } else {
          onOpenAudioModal();
        }
        break;
      case "text":
        onOpenTextModal();
        break;
      case "captions":
        if (onOpenAutoCaptions) onOpenAutoCaptions();
        else onOpenTextModal();
        break;
      case "stickers":
        onOpenStickersModal();
        break;
      case "effects":
        onOpenEffectsModal();
        break;
      case "animation":
        if (onOpenAnimationModal) onOpenAnimationModal();
        break;
      case "audio_effects":
        if (onOpenAudioEffectsModal) onOpenAudioEffectsModal();
        break;
      case "blend":
        if (onOpenBlendModal) onOpenBlendModal();
        break;
      case "hsl":
        if (onOpenHSLModal) onOpenHSLModal();
        break;
      case "transitions":
        if (onOpenTransitionsModal) onOpenTransitionsModal();
        break;
      case "filters":
        onOpenFiltersModal();
        break;
      case "crop":
        if (onOpenCropModal) onOpenCropModal();
        else if (onOpenTransformModal) onOpenTransformModal("crop");
        break;
      case "transform":
        if (onOpenTransformModal) onOpenTransformModal("crop");
        else if (onOpenCropModal) onOpenCropModal();
        break;
      case "mask":
        if (onOpenMaskModal) onOpenMaskModal();
        break;
      case "speed":
        onOpenSpeedModal();
        break;
      case "volume":
      case "beats":
      case "ducking":
        if (onOpenVolumeModal) onOpenVolumeModal();
        break;
      case "cutout":
        if (onOpenCutoutModal) onOpenCutoutModal();
        break;
      case "keyframe":
        if (onOpenKeyframeModal) onOpenKeyframeModal();
        break;
      case "tracking":
        if (onOpenMotionTracking) onOpenMotionTracking();
        break;
      case "reframe":
        if (onOpenAutoReframeModal) onOpenAutoReframeModal();
        break;
      case "adjust":
        if (onOpenAdjustModal) onOpenAdjustModal();
        else if (onOpenEnhance) onOpenEnhance();
        else onOpenFiltersModal();
        break;
      case "canvas":
        if (onOpenCanvasModal) onOpenCanvasModal();
        break;
      case "background":
        if (onOpenBackgroundModal) onOpenBackgroundModal();
        else if (onOpenCanvasModal) onOpenCanvasModal();
        break;
      case "split":
        onSplitClip();
        break;
      case "replace":
        if (onOpenReplaceMedia) {
          onOpenReplaceMedia();
        } else {
          onOpenMediaPicker();
        }
        break;
      case "freeze":
        if (onFreezeFrame) onFreezeFrame();
        break;
      case "compound":
        if (onToggleCompoundClip) onToggleCompoundClip();
        break;
      case "copy":
        onDuplicateClip();
        break;
      case "delete":
        onDeleteClip();
        break;
      case "reverse":
        if (onToggleReverse) onToggleReverse();
        break;
      case "extract_audio":
        if (onExtractAudio) onExtractAudio();
        break;
      case "opacity":
        if (onOpenOpacityModal) onOpenOpacityModal();
        break;
      default:
        break;
    }
  };

  const activeTools = React.useMemo(() => {
    let list: {
      id: string;
      title: string;
      icon: any;
      requiresAudio?: boolean;
    }[] = [];
    if (!selectedClip) {
      list = ROOT_TOOLS;
    } else if (
      selectedClipType === "caption" ||
      selectedClipType === "captions"
    ) {
      list = CAPTION_CLIP_TOOLS;
    } else if (selectedClipType === "text") {
      list = TEXT_CLIP_TOOLS;
    } else if (
      selectedClipType === "sticker" ||
      selectedClipType === "stickers"
    ) {
      list = STICKER_CLIP_TOOLS;
    } else if (selectedClipType === "audio") {
      list = AUDIO_CLIP_TOOLS;
    } else if (
      selectedClipType === "effects" ||
      selectedClipType === "effect"
    ) {
      if (selectedClip?.isAdjustmentLayer || selectedClip?.type === "adjustment") {
        list = ADJUSTMENT_CLIP_TOOLS;
      } else {
        list = EFFECT_CLIP_TOOLS;
      }
    } else if (selectedClipType === "photo" || selectedClip?.type === "photo") {
      list = PHOTO_CLIP_TOOLS;
    } else {
      list = VIDEO_CLIP_TOOLS.filter((t) => !t.requiresAudio || hasAudio);
    }

    // On big screen (isVertical), remove audio and media/overlay as they are default opened on the desktop panel
    if (isVertical) {
      list = list.filter(
        (t) => t.id !== "audio" && t.id !== "media" && t.id !== "overlay",
      );
    }

    // Apply custom user pinned tools prioritization
    if (
      settings?.pinnedTools &&
      Array.isArray(settings.pinnedTools) &&
      settings.pinnedTools.length > 0
    ) {
      const pinnedSet = new Set(settings.pinnedTools);
      const pinned = list.filter((t) => pinnedSet.has(t.id));
      const unpinned = list.filter((t) => !pinnedSet.has(t.id));
      list = [...pinned, ...unpinned];
    }

    return list;
  }, [selectedClip, selectedClipType, hasAudio, isVertical, settings?.pinnedTools]);

  // Desktop vertical toolbar
  if (isVertical) {
    return (
      <View style={styles.verticalContainer}>
        {/* Top of vertical toolbar: App icon on laptop */}
        <View style={styles.verticalTopBrand}>
          <TouchableOpacity
            activeOpacity={onBackToHome ? 0.7 : 1}
            onPress={onBackToHome}
            disabled={!onBackToHome}
            accessibilityLabel="FastArt Home"
            style={styles.verticalLogoBtn}
          >
            <FastArtLogo size={26} />
          </TouchableOpacity>
        </View>

        {/* If a clip is selected, show back button and category indicator at top */}
        {selectedClip ? (
          <View style={styles.verticalHeader}>
            <TouchableOpacity
              style={styles.verticalBackBtn}
              onPress={onDeselectClip}
              activeOpacity={0.7}
              accessibilityLabel="Back to root tools"
            >
              <Ionicons name="chevron-back" size={15} color="#FFFFFF" />
            </TouchableOpacity>
            <View style={styles.verticalClipBadge}>
              <Text style={styles.verticalClipBadgeText} numberOfLines={1}>
                {clipCategoryLabel}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.verticalRootHeader}>
            <Text style={styles.verticalRootTitle}>STUDIO</Text>
          </View>
        )}

        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={
            Platform.OS === "web"
              ? ({ scrollbarWidth: "none", msOverflowStyle: "none" } as any)
              : undefined
          }
          contentContainerStyle={styles.verticalScrollContent}
        >
          {activeTools.map((item) => {
            const isDelete = item.id === "delete";
            const isActive = activeToolId === item.id;
            return (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.verticalToolBtn,
                  isDelete && styles.verticalDeleteBtn,
                  isActive && styles.verticalToolBtnActive,
                ]}
                onPress={() => handleToolAction(item.id)}
                activeOpacity={0.7}
                accessibilityLabel={item.title}
              >
                <Ionicons
                  name={item.icon}
                  size={17}
                  color={
                    isDelete ? "#EF4444" : isActive ? "#FFFFFF" : "#8E8E93"
                  }
                />
                <Text
                  style={[
                    styles.verticalToolLabel,
                    isDelete && { color: "#EF4444" },
                    isActive && { color: "#FFFFFF", fontWeight: "600" },
                  ]}
                  numberOfLines={1}
                >
                  {item.title}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  // Mobile horizontal bottom toolbar
  return (
    <View style={styles.horizontalContainer}>
      {selectedClip && (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <TouchableOpacity
            style={styles.mobileBackBtn}
            onPress={onDeselectClip}
            activeOpacity={0.7}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Back to root tools"
          >
            <Ionicons name="chevron-back" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.mobileBackDivider} />
        </View>
      )}

      <ScrollView
        ref={horizontalScrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={
          Platform.OS === "web"
            ? ({ scrollbarWidth: "none", msOverflowStyle: "none" } as any)
            : undefined
        }
        contentContainerStyle={styles.horizontalScrollContent}
      >
        {activeTools.map((tool) => {
          const isDelete = tool.id === "delete";
          const isActive = activeToolId === tool.id;
          return (
            <TouchableOpacity
              key={tool.id}
              style={[
                styles.horizontalToolBtn,
                isDelete && styles.horizontalToolBtnDelete,
                isActive && styles.horizontalToolBtnActive,
              ]}
              onPress={() => handleToolAction(tool.id)}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            >
              <Ionicons
                name={tool.icon}
                size={22}
                color={isDelete ? "#EF4444" : isActive ? "#FFFFFF" : "#8E8E93"}
              />
              <Text
                style={[
                  styles.horizontalToolLabel,
                  isDelete && { color: "#EF4444" },
                  isActive && { color: "#FFFFFF", fontWeight: "600" },
                ]}
                numberOfLines={1}
              >
                {tool.title}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Desktop Vertical Toolbar
  verticalContainer: {
    width: 48,
    backgroundColor: "#0A0A0C",
    borderRightWidth: 1,
    borderRightColor: "#1C1C1E",
    height: "100%",
    justifyContent: "space-between",
  },
  verticalScrollContent: {
    paddingVertical: 4,
    alignItems: "center",
    gap: 2,
  },
  verticalToolBtn: {
    width: 42,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
    paddingHorizontal: 1,
    marginVertical: 1,
  },
  verticalToolBtnActive: {
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    borderRadius: 6,
  },
  verticalToolLabel: {
    color: "#71717A",
    fontSize: 8.5,
    fontWeight: "400",
    marginTop: 1,
    textAlign: "center",
    letterSpacing: 0,
  },
  verticalHeader: {
    paddingTop: 6,
    paddingBottom: 4,
    paddingHorizontal: 3,
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#1F1F23",
    gap: 3,
  },
  verticalBackBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderWidth: 1,
    borderColor: "#1F1F23",
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRadius: 5,
    width: "100%",
  },
  verticalBackText: {
    color: "#EDEDED",
    fontSize: 9,
    fontWeight: "400",
  },
  verticalClipBadge: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    paddingVertical: 1,
    paddingHorizontal: 4,
    borderRadius: 3,
  },
  verticalClipBadgeText: {
    color: "#8E8E93",
    fontSize: 8,
    fontWeight: "500",
    textTransform: "uppercase",
  },
  verticalTopBrand: {
    paddingTop: 6,
    paddingBottom: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  verticalLogoBtn: {
    width: 30,
    height: 30,
    borderRadius: 6,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  verticalRootHeader: {
    paddingVertical: 4,
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#1F1F23",
  },
  verticalRootTitle: {
    color: "#71717A",
    fontSize: 8,
    fontWeight: "400",
    letterSpacing: 0.5,
  },
  verticalDeleteBtn: {
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  verticalClipActions: {
    paddingBottom: 6,
    paddingHorizontal: 3,
    gap: 3,
    alignItems: "center",
  },
  verticalDivider: {
    width: 30,
    height: 1,
    backgroundColor: "#1F1F23",
    marginVertical: 2,
  },
  verticalActionBtn: {
    width: 42,
    height: 28,
    borderRadius: 5,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    alignItems: "center",
    justifyContent: "center",
  },
  verticalActionText: {
    color: "#71717A",
    fontSize: 8,
    fontWeight: "400",
    marginTop: 1,
  },

  // Mobile Horizontal Toolbar
  horizontalContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#000000",
    borderTopWidth: 1,
    borderTopColor: "#1C1C1E",
    height: 66,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  horizontalToolBtnActive: {
    backgroundColor: "rgba(255, 255, 255, 0.09)",
    borderRadius: 10,
  },
  horizontalToolBtnDelete: {
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  mobileBackBtn: {
    width: 34,
    height: 48,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
    marginRight: 4,
  },
  mobileBackDivider: {
    width: 1,
    height: 24,
    backgroundColor: "#222226",
    marginRight: 6,
  },
  mobileBackText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "500",
  },
  horizontalScrollContent: {
    alignItems: "center",
    paddingHorizontal: 4,
    gap: 8,
  },
  horizontalToolBtn: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: 62,
    height: 56,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  horizontalToolLabel: {
    color: "#8E8E93",
    fontSize: 11,
    fontWeight: "500",
    marginTop: 4,
    textAlign: "center",
    letterSpacing: 0.1,
  },
});

export const Toolbar = React.memo(ToolbarComponent);
export default Toolbar;
