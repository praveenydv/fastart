import React, {
  useRef,
  useState,
  useMemo,
  useEffect,
  useCallback,
} from "react";
import {
  View,
  Text,
  ScrollView,
  useWindowDimensions,
  Platform,
} from "react-native";
import { TactileTouchable as TouchableOpacity } from "./Common/TactileTouchable";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  TimelineProps,
  MAX_TRACKS,
  TRACK_ROW_HEIGHT,
  TRACK_ROW_HEIGHT_MOBILE,
  MIN_CLIP_DURATION,
  UnifiedClipItem,
} from "./Timeline/timelineTypes";
import { formatPlayheadTime, getPointerCoords } from "./Timeline/timelineUtils";
import { styles } from "./Timeline/TimelineStyles";
import { useTimelineClips } from "./Timeline/useTimelineClips";
import { useTimelineResize } from "./Timeline/useTimelineResize";
import { useTimelineScrubbing } from "./Timeline/useTimelineScrubbing";
import { useTimelineDragTrim } from "./Timeline/useTimelineDragTrim";
import { TimelineHeaderBar } from "./Timeline/TimelineHeaderBar";
import { TimelineTracksView } from "./Timeline/TimelineTracksView";
import { TimelineRuler } from "./Timeline/TimelineRuler";
import TimelinePlayhead, {
  TimelinePlayheadHead,
  TimelinePlayheadNeedle,
} from "./Timeline/TimelinePlayhead";
import { THEME_COLORS } from "../constants/designConstants";
import { getPlaybackTime } from "../utils/playbackTimeStore";
import { playheadCoordinator } from "../utils/playheadCoordinator";

// Re-export constants and helpers for backwards-compatibility
export {
  MAX_TRACKS,
  TRACK_ROW_HEIGHT,
  MIN_CLIP_DURATION,
  formatPlayheadTime,
  getPointerCoords,
};

const EMPTY_TRACK_ROWS: UnifiedClipItem[][] = [];

const TimelineComponent: React.FC<TimelineProps> = ({
  project,
  suspendHeavyContent = false,
  totalDuration,
  isPlaying,
  onSeek,
  selectedClipId,
  onSelectClip,
  onTrimClip,
  onMoveClip,
  onOpenTransitions,
  zoom,
  onZoomChange,
  selectedClipType,
  onSplitClip,
  onDuplicateClip,
  onDeleteClip,
  onFreezeFrame,
  onToggleReverse,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  timelineHeight: externalTimelineHeight,
  isResizingHeight: externalIsResizingHeight,
  resizeHandleProps: externalResizeHandleProps,
  handleResetResizeHeight: externalResetResizeHeight,
  onTimelineHeightChange,
  onOpenEditModal,
  onUpdateProject,
  isMagnetic = true,
  onToggleMagnetic,
  onAddMedia,
  onAddAudio,
  isTimelineHidden = false,
  onToggleHideTimeline,
}) => {
  const { width: screenWidth } = useWindowDimensions();
  const isMobile = screenWidth < 768;
  const trackRowHeight = isMobile ? TRACK_ROW_HEIGHT_MOBILE : TRACK_ROW_HEIGHT;
  const pxPerSec = Math.max(1, Math.min(1000, zoom));

  const scrollRef = useRef<any>(null);
  const containerRef = useRef<any>(null);
  const rulerRef = useRef<any>(null);

  // Clips and Tracks aggregation (first pass with empty drag state)
  const {
    allClipsWithTracks,
    trackRows,
    activeTrackCount,
    handleAddTrack,
    handleRemoveTrack,
  } = useTimelineClips({
    project,
    dragState: null,
    selectedClipId,
    onUpdateProject,
  });

  // User timeline height & resize logic
  const internalResize = useTimelineResize({
    activeTrackCount,
    isMobile,
  });

  const timelineHeight =
    externalTimelineHeight !== undefined
      ? externalTimelineHeight
      : internalResize.timelineHeight;

  const isResizingHeight =
    externalIsResizingHeight !== undefined
      ? externalIsResizingHeight
      : internalResize.isResizingHeight;

  const resizeHandleProps =
    externalResizeHandleProps !== undefined
      ? externalResizeHandleProps
      : internalResize.resizeHandleProps;

  const handleResetResizeHeight =
    externalResetResizeHeight !== undefined
      ? externalResetResizeHeight
      : internalResize.handleResetResizeHeight;

  const lastReportedHeightRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      externalTimelineHeight === undefined &&
      onTimelineHeightChange &&
      lastReportedHeightRef.current !== timelineHeight
    ) {
      lastReportedHeightRef.current = timelineHeight;
      onTimelineHeightChange(timelineHeight);
    }
  }, [externalTimelineHeight, timelineHeight, onTimelineHeightChange]);

  // Settings
  const isSnappingEnabled = (project as any)?.settings?.snapping !== false;
  const isHapticEnabled = (project as any)?.settings?.haptics !== false;

  // Scrubbing & seeking handlers
  const {
    isScrubbingRuler,
    playheadPanResponder,
    rulerPanResponder,
    handlePlayheadPointerDown,
    handleRulerPointerDown,
  } = useTimelineScrubbing({
    totalDuration,
    pxPerSec,
    allClips: allClipsWithTracks,
    isSnappingEnabled,
    isHapticEnabled,
    onSeek,
    rulerRef,
    beatMarkers: project?.beatMarkers,
  });

  // Dragging and trimming handlers
  const {
    activeTrimming,
    activeTrimDelta,
    dragState,
    isDraggingClip,
    clipMovePanResponder,
    leftTrimPanResponder,
    rightTrimPanResponder,
    handleClipPress,
    handleClipLongPress,
    handleClipMouseDown,
    handleClipTouchStart,
    handleClipTouchMove,
    handleClipTouchEnd,
    handleClipTouchCancel,
    handleLeftTrimStart,
    handleRightTrimStart,
    lastDragEndTimeRef,
  } = useTimelineDragTrim({
    beatMarkers: project?.beatMarkers,
    allClips: allClipsWithTracks,
    selectedClipId,
    activeTrackCount,
    trackRowHeight,
    pxPerSec,
    isSnappingEnabled,
    isHapticEnabled,
    onSeek,
    onSelectClip,
    onOpenEditModal,
    onMoveClip,
    onTrimClip,
  });

  const rulerScrollRef = useRef<any>(null);
  const currentScrollXRef = useRef(0);
  const isSyncingScrollRef = useRef(false);
  const activeScrollInitiatorRef = useRef<"tracks" | "ruler" | null>(null);
  const [visibleWindowStartX, setVisibleWindowStartX] = useState(0);
  const visibleWindowStartRef = useRef(0);
  const visibleWindowStep = Math.max(800, screenWidth * 2);

  const lastTimelineScrollTimeRef = useRef(0);
  const isTimelineRecentlyScrolled = useCallback(() => {
    return Date.now() - lastTimelineScrollTimeRef.current < 250;
  }, []);

  const updateVisibleWindow = useCallback((scrollX: number) => {
    const nextStart = Math.max(
      0,
      Math.floor(Math.max(0, scrollX) / visibleWindowStep) * visibleWindowStep,
    );
    if (nextStart === visibleWindowStartRef.current) return;
    visibleWindowStartRef.current = nextStart;
    setVisibleWindowStartX(nextStart);
  }, [visibleWindowStep]);

  // Synchronize tracks horizontal scroll with ruler (with loop prevention)
  const handleTracksScroll = useCallback((e: any) => {
    lastTimelineScrollTimeRef.current = Date.now();
    const scrollX = e.nativeEvent?.contentOffset?.x ?? 0;
    currentScrollXRef.current = scrollX;
    updateVisibleWindow(scrollX);
    if (activeScrollInitiatorRef.current === "ruler") return;
    if (isSyncingScrollRef.current) return;
    isSyncingScrollRef.current = true;
    if (Platform.OS === "web") {
      const el = rulerScrollRef.current;
      const dom = (el as any)?._inputRef || el;
      if (dom && dom.scrollLeft !== undefined) {
        dom.scrollLeft = scrollX;
      }
    } else if (rulerScrollRef.current?.scrollTo) {
      rulerScrollRef.current.scrollTo({ x: scrollX, animated: false });
    }
    requestAnimationFrame(() => {
      isSyncingScrollRef.current = false;
    });
  }, [updateVisibleWindow]);

  // Synchronize ruler horizontal scroll with tracks (with loop prevention)
  const handleRulerScroll = useCallback((e: any) => {
    lastTimelineScrollTimeRef.current = Date.now();
    const scrollX = e.nativeEvent?.contentOffset?.x ?? 0;
    currentScrollXRef.current = scrollX;
    updateVisibleWindow(scrollX);
    if (activeScrollInitiatorRef.current === "tracks") return;
    if (isSyncingScrollRef.current) return;
    isSyncingScrollRef.current = true;
    if (Platform.OS === "web") {
      const el = scrollRef.current;
      const dom = (el as any)?._inputRef || el;
      if (dom && dom.scrollLeft !== undefined) {
        dom.scrollLeft = scrollX;
      }
    } else if (scrollRef.current?.scrollTo) {
      scrollRef.current.scrollTo({ x: scrollX, animated: false });
    }
    requestAnimationFrame(() => {
      isSyncingScrollRef.current = false;
    });
  }, [updateVisibleWindow]);

  // Direct DOM scroll listener on Web for zero-latency 60fps horizontal synchronization
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const trackDom = (scrollRef.current as any)?._inputRef || scrollRef.current;
    const rulerDom =
      (rulerScrollRef.current as any)?._inputRef || rulerScrollRef.current;
    if (!trackDom || !rulerDom) return;

    let isSyncing = false;

    const onTrackDomScroll = () => {
      lastTimelineScrollTimeRef.current = Date.now();
      if (isSyncing) return;
      isSyncing = true;
      const sx = trackDom.scrollLeft;
      currentScrollXRef.current = sx;
      updateVisibleWindow(sx);
      rulerDom.scrollLeft = sx;
      requestAnimationFrame(() => {
        isSyncing = false;
      });
    };

    const onRulerDomScroll = () => {
      lastTimelineScrollTimeRef.current = Date.now();
      if (isSyncing) return;
      isSyncing = true;
      const sx = rulerDom.scrollLeft;
      currentScrollXRef.current = sx;
      updateVisibleWindow(sx);
      trackDom.scrollLeft = sx;
      requestAnimationFrame(() => {
        isSyncing = false;
      });
    };

    trackDom.addEventListener("scroll", onTrackDomScroll, { passive: true });
    rulerDom.addEventListener("scroll", onRulerDomScroll, { passive: true });

    return () => {
      trackDom.removeEventListener("scroll", onTrackDomScroll);
      rulerDom.removeEventListener("scroll", onRulerDomScroll);
    };
  }, [updateVisibleWindow]);

  // Auto-scroll when playing (event-driven via playheadCoordinator instead of polling DOM clientWidth at 10Hz)
  useEffect(() => {
    if (!isPlaying && !project?.isPlaying) return;
    const el = scrollRef.current;
    const elRuler = rulerScrollRef.current;
    const domNode = Platform.OS === "web" ? ((el as any)?._inputRef || (el as any)) : null;
    const domRuler = Platform.OS === "web" ? ((elRuler as any)?._inputRef || (elRuler as any)) : null;
    const fallbackViewW = Math.max(120, screenWidth - (isMobile ? 55 : 80));
    const viewW =
      Platform.OS === "web" && domNode && typeof domNode.clientWidth === "number" && domNode.clientWidth > 0
        ? domNode.clientWidth
        : fallbackViewW;

    let lastCheckMs = 0;
    return playheadCoordinator.subscribe((time) => {
      const now = Date.now();
      if (now - lastCheckMs < 95) return;
      lastCheckMs = now;

      const playheadX = time * pxPerSec;
      const edgePad = Platform.OS === "web" ? 120 : 100;
      const sLeft =
        Platform.OS === "web" && domNode && typeof domNode.scrollLeft === "number"
          ? domNode.scrollLeft
          : currentScrollXRef.current;

      if (playheadX <= sLeft + viewW - edgePad && playheadX >= sLeft) {
        return;
      }

      const target = Math.max(0, playheadX - 60);
      currentScrollXRef.current = target;
      updateVisibleWindow(target);

      if (Platform.OS === "web") {
        if (domNode && domNode.scrollLeft !== undefined) {
          domNode.scrollLeft = target;
          if (domRuler) domRuler.scrollLeft = target;
        }
      } else if (el && typeof el.scrollTo === "function") {
        el.scrollTo({ x: target, animated: false });
        if (elRuler?.scrollTo) {
          elRuler.scrollTo({ x: target, animated: false });
        }
      }
    });
  }, [isPlaying, project?.isPlaying, pxPerSec, screenWidth, isMobile, updateVisibleWindow]);

  // Touch pinch-to-zoom
  const [isPinching, setIsPinching] = useState(false);
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartZoom = useRef<number>(pxPerSec);
  const lastZoomRef = useRef(pxPerSec);
  const pinchRafRef = useRef<number | null>(null);
  const pinchLatestZoomRef = useRef<number>(pxPerSec);

  useEffect(() => {
    return () => {
      if (pinchRafRef.current !== null) {
        cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
    };
  }, []);

  // Unified Zoom Change with Playhead (Tracker Line) Anchoring
  const handleZoomChangeWithAnchor = useCallback(
    (newZoom: number) => {
      const clampedZoom = Math.max(1, Math.min(1000, Math.round(newZoom)));
      if (clampedZoom === pxPerSec) return;

      const oldZoom = pxPerSec;
      lastZoomRef.current = clampedZoom;
      const oldScrollX = currentScrollXRef.current;
      const playheadOldX = getPlaybackTime() * oldZoom;
      const playheadScreenX = playheadOldX - oldScrollX;
      const visibleWidth = Math.max(100, screenWidth - (isMobile ? 55 : 80));

      const playheadNewX = getPlaybackTime() * clampedZoom;
      let newScrollX: number;

      // If tracker line was within visible window, keep it at the EXACT same screen position!
      if (playheadScreenX >= 0 && playheadScreenX <= visibleWidth) {
        newScrollX = Math.max(0, playheadNewX - playheadScreenX);
      } else {
        // If tracker line was off-screen, center it in the visible window
        newScrollX = Math.max(0, playheadNewX - visibleWidth / 2);
      }

      currentScrollXRef.current = newScrollX;
      updateVisibleWindow(newScrollX);

      const syncScroll = (targetX: number) => {
        if (Platform.OS === "web") {
          const trackDom =
            (scrollRef.current as any)?._inputRef || scrollRef.current;
          const rulerDom =
            (rulerScrollRef.current as any)?._inputRef || rulerScrollRef.current;
          if (trackDom && trackDom.scrollLeft !== undefined) {
            trackDom.scrollLeft = targetX;
          }
          if (rulerDom && rulerDom.scrollLeft !== undefined) {
            rulerDom.scrollLeft = targetX;
          }
        } else {
          scrollRef.current?.scrollTo?.({ x: targetX, animated: false });
          rulerScrollRef.current?.scrollTo?.({ x: targetX, animated: false });
        }
      };

      syncScroll(newScrollX);
      requestAnimationFrame(() => {
        syncScroll(newScrollX);
      });
      setTimeout(() => {
        syncScroll(newScrollX);
      }, 50);

      onZoomChange(clampedZoom);
    },
    [pxPerSec, screenWidth, isMobile, onZoomChange, updateVisibleWindow],
  );

  // Synchronize scroll on external zoom changes (e.g. keyboard shortcuts or prop updates)
  useEffect(() => {
    if (lastZoomRef.current !== pxPerSec) {
      const oldZoom = lastZoomRef.current;
      lastZoomRef.current = pxPerSec;
      const oldScrollX = currentScrollXRef.current;
      const playheadOldX = getPlaybackTime() * oldZoom;
      const playheadScreenX = playheadOldX - oldScrollX;
      const visibleWidth = Math.max(100, screenWidth - (isMobile ? 55 : 80));
      const playheadNewX = getPlaybackTime() * pxPerSec;

      let newScrollX: number;
      if (playheadScreenX >= 0 && playheadScreenX <= visibleWidth) {
        newScrollX = Math.max(0, playheadNewX - playheadScreenX);
      } else {
        newScrollX = Math.max(0, playheadNewX - visibleWidth / 2);
      }

      currentScrollXRef.current = newScrollX;
      updateVisibleWindow(newScrollX);

      const syncScroll = () => {
        if (Platform.OS === "web") {
          const trackDom =
            (scrollRef.current as any)?._inputRef || scrollRef.current;
          const rulerDom =
            (rulerScrollRef.current as any)?._inputRef || rulerScrollRef.current;
          if (trackDom && trackDom.scrollLeft !== undefined) {
            trackDom.scrollLeft = newScrollX;
          }
          if (rulerDom && rulerDom.scrollLeft !== undefined) {
            rulerDom.scrollLeft = newScrollX;
          }
        } else {
          scrollRef.current?.scrollTo?.({ x: newScrollX, animated: false });
          rulerScrollRef.current?.scrollTo?.({ x: newScrollX, animated: false });
        }
      };

      syncScroll();
      requestAnimationFrame(syncScroll);
    }
  }, [pxPerSec, screenWidth, isMobile, updateVisibleWindow]);

  const handleZoomChangeRef = useRef(handleZoomChangeWithAnchor);
  handleZoomChangeRef.current = handleZoomChangeWithAnchor;

  const handleTouchStart = (e: any) => {
    const touches = e.nativeEvent?.touches;
    if (touches && touches.length === 2) {
      const dx = touches[0].pageX - touches[1].pageX;
      const dy = touches[0].pageY - touches[1].pageY;
      pinchStartDist.current = Math.hypot(dx, dy);
      pinchStartZoom.current = pxPerSec;
      pinchLatestZoomRef.current = pxPerSec;
      setIsPinching(true);
    }
  };

  const handleTouchMove = (e: any) => {
    const touches = e.nativeEvent?.touches;
    if (touches && touches.length === 2 && pinchStartDist.current) {
      if (e.cancelable && e.preventDefault) e.preventDefault();
      const dx = touches[0].pageX - touches[1].pageX;
      const dy = touches[0].pageY - touches[1].pageY;
      const currentDist = Math.hypot(dx, dy);
      const ratio = currentDist / pinchStartDist.current;
      const newZoom = Math.max(
        1,
        Math.min(1000, Math.round(pinchStartZoom.current * ratio)),
      );
      if (newZoom === pinchLatestZoomRef.current) return;
      pinchLatestZoomRef.current = newZoom;
      if (pinchRafRef.current === null) {
        pinchRafRef.current = requestAnimationFrame(() => {
          pinchRafRef.current = null;
          handleZoomChangeRef.current(pinchLatestZoomRef.current);
        });
      }
    }
  };

  const handleTouchEnd = () => {
    if (pinchRafRef.current !== null) {
      cancelAnimationFrame(pinchRafRef.current);
      pinchRafRef.current = null;
      handleZoomChangeRef.current(pinchLatestZoomRef.current);
    }
    pinchStartDist.current = null;
    setIsPinching(false);
  };

  // Active clip info for top bar
  const activeClipInfo = useMemo(() => {
    if (!selectedClipId) return null;
    const found = allClipsWithTracks.find((c) => c.id === selectedClipId);
    if (!found) return null;
    return {
      id: found.id,
      rawType: found.type,
      type: found.type.toUpperCase(),
      color: found.accentColor,
      title: found.title,
      start: found.startTime,
      duration: found.duration,
      trackIndex: found.effectiveTrackIndex,
    };
  }, [allClipsWithTracks, selectedClipId]);

  const isInteractingWithTimeline =
    (isDraggingClip && !!dragState) ||
    !!activeTrimming ||
    isScrubbingRuler ||
    isPinching ||
    isResizingHeight;

  // Timeline horizontal content width
  const timelineContentWidth = Math.max(
    screenWidth,
    Math.max(10, totalDuration) * pxPerSec + 300,
  );

  // Generate ruler tick marks with adaptive density to prevent mobile DOM slowdown
  const ticks = useMemo(() => {
    const list: { time: number; label: string; isMajor: boolean }[] = [];
    const maxDur = Math.max(10, totalDuration) + 3;
    const targetPxSpacing = 65;
    const minTimeStep = targetPxSpacing / pxPerSec;
    const candidateSteps = [
      0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600,
    ];
    let stepIndex = candidateSteps.findIndex((s) => s >= minTimeStep);
    if (stepIndex === -1) stepIndex = candidateSteps.length - 1;
    while (
      stepIndex < candidateSteps.length - 1 &&
      Math.ceil(maxDur / candidateSteps[stepIndex]) > 500
    ) {
      stepIndex++;
    }
    const step = candidateSteps[stepIndex];
    const totalTicks = Math.ceil(maxDur / step);
    const limit = Math.min(totalTicks, 500);

    for (let i = 0; i <= limit; i++) {
      const t = Number((i * step).toFixed(2));
      if (t > maxDur) break;
      const sec = Math.floor(t);
      const ms = Math.round((t - sec) * 1000);
      let label: string;
      let isMajor = false;
      if (step < 1) {
        isMajor = Math.abs(t - Math.round(t)) < 0.001;
        label = isMajor ? `${sec}s` : `.${Math.floor(ms / 100)}`;
      } else {
        isMajor = t % (step * 5) < 0.01 || t === 0;
        const totalMins = Math.floor(sec / 60);
        const hours = Math.floor(totalMins / 60);
        const mins = totalMins % 60;
        const remSecs = sec % 60;
        if (hours > 0) {
          label = `${hours}:${mins.toString().padStart(2, "0")}:${remSecs.toString().padStart(2, "0")}`;
        } else if (totalMins > 0) {
          label = `${totalMins}:${remSecs.toString().padStart(2, "0")}`;
        } else {
          label = `${sec}s`;
        }
      }
      list.push({ time: t, label, isMajor });
    }
    return list;
  }, [totalDuration, pxPerSec]);
  const visibleXMin = Math.max(0, visibleWindowStartX - screenWidth * 1.5);
  const visibleXMax = visibleWindowStartX + screenWidth * 3.5;
  const visibleTicks = useMemo(
    () =>
      ticks.filter((tick) => {
        const x = tick.time * pxPerSec;
        return x >= visibleXMin && x <= visibleXMax;
      }),
    [ticks, pxPerSec, visibleXMin, visibleXMax],
  );
  const visibleBeatMarkers = useMemo(
    () =>
      project?.beatMarkers?.filter((time) => {
        const x = time * pxPerSec;
        return x >= visibleXMin && x <= visibleXMax;
      }) || [],
    [project?.beatMarkers, pxPerSec, visibleXMin, visibleXMax],
  );

  const handleToggleTrackVisibility = useCallback(
    (trackIdx: number) => {
      if (!onUpdateProject || !project) return;
      const currentHidden = project.hiddenTracks || [];
      const nextHidden = currentHidden.includes(trackIdx)
        ? currentHidden.filter((t) => t !== trackIdx)
        : [...currentHidden, trackIdx];
      onUpdateProject({
        ...project,
        hiddenTracks: nextHidden,
      });
    },
    [project, onUpdateProject],
  );

  // Left track header cells (aligned in exact reversed order matching TimelineTracksView)
  const renderedTrackHeaders = useMemo(() => {
    const headers: React.ReactNode[] = [];

    // Top new track header preview when dragging clip near/past top track
    if (
      dragState &&
      dragState.isInsertingNewTrack &&
      dragState.insertTrackIndex >= activeTrackCount
    ) {
      headers.push(
        <View
          key="insert-header-top"
          style={[
            styles.trackHeaderCellUniversal,
            {
              height: trackRowHeight,
              borderColor: THEME_COLORS.accent,
              borderWidth: 1.5,
              borderStyle: "dashed",
              backgroundColor: THEME_COLORS.cyanBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
            },
          ]}
        >
          <Ionicons name="add" size={12} color={THEME_COLORS.accent} />
          <Text
            style={[
              styles.trackHeaderLabelUniversal,
              {
                color: THEME_COLORS.accent,
                fontWeight: "700",
              },
            ]}
          >
            {isMobile ? `+T` : `T${activeTrackCount + 1}`}
          </Text>
        </View>,
      );
    }

    for (let idx = trackRows.length - 1; idx >= 0; idx--) {
      const isSeamActive =
        dragState?.isInsertingNewTrack && dragState?.insertTrackIndex === idx;
      const isTrackHidden = Boolean(project?.hiddenTracks?.includes(idx));

      headers.push(
        <View
          key={`track-header-${idx}`}
          style={[
            styles.trackHeaderCellUniversal,
            { height: trackRowHeight },
            isTrackHidden && { opacity: 0.7 },
          ]}
        >
          {/* Inter-Track Boundary Seam Indicator between headers */}
          {isSeamActive && (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: -7,
                left: 2,
                right: 2,
                height: 14,
                backgroundColor: THEME_COLORS.background,
                borderColor: THEME_COLORS.accent,
                borderWidth: 1.5,
                borderRadius: 7,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 9999,
                gap: 2,
                ...(Platform.OS === "web"
                  ? {
                      boxShadow: `0 0 8px ${THEME_COLORS.cyanBorder}`,
                    }
                  : {}),
              }}
            >
              <Ionicons name="add" size={10} color={THEME_COLORS.accent} />
              <Text
                style={{
                  color: THEME_COLORS.accent,
                  fontSize: 9,
                  fontWeight: "800",
                }}
              >
                {isMobile ? "" : "New"}
              </Text>
            </View>
          )}

          <View style={styles.trackHeaderLabelBox}>
            <Text
              style={[
                styles.trackHeaderLabelUniversal,
                isTrackHidden && { color: "#71717A" },
              ]}
            >
              {`T${idx + 1}`}
            </Text>
            <TouchableOpacity
              style={[
                styles.trackHideBtn,
                isTrackHidden && styles.trackHideBtnHidden,
              ]}
              onPress={() => handleToggleTrackVisibility(idx)}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              accessibilityLabel={
                isTrackHidden
                  ? `Show timeline ${idx + 1}`
                  : `Hide timeline ${idx + 1}`
              }
            >
              <Ionicons
                name={isTrackHidden ? "eye-off" : "eye-outline"}
                size={11}
                color={isTrackHidden ? "#00F2FE" : "#71717A"}
              />
            </TouchableOpacity>
          </View>
        </View>,
      );
    }

    // Bottom new track header preview when dragging clip (only if track just above it is not empty)
    const isLastTrackEmpty =
      trackRows.length > 0 &&
      (trackRows[trackRows.length - 1].length === 0 ||
        (trackRows[trackRows.length - 1].length === 1 &&
          trackRows[trackRows.length - 1][0].id === dragState?.clipId));

    if (dragState && activeTrackCount < MAX_TRACKS && !isLastTrackEmpty) {
      const isBottomActive =
        dragState.isInsertingNewTrack &&
        (dragState.insertTrackIndex === 0 ||
          dragState.insertTrackIndex === null ||
          dragState.insertTrackIndex === undefined);

      headers.push(
        <View
          key="insert-header-bottom"
          style={[
            styles.trackHeaderCellUniversal,
            {
              height: trackRowHeight,
              borderColor: isBottomActive
                ? THEME_COLORS.accent
                : THEME_COLORS.cyanBorder,
              borderWidth: 1.5,
              borderStyle: "dashed",
              backgroundColor: isBottomActive
                ? THEME_COLORS.cyanBg
                : "transparent",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
              ...(Platform.OS === "web"
                ? {
                    transition: "all 0.18s ease",
                  }
                : {}),
            },
          ]}
        >
          <Ionicons
            name="add"
            size={12}
            color={
              isBottomActive ? THEME_COLORS.accent : THEME_COLORS.textMuted
            }
          />
          <Text
            style={[
              styles.trackHeaderLabelUniversal,
              {
                color: isBottomActive
                  ? THEME_COLORS.accent
                  : THEME_COLORS.textMuted,
                fontWeight: "700",
              },
            ]}
          >
            {isMobile ? `T` : "New"}
          </Text>
        </View>,
      );
    }

    return headers;
  }, [
    trackRows,
    isMobile,
    dragState,
    activeTrackCount,
    handleRemoveTrack,
    trackRowHeight,
    project?.hiddenTracks,
    handleToggleTrackVisibility,
  ]);

  return (
    <View
      ref={containerRef}
      style={[
        styles.container,
        {
          height: isMobile ? "100%" : timelineHeight,
          width: "100%",
          flex: isMobile ? 1 : undefined,
        },
      ]}
      onMoveShouldSetResponder={(e) =>
        (e.nativeEvent?.touches?.length || 0) === 2
      }
      onResponderGrant={handleTouchStart}
      onResponderMove={handleTouchMove}
      onResponderRelease={handleTouchEnd}
      onResponderTerminate={handleTouchEnd}
    >
      {/* Top Preference & Active Clip Info Bar */}
      <TimelineHeaderBar
        isResizingHeight={isResizingHeight}
        resizeHandleProps={resizeHandleProps}
        handleResizeMouseDown={internalResize.handleResizeMouseDown}
        handleResetResizeHeight={handleResetResizeHeight}
        handleResizeTouchStart={internalResize.handleResizeTouchStart}
        handleResizeTouchMove={internalResize.handleResizeTouchMove}
        handleResizeTouchEnd={internalResize.handleResizeTouchEnd}
        isMobile={isMobile}
        activeClipInfo={activeClipInfo}
        pxPerSec={pxPerSec}
        onZoomChange={handleZoomChangeWithAnchor}
        onDeselectClip={() => onSelectClip("", "video")}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={onUndo}
        onRedo={onRedo}
        onSplitClip={onSplitClip}
        onDeleteClip={onDeleteClip}
        onFreezeFrame={onFreezeFrame}
        onToggleReverse={onToggleReverse}
        hasSelectedClip={Boolean(selectedClipId)}
        selectedClipType={selectedClipType}
        isMagnetic={isMagnetic}
        onToggleMagnetic={onToggleMagnetic}
        isTimelineHidden={isTimelineHidden}
        onToggleHideTimeline={onToggleHideTimeline}
      />

      {/* Pinned Sticky Time Ruler Row (pinned to top; tracks scroll vertically underneath) */}
      <View style={styles.stickyRulerBar}>
        <View
          style={[
            styles.rulerCornerHeader,
            isMobile && styles.rulerCornerHeaderMobile,
          ]}
        >
          <Ionicons name="time-outline" size={11} color="#6B7280" />
        </View>

        <ScrollView
          ref={rulerScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEnabled={!isInteractingWithTimeline}
          scrollEventThrottle={16}
          onScroll={handleRulerScroll}
          onScrollBeginDrag={() => {
            activeScrollInitiatorRef.current = "ruler";
          }}
          onMomentumScrollEnd={() => {
            activeScrollInitiatorRef.current = null;
          }}
          onScrollEndDrag={() => {
            setTimeout(() => {
              if (activeScrollInitiatorRef.current === "ruler") {
                activeScrollInitiatorRef.current = null;
              }
            }, 120);
          }}
          style={[
            styles.rulerHorizontalScroll,
            {
              touchAction: isInteractingWithTimeline ? "none" : "pan-x",
            } as any,
          ]}
          contentContainerStyle={{
            width: timelineContentWidth,
            position: "relative",
          }}
        >
          <View
            ref={rulerRef}
            style={[styles.rulerContainer, { width: timelineContentWidth }]}
            {...rulerPanResponder.panHandlers}
            {...(Platform.OS === "web"
              ? {
                  onMouseDown: handleRulerPointerDown,
                  onTouchStart: handleRulerPointerDown,
                }
              : {})}
          >
            <TimelineRuler
              width={timelineContentWidth}
              ticks={visibleTicks}
              pxPerSec={pxPerSec}
              beatMarkers={visibleBeatMarkers}
            />

            <TimelinePlayheadHead
              pxPerSec={pxPerSec}
              isScrubbingRuler={isScrubbingRuler}
              playheadPanResponder={playheadPanResponder}
              handlePlayheadPointerDown={handlePlayheadPointerDown}
            />
          </View>
        </ScrollView>
      </View>

      {/* Synchronized Vertical Scroll for all tracks */}
      <ScrollView
        style={[
          styles.timelineVerticalScroll,
          {
            touchAction: isInteractingWithTimeline ? "none" : "pan-x pan-y",
          } as any,
        ]}
        contentContainerStyle={{
          paddingBottom: isMobile ? 40 : 24,
        }}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled={true}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!isInteractingWithTimeline}
      >
        <View style={styles.timelineBody}>
          {/* General Left Track Headers Column */}
          <View
            style={[
              styles.leftHeadersColumn,
              isMobile && styles.leftHeadersColumnMobile,
            ]}
          >
            {renderedTrackHeaders}

            {activeTrackCount < MAX_TRACKS && (
              <TouchableOpacity
                style={styles.addTrackLeftColumnBtn}
                onPress={handleAddTrack}
                activeOpacity={0.7}
              >
                <Ionicons name="add" size={12} color={THEME_COLORS.accent} />
                {!isMobile && (
                  <Text style={styles.addTrackLeftColumnText}>Track</Text>
                )}
              </TouchableOpacity>
            )}
          </View>

          {/* Horizontal Scrollable Timeline Canvas */}
          <ScrollView
            ref={scrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            nestedScrollEnabled={true}
            keyboardShouldPersistTaps="handled"
            scrollEnabled={!isInteractingWithTimeline}
            scrollEventThrottle={16}
            onScroll={handleTracksScroll}
            onScrollBeginDrag={() => {
              activeScrollInitiatorRef.current = "tracks";
            }}
            onMomentumScrollEnd={() => {
              activeScrollInitiatorRef.current = null;
            }}
            onScrollEndDrag={() => {
              setTimeout(() => {
                if (activeScrollInitiatorRef.current === "tracks") {
                  activeScrollInitiatorRef.current = null;
                }
              }, 120);
            }}
            style={[
              styles.timelineScroll,
              {
                touchAction: isInteractingWithTimeline ? "none" : "pan-x pan-y",
              } as any,
            ]}
            contentContainerStyle={styles.timelineContent}
          >
            <View
              style={{ width: timelineContentWidth, position: "relative" }}
              {...(Platform.OS === "web"
                ? {
                    onDragOver: (e: any) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "copy";
                    },
                    onDrop: (e: any) => {
                      e.preventDefault();
                      try {
                        const raw = e.dataTransfer.getData(
                          "application/fastart-clip",
                        );
                        if (!raw) return;
                        const data = JSON.parse(raw);
                        const rect = e.currentTarget.getBoundingClientRect();
                        const dropX = Math.max(0, e.clientX - rect.left);
                        const dropTime = Math.max(0, dropX / pxPerSec);
                        if (data.type === "media" && onAddMedia) {
                          onAddMedia({
                            ...data.clip,
                            id: `clip-${Date.now()}`,
                            sourceMediaId:
                              data.clip.sourceMediaId || data.clip.id,
                            startTime: dropTime,
                          });
                        } else if (data.type === "audio" && onAddAudio) {
                          onAddAudio({
                            ...data.clip,
                            id: `audio-${Date.now()}`,
                            sourceMediaId:
                              data.clip.sourceMediaId || data.clip.id,
                            startTime: dropTime,
                          });
                        }
                      } catch (err) {
                        console.error("Drop failed:", err);
                      }
                    },
                  }
                : {})}
            >
              <TimelineTracksView
                hiddenTracks={project?.hiddenTracks}
                beatMarkers={project?.beatMarkers}
                trackRows={trackRows}
                activeTrackCount={activeTrackCount}
                timelineContentWidth={timelineContentWidth}
                visibleStartX={visibleWindowStartX}
                windowWidth={screenWidth}
                suspendHeavyContent={suspendHeavyContent}
                selectedClipId={selectedClipId}
                pxPerSec={pxPerSec}
                activeTrimming={activeTrimming}
                activeTrimDelta={activeTrimDelta}
                dragState={dragState}
                isMobile={isMobile}
                trackRowHeight={trackRowHeight}
                onSelectClip={onSelectClip}
                onOpenTransitions={onOpenTransitions}
                handleRemoveTrack={handleRemoveTrack}
                handleClipPress={handleClipPress}
                handleClipLongPress={handleClipLongPress}
                handleClipMouseDown={handleClipMouseDown}
                handleClipTouchStart={handleClipTouchStart}
                handleClipTouchMove={handleClipTouchMove}
                handleClipTouchEnd={handleClipTouchEnd}
                handleClipTouchCancel={handleClipTouchCancel}
                leftTrimPanResponder={leftTrimPanResponder}
                rightTrimPanResponder={rightTrimPanResponder}
                clipMovePanResponder={clipMovePanResponder}
                handleLeftTrimStart={handleLeftTrimStart}
                handleRightTrimStart={handleRightTrimStart}
                onOpenEditModal={onOpenEditModal}
                isTimelineRecentlyScrolled={isTimelineRecentlyScrolled}
                lastDragEndTimeRef={lastDragEndTimeRef}
              />

              <TimelinePlayheadNeedle
                pxPerSec={pxPerSec}
                isScrubbingRuler={isScrubbingRuler}
              />
            </View>
          </ScrollView>
        </View>
      </ScrollView>
    </View>
  );
};

export const Timeline = React.memo(TimelineComponent);
export default Timeline;
