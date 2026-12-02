import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { PanResponder, Platform } from "react-native";
import { triggerHaptic } from "../../utils/haptics";
import { UnifiedClipItem } from "./timelineTypes";
import { getPointerCoords } from "./timelineUtils";
import { getPlaybackTime } from "../../utils/playbackTimeStore";

interface UseTimelineScrubbingParams {
  totalDuration: number;
  pxPerSec: number;
  allClips: UnifiedClipItem[];
  isSnappingEnabled: boolean;
  isHapticEnabled: boolean;
  onSeek: (time: number) => void;
  rulerRef: React.RefObject<any>;
  beatMarkers?: number[];
}

export function useTimelineScrubbing({
  totalDuration,
  pxPerSec,
  allClips,
  isSnappingEnabled,
  isHapticEnabled,
  onSeek,
  rulerRef,
  beatMarkers,
}: UseTimelineScrubbingParams) {
  const [isScrubbingRuler, setIsScrubbingRuler] = useState(false);
  const isDraggingPlayhead = useRef(false);
  const dragStartTimeRef = useRef(0);
  const rulerDragStartXRef = useRef(0);
  const latestClientXRef = useRef(0);

  // Keep references to prevent recreating panResponders
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  const totalDurationRef = useRef(totalDuration);
  totalDurationRef.current = totalDuration;
  const allClipsRef = useRef(allClips);
  allClipsRef.current = allClips;
  const isSnappingEnabledRef = useRef(isSnappingEnabled);
  isSnappingEnabledRef.current = isSnappingEnabled;
  const isHapticEnabledRef = useRef(isHapticEnabled);
  isHapticEnabledRef.current = isHapticEnabled;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  // Pre-indexed sorted snap points for O(log N) binary search snapping
  const snapPoints = useMemo(() => {
    if (!isSnappingEnabled) return [];
    const points = new Set<number>([0]);
    if (beatMarkers && Array.isArray(beatMarkers)) {
      for (const b of beatMarkers) {
        points.add(Number(b.toFixed(3)));
      }
    }
    for (const c of allClips) {
      points.add(Number(c.startTime.toFixed(3)));
      points.add(Number((c.startTime + c.duration).toFixed(3)));
      const beats = (c.rawClip as any)?.beatMarkers;
      if (Array.isArray(beats)) {
        for (const b of beats) {
          points.add(Number((c.startTime + b).toFixed(3)));
        }
      }
      const kfs = c.rawClip?.keyframes;
      if (Array.isArray(kfs)) {
        for (const kf of kfs) {
          points.add(Number((c.startTime + (kf.time || 0)).toFixed(3)));
        }
      }
      const maskKfs = c.rawClip?.maskKeyframes || c.rawClip?.mask?.keyframes;
      if (Array.isArray(maskKfs)) {
        for (const mkf of maskKfs) {
          points.add(Number((c.startTime + (mkf.time || 0)).toFixed(3)));
        }
      }
    }
    return Array.from(points).sort((a, b) => a - b);
  }, [allClips, isSnappingEnabled, beatMarkers]);

  const snapPointsRef = useRef(snapPoints);
  snapPointsRef.current = snapPoints;

  const performSeekWithSnap = useCallback((clickX: number) => {
    if (totalDurationRef.current <= 0) {
      onSeekRef.current(0);
      return;
    }
    const pxVal = pxPerSecRef.current;
    const maxDur = totalDurationRef.current;
    let newTime = Math.max(0, Math.min(maxDur, clickX / pxVal));

    if (isSnappingEnabledRef.current && snapPointsRef.current.length > 0) {
      const snapThresholdSec = 10 / pxVal;
      const pts = snapPointsRef.current;
      let low = 0;
      let high = pts.length - 1;
      let closestSnap: number | null = null;
      let minDiff = snapThresholdSec;

      while (low <= high) {
        const mid = (low + high) >> 1;
        const diff = Math.abs(pts[mid] - newTime);
        if (diff < minDiff) {
          minDiff = diff;
          closestSnap = pts[mid];
        }
        if (pts[mid] < newTime) {
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      if (closestSnap !== null) {
        newTime = closestSnap;
        triggerHaptic("selection", isHapticEnabledRef.current);
      }
    }

    onSeekRef.current(Number(newTime.toFixed(3)));
  }, []);

  const panRafRef = useRef<number | null>(null);

  // Clean up RAF on unmount
  useEffect(() => {
    return () => {
      if (panRafRef.current !== null) {
        cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
    };
  }, []);

  // React Native PanResponder for smooth playhead needle & diamond head dragging on mobile
  const playheadPanResponder = useMemo(() => {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) =>
        Math.abs(gestureState.dx) > 1,
      onMoveShouldSetPanResponderCapture: (_, gestureState) =>
        Math.abs(gestureState.dx) > 1,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: () => {
        isDraggingPlayhead.current = true;
        setIsScrubbingRuler(true);
        triggerHaptic("selection", isHapticEnabledRef.current);
        dragStartTimeRef.current = getPlaybackTime();
      },
      onPanResponderMove: (_, gestureState) => {
        if (totalDurationRef.current <= 0) {
          onSeekRef.current(0);
          return;
        }
        const dx = gestureState.dx;
        const initialTime = dragStartTimeRef.current;
        const pxPerSecVal = pxPerSecRef.current;
        const targetX = initialTime * pxPerSecVal + dx;

        if (panRafRef.current !== null) {
          cancelAnimationFrame(panRafRef.current);
        }
        panRafRef.current = requestAnimationFrame(() => {
          panRafRef.current = null;
          performSeekWithSnap(targetX);
        });
      },
      onPanResponderRelease: (_, gestureState) => {
        if (panRafRef.current !== null) {
          cancelAnimationFrame(panRafRef.current);
          panRafRef.current = null;
        }
        if (totalDurationRef.current > 0) {
          const targetX =
            dragStartTimeRef.current * pxPerSecRef.current + gestureState.dx;
          performSeekWithSnap(targetX);
        }
        isDraggingPlayhead.current = false;
        setIsScrubbingRuler(false);
      },
      onPanResponderTerminate: () => {
        if (panRafRef.current !== null) {
          cancelAnimationFrame(panRafRef.current);
          panRafRef.current = null;
        }
        isDraggingPlayhead.current = false;
        setIsScrubbingRuler(false);
      },
    });
  }, [performSeekWithSnap]);

  // Universal Time Ruler PanResponder (mobile touch + web pointer)
  const rulerPanResponder = useMemo(() => {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) =>
        Math.abs(gestureState.dx) > 1,
      onMoveShouldSetPanResponderCapture: (_, gestureState) =>
        Math.abs(gestureState.dx) > 1,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (evt) => {
        isDraggingPlayhead.current = true;
        setIsScrubbingRuler(true);
        triggerHaptic("selection", isHapticEnabledRef.current);

        let clickX = 0;
        if (Platform.OS === "web" && rulerRef.current) {
          const rect = rulerRef.current.getBoundingClientRect();
          const coords = getPointerCoords(evt);
          clickX = coords.clientX - rect.left;
        } else {
          clickX = evt.nativeEvent?.locationX || 0;
        }
        rulerDragStartXRef.current = clickX;
        performSeekWithSnap(clickX);
      },
      onPanResponderMove: (evt, gestureState) => {
        if (!isDraggingPlayhead.current) return;
        let clickX = 0;
        if (Platform.OS === "web" && rulerRef.current) {
          const rect = rulerRef.current.getBoundingClientRect();
          const coords = getPointerCoords(evt);
          clickX = coords.clientX - rect.left;
        } else {
          clickX = rulerDragStartXRef.current + gestureState.dx;
        }

        if (panRafRef.current !== null) {
          cancelAnimationFrame(panRafRef.current);
        }
        panRafRef.current = requestAnimationFrame(() => {
          panRafRef.current = null;
          performSeekWithSnap(clickX);
        });
      },
      onPanResponderRelease: (_, gestureState) => {
        if (panRafRef.current !== null) {
          cancelAnimationFrame(panRafRef.current);
          panRafRef.current = null;
        }
        if (Platform.OS !== "web" && isDraggingPlayhead.current) {
          performSeekWithSnap(rulerDragStartXRef.current + gestureState.dx);
        }
        isDraggingPlayhead.current = false;
        setIsScrubbingRuler(false);
      },
      onPanResponderTerminate: () => {
        if (panRafRef.current !== null) {
          cancelAnimationFrame(panRafRef.current);
          panRafRef.current = null;
        }
        isDraggingPlayhead.current = false;
        setIsScrubbingRuler(false);
      },
    });
  }, [performSeekWithSnap, rulerRef]);

  // Tap or drag on ruler / playhead to seek
  const updateSeekFromPointer = useCallback(
    (e: any) => {
      let clickX = 0;
      if (Platform.OS === "web") {
        const el = rulerRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const { clientX } = getPointerCoords(e);
          latestClientXRef.current = clientX;
          clickX = clientX - rect.left;
        }
      } else {
        clickX = e.nativeEvent?.locationX || 0;
      }
      performSeekWithSnap(clickX);
    },
    [performSeekWithSnap, rulerRef],
  );

  const handleRulerPointerDown = useCallback(
    (e: any) => {
      isDraggingPlayhead.current = true;
      setIsScrubbingRuler(true);
      triggerHaptic("selection", isHapticEnabledRef.current);
      updateSeekFromPointer(e);
    },
    [updateSeekFromPointer],
  );

  const handlePlayheadPointerDown = useCallback(
    (e: any) => {
      if (e?.stopPropagation) e.stopPropagation();
      if (e?.preventDefault && e.cancelable) e.preventDefault();
      isDraggingPlayhead.current = true;
      setIsScrubbingRuler(true);
      triggerHaptic("selection", isHapticEnabledRef.current);
      updateSeekFromPointer(e);
    },
    [updateSeekFromPointer],
  );

  // Global window listeners for desktop playhead / ruler scrubbing (coalesced with RAF for 60fps smooth seeking)
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;

    let pendingRaf: number | null = null;

    const performSeek = () => {
      pendingRaf = null;
      const el = rulerRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const clickX = latestClientXRef.current - rect.left;
        performSeekWithSnap(clickX);
      }
    };

    const onPointerMove = (e: MouseEvent | TouchEvent) => {
      if (isDraggingPlayhead.current) {
        if ("touches" in e && e.cancelable) {
          e.preventDefault();
        }
        const { clientX } = getPointerCoords(e);
        latestClientXRef.current = clientX;
        if (pendingRaf === null) {
          pendingRaf = requestAnimationFrame(performSeek);
        }
      }
    };

    const onPointerUp = () => {
      if (isDraggingPlayhead.current) {
        isDraggingPlayhead.current = false;
        setIsScrubbingRuler(false);
        if (pendingRaf !== null) {
          cancelAnimationFrame(pendingRaf);
          performSeek();
        }
      }
    };

    if (Platform.OS === "web" && typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("mousemove", onPointerMove);
      window.addEventListener("mouseup", onPointerUp);
      window.addEventListener("touchmove", onPointerMove as any, {
        passive: false,
      });
      window.addEventListener("touchend", onPointerUp);
      window.addEventListener("touchcancel", onPointerUp);
    }
    return () => {
      if (pendingRaf !== null) cancelAnimationFrame(pendingRaf);
      if (Platform.OS === "web" && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("mousemove", onPointerMove);
        window.removeEventListener("mouseup", onPointerUp);
        window.removeEventListener("touchmove", onPointerMove as any);
        window.removeEventListener("touchend", onPointerUp);
        window.removeEventListener("touchcancel", onPointerUp);
      }
    };
  }, [performSeekWithSnap, rulerRef]);

  return {
    isScrubbingRuler,
    performSeekWithSnap,
    playheadPanResponder,
    rulerPanResponder,
    handleRulerPointerDown,
    handlePlayheadPointerDown,
  };
}
