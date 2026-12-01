import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { StyleSheet, View, SafeAreaView, StatusBar, Platform, BackHandler, AppState } from "react-native";
import HomeDashboard from "./src/components/HomeDashboard";
import SplashScreen from "./src/components/SplashScreen";
import ConfirmExitModal from "./src/components/ConfirmExitModal";
import * as ExpoSplashScreen from "expo-splash-screen";
import { useAppRouter } from "./src/utils/router";
import { ErrorBoundary } from "./src/components/Common/ErrorBoundary";

const SettingsScreen = React.lazy(() => import("./src/components/SettingsScreen"));
const NotificationsScreen = React.lazy(() => import("./src/components/NotificationsScreen"));
const EditorWorkspace = React.lazy(() =>
  import("./src/components/Editor/EditorWorkspace").then((m) => ({
    default: m.EditorWorkspace,
  })),
);
const EditorModals = React.lazy(() =>
  import("./src/components/Editor/EditorModals").then((m) => ({
    default: m.EditorModals,
  })),
);
const ProjectStatusScreens = React.lazy(() =>
  import("./src/components/Editor/ProjectStatusScreens").then((m) => ({
    default: m.ProjectStatusScreens,
  })),
);
import { useAppBootstrap } from "./src/hooks/useAppBootstrap";
import { useProjectHistory, cloneProjectSnapshot } from "./src/hooks/useProjectHistory";
import { useProjectAutoSave } from "./src/hooks/useProjectAutoSave";
import { useProjectClipMutations } from "./src/hooks/useProjectClipMutations";
import { useProjectMediaAdders } from "./src/hooks/useProjectMediaAdders";
import { useProjectKeyframes } from "./src/hooks/useProjectKeyframes";
import { useKeyboardShortcuts } from "./src/hooks/useKeyboardShortcuts";
import { usePlaybackLoop } from "./src/hooks/usePlaybackLoop";
import { computeTotalDuration, FastArtProject } from "./src/types/project";
import { saveLastSession, LastEditSession, saveProject } from "./src/utils/storage";
import { mediaHasAudioTrack } from "./src/utils/mediaAudioDetector";
import { deleteMedia } from "./src/utils/largeMediaStorage";
import { getPlaybackTime, setPlaybackTime, usePlaybackTime } from "./src/utils/playbackTimeStore";
import { pauseActiveVideoRenderer } from "./src/utils/videoRenderer";
import { pauseAllAudio } from "./src/components/Player/usePlayerAudioSync";

// Keep native splash screen visible while app hydrates
ExpoSplashScreen.preventAutoHideAsync().catch(() => {});

const PlaybackSessionSaver = React.memo(function PlaybackSessionSaver({
  projectId,
  routeScreen,
  zoom,
  selectedClipId,
  isPlaying,
}: {
  projectId?: string;
  routeScreen: string;
  zoom: number;
  selectedClipId: string | null;
  isPlaying: boolean;
}) {
  const currentTime = usePlaybackTime(!isPlaying && routeScreen === "editor" && !!projectId);
  useEffect(() => {
    if (!projectId || routeScreen !== "editor") return;

    const persistSessionNow = () => {
      saveLastSession({
        projectId,
        currentTime: getPlaybackTime(),
        zoom,
        selectedClipId,
        updatedAt: Date.now(),
      });
    };

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("beforeunload", persistSessionNow);
      window.addEventListener("pagehide", persistSessionNow);
    }

    let timer: any = null;
    if (!isPlaying) {
      timer = setTimeout(persistSessionNow, 200);
    }

    return () => {
      if (timer) clearTimeout(timer);
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("beforeunload", persistSessionNow);
        window.removeEventListener("pagehide", persistSessionNow);
      }
    };
  }, [projectId, routeScreen, currentTime, zoom, selectedClipId, isPlaying]);
  return null;
});

export default function App() {
  const { route, navigate } = useAppRouter();
  const routeRef = useRef(route);
  routeRef.current = route;

  // Playback state
  const currentTime = getPlaybackTime();
  const currentTimeRef = useRef(currentTime);
  const setCurrentTime = useCallback<React.Dispatch<React.SetStateAction<number>>>((update) => {
    currentTimeRef.current = setPlaybackTime(update);
  }, []);

  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const selectedClipIdRef = useRef(selectedClipId);
  selectedClipIdRef.current = selectedClipId;

  const [selectedClipType, setSelectedClipType] = useState<string>("video");
  const handleSelectClip = useCallback((id: string | null, type?: any) => {
    setSelectedClipId(id);
    if (type) setSelectedClipType(type);
  }, []);
  const [zoom, setZoom] = useState(60);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [clipToDelete, setClipToDelete] = useState<{
    id: string;
    type: string;
    name?: string;
    duration?: number;
  } | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [transitionTargetClipId, setTransitionTargetClipId] = useState<string | null>(null);
  const [isCroppingPreview, setIsCroppingPreview] = useState(false);
  const [showExitConfirmModal, setShowExitConfirmModal] = useState(false);
  // Undefined means reopen the clip using its saved cutout mode. Explicit
  // toolbar shortcuts still select Auto or Chroma Key deliberately.
  const [cutoutInitialMode, setCutoutInitialMode] = useState<'auto' | 'chroma' | undefined>(undefined);
  const [transformInitialTab, setTransformInitialTab] = useState<'crop' | 'flip' | 'rotate' | 'stretch' | 'angle'>('crop');

  // Snapshot refs for rolling back unapplied preview changes
  const modalInitialSnapshotRef = useRef<FastArtProject | null>(null);
  const initialHistoryLengthRef = useRef<number>(0);
  const historyStackRef = useRef<FastArtProject[]>([]);
  const handleAddAdjustmentLayerRef = useRef<((startTime?: number, duration?: number) => string | null) | null>(null);

  // Modals that support interactive preview with cancel rollback
  const PREVIEW_MODALS = new Set([
    "text",
    "captions",
    "filters",
    "effects",
    "transitions",
    "speed",
    "volume",
    "mask",
    "cutout",
    "canvas",
    "enhance",
    "keyframe",
    "tracking",
    "transform",
    "animation",
    "blend",
    "hsl",
    "audio_effects",
    "voice_effects",
    "opacity",
  ]);

  // Modal helpers synced with URL
  const openModal = useCallback((modalName: string) => {
    const CLIP_DEPENDENT_TOOLS = new Set([
      "transitions",
      "speed",
      "volume",
      "mask",
      "cutout",
      "enhance",
      "keyframe",
      "tracking",
      "transform",
      "animation",
      "blend",
      "hsl",
      "audio_effects",
      "voice_effects",
      "opacity",
    ]);
    if (CLIP_DEPENDENT_TOOLS.has(modalName) && !selectedClipId && projectRef.current) {
      const curTime = currentTimeRef.current || 0;
      const target =
        projectRef.current.tracks?.video?.find(
          (c) => curTime >= c.startTime && curTime <= c.startTime + c.duration,
        ) || projectRef.current.tracks?.video?.[0];
      if (target) {
        setSelectedClipId(target.id);
        setSelectedClipType("video");
      }
    }

    if (modalName === "adjust" && !selectedClipIdRef.current && projectRef.current) {
      handleAddAdjustmentLayerRef.current?.();
    }

    if (PREVIEW_MODALS.has(modalName) && projectRef.current) {
      modalInitialSnapshotRef.current = cloneProjectSnapshot(projectRef.current);
      initialHistoryLengthRef.current = historyStackRef.current.length;
    } else {
      modalInitialSnapshotRef.current = null;
    }
    setActiveModal(modalName);
    if (Platform.OS === "web" && route.screen === "editor" && projectRef.current) {
      navigate(`/project/${projectRef.current.id}?tool=${modalName}`, { replace: true });
    }
  }, [route.screen, navigate, selectedClipId]);

  const closeModal = useCallback(() => {
    setActiveModal(null);
    if (Platform.OS === "web" && route.screen === "editor" && projectRef.current) {
      navigate(`/project/${projectRef.current.id}`, { replace: true });
    }
  }, [route.screen, navigate]);

  // Global scrollbar elimination for pure CapCut UI aesthetic
  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") {
      const styleId = "fastart-hide-all-scrollbars";
      if (!document.getElementById(styleId)) {
        const style = document.createElement("style");
        style.id = styleId;
        style.textContent = `
          *::-webkit-scrollbar {
            display: none !important;
            width: 0 !important;
            height: 0 !important;
          }
          * {
            scrollbar-width: none !important;
            -ms-overflow-style: none !important;
          }
        `;
        document.head.appendChild(style);
      }
    }
  }, []);

  // App initialization, hydration, and routing sync hook
  const {
    projects,
    setProjects,
    project,
    setProject,
    lastSession,
    setLastSession,
    settings,
    notifications,
    isAppLoading,
    splashVisible,
    setSplashVisible,
    splashStatus,
    handleOpenProject,
    handleCreateNewProject,
    handleDuplicateProject,
    handleDeleteProject,
    handleRenameProject,
    handleUpdateSettings,
    handleReloadAllData,
    handleMarkAllAsRead,
    handleClearAllNotifications,
    handleDeleteNotification,
    handleNotificationAction,
    handleAutoCutGenerated,
  } = useAppBootstrap({
    route,
    navigate,
    setCurrentTime,
    setIsPlaying,
    setSelectedClipId,
    setActiveModal,
    setIsFullscreen,
    closeModal,
    setZoom,
  });

  const projectRef = useRef(project);
  projectRef.current = project;

  // History stack hook
  const {
    historyStack,
    redoStack,
    setHistoryStack,
    setRedoStack,
    updateProjectWithHistory,
    updateProjectPreview,
    commitPreview,
    discardPreview,
    flushPendingSave,
    handleUndo,
    handleRedo,
    handleJumpToState,
  } = useProjectHistory({
    projectRef,
    setProject,
    setProjects,
    projectId: project?.id,
  });
  historyStackRef.current = historyStack;

  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // Continuous Auto-Save Engine:
  // Automatically persists all project configs, edits, cutouts, and layer stacks every few seconds
  // and synchronously upon window beforeunload/refresh.
  useProjectAutoSave({
    project,
    projectRef,
    setProjects,
    debounceMs: 1500,
    intervalMs: 4000,
  });

  // Staged Preview Dispatcher:
  // When inside any modal (modalInitialSnapshotRef.current != null):
  // Updates are live, transient previews (zero history pollution, 60fps in-memory preview, no disk I/O).
  // Outside modals (timeline split/trim/delete/move/add): records normal undo history and saves to storage.
  const updateProjectDispatcher = useCallback(
    (updatedProject: any) => {
      // Guard against accidental React SyntheticEvent or Window/DOM objects
      if (
        !updatedProject ||
        typeof updatedProject !== "object" ||
        updatedProject.nativeEvent ||
        updatedProject.target ||
        (typeof Event !== "undefined" && updatedProject instanceof Event) ||
        (typeof window !== "undefined" && updatedProject === window) ||
        updatedProject.constructor?.name === "Window" ||
        (!updatedProject.id && !projectRef.current?.id)
      ) {
        return;
      }
      const fullProj: FastArtProject = updatedProject.id
        ? updatedProject
        : {
            ...projectRef.current,
            ...updatedProject,
            tracks: updatedProject.tracks || projectRef.current?.tracks,
          };
      if (modalInitialSnapshotRef.current) {
        updateProjectPreview(fullProj);
      } else {
        updateProjectWithHistory(fullProj);
      }
    },
    [updateProjectPreview, updateProjectWithHistory],
  );

  // Apply: Commits preview changes into undo stack and closes modal
  const handleApplyModal = useCallback(() => {
    if (modalInitialSnapshotRef.current) {
      commitPreview(modalInitialSnapshotRef.current);
      modalInitialSnapshotRef.current = null;
    }
    closeModal();
  }, [closeModal, commitPreview]);

  // Close modal intelligently keeping live adjustments
  const handleCancelModal = useCallback(() => {
    if (modalInitialSnapshotRef.current) {
      commitPreview(modalInitialSnapshotRef.current);
      modalInitialSnapshotRef.current = null;
    }
    closeModal();
  }, [closeModal, commitPreview]);

  // Selected clip object
  const selectedClip = useMemo(() => {
    if (!selectedClipId || !project) return null;
    const key = (
      selectedClipType === "caption" || selectedClipType === "captions"
        ? "captions"
        : selectedClipType === "sticker" || selectedClipType === "stickers"
          ? "stickers"
          : selectedClipType === "effect" || selectedClipType === "effects"
            ? "effects"
            : selectedClipType === "photo"
              ? "video"
              : selectedClipType
    ) as keyof typeof project.tracks;

    const list = (project.tracks[key] as any[]) || [];
    const found = list.find((c: any) => c.id === selectedClipId);
    if (found) return found;

    for (const trackKey of Object.keys(project.tracks) as (keyof typeof project.tracks)[]) {
      const match = (project.tracks[trackKey] as any[])?.find(
        (c: any) => c.id === selectedClipId,
      );
      if (match) return match;
    }
    return null;
  }, [selectedClipId, selectedClipType, project]);

  // Auto-target active video or photo clip at playhead if none is explicitly selected
  const ensureSelectedVideoClip = useCallback(() => {
    if (!selectedClipId && projectRef.current) {
      const curTime = currentTimeRef.current || 0;
      const target =
        projectRef.current.tracks?.video?.find(
          (c) => curTime >= c.startTime && curTime <= c.startTime + c.duration,
        ) || projectRef.current.tracks?.video?.[0];
      if (target) {
        setSelectedClipId(target.id);
        setSelectedClipType(target.type === "photo" ? "photo" : "video");
        return target;
      }
    }
    return selectedClip;
  }, [selectedClipId, selectedClip]);

  // Media addition & modal apply hook
  const {
    handleUpdateText,
    handleUpdateCaption,
    handleUpdateSticker,
    handleUpdateEffect,
    handleAddMedia,
    handleAddText,
    handleAddAudio,
    handleAddSticker,
    handleAddEffect,
    handleApplyFilter,
    handleApplyCutout,
    handleApplyMotionTracking,
    handleApplyTransition,
    handleApplySpeed,
    handleApplyVolume,
    handleToggleDenoise,
    handleExtractAudioFromVideo,
    handleApplyTransform,
    handleApplyEnhance,
    handleApplyBlendMode,
    handleApplyHSL,
    handleApplyVoiceEffect,
    handleAddAdjustmentLayer,
    handleApplyAdjustments,
    handleApplyAutoReframe,
    handleAddCaptions,
    isProcessing,
    processingMessage,
    startProcessing,
  } = useProjectMediaAdders({
    project,
    projectRef,
    selectedClip,
    selectedClipId,
    selectedClipType,
    currentTime,
    currentTimeRef,
    transitionTargetClipId,
    updateProjectWithHistory: updateProjectDispatcher,
    setActiveModal,
    setSelectedClipId,
    setSelectedClipType,
  });
  handleAddAdjustmentLayerRef.current = handleAddAdjustmentLayer;

  // Clip mutations hook
  const {
    handleSplitClip,
    handleFreezeFrame,
    handleDeleteClip,
    handleConfirmDeleteClip,
    handleDuplicateClip,
    handleRotateClip,
    handleToggleReverse,
    handleToggleCompoundClip,
    handleUpdateClipTransform,
    handleUpdateClipCrop,
    handleUpdateClipMask,
    handleTrimClip,
    handleMoveClip,
  } = useProjectClipMutations({
    project,
    projectRef,
    setProject,
    selectedClip,
    selectedClipId,
    setSelectedClipId,
    selectedClipType,
    setSelectedClipType,
    currentTimeRef,
    settings,
    clipToDelete,
    setClipToDelete,
    updateProjectWithHistory: updateProjectDispatcher,
    setIsCroppingPreview,
    startProcessing,
  });

  // Delete master asset from imported media bin (master reference deletion cascades to timeline instances)
  const handleDeleteProjectAsset = useCallback(
    (assetId: string) => {
      const current = projectRef.current || project;
      if (!current) return;

      const targetAsset = (current.assets || []).find(
        (a) => a.id === assetId || a.sourceMediaId === assetId
      );
      const targetSourceId = targetAsset?.sourceMediaId || assetId;
      const targetIds = new Set([assetId, targetSourceId]);

      // 1. Remove master asset reference from project.assets
      const assets = (current.assets || []).filter(
        (a) => !targetIds.has(a.id) && !targetIds.has(a.sourceMediaId || "")
      );

      // 2. Cascade delete from timeline: remove all instances referencing this asset
      const videoList = (current.tracks.video || []).filter(
        (c) => !targetIds.has(c.id) && !targetIds.has(c.sourceMediaId || "")
      );
      const audioList = (current.tracks.audio || []).filter(
        (c) => !targetIds.has(c.id) && !targetIds.has(c.sourceMediaId || "")
      );

      // 3. Clear selectedClipId if the deleted clip was currently selected
      if (
        selectedClipId &&
        ((current.tracks.video || []).some((c) => targetIds.has(c.id) && c.id === selectedClipId) ||
         (current.tracks.audio || []).some((c) => targetIds.has(c.id) && c.id === selectedClipId))
      ) {
        setSelectedClipId(null);
      }

      // 4. Free up storage completely since master reference was deleted from the bin
      targetIds.forEach((id) => {
        if (id) deleteMedia(id).catch(() => {});
      });

      // 5. Update project with history
      updateProjectDispatcher({
        ...current,
        assets,
        tracks: {
          ...current.tracks,
          video: videoList,
          audio: audioList,
        },
      });

    },
    [project, projectRef, selectedClipId, updateProjectDispatcher, setSelectedClipId],
  );

  // Keyframes hook
  const {
    isKeyframeAtPlayhead,
    handleAddKeyframe,
    handleUpdateKeyframeTransform,
    handleDeleteKeyframeAtTime,
    handleClearAllKeyframes,
    handleJumpPrevKeyframe,
    handleJumpNextKeyframe,
    hasPrevKeyframe,
    hasNextKeyframe,
    keyframeCount,
    isMaskKeyframeAtPlayhead,
    hasPrevMaskKeyframe,
    hasNextMaskKeyframe,
    maskKeyframeCount,
    handleJumpPrevMaskKeyframe,
    handleJumpNextMaskKeyframe,
    handleAddMaskKeyframe,
    handleDeleteMaskKeyframeAtTime,
    handleClearAllMaskKeyframes,
  } = useProjectKeyframes({
    project,
    selectedClip,
    selectedClipId,
    selectedClipType,
    setSelectedClipId,
    setSelectedClipType,
    currentTime,
    currentTimeRef,
    setCurrentTime,
    updateProjectWithHistory: updateProjectDispatcher,
    openModal,
  });

  const totalDuration = useMemo(
    () => project ? computeTotalDuration(project.tracks) : 10.0,
    [project?.tracks],
  );

  // Keyboard shortcuts hook
  useKeyboardShortcuts({
    selectedClipId,
    selectedClipType,
    routeScreen: route.screen,
    activeModal,
    clipToDelete,
    setClipToDelete,
    closeModal: handleCancelModal,
    setSelectedClipId,
    isPlaying,
    setIsPlaying,
    currentTime,
    setCurrentTime,
    totalDuration,
    setZoom,
    handleUndo,
    handleRedo,
    handleSplitClip,
    handleDuplicateClip,
    handleDeleteClip,
    onOpenShortcuts: () => setIsShortcutsOpen(true),
  });

  // 60 FPS Playback loop hook
  usePlaybackLoop({
    isPlaying,
    setIsPlaying,
    totalDuration,
    setCurrentTime,
    currentTimeRef,
  });

  // Clamp currentTime to 0 and stop playback whenever timeline is empty or duration is 0
  useEffect(() => {
    if (totalDuration <= 0) {
      setIsPlaying((p) => (p ? false : p));
      setCurrentTime((c) => (c !== 0 ? 0 : c));
    }
  }, [totalDuration]);

  // Stable memoized callbacks for EditorWorkspace to preserve React.memo and prevent render thrashing
  const handleOpenExport = useCallback(() => {
    setIsPlaying(false);
    pauseActiveVideoRenderer();
    pauseAllAudio();
    openModal("export");
  }, [openModal, setIsPlaying]);
  const handleBackToHome = useCallback(() => {
    setIsPlaying(false);
    pauseActiveVideoRenderer();
    pauseAllAudio();
    setShowExitConfirmModal(true);
  }, [setIsPlaying]);
  const handleOpenKeyframeModal = useCallback(() => {
    if (!selectedClipIdRef.current && projectRef.current) {
      const curTime = currentTimeRef.current || 0;
      const videoAtTime =
        projectRef.current.tracks.video?.find(
          (c) =>
            curTime >= c.startTime &&
            curTime <= c.startTime + c.duration,
        ) || projectRef.current.tracks.video?.[0];
      if (videoAtTime) {
        setSelectedClipId(videoAtTime.id);
        setSelectedClipType("video");
      }
    }
    openModal("keyframe");
  }, [openModal, setSelectedClipId, setSelectedClipType]);
  const handleDeselectClip = useCallback(() => setSelectedClipId(null), [setSelectedClipId]);
  const handleOpenSpeedModal = useCallback(() => {
    ensureSelectedVideoClip();
    openModal("speed");
  }, [ensureSelectedVideoClip, openModal]);
  const handleOpenVolumeModal = useCallback(() => {
    const clip = ensureSelectedVideoClip();
    if (clip && selectedClipType === "video" && !mediaHasAudioTrack(clip)) {
      return;
    }
    openModal("volume");
  }, [ensureSelectedVideoClip, selectedClipType, openModal]);
  const handleOpenCropModal = useCallback(() => {
    setIsCroppingPreview(true);
  }, [setIsCroppingPreview]);
  const handleOpenTransformModal = useCallback((tab?: 'crop' | 'flip' | 'rotate' | 'stretch' | 'angle') => {
    ensureSelectedVideoClip();
    setTransformInitialTab(tab || 'crop');
    openModal("transform");
  }, [ensureSelectedVideoClip, openModal]);
  const handleOpenMaskModal = useCallback(() => {
    ensureSelectedVideoClip();
    openModal("mask");
  }, [ensureSelectedVideoClip, openModal]);
  const handleOpenAudioModal = useCallback(() => openModal("audio"), [openModal]);
  const handleOpenTextModal = useCallback(() => openModal("text"), [openModal]);
  const handleOpenFiltersModal = useCallback(() => openModal("filters"), [openModal]);
  const handleOpenEffectsModal = useCallback(() => openModal("effects"), [openModal]);
  const handleOpenStickersModal = useCallback(() => openModal("stickers"), [openModal]);
  const [isReplaceMode, setIsReplaceMode] = useState(false);
  const handleOpenMediaPicker = useCallback(() => {
    setIsReplaceMode(false);
    openModal("media");
  }, [openModal]);
  const handleOpenReplaceMedia = useCallback(() => {
    setIsReplaceMode(true);
    openModal("media");
  }, [openModal]);
  const handleReplaceMedia = useCallback(
    (clip: any) => {
      if (!projectRef.current || !selectedClipIdRef.current) return;
      const currentProj = projectRef.current;
      const targetId = selectedClipIdRef.current;
      const videoClips = [...(currentProj.tracks.video || [])];
      const idx = videoClips.findIndex((c) => c.id === targetId);
      if (idx >= 0) {
        const old = videoClips[idx];
        videoClips[idx] = {
          ...old,
          url: clip.url,
          title: clip.title || old.title,
          type: clip.type || old.type,
          thumbnail: clip.thumbnail || old.thumbnail,
          sourceMediaId: clip.sourceMediaId || clip.id,
          naturalWidth: clip.naturalWidth || old.naturalWidth,
          naturalHeight: clip.naturalHeight || old.naturalHeight,
        };
        updateProjectDispatcher({
          ...currentProj,
          tracks: { ...currentProj.tracks, video: videoClips },
        });
        closeModal();
        setIsReplaceMode(false);
      }
    },
    [updateProjectDispatcher, closeModal]
  );
  const handleOpenEnhance = useCallback(() => {
    ensureSelectedVideoClip();
    openModal("enhance");
  }, [ensureSelectedVideoClip, openModal]);
  const handleOpenAutoCut = useCallback(() => openModal("autocut"), [openModal]);
  const handleOpenCanvasModal = useCallback(() => openModal("canvas"), [openModal]);
  const handleOpenBackgroundModal = useCallback(() => openModal("background"), [openModal]);
  const handleOpenCutoutModal = useCallback((mode?: 'auto' | 'chroma') => {
    ensureSelectedVideoClip();
    setCutoutInitialMode(mode);
    openModal("cutout");
  }, [ensureSelectedVideoClip, openModal]);
  const handleOpenMotionTracking = useCallback(() => {
    setIsPlaying(false);
    pauseActiveVideoRenderer();
    ensureSelectedVideoClip();
    openModal("tracking");
  }, [ensureSelectedVideoClip, openModal, setIsPlaying]);
  const handleOpenAutoCaptions = useCallback(() => openModal("captions"), [openModal]);

  // Immediate flush of session and project data (for refresh, close, tab hide, app background)
  const flushSessionAndProject = useCallback(() => {
    const proj = projectRef.current;
    if (proj && proj.id) {
      // 1. If in the middle of a modal preview, commit before exiting/reloading
      if (modalInitialSnapshotRef.current) {
        commitPreview(modalInitialSnapshotRef.current, true);
        modalInitialSnapshotRef.current = null;
      }
      // 2. Flush any pending debounced history save
      flushPendingSave();

      // 3. Persist exact playhead, zoom and selection
      const curTime = currentTimeRef.current || 0;
      const curZoom = zoomRef.current || 60;
      const curSelectedClipId = selectedClipIdRef.current || null;
      const session: LastEditSession = {
        projectId: proj.id,
        currentTime: curTime,
        zoom: curZoom,
        selectedClipId: curSelectedClipId,
        updatedAt: Date.now(),
      };
      saveLastSession(session);

      // 4. Persist project state with updated currentTime & zoom synchronously
      const currentProj = projectRef.current || proj;
      saveProject({
        ...currentProj,
        currentTime: curTime,
        zoom: curZoom,
      });
    }
  }, [commitPreview, flushPendingSave]);

  // Lifecycle listeners to guarantee persistence across close, refresh, background and reopen
  useEffect(() => {
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        setIsPlaying(false);
        pauseActiveVideoRenderer();
        pauseAllAudio();
        flushSessionAndProject();
      }
    });

    if (Platform.OS === "web" && typeof window !== "undefined") {
      const handleBeforeUnload = () => {
        setIsPlaying(false);
        pauseActiveVideoRenderer();
        pauseAllAudio();
        flushSessionAndProject();
      };
      const handleVisibilityChange = () => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          setIsPlaying(false);
          pauseActiveVideoRenderer();
          pauseAllAudio();
          flushSessionAndProject();
        }
      };

      window.addEventListener("beforeunload", handleBeforeUnload);
      window.addEventListener("pagehide", handleBeforeUnload);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", handleVisibilityChange);
      }

      return () => {
        appStateSub.remove();
        window.removeEventListener("beforeunload", handleBeforeUnload);
        window.removeEventListener("pagehide", handleBeforeUnload);
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", handleVisibilityChange);
        }
      };
    }

    return () => {
      appStateSub.remove();
    };
  }, [flushSessionAndProject]);

  const handleOpenTransitionsModal = useCallback((clipId: string) => {
    setTransitionTargetClipId(clipId);
    openModal("transitions");
  }, [openModal]);

  // Confirm project exit handler: stops all playback, audio, renderers, cancels active modals, and routes to Home
  const handleConfirmExitProject = useCallback(() => {
    setIsPlaying(false);
    pauseActiveVideoRenderer();
    pauseAllAudio();
    closeModal();
    setShowExitConfirmModal(false);
    setSelectedClipId(null);
    flushSessionAndProject();
    navigate("/");
  }, [closeModal, flushSessionAndProject, navigate, setIsPlaying, setSelectedClipId]);

  // Clean up all background processing and playback when navigating away from the project/editor
  useEffect(() => {
    if (route.screen !== "editor" && route.screen !== "export") {
      setIsPlaying(false);
      pauseActiveVideoRenderer();
      pauseAllAudio();
      closeModal();
    }
  }, [route.screen, closeModal, setIsPlaying]);

  // Synchronized state refs for Hardware Back Handler
  const activeModalRef = useRef(activeModal);
  activeModalRef.current = activeModal;

  const handleCancelModalRef = useRef(handleCancelModal);
  handleCancelModalRef.current = handleCancelModal;

  const clipToDeleteRef = useRef(clipToDelete);
  clipToDeleteRef.current = clipToDelete;

  const isCroppingPreviewRef = useRef(isCroppingPreview);
  isCroppingPreviewRef.current = isCroppingPreview;

  const showExitConfirmModalRef = useRef(showExitConfirmModal);
  showExitConfirmModalRef.current = showExitConfirmModal;

  routeRef.current = route;

  // Intercept Phone Hardware/Gesture Back Button on Android
  useEffect(() => {
    const handleHardwareBack = () => {
      // 1. If Exit Confirmation Modal is visible, cancel/close it
      if (showExitConfirmModalRef.current) {
        setShowExitConfirmModal(false);
        return true;
      }

      // 2. If Delete Confirmation Modal is visible, cancel delete
      if (clipToDeleteRef.current) {
        setClipToDelete(null);
        return true;
      }

      // 3. If any Editing/Tool Modal is active, dismiss the modal and discard preview changes
      if (activeModalRef.current) {
        handleCancelModalRef.current();
        return true;
      }

      // 4. If Cropping preview is active, close cropping preview
      if (isCroppingPreviewRef.current) {
        setIsCroppingPreview(false);
        return true;
      }

      // 5. If on Editor screen:
      if (routeRef.current.screen === "editor") {
        // If a clip is selected on timeline, deselect it first
        if (selectedClipIdRef.current) {
          setSelectedClipId(null);
          return true;
        }

        // Prompt user to confirm exit to home (preventing OS app exit)
        setShowExitConfirmModal(true);
        return true;
      }

      // 6. If on Settings or Notifications, move back to Homepage
      if (
        routeRef.current.screen === "settings" ||
        routeRef.current.screen === "notifications"
      ) {
        navigate("/");
        return true;
      }

      // 7. On Home screen: allow normal Android OS back behavior (exit app)
      return false;
    };

    const sub = BackHandler.addEventListener(
      "hardwareBackPress",
      handleHardwareBack,
    );
    return () => {
      sub.remove();
    };
  }, [closeModal, navigate]);

  const handleOpenScreenCrop = useCallback(() => {
    closeModal();
    setIsCroppingPreview(true);
  }, [closeModal, setIsCroppingPreview]);

  const renderSharedModals = useCallback(
    (isInline?: boolean) => (
      <EditorModals
        key={isInline ? "inline-modals" : "overlay-modals"}
        activeModal={activeModal}
        openModal={openModal}
        closeModal={handleCancelModal}
        onCancelModal={handleCancelModal}
        onApplyModal={handleApplyModal}
        project={project}
        route={route}
        totalDuration={totalDuration}
        currentTime={currentTime}
        isPlaying={isPlaying}
        setCurrentTime={setCurrentTime}
        selectedClipId={selectedClipId}
        selectedClip={selectedClip}
        selectedClipType={selectedClipType}
        settings={settings}
        notifications={notifications}
        transitionTargetClipId={transitionTargetClipId}
        clipToDelete={clipToDelete}
        setClipToDelete={setClipToDelete}
        handleAddMedia={handleAddMedia}
        handleApplyCutout={handleApplyCutout}
        cutoutInitialMode={cutoutInitialMode}
        transformInitialTab={transformInitialTab}
        setIsCroppingPreview={setIsCroppingPreview}
        onOpenScreenCrop={handleOpenScreenCrop}
        handleApplyMotionTracking={handleApplyMotionTracking}
        handleAddText={handleAddText}
        handleUpdateText={handleUpdateText}
        handleAddAudio={handleAddAudio}
        handleApplyFilter={handleApplyFilter}
        handleAddEffect={handleAddEffect}
        handleUpdateEffect={handleUpdateEffect}
        handleAddSticker={handleAddSticker}
        handleUpdateSticker={handleUpdateSticker}
        handleApplyTransition={handleApplyTransition}
        handleApplySpeed={handleApplySpeed}
        handleUpdateSettings={handleUpdateSettings}
        handleReloadAllData={handleReloadAllData}
        handleMarkAllAsRead={handleMarkAllAsRead}
        handleClearAllNotifications={handleClearAllNotifications}
        handleDeleteNotification={handleDeleteNotification}
        handleNotificationAction={handleNotificationAction}
        handleApplyVolume={handleApplyVolume}
        handleExtractAudioFromVideo={handleExtractAudioFromVideo}
        handleApplyTransform={handleApplyTransform}
        handleAutoCutGenerated={handleAutoCutGenerated}
        updateProjectWithHistory={updateProjectDispatcher}
        handleApplyEnhance={handleApplyEnhance}
        handleApplyBlendMode={handleApplyBlendMode}
        handleApplyHSL={handleApplyHSL}
        handleApplyVoiceEffect={handleApplyVoiceEffect}
        handleAddAdjustmentLayer={handleAddAdjustmentLayer}
        handleApplyAdjustments={handleApplyAdjustments}
        handleApplyAutoReframe={handleApplyAutoReframe}
        handleAddKeyframe={handleAddKeyframe}
        isKeyframeAtPlayhead={isKeyframeAtPlayhead}
        hasPrevKeyframe={hasPrevKeyframe}
        hasNextKeyframe={hasNextKeyframe}
        handleJumpPrevKeyframe={handleJumpPrevKeyframe}
        handleJumpNextKeyframe={handleJumpNextKeyframe}
        handleUpdateKeyframeTransform={handleUpdateKeyframeTransform}
        handleDeleteKeyframeAtTime={handleDeleteKeyframeAtTime}
        handleClearAllKeyframes={handleClearAllKeyframes}
        handleAddMaskKeyframe={handleAddMaskKeyframe}
        isMaskKeyframeAtPlayhead={isMaskKeyframeAtPlayhead}
        hasPrevMaskKeyframe={hasPrevMaskKeyframe}
        hasNextMaskKeyframe={hasNextMaskKeyframe}
        handleJumpPrevMaskKeyframe={handleJumpPrevMaskKeyframe}
        handleJumpNextMaskKeyframe={handleJumpNextMaskKeyframe}
        handleDeleteMaskKeyframeAtTime={handleDeleteMaskKeyframeAtTime}
        handleClearAllMaskKeyframes={handleClearAllMaskKeyframes}
        handleConfirmDeleteClip={handleConfirmDeleteClip}
        handleDeleteClip={handleDeleteClip}
        handleDeleteProjectAsset={handleDeleteProjectAsset}
        handleAddCaptions={handleAddCaptions}
        handleUpdateCaption={handleUpdateCaption}
        handleMoveClip={handleMoveClip}
        handleUpdateClipMask={handleUpdateClipMask}
        handleSelectClip={handleSelectClip}
        isReplaceMode={isReplaceMode}
        handleReplaceMedia={handleReplaceMedia}
        isInline={isInline}
      />
    ),
    [
      activeModal,
      isReplaceMode,
      handleReplaceMedia,
      handleCancelModal,
      handleApplyModal,
      project,
      route,
      totalDuration,
      currentTime,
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
      transformInitialTab,
      setIsCroppingPreview,
      handleOpenScreenCrop,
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
      updateProjectDispatcher,
      handleApplyEnhance,
      handleApplyBlendMode,
      handleApplyHSL,
      handleApplyVoiceEffect,
      handleAddAdjustmentLayer,
      handleApplyAdjustments,
      handleApplyAutoReframe,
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
      handleDeleteClip,
      handleDeleteProjectAsset,
      handleAddCaptions,
      handleUpdateCaption,
      handleMoveClip,
      handleUpdateClipMask,
      handleSelectClip,
    ],
  );

  const RootWrapper = Platform.OS === "ios" ? SafeAreaView : View;

  return (
    <RootWrapper style={styles.rootWrapper}>
      <StatusBar barStyle="light-content" />
      <View style={styles.rootContainer}>
        <PlaybackSessionSaver
          projectId={project?.id}
          routeScreen={route.screen}
          zoom={zoom}
          selectedClipId={selectedClipId}
          isPlaying={isPlaying}
        />
        {/* 1. HOME DASHBOARD SCREEN */}
        {route.screen === "home" && (
          <HomeDashboard
            projects={projects}
            onOpenProject={handleOpenProject}
            onCreateNewProject={handleCreateNewProject}
            onDuplicateProject={handleDuplicateProject}
            onDeleteProject={handleDeleteProject}
            onRenameProject={handleRenameProject}
            onOpenSettings={() => navigate("/settings")}
            onOpenNotifications={() => navigate("/notifications")}
            unreadNotificationsCount={
              notifications.filter((n) => n.unread).length
            }
            lastSession={lastSession}
          />
        )}

        <React.Suspense fallback={null}>
        {/* 2. DEDICATED SETTINGS SCREEN */}
        {route.screen === "settings" && (
          <SettingsScreen
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onBack={() => navigate("/")}
            onReloadData={handleReloadAllData}
          />
        )}

        {/* 3. DEDICATED NOTIFICATIONS SCREEN */}
        {route.screen === "notifications" && (
          <NotificationsScreen
            notifications={notifications}
            onMarkAllAsRead={handleMarkAllAsRead}
            onClearAll={handleClearAllNotifications}
            onDeleteNotification={handleDeleteNotification}
            onActionClick={handleNotificationAction}
            onBack={() => navigate("/")}
          />
        )}

        {/* 4. LOADING & NOT FOUND SCREENS */}
        <ProjectStatusScreens
          screen={route.screen}
          project={project}
          projects={projects}
          projectKey={route.projectKey}
          isAppLoading={isAppLoading}
          onGoHome={() => navigate("/")}
          onCreateNewProject={handleCreateNewProject}
          onOpenProject={handleOpenProject}
        />

        {/* 5. FULL VIDEO EDITOR SUITE */}
        {(route.screen === "editor" || route.screen === "export") && project && (
          <ErrorBoundary fallbackTitle="Editor Workspace Error">
            <EditorWorkspace
                  project={project}
                  currentTime={currentTime}
                  setCurrentTime={setCurrentTime}
                  isPlaying={isPlaying}
                  setIsPlaying={setIsPlaying}
                  totalDuration={totalDuration}
                  isFullscreen={isFullscreen}
                  setIsFullscreen={setIsFullscreen}
                  selectedClipId={selectedClipId}
                  setSelectedClipId={setSelectedClipId}
                  selectedClipType={selectedClipType}
                  setSelectedClipType={setSelectedClipType}
                  selectedClip={selectedClip}
                  zoom={zoom}
                  setZoom={setZoom}
                  settings={settings}
                  isCroppingPreview={isCroppingPreview}
                  setIsCroppingPreview={setIsCroppingPreview}
                  canUndo={historyStack.length > 0}
                  canRedo={redoStack.length > 0}
                  historyStack={historyStack}
                  redoStack={redoStack}
                  handleJumpToState={handleJumpToState}
                  isShortcutsOpen={isShortcutsOpen}
                  setIsShortcutsOpen={setIsShortcutsOpen}
                  isHistoryOpen={isHistoryOpen}
                  setIsHistoryOpen={setIsHistoryOpen}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onOpenExport={handleOpenExport}
                  onBackToHome={handleBackToHome}
                  onAddKeyframe={handleAddKeyframe}
                  onOpenKeyframeModal={handleOpenKeyframeModal}
                  isKeyframeAtPlayhead={isKeyframeAtPlayhead}
                  activeModal={activeModal}
                  openModal={openModal}
                  closeModal={closeModal}
                  onCloseModal={handleCancelModal}
                  onApplyModal={handleApplyModal}
                  onCancelModal={handleCancelModal}
                  updateProjectWithHistory={updateProjectDispatcher}
                  handleUpdateClipTransform={handleUpdateClipTransform}
                  handleUpdateClipCrop={handleUpdateClipCrop}
                  handleUpdateClipMask={handleUpdateClipMask}
                  handleSplitClip={handleSplitClip}
                  handleFreezeFrame={handleFreezeFrame}
                  handleDuplicateClip={handleDuplicateClip}
                  handleDeleteClip={handleDeleteClip}
                  handleDeleteProjectAsset={handleDeleteProjectAsset}
                  handleMoveClip={handleMoveClip}
                  handleTrimClip={handleTrimClip}
                  handleRotateClip={handleRotateClip}
                  handleToggleReverse={handleToggleReverse}
                  handleToggleCompoundClip={handleToggleCompoundClip}
                  handleOpenTransitionsModal={handleOpenTransitionsModal}
                  handleDeselectClip={handleDeselectClip}
                  handleOpenSpeedModal={handleOpenSpeedModal}
                  handleOpenVolumeModal={handleOpenVolumeModal}
                  handleOpenCropModal={handleOpenCropModal}
                  handleOpenTransformModal={handleOpenTransformModal}
                  handleOpenMaskModal={handleOpenMaskModal}
                  handleOpenAudioModal={handleOpenAudioModal}
                  handleOpenTextModal={handleOpenTextModal}
                  handleOpenFiltersModal={handleOpenFiltersModal}
                  handleOpenEffectsModal={handleOpenEffectsModal}
                  handleOpenStickersModal={handleOpenStickersModal}
                  handleOpenMediaPicker={handleOpenMediaPicker}
                  handleOpenReplaceMedia={handleOpenReplaceMedia}
                  handleOpenEnhance={handleOpenEnhance}
                  handleOpenAutoCut={handleOpenAutoCut}
                  handleOpenCanvasModal={handleOpenCanvasModal}
                  handleOpenBackgroundModal={handleOpenBackgroundModal}
                  handleOpenCutoutModal={handleOpenCutoutModal}
                  handleOpenMotionTracking={handleOpenMotionTracking}
                  handleOpenAutoCaptions={handleOpenAutoCaptions}
                  handleToggleDenoise={handleToggleDenoise}
                  handleExtractAudio={handleExtractAudioFromVideo}
                  isProcessing={isProcessing}
                  processingMessage={processingMessage}
                  renderModals={renderSharedModals}
                  handleAddMedia={handleAddMedia}
                  handleAddAudio={handleAddAudio}
                />
              </ErrorBoundary>
            )}

            {/* OVERLAY / FULLSCREEN MODALS (media picker, audio picker, export, settings, notifications, delete confirm) */}
            {renderSharedModals(false)}
        </React.Suspense>

        {/* Confirmation Modal to Exit Project to Home */}
        <ConfirmExitModal
          visible={showExitConfirmModal}
          project={project}
          totalDuration={totalDuration}
          onConfirmExit={handleConfirmExitProject}
          onCancel={() => setShowExitConfirmModal(false)}
        />
      </View>

      {/* Branded In-App FastArt SplashScreen Overlay */}
      {splashVisible && (
        <SplashScreen
          isReady={!isAppLoading}
          statusText={splashStatus}
          minDurationMs={Platform.OS === "web" ? 200 : 650}
          onFinished={() => setSplashVisible(false)}
        />
      )}
    </RootWrapper>
  );
}

const STATUS_BAR_HEIGHT =
  Platform.OS === "android" ? (StatusBar.currentHeight ?? 24) : 0;

const styles = StyleSheet.create({
  rootWrapper: {
    flex: 1,
    backgroundColor: "#09090B",
    paddingTop: STATUS_BAR_HEIGHT,
  },
  rootContainer: {
    flex: 1,
    backgroundColor: "#09090B",
    overflow: "hidden" as any,
  },
});
