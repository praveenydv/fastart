import React from "react";
import {
  View,
  Text,
  StyleSheet,
  Platform,
} from "react-native";
import { TactileTouchable as TouchableOpacity } from "../Common/TactileTouchable";
import MediaPickerModal from "../Panels/MediaPickerModal";
import TextModal from "../Panels/TextModal";
import AudioModal from "../Panels/AudioModal";
import FiltersModal from "../Panels/FiltersModal";
import EffectsModal from "../Panels/EffectsModal";
import StickersModal from "../Panels/StickersModal";
import TransitionsModal from "../Panels/TransitionsModal";
import SpeedModal from "../Panels/SpeedModal";
import SettingsModal from "../Panels/SettingsModal";
import NotificationsModal from "../Panels/NotificationsModal";
import VolumeModal from "../Panels/VolumeModal";
import TransformModal from "../Panels/TransformModal";
import CanvasModal from "../Panels/CanvasModal";
import BackgroundModal from "../Panels/BackgroundModal";
import ConfirmDeleteModal from "../ConfirmDeleteModal";
import KeyframeModal from "../Panels/KeyframeModal";
import UnifiedAnimationModal from "../Panels/UnifiedAnimationModal";

const ExportModal = React.lazy(() => import("../Panels/ExportModal"));
const AutoCutModal = React.lazy(() => import("../Panels/AutoCutModal"));
const AIEnhanceModal = React.lazy(() => import("../Panels/AIEnhanceModal"));
const CutoutModal = React.lazy(() => import("../Panels/CutoutModal"));
const MaskModal = React.lazy(() => import("../Panels/MaskModal"));
const MotionTrackingModal = React.lazy(() => import("../Panels/MotionTrackingModal"));
const AutoCaptionModal = React.lazy(() => import("../Panels/AutoCaptionModal"));
const BlendModeModal = React.lazy(() => import("../Panels/BlendModeModal"));
const HSLAdjustModal = React.lazy(() => import("../Panels/HSLAdjustModal"));
const VoiceEffectsModal = React.lazy(() => import("../Panels/VoiceEffectsModal"));
const AdjustModal = React.lazy(() => import("../Panels/AdjustModal"));
const AutoReframeModal = React.lazy(() => import("../Panels/AutoReframeModal"));
import { CompactSliderInput } from "../Common/CompactSliderInput";
import { getInterpolatedMask } from "../../utils/keyframeEngine";
import { usePlaybackTime } from "../../utils/playbackTimeStore";
import {
  FastArtProject,
  VideoClip,
  TextClip,
  StickerClip,
  EffectClip,
  BlendMode,
  HSLAdjustments,
  VoiceEffectId,
} from "../../types/project";
import { mediaHasAudioTrack } from "../../utils/mediaAudioDetector";

interface EditorModalsProps {
  activeModal: string | null;
  closeModal: () => void;
  onCancelModal?: () => void;
  onApplyModal?: () => void;
  project: FastArtProject | null;
  route: any;
  totalDuration: number;
  currentTime: number;
  isPlaying?: boolean;
  setCurrentTime: (t: number) => void;
  selectedClipId?: string | null;
  selectedClip: any;
  selectedClipType: string;
  settings: any;
  notifications: any[];
  transitionTargetClipId: string | null;
  clipToDelete: {
    id: string;
    type: string;
    name?: string;
    duration?: number;
  } | null;
  setClipToDelete: (val: any) => void;
  handleAddMedia: (media: any[]) => void;
  handleApplyCutout: (cutout: any, clipId?: string) => void;
  cutoutInitialMode?: "auto" | "chroma";
  handleApplyMotionTracking: (track: any) => void;
  handleAddText: (clip: TextClip) => void;
  handleUpdateText: (clip: TextClip) => void;
  handleAddAudio: (item: any) => void;
  handleApplyFilter: (
    lut: string,
    customLut?: any,
    applyToAll?: boolean,
    intensity?: number,
  ) => void;
  handleAddEffect: (effect: any) => void;
  handleUpdateEffect: (clip: EffectClip) => void;
  handleAddSticker: (sticker: any) => void;
  handleUpdateSticker: (clip: StickerClip) => void;
  handleApplyTransition: (transition: any) => void;
  handleApplySpeed: (
    speed: number,
    curve?: any,
    smoothSlowMo?: "none" | "blend" | "optical_flow",
  ) => void;
  handleUpdateSettings: (updates: any) => void;
  handleReloadAllData: () => void;
  handleMarkAllAsRead: () => void;
  handleClearAllNotifications: () => void;
  handleDeleteNotification: (id: string) => void;
  handleNotificationAction: (notif: any) => void;
  handleApplyVolume: (
    vol: number,
    fadeIn: number,
    fadeOut: number,
    denoise?: boolean,
  ) => void;
  handleExtractAudioFromVideo?: () => void;
  handleApplyTransform: (t: any, ratio?: any, mask?: any) => void;
  handleAutoCutGenerated: (proj: any) => void;
  updateProjectWithHistory: (proj: any) => void;
  handleApplyEnhance: (preset: any) => void;
  handleApplyBlendMode?: (mode: BlendMode, opacity?: number, explicitClipId?: string) => void;
  handleApplyHSL?: (adjustments: HSLAdjustments) => void;
  handleApplyVoiceEffect?: (effectId: VoiceEffectId, explicitClipId?: string) => void;
  handleAddKeyframe: () => void;
  isKeyframeAtPlayhead: boolean;
  hasPrevKeyframe?: boolean;
  hasNextKeyframe?: boolean;
  handleJumpPrevKeyframe?: () => void;
  handleJumpNextKeyframe?: () => void;
  handleUpdateKeyframeTransform: (
    time: number,
    transform: any,
    opacity?: number,
    easing?: any,
  ) => void;
  handleDeleteKeyframeAtTime: (time?: number) => void;
  handleClearAllKeyframes: () => void;
  handleAddMaskKeyframe?: (mode?: "add" | "remove" | "toggle", maskOverride?: any) => void;
  isMaskKeyframeAtPlayhead?: boolean;
  hasPrevMaskKeyframe?: boolean;
  hasNextMaskKeyframe?: boolean;
  handleJumpPrevMaskKeyframe?: () => void;
  handleJumpNextMaskKeyframe?: () => void;
  handleDeleteMaskKeyframeAtTime?: (time?: number) => void;
  handleClearAllMaskKeyframes?: () => void;
  handleConfirmDeleteClip: () => void;
  handleAddCaptions?: (captions: any[]) => void;
  handleUpdateCaption?: (clip: any) => void;
  transformInitialTab?: "crop" | "flip" | "rotate" | "stretch" | "angle";
  onOpenScreenCrop?: () => void;
  setIsCroppingPreview?: (c: boolean) => void;
  isReplaceMode?: boolean;
  handleReplaceMedia?: (clip: any) => void;
  isInline?: boolean;
  handleUpdateClipMask?: (
    clipId: string,
    mask: any,
    isFinal?: boolean,
    timeOverride?: number,
  ) => void;
  handleMoveClip?: (
    clipId: string,
    trackType: "video" | "audio" | "text" | "sticker" | "effects" | "caption",
    newStartTime: number,
    newTrackIndex?: number,
    isInsertNewTrack?: boolean,
  ) => void;
  handleDeleteClip?: (targetId?: string, targetType?: string) => void;
  handleDeleteProjectAsset?: (assetId: string, type?: string) => void;
  handleSelectClip?: (id: string, type: any) => void;
  handleAddAdjustmentLayer?: (startTime?: number, duration?: number) => void;
  handleApplyAdjustments?: (adjustments: any, clipId?: string) => void;
  handleApplyAutoReframe?: (config: any, clipId?: string) => void;
  openModal?: (modal: string) => void;
}

if (Platform.OS === "web" && typeof document !== "undefined") {
  const styleId = "fastart-modal-animations";
  if (!document.getElementById(styleId)) {
    const styleEl = document.createElement("style");
    styleEl.id = styleId;
    styleEl.textContent = `
      @keyframes fastartInlineEnter {
        0% { opacity: 0; transform: translateY(4px); }
        100% { opacity: 1; transform: translateY(0); }
      }
      @keyframes fastartBackdropFadeIn {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes fastartSheetSlideUp {
        0% { opacity: 0; transform: translateY(28px); }
        100% { opacity: 1; transform: translateY(0); }
      }
    `;
    document.head.appendChild(styleEl);
  }
}

export const INLINE_MODAL_KEYS = new Set([
  "media",
  "audio",
  "filters",
  "transform",
  "mask",
  "speed",
  "volume",
  "text",
  "stickers",
  "effects",
  "captions",
  "transitions",
  "enhance",
  "autocut",
  "canvas",
  "background",
  "keyframe",
  "cutout",
  "tracking",
  "opacity",
  "animation",
  "audio_effects",
  "voice_effects",
  "blend",
  "hsl",
  "adjust",
  "reframe",
]);

const EditorModalsComponent: React.FC<EditorModalsProps> = ({
  activeModal,
  closeModal,
  onCancelModal,
  onApplyModal,
  project,
  handleAddCaptions,
  handleUpdateCaption,
  route,
  totalDuration,
  currentTime: propsCurrentTime,
  isPlaying,
  setCurrentTime,
  selectedClipId,
  selectedClip,
  selectedClipType,
  settings,
  notifications,
  transitionTargetClipId,
  clipToDelete,
  setClipToDelete,
  handleAddMedia,
  handleApplyCutout,
  cutoutInitialMode,
  handleApplyMotionTracking,
  handleAddText,
  handleUpdateText,
  handleAddAudio,
  handleApplyFilter,
  handleAddEffect,
  handleUpdateEffect,
  handleAddSticker,
  handleUpdateSticker,
  handleApplyTransition,
  handleApplySpeed,
  handleUpdateSettings,
  handleReloadAllData,
  handleMarkAllAsRead,
  handleClearAllNotifications,
  handleDeleteNotification,
  handleNotificationAction,
  handleApplyVolume,
  handleExtractAudioFromVideo,
  handleApplyTransform,
  handleAutoCutGenerated,
  updateProjectWithHistory,
  handleApplyEnhance,
  handleApplyBlendMode,
  handleApplyHSL,
  handleApplyVoiceEffect,
  handleAddAdjustmentLayer,
  handleApplyAdjustments,
  handleApplyAutoReframe,
  openModal,
  handleAddKeyframe,
  isKeyframeAtPlayhead,
  hasPrevKeyframe,
  hasNextKeyframe,
  handleJumpPrevKeyframe,
  handleJumpNextKeyframe,
  handleUpdateKeyframeTransform,
  handleDeleteKeyframeAtTime,
  handleClearAllKeyframes,
  handleAddMaskKeyframe,
  isMaskKeyframeAtPlayhead,
  hasPrevMaskKeyframe,
  hasNextMaskKeyframe,
  handleJumpPrevMaskKeyframe,
  handleJumpNextMaskKeyframe,
  handleDeleteMaskKeyframeAtTime,
  handleClearAllMaskKeyframes,
  handleConfirmDeleteClip,
  transformInitialTab,
  onOpenScreenCrop,
  setIsCroppingPreview,
  isReplaceMode = false,
  handleReplaceMedia,
  isInline = false,
  handleUpdateClipMask,
  handleMoveClip,
  handleDeleteClip,
  handleDeleteProjectAsset,
}) => {
  const needsLiveTime = Boolean(
    !isPlaying &&
      activeModal &&
      (isInline
        ? INLINE_MODAL_KEYS.has(activeModal)
        : !INLINE_MODAL_KEYS.has(activeModal)) &&
      ["keyframe", "background", "cutout", "tracking", "captions", "mask"].includes(activeModal),
  );
  const liveTime = usePlaybackTime(needsLiveTime);
  const currentTime = needsLiveTime ? liveTime : (propsCurrentTime ?? liveTime);
  const handleCancel = onCancelModal || closeModal;
  const handleApply = onApplyModal || closeModal;

  // When isInline is true, only render if activeModal is an inline modal tool
  if (isInline && (!activeModal || !INLINE_MODAL_KEYS.has(activeModal))) {
    return null;
  }
  // When isInline is false, do not render inline modal tools (they are rendered in the panel/dock)
  if (!isInline && activeModal && INLINE_MODAL_KEYS.has(activeModal)) {
    return null;
  }
  // When isInline is false and no modal is active and no deletion prompt is open, exit immediately
  if (!isInline && !activeModal && !clipToDelete) {
    return null;
  }

  const handleUpdateOpacity = (opacityPercent: number) => {
    if (!project || !selectedClip) return;
    const normVal = Math.max(0, Math.min(100, opacityPercent)) / 100;
    const targetId = selectedClip.id;
    const tracks = { ...project.tracks };
    let matched = false;

    // 1. Video tracks (includes video & photo clips)
    if (tracks.video) {
      const idx = tracks.video.findIndex((c: any) => c.id === targetId);
      if (idx >= 0) {
        const newVideo = [...tracks.video];
        newVideo[idx] = { ...newVideo[idx], opacity: normVal };
        tracks.video = newVideo;
        matched = true;
      }
    }
    // 2. Text tracks
    if (!matched && tracks.text) {
      const idx = tracks.text.findIndex((c: any) => c.id === targetId);
      if (idx >= 0) {
        const newText = [...tracks.text];
        newText[idx] = { ...newText[idx], opacity: normVal };
        tracks.text = newText;
        matched = true;
      }
    }
    // 3. Stickers tracks
    if (!matched && tracks.stickers) {
      const idx = tracks.stickers.findIndex((c: any) => c.id === targetId);
      if (idx >= 0) {
        const newStickers = [...tracks.stickers];
        newStickers[idx] = { ...newStickers[idx], opacity: normVal };
        tracks.stickers = newStickers;
        matched = true;
      }
    }
    // 4. Captions tracks
    if (!matched && tracks.captions) {
      const idx = tracks.captions.findIndex((c: any) => c.id === targetId);
      if (idx >= 0) {
        const newCaptions = [...tracks.captions];
        newCaptions[idx] = { ...newCaptions[idx], opacity: normVal };
        tracks.captions = newCaptions;
        matched = true;
      }
    }

    if (matched) {
      updateProjectWithHistory({ ...project, tracks });
    }
  };

  const renderedContent = (
    <React.Suspense fallback={null}>
      {/* LAZY LOADED MODALS ON MOBILE (Only mounted when active to save CPU and RAM) */}
      {activeModal === "media" && (
        <MediaPickerModal
          visible={true}
          onClose={closeModal}
          onAddMedia={isReplaceMode && handleReplaceMedia ? handleReplaceMedia : handleAddMedia}
          project={project || undefined}
          onDeleteMedia={handleDeleteProjectAsset || handleDeleteClip}
          isInline={isInline}
          isReplaceMode={isReplaceMode}
        />
      )}

      {activeModal === "cutout" && (
        <CutoutModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          currentCutout={selectedClip?.cutout}
          onApplyCutout={handleApplyCutout}
          onReplaceClipWithMedia={(clipId, newUrl, newThumb) => {
            if (!project) return;
            const videoClips = [...(project.tracks.video || [])];
            const idx = videoClips.findIndex((c) => c.id === clipId);
            if (idx >= 0) {
              videoClips[idx] = {
                ...videoClips[idx],
                url: newUrl,
                thumbnail: newThumb || videoClips[idx].thumbnail,
                cutout: {
                  enabled: false,
                  mode: "none",
                  keyColor: "#00FF00",
                  intensity: 45,
                  shadow: 25,
                },
              };
              updateProjectWithHistory({
                ...project,
                tracks: { ...project.tracks, video: videoClips },
              });
            }
          }}
          initialMode={cutoutInitialMode}
          isInline={isInline}
          selectedClip={selectedClip}
          currentTime={currentTime}
          isPlaying={isPlaying}
        />
      )}

      {activeModal === "tracking" && (
        <MotionTrackingModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          targetType={
            selectedClipType === "text"
              ? "text"
              : selectedClipType === "stickers" ||
                  selectedClipType === "sticker"
                ? "sticker"
                : selectedClipType === "caption" ||
                    selectedClipType === "captions"
                  ? "caption"
                  : "video"
          }
          currentTrack={selectedClip?.motionTrack}
          onApplyTracking={handleApplyMotionTracking}
          isInline={isInline}
          project={project}
          selectedClip={selectedClip}
          currentTime={currentTime}
          updateProjectWithHistory={updateProjectWithHistory}
        />
      )}

      {activeModal === "text" &&
        (() => {
          let editingTarget: any = null;
          if (
            selectedClip &&
            (selectedClipType === "text" ||
              (selectedClipType !== "caption" &&
                selectedClipType !== "captions" &&
                typeof (selectedClip as any).text === "string" &&
                !(selectedClip as any).words))
          ) {
            editingTarget = selectedClip;
          } else if (selectedClipId && project) {
            editingTarget =
              project.tracks?.text?.find((c) => c.id === selectedClipId) ||
              null;
          }

          return (
            <TextModal
              visible={true}
              onClose={handleCancel}
              onAddText={handleAddText}
              editingClip={editingTarget}
              onUpdateText={(clip) => {
                if (handleUpdateText) {
                  handleUpdateText(clip);
                }
              }}
              currentPlayheadTime={currentTime}
              isInline={isInline}
            />
          );
        })()}

      {activeModal === "audio" && (
        <AudioModal
          visible={true}
          onClose={closeModal}
          onAddAudio={handleAddAudio}
          project={project}
          onUpdateProject={updateProjectWithHistory}
          onDeleteAudio={handleDeleteProjectAsset || handleDeleteClip}
          isInline={isInline}
          currentTime={currentTime}
        />
      )}

      {activeModal === "filters" && (
        <FiltersModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          activeFilter={
            selectedClipType === "video" ||
            selectedClipType === "photo" ||
            selectedClipType === "image"
              ? (selectedClip as VideoClip)?.filter || "normal"
              : selectedClipType === "effects" || selectedClipType === "effect"
                ? (selectedClip as EffectClip)?.filter ||
                  ((selectedClip as EffectClip)?.type?.startsWith("filter_")
                    ? (selectedClip as EffectClip).type.replace(/^filter_/, "")
                    : "normal")
                : "normal"
          }
          onSelectFilter={handleApplyFilter}
          isInline={isInline}
          selectedClip={selectedClip}
          project={project}
        />
      )}

      {activeModal === "effects" && (
        <EffectsModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          activeEffect={
            selectedClipType === "effects" || selectedClipType === "effect"
              ? (selectedClip as EffectClip)?.type
              : selectedClipType === "video" ||
                  selectedClipType === "photo" ||
                  selectedClipType === "image"
                ? typeof (selectedClip as VideoClip)?.effect === "string"
                  ? (selectedClip as VideoClip)?.effect
                  : (selectedClip as any)?.effect?.type ||
                    (selectedClip as any)?.effect?.id ||
                    "none"
                : "none"
          }
          activeIntensity={
            selectedClipType === "effects" || selectedClipType === "effect"
              ? (selectedClip as EffectClip)?.intensity
              : selectedClipType === "video" ||
                  selectedClipType === "photo" ||
                  selectedClipType === "image"
                ? (selectedClip as any)?.effectIntensity
                : undefined
          }
          onAddEffect={handleAddEffect}
          editingClip={
            selectedClipType === "effects" || selectedClipType === "effect"
              ? (selectedClip as EffectClip)
              : null
          }
          onUpdateEffect={handleUpdateEffect}
          isInline={isInline}
          selectedClip={selectedClip}
          project={project}
        />
      )}

      {activeModal === "stickers" && (
        <StickersModal
          visible={true}
          onClose={handleCancel}
          onAddSticker={handleAddSticker}
          editingClip={
            selectedClipType === "stickers" || selectedClipType === "sticker"
              ? (selectedClip as StickerClip)
              : null
          }
          onUpdateSticker={handleUpdateSticker}
          currentPlayheadTime={currentTime}
          isInline={isInline}
        />
      )}

      {activeModal === "transitions" && (
        <TransitionsModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          activeTransition={
            project?.tracks?.video?.find((c) => c.id === transitionTargetClipId)
              ?.transition
          }
          onApplyTransition={handleApplyTransition}
          isInline={isInline}
        />
      )}

      {activeModal === "speed" && (
        <SpeedModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          clipType={selectedClipType || selectedClip?.type}
          clipDuration={selectedClip?.duration}
          currentSpeed={selectedClip?.speed || 1.0}
          currentCurve={selectedClip?.speedCurve}
          currentSlowMo={selectedClip?.smoothSlowMo}
          onApplySpeed={handleApplySpeed}
          isInline={isInline}
          selectedClip={selectedClip}
          projectAudioTracks={project?.tracks?.audio}
        />
      )}

      {(activeModal === "export" || route.screen === "export") && project && (
        <ExportModal
          visible={true}
          onClose={handleCancel}
          project={project}
          totalDuration={totalDuration}
        />
      )}

      {activeModal === "settings" && (
        <SettingsModal
          visible={true}
          onClose={handleCancel}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onReloadData={handleReloadAllData}
        />
      )}

      {activeModal === "notifications" && (
        <NotificationsModal
          visible={true}
          onClose={handleCancel}
          notifications={notifications}
          onMarkAllAsRead={handleMarkAllAsRead}
          onClearAll={handleClearAllNotifications}
          onDeleteNotification={handleDeleteNotification}
          onActionClick={handleNotificationAction}
        />
      )}

      {activeModal === "volume" &&
        (selectedClipType === "audio" || mediaHasAudioTrack(selectedClip)) && (
          <VolumeModal
            visible={true}
            onClose={handleCancel}
            onApply={handleApply}
            currentVolume={selectedClip?.volume ?? 1.0}
            currentFadeIn={selectedClip?.fadeIn ?? 0}
            currentFadeOut={selectedClip?.fadeOut ?? 0}
            currentDenoise={Boolean(selectedClip?.denoise)}
            isFromVideo={selectedClipType === "video"}
            hasAudio={
              selectedClipType === "audio" || mediaHasAudioTrack(selectedClip)
            }
            onApplyVolume={handleApplyVolume}
            onApplyVoiceEffect={handleApplyVoiceEffect}
            onOpenVoiceEffectsModal={() => openModal?.("voice_effects")}
            onExtractAudio={handleExtractAudioFromVideo}
            isInline={isInline}
            project={project}
            onUpdateProject={updateProjectWithHistory}
            currentTime={currentTime}
            selectedClip={selectedClip}
          />
        )}

      {activeModal === "mask" &&
        (() => {
          const targetVideoClip =
            selectedClip?.id &&
            (selectedClipType === "video" ||
              selectedClipType === "photo" ||
              !selectedClipType)
              ? selectedClip
              : (project?.tracks?.video || []).find(
                  (v) =>
                    currentTime >= v.startTime &&
                    currentTime <= v.startTime + v.duration,
                ) || (project?.tracks?.video || [])[0];

          const currentInterpMask = targetVideoClip
            ? getInterpolatedMask(targetVideoClip, currentTime) ||
              targetVideoClip.mask ||
              targetVideoClip.transform?.mask
            : undefined;

          return (
            <MaskModal
              visible={true}
              onClose={handleCancel}
              onApply={handleApply}
              currentMask={currentInterpMask}
              onApplyMask={(newMask, isFinal = true) => {
                if (handleUpdateClipMask && targetVideoClip?.id) {
                  handleUpdateClipMask(
                    targetVideoClip.id,
                    newMask,
                    isFinal,
                    currentTime,
                  );
                }
              }}
              isInline={isInline}
              selectedClip={targetVideoClip}
              currentTime={currentTime}
              onSeek={setCurrentTime}
              onAddKeyframe={handleAddMaskKeyframe}
              hasKeyframeAtCurrentTime={isMaskKeyframeAtPlayhead}
              hasPrevKeyframe={hasPrevMaskKeyframe}
              hasNextKeyframe={hasNextMaskKeyframe}
              onJumpPrevKeyframe={handleJumpPrevMaskKeyframe}
              onJumpNextKeyframe={handleJumpNextMaskKeyframe}
              onClearAllKeyframes={handleClearAllMaskKeyframes}
              onDeleteKeyframeAtTime={handleDeleteMaskKeyframeAtTime}
            />
          );
        })()}

      {activeModal === "transform" && (
        <TransformModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          currentTransform={selectedClip?.transform}
          currentCrop={selectedClip?.crop || selectedClip?.transform?.crop}
          initialTab={transformInitialTab || "crop"}
          onApplyTransform={handleApplyTransform}
          onOpenScreenCrop={onOpenScreenCrop}
          setIsCroppingPreview={setIsCroppingPreview}
          isInline={isInline}
        />
      )}

      {activeModal === "autocut" && (
        <AutoCutModal
          visible={true}
          onClose={handleCancel}
          onAutoCutGenerated={handleAutoCutGenerated}
          currentProject={project}
        />
      )}

      {activeModal === "canvas" && (
        <CanvasModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          project={project}
          onUpdateProject={(updates) => updateProjectWithHistory(updates)}
          isInline={isInline}
        />
      )}

      {activeModal === "background" && (
        <BackgroundModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          project={project}
          onUpdateProject={(updates) => updateProjectWithHistory(updates)}
          isInline={isInline}
          currentTime={currentTime}
          selectedClip={selectedClip}
        />
      )}

      {activeModal === "enhance" && (
        <AIEnhanceModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          initialValues={(selectedClip as any)?.enhance}
          onApplyEnhance={handleApplyEnhance}
          isInline={isInline}
        />
      )}

      {/* Modern Sleek Keyframe Animation Studio Modal */}
      {activeModal === "keyframe" &&
        (() => {
          let effectiveClip = selectedClip;
          let effectiveType = selectedClipType || "video";
          if (!effectiveClip && project) {
            const videoAtTime =
              project.tracks.video?.find(
                (c) =>
                  currentTime >= c.startTime &&
                  currentTime <= c.startTime + c.duration,
              ) || project.tracks.video?.[0];
            if (videoAtTime) {
              effectiveClip = videoAtTime;
              effectiveType = "video";
            }
          }

          return (
            <KeyframeModal
              visible={true}
              onClose={handleCancel}
              onApply={handleApply}
              selectedClip={effectiveClip}
              selectedClipType={effectiveType}
              currentTime={currentTime}
              onSeek={(t) => setCurrentTime(t)}
              onAddKeyframe={handleAddKeyframe}
              hasKeyframeAtCurrentTime={isKeyframeAtPlayhead}
              onUpdateKeyframeTransform={handleUpdateKeyframeTransform}
              onDeleteKeyframeAtTime={handleDeleteKeyframeAtTime}
              onClearAllKeyframes={handleClearAllKeyframes}
              onDeleteMaskKeyframeAtTime={handleDeleteMaskKeyframeAtTime}
              onClearAllMaskKeyframes={handleClearAllMaskKeyframes}
              isInline={isInline}
            />
          );
        })()}

      {/* AI Speech Auto-Captions Studio Modal */}
      {activeModal === "captions" && (
        <AutoCaptionModal
          visible={true}
          onClose={handleCancel}
          onApply={handleApply}
          project={project}
          onAddCaptions={(captions) => {
            if (handleAddCaptions) {
              handleAddCaptions(captions);
            }
            if (captions && captions.length > 0 && setCurrentTime) {
              setCurrentTime(captions[0].startTime);
            }
          }}
          onUpdateProject={updateProjectWithHistory}
          currentTime={currentTime}
          onSeek={(t) => setCurrentTime && setCurrentTime(t)}
          selectedClipId={selectedClipId}
          isInline={isInline}
        />
      )}

      {/* Opacity Panel */}
      {activeModal === "opacity" && selectedClip && (
        <View style={modalStyles.panelContainer}>
          <CompactSliderInput
            label="Opacity"
            value={
              selectedClip?.opacity !== undefined
                ? Math.round(selectedClip.opacity * 100)
                : 100
            }
            min={0}
            max={100}
            step={1}
            unit="%"
            defaultValue={100}
            showReset={true}
            showSteppers={true}
            accentColor="#FFFFFF"
            onChange={(val) => handleUpdateOpacity(val)}
            onReset={() => {
              handleUpdateOpacity(100);
            }}
          />
          <View style={[modalStyles.chipRow, { marginTop: 10 }]}>
            {[100, 75, 50, 25, 0].map((op) => {
              const curOp =
                selectedClip?.opacity !== undefined
                  ? Math.round(selectedClip.opacity * 100)
                  : 100;
              const isSel = curOp === op;
              return (
                <TouchableOpacity
                  key={op}
                  style={[
                    modalStyles.chipBtn,
                    isSel && modalStyles.chipBtnActive,
                  ]}
                  onPress={() => {
                    handleUpdateOpacity(op);
                  }}
                >
                  <Text
                    style={[
                      modalStyles.chipText,
                      isSel && modalStyles.chipTextActive,
                    ]}
                  >
                    {op}%
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}

      {/* Animation Presets Panel */}
      {activeModal === "animation" && selectedClip && (
        <UnifiedAnimationModal
          visible
          onClose={handleCancel}
          selectedClip={selectedClip}
          selectedClipType={selectedClipType}
          project={project}
          updateProjectWithHistory={updateProjectWithHistory}
          isInline={isInline}
        />
      )}

      {/* Layer Blend Mode Modal */}
      {activeModal === "blend" &&
        (() => {
          const targetBlendClip =
            selectedClip?.id &&
            (selectedClipType === "video" ||
              selectedClipType === "photo" ||
              !selectedClipType)
              ? selectedClip
              : (project?.tracks?.video || []).find(
                  (v) =>
                    currentTime >= v.startTime &&
                    currentTime <= v.startTime + v.duration,
                ) || (project?.tracks?.video || [])[0];

          const currentMode =
            targetBlendClip?.blendMode ||
            targetBlendClip?.transform?.blendMode ||
            "normal";
          const currentOpacity =
            targetBlendClip?.opacity !== undefined
              ? targetBlendClip.opacity
              : (targetBlendClip?.transform?.opacity !== undefined
                  ? targetBlendClip.transform.opacity
                  : 1.0);

          return (
            <BlendModeModal
              visible={true}
              onClose={handleCancel}
              isInline={isInline}
              currentMode={currentMode}
              currentOpacity={currentOpacity}
              onApply={(mode, op) => {
                if (handleApplyBlendMode) {
                  handleApplyBlendMode(mode, op, targetBlendClip?.id);
                }
              }}
            />
          );
        })()}

      {/* 8-Channel Selective HSL Color Grading Modal */}
      {activeModal === "hsl" && (
        <HSLAdjustModal
          visible={true}
          onClose={handleCancel}
          isInline={isInline}
          initialAdjustments={selectedClip?.hslAdjustments}
          onApply={(adj) => {
            if (handleApplyHSL) {
              handleApplyHSL(adj);
            }
          }}
        />
      )}

      {/* CapCut Character Voice Changer & Audio FX Modal */}
      {(activeModal === "audio_effects" || activeModal === "voice_effects") &&
        (() => {
          const targetClip =
            selectedClip?.id &&
            (selectedClipType === "audio" || selectedClipType === "video")
              ? selectedClip
              : (selectedClipType === "audio"
                  ? (project?.tracks?.audio || []).find(
                      (a) =>
                        currentTime >= a.startTime &&
                        currentTime <= a.startTime + a.duration,
                    ) || (project?.tracks?.audio || [])[0]
                  : (project?.tracks?.video || []).find(
                      (v) =>
                        currentTime >= v.startTime &&
                        currentTime <= v.startTime + v.duration,
                    ) ||
                    (project?.tracks?.audio || [])[0] ||
                    (project?.tracks?.video || [])[0]);

          const currentEffect = (targetClip?.voiceEffect || "none") as VoiceEffectId;

          return (
            <VoiceEffectsModal
              visible={true}
              onClose={handleCancel}
              isInline={isInline}
              currentEffect={currentEffect}
              onApply={(effectId) => {
                if (handleApplyVoiceEffect) {
                  handleApplyVoiceEffect(effectId, targetClip?.id);
                }
              }}
            />
          );
        })()}

      {/* Tone & Atmosphere Adjustment Modal / Adjustment Layer */}
      {activeModal === "adjust" && (
        <AdjustModal
          visible={true}
          isInline={isInline}
          onClose={closeModal}
          onApply={(adj, explicitClipId) => {
            if (handleApplyAdjustments) {
              handleApplyAdjustments(adj, explicitClipId || selectedClip?.id);
            }
          }}
          onAddAdjustmentLayer={handleAddAdjustmentLayer}
          selectedClip={selectedClip}
          initialValues={
            selectedClip
              ? {
                  brightness: selectedClip.brightness,
                  contrast: selectedClip.contrast,
                  saturation: selectedClip.saturation,
                  exposure: selectedClip.exposure,
                  temperature: selectedClip.temperature,
                  tint: selectedClip.tint,
                  highlights: selectedClip.highlights,
                  shadows: selectedClip.shadows,
                  whites: selectedClip.whites,
                  blacks: selectedClip.blacks,
                  vibrance: selectedClip.vibrance,
                  fade: selectedClip.fade,
                  vignette: selectedClip.vignette,
                  sharpness: selectedClip.sharpness,
                  colorWheels: selectedClip.colorWheels,
                  toneCurves: selectedClip.toneCurves,
                  hslAdjustments: selectedClip.hslAdjustments,
                  gradingBypass: selectedClip.gradingBypass,
                  opacity:
                    selectedClip.opacity !== undefined
                      ? Math.round(selectedClip.opacity * 100)
                      : 100,
                }
              : undefined
          }
          isAdjustmentLayer={Boolean(
            selectedClip?.isAdjustmentLayer || selectedClip?.type === "adjustment",
          )}
        />
      )}

      {/* AI Smart Subject Auto-Reframe Modal */}
      {activeModal === "reframe" && (
        <AutoReframeModal
          visible={true}
          isInline={isInline}
          onClose={handleApply}
          onApply={(cfg) => {
            if (handleApplyAutoReframe) {
              handleApplyAutoReframe(cfg, selectedClip?.id);
            }
          }}
          selectedClip={selectedClip?.type === "video" ? selectedClip : null}
        />
      )}

      {/* Clip Deletion Confirmation Modal */}
      <ConfirmDeleteModal
        visible={!!clipToDelete}
        title="Delete"
        message="Delete selected clip?"
        itemName={clipToDelete?.name}
        itemType={clipToDelete?.type}
        itemDetails={
          clipToDelete?.duration
            ? `Duration: ${clipToDelete.duration.toFixed(1)}s`
            : undefined
        }
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={handleConfirmDeleteClip}
        onCancel={() => setClipToDelete(null)}
      />
    </React.Suspense>
  );

  if (isInline) {
    return (
      <View
        key={activeModal || "inline-empty"}
        style={[
          {
            flex: 1,
            width: "100%",
            height: "100%",
            minHeight: 0,
            overflow: "hidden",
          },
          Platform.OS === "web" &&
            ({
              animation:
                "fastartInlineEnter 0.18s cubic-bezier(0.16, 1, 0.3, 1) forwards",
            } as any),
        ]}
      >
        {renderedContent}
      </View>
    );
  }

  return renderedContent;
};

const modalStyles = StyleSheet.create({
  panelContainer: {
    padding: 6,
    flex: 1,
    backgroundColor: "#0A0A0C",
  },
  panelSectionTitle: {
    fontSize: 8.5,
    fontWeight: "500",
    color: "#71717A",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  layerInfoBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#18181A",
    borderRadius: 6,
    padding: 6,
    borderWidth: 1,
    borderColor: "#27272A",
    marginBottom: 6,
  },
  layerInfoTitle: {
    fontSize: 10.5,
    fontWeight: "500",
    color: "#EDEDED",
  },
  layerInfoSubtitle: {
    fontSize: 8.5,
    color: "#8E8E93",
    marginTop: 1,
  },
  btnGrid: {
    flexDirection: "row",
    gap: 4,
  },
  actionCardBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#18181A",
    paddingVertical: 5,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: "#27272A",
    gap: 3,
  },
  actionCardText: {
    fontSize: 9.5,
    fontWeight: "400",
    color: "#EDEDED",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  chipBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: "#18181A",
    borderWidth: 1,
    borderColor: "#27272A",
  },
  chipBtnActive: {
    backgroundColor: "#18181A",
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  chipText: {
    fontSize: 9.5,
    color: "#8E8E93",
    fontWeight: "400",
  },
  chipTextActive: {
    color: "#FFFFFF",
    fontWeight: "500",
  },
  chipGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  animCard: {
    width: "48%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#18181A",
    paddingVertical: 6,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: "#27272A",
    gap: 3,
  },
  animCardActive: {
    backgroundColor: "#18181A",
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  animCardText: {
    fontSize: 9.5,
    color: "#8E8E93",
    fontWeight: "400",
  },
  animCardTextActive: {
    color: "#FFFFFF",
    fontWeight: "500",
  },
});

export const EditorModals = React.memo(
  EditorModalsComponent,
  (prevProps, nextProps) => {
    // Fast-path: When both previously and currently no modal is open,
    // skip re-rendering completely (prevents 24 FPS playhead ticks from diffing 35 modal trees).
    if (
      !prevProps.activeModal &&
      !nextProps.activeModal &&
      !prevProps.clipToDelete &&
      !nextProps.clipToDelete
    ) {
      return true;
    }

    if (
      prevProps.activeModal !== nextProps.activeModal ||
      prevProps.clipToDelete !== nextProps.clipToDelete ||
      prevProps.selectedClipId !== nextProps.selectedClipId ||
      prevProps.selectedClip !== nextProps.selectedClip ||
      prevProps.selectedClipType !== nextProps.selectedClipType ||
      prevProps.isInline !== nextProps.isInline ||
      prevProps.isPlaying !== nextProps.isPlaying ||
      prevProps.project !== nextProps.project ||
      prevProps.totalDuration !== nextProps.totalDuration
    ) {
      return false;
    }

    // Only re-render on currentTime if the currently open modal actually depends on currentTime
    if (prevProps.currentTime !== nextProps.currentTime) {
      const active = nextProps.activeModal;
      const needsTime =
        active === "keyframe" ||
        active === "background" ||
        active === "cutout" ||
        active === "tracking" ||
        active === "captions" ||
        active === "mask";
      return !needsTime;
    }

    return true;
  },
);
export default EditorModals;
