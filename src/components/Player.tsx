import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import { View, Text, Platform, ActivityIndicator } from "react-native";
import { TactileTouchable as TouchableOpacity } from "./Common/TactileTouchable";
import Ionicons from "@expo/vector-icons/Ionicons";
import { PlayerProps, TransientTransformState } from "./Player/playerTypes";
import {
  getItemBaseDimensions,
  getInterpolatedTransform,
} from "./Player/playerUtils";
import { styles } from "./Player/PlayerStyles";
import { PlayerControlsBar } from "./Player/PlayerControlsBar";
import { PlayerCropBar } from "./Player/PlayerCropBar";
import { PlayerCropOverlay } from "./Player/PlayerCropOverlay";
import { PlayerMaskOverlay } from "./Player/PlayerMaskOverlay";
import { PlayerTrackingReticle } from "./Player/PlayerTrackingReticle";
import { PlayerNativeCompositor } from "./Player/PlayerNativeCompositor";
import { PlayerTransformOverlay } from "./Player/PlayerTransformOverlay";
import { usePlayerCropGestures } from "./Player/usePlayerCropGestures";
import { usePlayerTransformGestures } from "./Player/usePlayerTransformGestures";
import { usePlayerViewport } from "./Player/usePlayerViewport";
import { usePlayerWebRenderer } from "./Player/usePlayerWebRenderer";
import { usePlayerAudioSync } from "./Player/usePlayerAudioSync";
import { useActiveTransformItem } from "./Player/useActiveTransformItem";
import { getExportResolutionDimensions } from "./Panels/Export/exportTypes";
import { THEME_COLORS } from "../constants/designConstants";
import { relinkMediaFile, reconnectLinkedMedia } from "../utils/largeMediaStorage";
import { MaskConfig } from "../types/project";
import { getPlaybackTime, usePlaybackTime } from "../utils/playbackTimeStore";
import { cleanAndSortMaskKeyframes, cleanAndSortKeyframes } from "../utils/keyframeEngine";

const EMPTY_ARRAY: any[] = Object.freeze([]) as any[];

function stabilizeArrayRef<T>(prev: T[], next: T[]): T[] {
  if (prev === next) return prev;
  if (prev.length !== next.length) return next;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== next[i]) return next;
  }
  return prev;
}

type TimedItem = { startTime: number; duration: number };
type TimedIntervalIndex<T extends TimedItem> = {
  items: { item: T; order: number }[];
  tree: number[];
  leafCount: number;
};

function buildTimedIntervalIndex<T extends TimedItem>(items: T[] | null | undefined): TimedIntervalIndex<T> {
  const ordered = (items || [])
    .map((item, order) => ({ item, order }))
    .sort((a, b) => a.item.startTime - b.item.startTime || a.order - b.order);
  let leafCount = 1;
  while (leafCount < ordered.length) leafCount *= 2;
  const tree = new Array<number>(leafCount * 2).fill(Number.NEGATIVE_INFINITY);
  for (let i = 0; i < ordered.length; i++) {
    tree[leafCount + i] = ordered[i].item.startTime + ordered[i].item.duration;
  }
  for (let i = leafCount - 1; i > 0; i--) {
    tree[i] = Math.max(tree[i * 2], tree[i * 2 + 1]);
  }
  return { items: ordered, tree, leafCount };
}

function queryTimedIntervalIndex<T extends TimedItem>(
  index: TimedIntervalIndex<T>,
  fromTime: number,
  toTime: number,
): T[] {
  const { items, tree, leafCount } = index;
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (items[mid].item.startTime <= toTime) low = mid + 1;
    else high = mid;
  }
  const endExclusive = low;
  const matches: { item: T; order: number }[] = [];
  const visit = (node: number, left: number, right: number) => {
    if (left >= endExclusive || tree[node] < fromTime) return;
    if (right - left === 1) {
      if (left < items.length) matches.push(items[left]);
      return;
    }
    const middle = (left + right) >>> 1;
    visit(node * 2, left, middle);
    visit(node * 2 + 1, middle, right);
  };
  if (endExclusive > 0) visit(1, 0, leafCount);
  matches.sort((a, b) => a.order - b.order);
  return matches.map(({ item }) => item);
}

const PlayerAudioSyncBridge = React.memo<{
  project: PlayerProps["project"];
  isPlaying: boolean;
  fallbackTime: number;
}>(({ project, isPlaying, fallbackTime }) => {
  // Audio sync subscribes directly to playbackTimeStore without React tick renders.
  usePlayerAudioSync({
    project,
    currentTime: fallbackTime,
    isPlaying,
  });
  return null;
});
PlayerAudioSyncBridge.displayName = "PlayerAudioSyncBridge";

function Player({
  project,
  isPlaying,
  totalDuration,
  onTogglePlay,
  onSeek,
  onAddKeyframe,
  hasKeyframeAtCurrentTime,
  onOpenKeyframeModal,
  onOpenMediaPicker,
  selectedClipId,
  selectedClipType,
  onSelectClip,
  onUpdateClipTransform,
  onOpenEditModal,
  onOpenCropModal,
  onOpenMaskModal,
  onOpenAnimationModal,
  onDeleteClip,
  onDuplicateClip,
  onSplitClip,
  fullscreen: fullscreenProp,
  onToggleFullscreen,
  isCroppingPreview: isCroppingPreviewProp,
  onToggleCropPreview,
  onUpdateClipCrop,
  isMaskingPreview: isMaskingPreviewProp,
  onToggleMaskPreview,
  onUpdateClipMask,
  isProcessing,
  processingMessage,
  activeModal,
  isResizing = false,
  containerWidth,
  containerHeight,
  onUpdateClipMotionTrack,
  onRelinkClip,
  isTimelineHidden = false,
  onToggleHideTimeline,
}: PlayerProps) {
  const subscribePlayerTicks =
    Platform.OS !== "web" ||
    !isPlaying ||
    Boolean(isMaskingPreviewProp) ||
    Boolean(isCroppingPreviewProp) ||
    activeModal === "tracking";
  const currentTime = usePlaybackTime(subscribePlayerTicks);
  const prevCaptionsRef = useRef<any[]>(EMPTY_ARRAY);
  const prevTextsRef = useRef<any[]>(EMPTY_ARRAY);
  const prevStickersRef = useRef<any[]>(EMPTY_ARRAY);
  const prevVideosRef = useRef<any[]>(EMPTY_ARRAY);
  const prevBufferedVideosRef = useRef<any[]>(EMPTY_ARRAY);
  const prevAudiosRef = useRef<any[]>(EMPTY_ARRAY);
  const prevBufferedAudiosRef = useRef<any[]>(EMPTY_ARRAY);
  const prevEffectsRef = useRef<any[]>(EMPTY_ARRAY);
  const [internalFullscreen, setInternalFullscreen] = useState(false);
  const [internalMaskingMode, setInternalMaskingMode] = useState(false);
  const isMaskingMode =
    isMaskingPreviewProp !== undefined
      ? isMaskingPreviewProp
      : internalMaskingMode;
  const fullscreen =
    fullscreenProp !== undefined ? fullscreenProp : internalFullscreen;

  const toggleFullscreen = () => {
    if (onToggleFullscreen) {
      onToggleFullscreen();
    } else {
      setInternalFullscreen(!internalFullscreen);
    }
  };

  const [showSafeZone, setShowSafeZone] = useState(false);
  const [activeTransient, setActiveTransient] =
    useState<TransientTransformState | null>(null);

  const handleTransientMaskUpdate = useCallback((clipId: string, mask: MaskConfig | null) => {
    if (!mask) {
      setActiveTransient(null);
    } else {
      setActiveTransient((prev) => {
        if (prev?.clipId === clipId && prev.mask === mask) return prev;
        return {
          clipId,
          x: prev?.clipId === clipId && !prev.mask ? prev.x : 0,
          y: prev?.clipId === clipId && !prev.mask ? prev.y : 0,
          scale: prev?.clipId === clipId && !prev.mask ? prev.scale : 1,
          rotation: prev?.clipId === clipId && !prev.mask ? prev.rotation : 0,
          mask,
        };
      });
    }
  }, []);

  // Clear transient state when changing selected clip to prevent transform bleed
  useEffect(() => {
    setActiveTransient(null);
  }, [selectedClipId]);

  // Viewport & Dimensions hook
  const {
    viewportWrapperRef,
    isMobile,
    canvasWidth,
    canvasHeight,
    boxWidth,
    handleViewportLayout,
  } = usePlayerViewport({
    project,
    fullscreen,
    isResizing,
    containerWidth,
    containerHeight,
  });

  const dpr =
    typeof window !== "undefined"
      ? Math.min(window.devicePixelRatio || 1, isMobile ? (isPlaying ? 1.0 : 1.5) : 2.0)
      : 1;

  const canvasBufferWidth = Math.round(canvasWidth * dpr);
  const canvasBufferHeight = Math.round(canvasHeight * dpr);

  // Freeze HTML5 <canvas> backing dimensions while actively drag-resizing so mutating
  // width/height attributes does not wipe the painted frame to black; CSS scales cleanly at 60fps.
  const stableBufferDimsRef = useRef<{ w: number; h: number }>({
    w: canvasBufferWidth,
    h: canvasBufferHeight,
  });
  if (!isResizing || stableBufferDimsRef.current.w <= 0 || stableBufferDimsRef.current.h <= 0) {
    stableBufferDimsRef.current = { w: canvasBufferWidth, h: canvasBufferHeight };
  }
  const activeCanvasBufferWidth = stableBufferDimsRef.current.w;
  const activeCanvasBufferHeight = stableBufferDimsRef.current.h;

  const targetRatio = useMemo(() => {
    const ratioMap: Record<string, number> = {
      "9:16": 9 / 16,
      "16:9": 16 / 9,
      "1:1": 1 / 1,
      "4:5": 4 / 5,
      "2.35:1": 235 / 100,
    };
    return ratioMap[project.aspectRatio] || 9 / 16;
  }, [project.aspectRatio]);

  // Web VideoRenderer Canvas hook
  const { canvasRef, canvasBoxRef, rendererRef } = usePlayerWebRenderer({
    project,
    currentTime,
    isPlaying,
    boxWidth,
    canvasHeight,
    canvasBufferWidth: activeCanvasBufferWidth,
    canvasBufferHeight: activeCanvasBufferHeight,
    isResizing,
  });

  const hasAnyTrackContent = Boolean(
    (project.tracks.video && project.tracks.video.length > 0) ||
    (project.tracks.text && project.tracks.text.length > 0) ||
    (project.tracks.stickers && project.tracks.stickers.length > 0) ||
    (project.tracks.effects && project.tracks.effects.length > 0) ||
    (project.tracks.audio && project.tracks.audio.length > 0),
  );
  const isProjectEmpty = !hasAnyTrackContent;

  const hasMissingOrPermissionClips = useMemo(() => {
    return (project?.tracks?.video || []).some(
      (c: any) => c.needsPermission || c.isMissing,
    );
  }, [project?.tracks?.video]);

  const currentActiveClip = useMemo(() => {
    if (!hasMissingOrPermissionClips) return null;
    if (selectedClipId) {
      const selectedVideo = (project?.tracks?.video || []).find((c) => c.id === selectedClipId);
      if (selectedVideo && ((selectedVideo as any).needsPermission || (selectedVideo as any).isMissing)) {
        return selectedVideo;
      }
    }
    return (project?.tracks?.video || []).find(
      (c) => currentTime >= c.startTime && currentTime <= c.startTime + c.duration
    );
  }, [hasMissingOrPermissionClips, project?.tracks?.video, currentTime, selectedClipId]);

  const currentActiveClipRef = useRef(currentActiveClip);
  useEffect(() => {
    currentActiveClipRef.current = currentActiveClip;
  }, [currentActiveClip]);

  const handleRelinkActiveClip = useCallback(async () => {
    const activeClip = currentActiveClipRef.current;
    if (!activeClip) return;
    const lookupId = activeClip.sourceMediaId || activeClip.id;
    const clipType = ("type" in activeClip && (activeClip as any).type) ? (activeClip as any).type : "video";
    // 1. Try zero-dialog reconnect first using the handle
    let result = await reconnectLinkedMedia(lookupId, activeClip.title);
    // 2. If reconnect fails, open file picker
    if (!result) {
      result = await relinkMediaFile(lookupId, clipType as any);
    }
    if (result) {
      (activeClip as any).isMissing = false;
      (activeClip as any).needsPermission = false;
      activeClip.url = result.url;
      if (onRelinkClip) {
        onRelinkClip(activeClip.id, clipType, result.url, lookupId);
      }
    } else if (Platform.OS !== "web" && onOpenMediaPicker) {
      onOpenMediaPicker();
    }
  }, [onRelinkClip, onOpenMediaPicker]);

  const handleChooseReplacementFile = useCallback(async () => {
    const activeClip = currentActiveClipRef.current;
    if (!activeClip) return;
    const lookupId = activeClip.sourceMediaId || activeClip.id;
    const clipType = ("type" in activeClip && (activeClip as any).type) ? (activeClip as any).type : "video";
    const res = await relinkMediaFile(lookupId, clipType as any);
    if (res) {
      (activeClip as any).isMissing = false;
      (activeClip as any).needsPermission = false;
      activeClip.url = res.url;
      if (onRelinkClip) {
        onRelinkClip(activeClip.id, clipType, res.url, lookupId);
      }
    } else if (Platform.OS !== "web" && onOpenMediaPicker) {
      onOpenMediaPicker();
    }
  }, [onRelinkClip, onOpenMediaPicker]);

  const isLightBg = useMemo(() => {
    const bg = (project.canvasBackground || "#000000").toLowerCase();
    if (bg.startsWith("blur:") || bg.startsWith("gradient:") || bg.startsWith("image:")) return false;
    return (
      bg === "#ffffff" ||
      bg === "white" ||
      bg === "#f8fafc" ||
      bg === "#f1f5f9" ||
      bg === "#e2e8f0"
    );
  }, [project.canvasBackground]);

  const effectiveCanvasBg = useMemo(() => {
    const raw = project.canvasBackground || "#000000";
    if (raw.startsWith("blur:") || raw.startsWith("image:")) return "#000000";
    if (raw.startsWith("gradient:")) return raw.replace("gradient:", "").split(",")[0] || "#000000";
    return raw;
  }, [project.canvasBackground]);

  // ESC key listener to exit fullscreen mode
  useEffect(() => {
    if (
      Platform.OS !== "web" ||
      typeof window === "undefined" ||
      typeof window.addEventListener !== "function"
    )
      return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && fullscreen) {
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      if (typeof window.removeEventListener === "function") {
        window.removeEventListener("keydown", onKeyDown);
      }
    };
  }, [fullscreen]);

  const captionIndex = useMemo(
    () => buildTimedIntervalIndex(project.tracks.captions),
    [project.tracks.captions],
  );
  const textIndex = useMemo(
    () => buildTimedIntervalIndex(project.tracks.text),
    [project.tracks.text],
  );
  const stickerIndex = useMemo(
    () => buildTimedIntervalIndex(project.tracks.stickers),
    [project.tracks.stickers],
  );
  const videoIndex = useMemo(
    () => buildTimedIntervalIndex(project.tracks.video),
    [project.tracks.video],
  );
  const audioIndex = useMemo(
    () => buildTimedIntervalIndex(project.tracks.audio),
    [project.tracks.audio],
  );
  const effectIndex = useMemo(
    () => buildTimedIntervalIndex(project.tracks.effects),
    [project.tracks.effects],
  );

  const isTrackVisible = useCallback(
    (trackIndex?: number, defaultTrack = 0) => {
      const hidden = project.hiddenTracks;
      if (!hidden || hidden.length === 0) return true;
      const idx = typeof trackIndex === "number" ? trackIndex : defaultTrack;
      return !hidden.includes(idx);
    },
    [project.hiddenTracks],
  );

  const activeCaptions = useMemo(() => {
    const list = project.tracks.captions;
    if (!list || list.length === 0) return EMPTY_ARRAY;
    const filtered = queryTimedIntervalIndex(captionIndex, currentTime, currentTime).filter(
      (c) =>
        isTrackVisible(c.trackIndex, 2) &&
        currentTime >= c.startTime &&
        currentTime <= c.startTime + c.duration,
    );
    const next = filtered.length > 0 ? filtered : EMPTY_ARRAY;
    const stable = stabilizeArrayRef(prevCaptionsRef.current, next);
    prevCaptionsRef.current = stable;
    return stable;
  }, [project.tracks.captions, captionIndex, currentTime, isTrackVisible]);

  const activeTexts = useMemo(() => {
    const list = project.tracks.text;
    if (!list || list.length === 0) return EMPTY_ARRAY;
    const filtered = queryTimedIntervalIndex(textIndex, currentTime, currentTime).filter(
      (t) =>
        isTrackVisible(t.trackIndex, 2) &&
        currentTime >= t.startTime &&
        currentTime <= t.startTime + t.duration,
    );
    const next = filtered.length > 0 ? filtered : EMPTY_ARRAY;
    const stable = stabilizeArrayRef(prevTextsRef.current, next);
    prevTextsRef.current = stable;
    return stable;
  }, [project.tracks.text, textIndex, currentTime, isTrackVisible]);

  const activeStickers = useMemo(() => {
    const list = project.tracks.stickers;
    if (!list || list.length === 0) return EMPTY_ARRAY;
    const filtered = queryTimedIntervalIndex(stickerIndex, currentTime, currentTime).filter(
      (s) =>
        isTrackVisible(s.trackIndex, 3) &&
        currentTime >= s.startTime &&
        currentTime <= s.startTime + s.duration,
    );
    const next = filtered.length > 0 ? filtered : EMPTY_ARRAY;
    const stable = stabilizeArrayRef(prevStickersRef.current, next);
    prevStickersRef.current = stable;
    return stable;
  }, [project.tracks.stickers, stickerIndex, currentTime, isTrackVisible]);

  // Precomputed set of video clip IDs that have adjacent next clips on the same track.
  // Calculated once per track topology change instead of running O(N^2) loops 60 times a second.
  const adjacentNextClipIds = useMemo(() => {
    const vids = project.tracks.video || [];
    const set = new Set<string>();
    if (vids.length <= 1) return set;
    const tracks = new Map<number, typeof vids>();
    for (const clip of vids) {
      const track = clip.trackIndex || 0;
      const row = tracks.get(track);
      if (row) row.push(clip);
      else tracks.set(track, [clip]);
    }

    for (const row of tracks.values()) {
      const sorted = [...row].sort((a, b) => a.startTime - b.startTime);
      for (const clip of row) {
        const end = clip.startTime + clip.duration;
        let low = 0;
        let high = sorted.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (sorted[mid].startTime < end - 0.035) low = mid + 1;
          else high = mid;
        }
        for (let i = low; i < sorted.length && sorted[i].startTime <= end + 0.035; i++) {
          if (
            sorted[i].id !== clip.id &&
            (sorted[i].trackIndex || 0) === (clip.trackIndex || 0) &&
            Math.abs(sorted[i].startTime - end) < 0.035
          ) {
            set.add(clip.id);
            break;
          }
        }
      }
    }
    return set;
  }, [project.tracks.video]);

  // Map contiguous split segments of the same source media to one continuity key so native
  // VideoView/AVPlayer stays mounted and keeps decoding smoothly across split cuts.
  const splitContinuityKeyById = useMemo(() => {
    const map = new Map<string, string>();
    const vids = project.tracks.video || [];
    if (vids.length <= 1) return map;
    const byTrack = new Map<number, typeof vids>();
    for (const clip of vids) {
      const trk = clip.trackIndex || 0;
      const arr = byTrack.get(trk);
      if (arr) arr.push(clip);
      else byTrack.set(trk, [clip]);
    }
    for (const arr of byTrack.values()) {
      const sorted = [...arr].sort((a, b) => a.startTime - b.startTime);
      let chainKey = sorted[0]?.id || "";
      if (chainKey) map.set(chainKey, chainKey);
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        const prevEnd = prev.startTime + prev.duration;
        const prevSpeed = Math.max(0.1, Math.min(16, prev.speed || 1));
        const curSpeed = Math.max(0.1, Math.min(16, cur.speed || 1));
        const expectedTrimIn = (prev.trimIn || 0) + prev.duration * prevSpeed;
        const transType = prev.transition?.type;
        const hasTransition = Boolean(transType && transType !== "none" && transType !== "cut");
        const isContinuous =
          !hasTransition &&
          prev.type === "video" &&
          cur.type === "video" &&
          Boolean(cur.url && cur.url === prev.url) &&
          Boolean(cur.reverse) === Boolean(prev.reverse) &&
          Math.abs(curSpeed - prevSpeed) < 0.01 &&
          Math.abs(cur.startTime - prevEnd) <= 0.04 &&
          Math.abs((cur.trimIn || 0) - expectedTrimIn) <= 0.08;
        if (!isContinuous) {
          chainKey = cur.id;
        }
        map.set(cur.id, chainKey);
      }
    }
    return map;
  }, [project.tracks.video]);

  // Visible active videos (strictly within active playback interval, used for transform & overlays)
  const activeVideos = useMemo(() => {
    const vids = project.tracks.video;
    if (!vids || vids.length === 0) return EMPTY_ARRAY;
    let filtered = queryTimedIntervalIndex(videoIndex, currentTime, currentTime).filter((v) => {
      if (!isTrackVisible(v.trackIndex, 0)) return false;
      const start = v.startTime;
      const end = v.startTime + v.duration;
      const hasAdjacentNext = adjacentNextClipIds.has(v.id);
      if (hasAdjacentNext) {
        return currentTime >= start && currentTime < end;
      }
      return currentTime >= start && currentTime <= end;
    });
    // Boundary recovery: if floating-point precision gap caused 0 clips to be returned at an exact cut boundary,
    // pick the closest adjacent clip within 0.04s so the player never drops a frame
    if (filtered.length === 0 && vids.length > 0) {
      const near = queryTimedIntervalIndex(videoIndex, currentTime - 0.04, currentTime + 0.04).filter(
        (v) => isTrackVisible(v.trackIndex, 0),
      );
      if (near.length > 0) {
        filtered = near.slice(0, 1);
      }
    }
    const next = filtered.length > 0 ? filtered : EMPTY_ARRAY;
    const stable = stabilizeArrayRef(prevVideosRef.current, next);
    prevVideosRef.current = stable;
    return stable;
  }, [project.tracks.video, videoIndex, currentTime, adjacentNextClipIds, isTrackVisible]);

  // Buffered native media: keep decoder memory bounded. 4K sources can consume
  // hundreds of MB across decoder surfaces, so only keep one 4K decoder alive.
  const bufferedNativeVideos = useMemo(() => {
    const list = project.tracks.video || [];
    if (list.length === 0) return EMPTY_ARRAY;
    let filtered = queryTimedIntervalIndex(videoIndex, currentTime - 0.4, currentTime + 1.2).filter((v) => {
      if (!isTrackVisible(v.trackIndex, 0)) return false;
      const start = v.startTime;
      const end = v.startTime + v.duration;
      const hasAdjacentNext = adjacentNextClipIds.has(v.id);
      // 1. Actively inside playback
      if (hasAdjacentNext ? (currentTime >= start && currentTime < end) : (currentTime >= start && currentTime <= end)) return true;
      // 2. Pre-warm upcoming clip within 1.2s before its cut
      if (currentTime < start && start - currentTime <= 1.2) return true;
      // 3. Tail-hold recently finished clip for seamless cut transition without unmount flicker
      if (currentTime >= end && currentTime - end <= 0.4) return true;
      return false;
    });

    if (filtered.length === 0) {
      const near = queryTimedIntervalIndex(videoIndex, currentTime - 0.05, currentTime + 0.05).filter(
        (v) => isTrackVisible(v.trackIndex, 0),
      );
      if (near.length > 0) {
        filtered = near.slice(0, 1);
      } else {
        prevBufferedVideosRef.current = EMPTY_ARRAY;
        return EMPTY_ARRAY;
      }
    }

    // Prioritize visible media first, then adjacent cut clips (outgoing tail-held clip + immediate next).
    filtered.sort((a, b) => {
      const aInside = adjacentNextClipIds.has(a.id)
        ? currentTime >= a.startTime && currentTime < a.startTime + a.duration
        : currentTime >= a.startTime && currentTime <= a.startTime + a.duration;
      const bInside = adjacentNextClipIds.has(b.id)
        ? currentTime >= b.startTime && currentTime < b.startTime + b.duration
        : currentTime >= b.startTime && currentTime <= b.startTime + b.duration;
      if (aInside && !bInside) return -1;
      if (!aInside && bInside) return 1;

      // Both active or neither active: prioritize clips closest to the playhead
      const aDist = Math.min(Math.abs(currentTime - a.startTime), Math.abs(currentTime - (a.startTime + a.duration)));
      const bDist = Math.min(Math.abs(currentTime - b.startTime), Math.abs(currentTime - (b.startTime + b.duration)));
      if (Math.abs(aDist - bDist) > 0.001) {
        return aDist - bDist;
      }
      return (a.trackIndex || 0) - (b.trackIndex || 0);
    });

    const activeHas4KSource = filtered.some((clip) => {
      const active = currentTime >= clip.startTime && currentTime <= clip.startTime + clip.duration;
      const pixels = (clip.width || clip.naturalWidth || 0) * (clip.height || clip.naturalHeight || 0);
      return active && clip.type !== "photo" && pixels >= 3840 * 2160;
    });
    const activeVideoCount = filtered.filter(
      (clip) =>
        clip.type !== "photo" &&
        currentTime >= clip.startTime &&
        currentTime <= clip.startTime + clip.duration,
    ).length;
    const decoderBudget = activeHas4KSource ? 2 : activeVideoCount >= 2 ? 3 : 2;
    const bufferedVideoDecodersRaw = filtered
      .filter((clip) => clip.type !== "photo");
    // Deduplicate contiguous split segments sharing the same continuity key (active wins over tail/upcoming)
    const seenContinuityKeys = new Set<string>();
    const bufferedVideoDecoders: typeof bufferedVideoDecodersRaw = [];
    for (const clip of bufferedVideoDecodersRaw) {
      const cKey = splitContinuityKeyById.get(clip.id) || clip.id;
      if (seenContinuityKeys.has(cKey)) continue;
      seenContinuityKeys.add(cKey);
      bufferedVideoDecoders.push(clip);
      if (bufferedVideoDecoders.length >= decoderBudget) break;
    }
    const activePhotos = filtered.filter((clip) =>
      clip.type === "photo" && currentTime >= clip.startTime && currentTime <= clip.startTime + clip.duration,
    );
    const upcomingPhotosByTrack = new Map<number, (typeof filtered)[number]>();
    for (const clip of filtered) {
      if (clip.type !== "photo" || clip.startTime <= currentTime) continue;
      const trackIndex = clip.trackIndex || 0;
      const existing = upcomingPhotosByTrack.get(trackIndex);
      if (!existing || clip.startTime < existing.startTime) upcomingPhotosByTrack.set(trackIndex, clip);
    }
    const bufferedPhotos = [...activePhotos, ...upcomingPhotosByTrack.values()];
    const next = [...bufferedPhotos, ...bufferedVideoDecoders];
    const stable = stabilizeArrayRef(prevBufferedVideosRef.current, next);
    prevBufferedVideosRef.current = stable;
    return stable;
  }, [project.tracks.video, videoIndex, currentTime, adjacentNextClipIds, splitContinuityKeyById]);

  const activeEffects = useMemo(() => {
    const trackEffs = queryTimedIntervalIndex(effectIndex, currentTime - 0.005, currentTime + 0.005).filter(
      (e) =>
        currentTime >= (e.startTime - 0.005) &&
        currentTime <= (e.startTime + e.duration + 0.005),
    );
    const clipEffs = activeVideos
      .filter((v) => v.effect && v.effect !== "none")
      .map((v) => ({
        id: "clip-eff-" + v.id,
        type: v.effect!,
        startTime: v.startTime,
        duration: v.duration,
        intensity: v.effectIntensity !== undefined ? v.effectIntensity : 0.8,
      }));
    const combined = [...trackEffs, ...clipEffs];
    const next = combined.length > 0 ? combined : EMPTY_ARRAY;
    const stable = stabilizeArrayRef(prevEffectsRef.current, next);
    prevEffectsRef.current = stable;
    return stable;
  }, [project.tracks.effects, effectIndex, activeVideos, currentTime]);

  const activeAudios = useMemo(() => {
    const list = project.tracks.audio;
    if (!list || list.length === 0) return EMPTY_ARRAY;
    const filtered = queryTimedIntervalIndex(audioIndex, currentTime, currentTime).filter(
      (a) =>
        isTrackVisible(a.trackIndex, 1) &&
        currentTime >= a.startTime &&
        currentTime <= a.startTime + a.duration,
    );
    const next = filtered.length > 0 ? filtered : EMPTY_ARRAY;
    const stable = stabilizeArrayRef(prevAudiosRef.current, next);
    prevAudiosRef.current = stable;
    return stable;
  }, [project.tracks.audio, audioIndex, currentTime, isTrackVisible]);

  // Buffered native audio tracks: includes 1.5s lookahead pre-warming
  const bufferedNativeAudios = useMemo(() => {
    const list = project.tracks.audio;
    if (!list || list.length === 0) return EMPTY_ARRAY;
    const filtered = queryTimedIntervalIndex(audioIndex, currentTime, currentTime + 1.5).filter((a) => {
      if (!isTrackVisible(a.trackIndex, 1)) return false;
      const start = a.startTime;
      const end = a.startTime + a.duration;
      if (currentTime >= start && currentTime <= end) return true;
      if (currentTime < start && start - currentTime <= 1.5) return true;
      return false;
    });
    if (filtered.length === 0) {
      prevBufferedAudiosRef.current = EMPTY_ARRAY;
      return EMPTY_ARRAY;
    }
    const active = filtered.filter((audio) =>
      currentTime >= audio.startTime && currentTime <= audio.startTime + audio.duration,
    );
    const upcomingByTrack = new Map<number, (typeof filtered)[number][]>();
    for (const audio of filtered) {
      if (audio.startTime <= currentTime) continue;
      const trackIndex = audio.trackIndex || 0;
      const upcoming = upcomingByTrack.get(trackIndex) || [];
      upcoming.push(audio);
      upcoming.sort((a, b) => a.startTime - b.startTime);
      if (upcoming.length > 2) upcoming.pop();
      upcomingByTrack.set(trackIndex, upcoming);
    }
    const next = [...active, ...Array.from(upcomingByTrack.values()).flat()];
    const stable = stabilizeArrayRef(prevBufferedAudiosRef.current, next);
    prevBufferedAudiosRef.current = stable;
    return stable;
  }, [project.tracks.audio, audioIndex, currentTime, isTrackVisible]);

  // Crop Gestures Hook
  const {
    isCroppingMode,
    cropBox,
    cropPreset,
    targetCropClip,
    cropPixelX,
    cropPixelY,
    cropPixelW,
    cropPixelH,
    mw,
    mh,
    handleEnterCropMode,
    handleCropDragStart,
    handleApplyPresetCrop,
    handleResetCrop,
    handleCancelCrop,
    handleConfirmCrop,
    cropResponders,
  } = usePlayerCropGestures({
    project,
    currentTime,
    isPlaying,
    boxWidth,
    canvasHeight,
    selectedClipId,
    selectedClipType,
    isCroppingPreviewProp,
    onToggleCropPreview,
    onUpdateClipCrop,
    rendererRef,
    canvasRef,
  });

  const targetMaskClip = useMemo(() => {
    if (selectedClipId) {
      const match = (project.tracks.video || []).find((v) => v.id === selectedClipId);
      if (match) return match;
    }
    return activeVideos[0] || (project.tracks.video || [])[0] || null;
  }, [selectedClipId, project.tracks.video, activeVideos]);

  // Clear transient mask whenever clip's mask configuration changes in project (e.g. from MaskModal)
  useEffect(() => {
    setActiveTransient(null);
  }, [
    targetMaskClip?.mask?.shape,
    targetMaskClip?.mask?.feather,
    targetMaskClip?.mask?.inverted,
    targetMaskClip?.mask?.roundness,
  ]);

  const targetTrackingClip = useMemo(() => {
    if (selectedClipId) {
      const match =
        (project.tracks.video || []).find((v) => v.id === selectedClipId) ||
        (project.tracks.text || []).find((t) => t.id === selectedClipId) ||
        (project.tracks.stickers || []).find((s) => s.id === selectedClipId) ||
        (project.tracks.captions || []).find((c) => c.id === selectedClipId);
      if (match) return match as any;
    }
    return activeVideos[0] || (project.tracks.video || [])[0] || null;
  }, [selectedClipId, project.tracks, activeVideos]);

  const isTrackingScanning = activeModal === "tracking" && targetTrackingClip?.motionTrack?.trackingStatus === "tracking";

  // Resolved Active Selected Transform Item
  const activeTransformItem = useActiveTransformItem({
    isCroppingMode,
    isPlaying,
    selectedClipId,
    selectedClipType,
    activeCaptions,
    activeTexts,
    activeStickers,
    activeVideos,
    activeTransient,
    boxWidth,
    canvasHeight,
    currentTime,
    project,
    getInterpolatedTransform,
  });

  // Transform Gestures Hook
  const {
    canvasMultiTouchPanResponder,
    nativeBoxPanResponder,
    nativeRotPanResponder,
    scaleTLResponder,
    scaleTRResponder,
    scaleBLResponder,
    scaleBRResponder,
    handleStartDrag,
  } = usePlayerTransformGestures({
    activeTransformItem,
    boxWidth,
    canvasHeight,
    canvasRef,
    canvasBoxRef,
    rendererRef,
    project,
    currentTime,
    isPlaying,
    onUpdateClipTransform,
    onOpenEditModal,
    setActiveTransient,
  });

  // Keyframe Pressed HUD Toast
  const [kfToast, setKfToast] = useState<{
    text: string;
    isAdd: boolean;
  } | null>(null);
  const kfToastTimer = useRef<any>(null);

  const handleKeyframePress = useCallback(() => {
    const res = (onAddKeyframe as any)?.();
    if (res && res.action) {
      const timeSec = res.time ?? getPlaybackTime();
      const min = Math.floor(timeSec / 60);
      const sec = timeSec % 60;
      const timeStr = `${min < 10 ? "0" : ""}${min}:${sec < 10 ? "0" : ""}${sec.toFixed(1)}`;
      setKfToast({
        text:
          res.action === "added"
            ? `◆ Keyframe Stamped at ${timeStr}`
            : `◇ Keyframe Removed`,
        isAdd: res.action === "added",
      });
      if (kfToastTimer.current) clearTimeout(kfToastTimer.current);
      kfToastTimer.current = setTimeout(() => {
        setKfToast(null);
      }, 1800);
    }
  }, [onAddKeyframe]);

  // Active clip for keyframe navigation
  const activeClip = useMemo(() => {
    if (selectedClipId && selectedClipType) {
      const trackKey = (
        selectedClipType === "sticker" || selectedClipType === "stickers"
          ? "stickers"
          : selectedClipType === "text" || selectedClipType === "texts"
            ? "text"
            : selectedClipType === "caption" || selectedClipType === "captions"
              ? "captions"
              : "video"
      ) as keyof typeof project.tracks;
      const list = project.tracks[trackKey] || [];
      const found = list.find((c: any) => c.id === selectedClipId);
      if (found) return found;
    }
    return (project.tracks.video || []).find(
      (c: any) => currentTime >= c.startTime && currentTime <= c.startTime + c.duration
    );
  }, [project.tracks, selectedClipId, selectedClipType, currentTime]);

  const clipKeyframes = useMemo(() => {
    if (isMaskingMode) {
      return cleanAndSortMaskKeyframes(
        activeClip?.maskKeyframes || activeClip?.mask?.keyframes || [],
      );
    }
    return cleanAndSortKeyframes(activeClip?.keyframes || []);
  }, [activeClip?.keyframes, activeClip?.maskKeyframes, activeClip?.mask?.keyframes, isMaskingMode]);

  const hasKeyframesOnClip = clipKeyframes.length > 0;
  const localClipTime = Math.max(0, currentTime - (activeClip?.startTime || 0));

  const prevKeyframe = useMemo(() => {
    return [...clipKeyframes].reverse().find((k: any) => k.time < localClipTime - 0.05);
  }, [clipKeyframes, localClipTime]);

  const nextKeyframe = useMemo(() => {
    return clipKeyframes.find((k: any) => k.time > localClipTime + 0.05);
  }, [clipKeyframes, localClipTime]);

  const hasPrevKeyframe = !!prevKeyframe;
  const hasNextKeyframe = !!nextKeyframe;
  const hasKeyframeAtLivePlayhead = clipKeyframes.some(
    (keyframe: any) => Math.abs(keyframe.time - localClipTime) <= 0.12,
  );

  const handleJumpPrevKeyframe = useCallback(() => {
    if (!prevKeyframe || !activeClip) return;
    onSeek(Math.max(0, (activeClip.startTime || 0) + prevKeyframe.time));
  }, [prevKeyframe, activeClip, onSeek]);

  const handleJumpNextKeyframe = useCallback(() => {
    if (!nextKeyframe || !activeClip) return;
    onSeek(Math.max(0, (activeClip.startTime || 0) + nextKeyframe.time));
  }, [nextKeyframe, activeClip, onSeek]);

  const stepFrame = (frames: number) => {
    if (totalDuration <= 0) {
      onSeek(0);
      return;
    }
    const fps = 30;
    const baseTime = getPlaybackTime();
    const nextTime = Math.max(
      0,
      Math.min(totalDuration, baseTime + frames / fps),
    );
    onSeek(nextTime);
  };

  const getItemDimsHelper = useCallback(
    (type: "text" | "sticker" | "video", clip: any) =>
      getItemBaseDimensions(type, clip, boxWidth, canvasHeight),
    [boxWidth, canvasHeight],
  );

  return (
    <View
      style={[
        styles.container,
        fullscreen && styles.containerFullscreen,
        Platform.OS === "web"
          ? ({
              touchAction: "none",
              userSelect: "none",
              WebkitUserSelect: "none",
            } as any)
          : undefined,
      ]}
    >
      <PlayerAudioSyncBridge
        project={project}
        isPlaying={isPlaying}
        fallbackTime={currentTime}
      />
      {/* Floating Exit Fullscreen Button */}
      {fullscreen && (
        <TouchableOpacity
          style={[
            styles.floatingExitBtn,
            isMobile && { paddingHorizontal: 9, paddingVertical: 9, borderRadius: 18 },
          ]}
          onPress={toggleFullscreen}
          activeOpacity={0.8}
          accessibilityLabel="Exit Fullscreen"
        >
          <Ionicons name="contract" size={15} color="#000000" />
          {!isMobile && <Text style={styles.floatingExitBtnText}>Exit Fullscreen</Text>}
        </TouchableOpacity>
      )}

      {/* CapCut Desktop Player Header Bar */}
      {!fullscreen && !isMobile && (
        <View style={styles.playerHeaderBar}>
          <View style={styles.playerHeaderTitleRow}>
            <Ionicons name="tv-outline" size={13} color={THEME_COLORS.textSecondary} />
            <Text style={styles.playerHeaderTitle}>Player</Text>
          </View>
          <Text style={styles.playerHeaderResolution}>
            {(() => {
              const [resW, resH] = getExportResolutionDimensions("1080p", project.aspectRatio);
              return `${resW} × ${resH} · ${project.fps || 30} fps`;
            })()}
          </Text>
        </View>
      )}

      {/* Canvas Viewport Area */}
      <View
        ref={viewportWrapperRef}
        style={styles.viewportWrapper}
        onLayout={handleViewportLayout}
      >
        <View
          ref={canvasBoxRef}
          style={[
            styles.canvasBox,
            {
              width: boxWidth,
              height: canvasHeight,
              maxWidth: "100%",
              maxHeight: "100%",
              backgroundColor: effectiveCanvasBg,
            },
          ]}
        >
          {Platform.OS === "web" ? (
            <canvas
              ref={canvasRef as any}
              width={activeCanvasBufferWidth}
              height={activeCanvasBufferHeight}
              style={{
                width: "100%",
                height: "100%",
                display: "block",
                borderRadius: 8,
                backgroundColor: effectiveCanvasBg,
              }}
            />
          ) : (
            <>
              <PlayerNativeCompositor
                activeVideos={activeModal === "export" ? EMPTY_ARRAY : bufferedNativeVideos}
                activeAudios={activeModal === "export" ? EMPTY_ARRAY : bufferedNativeAudios}
                activeCaptions={activeCaptions}
                activeTexts={activeTexts}
                activeStickers={activeStickers}
                activeEffects={activeEffects}
                activeTransient={activeTransient}
                currentTime={currentTime}
                isPlaying={isTrackingScanning ? false : isPlaying}
                boxWidth={boxWidth}
                canvasHeight={canvasHeight}
                canvasBackground={project.canvasBackground}
                audioDucking={project.audioDucking}
                audioDuckingLevel={project.audioDuckingLevel}
                onSelectClip={onSelectClip}
                getItemBaseDimensions={getItemDimsHelper}
                getInterpolatedTransform={getInterpolatedTransform}
                adjacentNextClipIds={adjacentNextClipIds}
                splitContinuityKeyById={splitContinuityKeyById}
              />
            </>
          )}

          {/* Interactive On-Canvas Layer */}
          <View style={styles.interactiveCanvasLayer} pointerEvents="box-none">
            {isCroppingMode && targetCropClip ? (
              <PlayerCropOverlay
                cropPixelX={cropPixelX}
                cropPixelY={cropPixelY}
                cropPixelW={cropPixelW}
                cropPixelH={cropPixelH}
                cropBox={cropBox}
                cropPreset={cropPreset}
                mw={mw}
                mh={mh}
                handleCropDragStart={handleCropDragStart}
                cropResponders={cropResponders}
              />
            ) : isMaskingMode && targetMaskClip ? (
              <PlayerMaskOverlay
                targetClip={targetMaskClip}
                boxWidth={boxWidth}
                canvasHeight={canvasHeight}
                currentTime={currentTime}
                project={project}
                onUpdateClipMask={onUpdateClipMask}
                onTransientMaskUpdate={handleTransientMaskUpdate}
                onCloseMaskPreview={() => {
                  if (onToggleMaskPreview) onToggleMaskPreview(false);
                  setInternalMaskingMode(false);
                  setActiveTransient(null);
                }}
                getInterpolatedTransform={getInterpolatedTransform}
                rendererRef={rendererRef}
                canvasBoxRef={canvasBoxRef}
              />
            ) : activeModal === "tracking" && targetTrackingClip ? (
              <PlayerTrackingReticle
                targetClip={targetTrackingClip}
                targetRect={
                  targetTrackingClip.motionTrack?.targetRect || {
                    x: 35,
                    y: 30,
                    width: 30,
                    height: 30,
                  }
                }
                onChangeTargetRect={(rect) => {
                  if (onUpdateClipMotionTrack) {
                    onUpdateClipMotionTrack({
                      enabled: targetTrackingClip.motionTrack?.enabled || false,
                      mode: "object_track",
                      ...(targetTrackingClip.motionTrack || {}),
                      targetRect: rect,
                    });
                  }
                }}
                boxWidth={boxWidth}
                canvasHeight={canvasHeight}
                isScanning={targetTrackingClip.motionTrack?.trackingStatus === "tracking"}
                isCompleted={
                  !!targetTrackingClip.motionTrack?.trajectory &&
                  targetTrackingClip.motionTrack.trajectory.length > 0
                }
                trajectory={targetTrackingClip.motionTrack?.trajectory}
                currentTime={currentTime}
              />
            ) : !isPlaying ? (
              <PlayerTransformOverlay
                selectedClipId={selectedClipId}
                activeVideos={activeVideos}
                activeCaptions={activeCaptions}
                activeTexts={activeTexts}
                activeStickers={activeStickers}
                activeTransformItem={activeTransformItem}
                boxWidth={boxWidth}
                canvasHeight={canvasHeight}
                currentTime={currentTime}
                isPlaying={isPlaying}
                onSelectClip={onSelectClip}
                onOpenEditModal={onOpenEditModal}
                onOpenMaskModal={onOpenMaskModal}
                onOpenAnimationModal={onOpenAnimationModal}
                onDuplicateClip={onDuplicateClip}
                onDeleteClip={onDeleteClip}
                handleEnterCropMode={handleEnterCropMode}
                handleStartDrag={handleStartDrag}
                canvasMultiTouchPanResponder={canvasMultiTouchPanResponder}
                nativeBoxPanResponder={nativeBoxPanResponder}
                nativeRotPanResponder={nativeRotPanResponder}
                scaleTLResponder={scaleTLResponder}
                scaleTRResponder={scaleTRResponder}
                scaleBLResponder={scaleBLResponder}
                scaleBRResponder={scaleBRResponder}
                getItemBaseDimensions={getItemDimsHelper}
                getInterpolatedTransform={getInterpolatedTransform}
              />
            ) : null}
          </View>

          {/* Processing / Status HUD Overlay */}
          {isProcessing && (
            <View style={styles.processingHUD} pointerEvents="none">
              <View
                style={[
                  styles.processingPill,
                  processingMessage?.includes("Noise Reduction On") &&
                    styles.processingPillDenoiseOn,
                ]}
              >
                {processingMessage?.includes("Noise Reduction On") ? (
                  <Ionicons name="shield-checkmark" size={13} color="#10B981" />
                ) : processingMessage?.includes("Noise Reduction Off") ? (
                  <Ionicons name="volume-medium" size={13} color="#94A3B8" />
                ) : (
                  <ActivityIndicator size="small" color={THEME_COLORS.accent} />
                )}
                <Text
                  style={[
                    styles.processingText,
                    processingMessage?.includes("Noise Reduction On") && {
                      color: "#10B981",
                    },
                  ]}
                >
                  {processingMessage || "Processing..."}
                </Text>
              </View>
            </View>
          )}

          {/* Safe Zone Grid & Social UI Overlay */}
          {showSafeZone && (
            <View style={styles.safeZoneBox} pointerEvents="none">
              {/* Badge indicator */}
              <View
                style={{
                  position: "absolute",
                  top: 6,
                  right: 6,
                  backgroundColor: "rgba(0, 0, 0, 0.75)",
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: "rgba(255, 255, 255, 0.4)",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  zIndex: 10,
                }}
              >
                <Ionicons name="shield-checkmark-outline" size={10} color="#00F2FE" />
                <Text style={{ color: "#00F2FE", fontSize: 8.5, fontWeight: "700" }}>
                  SAFE ZONE ACTIVE
                </Text>
              </View>

              {/* 3x3 Rule of Thirds Grid */}
              <View style={styles.safeZoneLineHoriz} />
              <View style={styles.safeZoneLineVert} />

              {/* Center Magnetic Crosshairs */}
              <View
                style={{
                  position: "absolute",
                  top: "50%",
                  left: 0,
                  right: 0,
                  height: 1,
                  backgroundColor: "rgba(255, 255, 255, 0.5)",
                }}
              />
              <View
                style={{
                  position: "absolute",
                  left: "50%",
                  top: 0,
                  bottom: 0,
                  width: 1,
                  backgroundColor: "rgba(255, 255, 255, 0.5)",
                }}
              />
              <View
                style={{
                  position: "absolute",
                  top: "50%",
                  left: "50%",
                  width: 8,
                  height: 8,
                  marginLeft: -4,
                  marginTop: -4,
                  borderRadius: 4,
                  backgroundColor: "#00F2FE",
                }}
              />

              {/* Social Safe Zones: Header, Actions, Captions */}
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  height: "12%",
                  borderBottomWidth: 1,
                  borderBottomColor: "rgba(239, 68, 68, 0.4)",
                  backgroundColor: "rgba(239, 68, 68, 0.05)",
                  padding: 4,
                }}
              >
                <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 8, fontWeight: "700" }}>
                  TOP HEADER DANGER
                </Text>
              </View>

              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  left: 0,
                  right: 0,
                  height: "20%",
                  borderTopWidth: 1,
                  borderTopColor: "rgba(239, 68, 68, 0.4)",
                  backgroundColor: "rgba(239, 68, 68, 0.05)",
                  padding: 4,
                }}
              >
                <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 8, fontWeight: "700" }}>
                  REELS / TIKTOK CAPTIONS DANGER
                </Text>
              </View>

              <View
                style={{
                  position: "absolute",
                  bottom: "20%",
                  right: 0,
                  width: "16%",
                  height: "45%",
                  borderLeftWidth: 1,
                  borderLeftColor: "rgba(239, 68, 68, 0.4)",
                  backgroundColor: "rgba(239, 68, 68, 0.04)",
                  padding: 4,
                }}
              >
                <Text style={{ color: "rgba(255,255,255,0.5)", fontSize: 7, fontWeight: "700" }}>
                  LIKE / SHARE
                </Text>
              </View>

              {/* HUD Badge */}
              <View
                style={{
                  position: "absolute",
                  top: 6,
                  right: 6,
                  backgroundColor: "rgba(13, 14, 21, 0.9)",
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: "rgba(255, 255, 255, 0.4)",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Ionicons name="shield-checkmark" size={10} color="#00F2FE" />
                <Text style={{ color: "#00F2FE", fontSize: 8, fontWeight: "800" }}>
                  SAFE ZONE HUD
                </Text>
              </View>
            </View>
          )}

          {/* Whole Player Reconnect & Relink Overlay */}
          {!isProjectEmpty && currentActiveClip && ((currentActiveClip as any).needsPermission || (currentActiveClip as any).isMissing) && (() => {
            const isMissing = Boolean((currentActiveClip as any).isMissing);
            const isUltraCompact = boxWidth < 220 || canvasHeight < 190;
            const isCompact = !isUltraCompact && (boxWidth < 300 || canvasHeight < 250);
            const isNarrowCard = boxWidth < 240;

            const iconCircleSize = isUltraCompact ? 28 : isCompact ? 36 : 46;
            const iconSize = isUltraCompact ? 14 : isCompact ? 18 : 22;
            const cardPadH = isUltraCompact ? 8 : isCompact ? 12 : 16;
            const cardPadV = isUltraCompact ? 8 : isCompact ? 10 : 14;

            const titleFontSize = isUltraCompact ? 11 : isCompact ? 12.5 : 14;
            const subTitleFontSize = isUltraCompact ? 9.5 : isCompact ? 10.5 : 11.5;
            const subTitleLines = isUltraCompact ? 1 : 2;

            const clipTitle = currentActiveClip.title || "Source file";
            const subTitleText = isUltraCompact
              ? (isMissing ? `"${clipTitle}" missing` : `"${clipTitle}" needs link`)
              : isCompact
                ? (isMissing ? `"${clipTitle}" was moved or removed.` : `"${clipTitle}" linked. Click to reconnect.`)
                : (isMissing
                    ? `"${clipTitle}" was moved or removed from its disk location.`
                    : `"${clipTitle}" is linked on your device. Click below to reconnect.`);

            return (
              <View style={styles.offlineMediaOverlay}>
                <View
                  style={[
                    styles.offlineMediaCard,
                    {
                      paddingHorizontal: cardPadH,
                      paddingVertical: cardPadV,
                      borderColor: isMissing ? "rgba(239, 68, 68, 0.35)" : "rgba(255, 255, 255, 0.28)",
                    },
                  ]}
                >
                  <View
                    style={{
                      width: iconCircleSize,
                      height: iconCircleSize,
                      borderRadius: iconCircleSize / 2,
                      backgroundColor: isMissing
                        ? "rgba(239, 68, 68, 0.15)"
                        : "rgba(255, 255, 255, 0.12)",
                      borderWidth: 1.5,
                      borderColor: isMissing
                        ? "rgba(239, 68, 68, 0.45)"
                        : "rgba(255, 255, 255, 0.4)",
                      justifyContent: "center",
                      alignItems: "center",
                      marginBottom: isUltraCompact ? 4 : isCompact ? 6 : 8,
                    }}
                  >
                    <Ionicons
                      name={isMissing ? "alert-circle" : "link-outline"}
                      size={iconSize}
                      color={isMissing ? "#EF4444" : "#00F2FE"}
                    />
                  </View>

                  <Text
                    style={[
                      styles.offlineMediaTitle,
                      { fontSize: titleFontSize },
                      !isMissing && { color: "#FFFFFF" },
                    ]}
                    numberOfLines={1}
                  >
                    {isMissing ? "Media Offline" : "Linked Media"}
                  </Text>

                  <Text
                    style={[
                      styles.offlineMediaSubtitle,
                      {
                        fontSize: subTitleFontSize,
                        marginTop: isUltraCompact ? 2 : 4,
                        lineHeight: subTitleFontSize * 1.35,
                      },
                    ]}
                    numberOfLines={subTitleLines}
                  >
                    {subTitleText}
                  </Text>

                  <View
                    style={{
                      flexDirection: isNarrowCard ? "column" : "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: isUltraCompact ? 5 : 6,
                      marginTop: isUltraCompact ? 6 : isCompact ? 8 : 12,
                      width: isNarrowCard ? "100%" : "auto",
                    }}
                  >
                    <TouchableOpacity
                      style={[
                        styles.relinkBtn,
                        isMissing && { backgroundColor: "#EF4444" },
                        isUltraCompact && { paddingHorizontal: 8, paddingVertical: 5 },
                        isNarrowCard && { width: "100%" },
                      ]}
                      activeOpacity={0.85}
                      onPress={handleRelinkActiveClip}
                    >
                      <Ionicons
                        name={isMissing ? "folder-open-outline" : "flash"}
                        size={isUltraCompact ? 11 : isCompact ? 12 : 14}
                        color={isMissing ? "#FFFFFF" : "#000000"}
                      />
                      <Text
                        style={[
                          styles.relinkBtnText,
                          isMissing && { color: "#FFFFFF" },
                          isUltraCompact && { fontSize: 10.5 },
                        ]}
                        numberOfLines={1}
                      >
                        {isMissing
                          ? (isUltraCompact ? "Relink" : "Relink File")
                          : (isUltraCompact ? "Reconnect" : "Reconnect Media")}
                      </Text>
                    </TouchableOpacity>

                    {!isMissing && (
                      <TouchableOpacity
                        style={[
                          styles.relinkSecondaryBtn,
                          isUltraCompact && { paddingHorizontal: 8, paddingVertical: 4.5 },
                          isNarrowCard && { width: "100%" },
                        ]}
                        activeOpacity={0.85}
                        onPress={handleChooseReplacementFile}
                      >
                        <Ionicons
                          name="folder-open-outline"
                          size={isUltraCompact ? 11 : isCompact ? 12 : 13}
                          color="#94A3B8"
                        />
                        <Text
                          style={[
                            styles.relinkSecondaryBtnText,
                            isUltraCompact && { fontSize: 10 },
                          ]}
                          numberOfLines={1}
                        >
                          {isUltraCompact ? "Browse" : "Choose File"}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>
            );
          })()}

          {/* Empty State Overlay */}
          {isProjectEmpty && (
            <TouchableOpacity
              style={[
                styles.emptyCanvasOverlay,
                { backgroundColor: "transparent" },
              ]}
              activeOpacity={0.85}
              onPress={onOpenMediaPicker}
            >
              <View
                style={[
                  styles.emptyUploadCircle,
                  isLightBg && { backgroundColor: "rgba(0, 0, 0, 0.08)" },
                ]}
              >
                <Ionicons
                  name="film-outline"
                  size={32}
                  color={isLightBg ? THEME_COLORS.primaryDark : THEME_COLORS.accent}
                />
              </View>
              <Text
                style={[
                  styles.emptyCanvasTitle,
                  isLightBg && { color: "#0F172A" },
                ]}
              >
                No Media Added
              </Text>
              <Text
                style={[
                  styles.emptyCanvasSubtitle,
                  isLightBg && { color: "#64748B" },
                ]}
              >
                Import photos, videos, or pick from verified library
              </Text>
            </TouchableOpacity>
          )}

          {/* Floating Keyframe Action HUD Toast */}
          {kfToast && (
            <View style={styles.floatingKfToast} pointerEvents="none">
              <Ionicons
                name={kfToast.isAdd ? "diamond" : "diamond-outline"}
                size={14}
                color={kfToast.isAdd ? "#FFE600" : "#C2C9D6"}
              />
              <Text style={styles.floatingKfToastText}>{kfToast.text}</Text>
            </View>
          )}
        </View>
      </View>

      {/* Control Bar beneath player OR on-preview crop bar card */}
      {isCroppingMode && activeModal !== "transform" ? (
        <PlayerCropBar
          cropPreset={cropPreset}
          isMobile={isMobile}
          onApplyPreset={handleApplyPresetCrop}
          onReset={handleResetCrop}
          onCancel={handleCancelCrop}
          onConfirm={handleConfirmCrop}
        />
      ) : (
        <PlayerControlsBar
          currentTime={currentTime}
          totalDuration={totalDuration}
          isPlaying={isPlaying}
          onTogglePlay={onTogglePlay}
          onSeek={onSeek}
          stepFrame={stepFrame}
          showSafeZone={showSafeZone}
          setShowSafeZone={setShowSafeZone}
          hasKeyframeAtCurrentTime={hasKeyframeAtLivePlayhead}
          handleKeyframePress={handleKeyframePress}
          onOpenKeyframeModal={onOpenKeyframeModal}
          hasPrevKeyframe={hasPrevKeyframe}
          hasNextKeyframe={hasNextKeyframe}
          onJumpPrevKeyframe={handleJumpPrevKeyframe}
          onJumpNextKeyframe={handleJumpNextKeyframe}
          hasKeyframesOnClip={hasKeyframesOnClip}
          fullscreen={fullscreen}
          toggleFullscreen={toggleFullscreen}
          isMobile={isMobile}
          isTimelineHidden={isTimelineHidden}
          onToggleHideTimeline={onToggleHideTimeline}
        />
      )}
    </View>
  );
}

export default React.memo(Player);
