import { useEffect, useLayoutEffect, useRef } from "react";
import { Platform } from "react-native";
import { VideoRenderer, setActiveVideoRenderer, isMotionTrackingActive } from "../../utils/videoRenderer";
import { getLiveMediaUrl } from "../../utils/largeMediaStorage";
import { FastArtProject } from "../../types/project";
import { playheadCoordinator } from "../../utils/playheadCoordinator";

const useIsomorphicLayoutEffect =
  Platform.OS === "web" && typeof window !== "undefined"
    ? useLayoutEffect
    : useEffect;

interface UsePlayerWebRendererProps {
  project: FastArtProject;
  currentTime: number;
  isPlaying: boolean;
  boxWidth: number;
  canvasHeight: number;
  canvasBufferWidth?: number;
  canvasBufferHeight?: number;
  isResizing?: boolean;
}

export function usePlayerWebRenderer({
  project,
  currentTime,
  isPlaying,
  boxWidth,
  canvasHeight,
  canvasBufferWidth,
  canvasBufferHeight,
  isResizing = false,
}: UsePlayerWebRendererProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasBoxRef = useRef<any>(null);
  const rendererRef = useRef<VideoRenderer | null>(null);

  const projectRef = useRef(project);
  projectRef.current = project;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const boxWidthRef = useRef(boxWidth);
  boxWidthRef.current = boxWidth;
  const canvasHeightRef = useRef(canvasHeight);
  canvasHeightRef.current = canvasHeight;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const lastRenderTimeRef = useRef<number>(0);
  const scrubSettleTimerRef = useRef<any>(null);
  const lastDimsRef = useRef<{ w: number; h: number; bw: number; bh: number }>({
    w: 0,
    h: 0,
    bw: 0,
    bh: 0,
  });

  // Initialize VideoRenderer for Web
  useIsomorphicLayoutEffect(() => {
    let pendingRaf: number | null = null;
    if (Platform.OS === "web" && canvasRef.current) {
      rendererRef.current = new VideoRenderer(canvasRef.current);
      setActiveVideoRenderer(rendererRef.current);
      rendererRef.current.onFrameNeeded = () => {
        if (isMotionTrackingActive()) return;
        const drawNow = () => {
          if (rendererRef.current && canvasRef.current) {
            const activeTime = isPlayingRef.current
              ? playheadCoordinator.getTime()
              : currentTimeRef.current;
            rendererRef.current.renderFrame(
              projectRef.current,
              activeTime,
              isPlayingRef.current,
              boxWidthRef.current,
              canvasHeightRef.current,
            );
          }
        };
        if (isPlayingRef.current || typeof requestAnimationFrame !== "function") {
          drawNow();
        } else if (pendingRaf === null) {
          // Coalesce bursty paused media/seeked/thumbnail events into a single rAF draw
          pendingRaf = requestAnimationFrame(() => {
            pendingRaf = null;
            drawNow();
          });
        }
      };

      const clips = project.tracks.video || [];
      clips.forEach((clip) => {
        rendererRef.current?.preloadClip(clip);
      });

      // Synchronously render the initial frame
      rendererRef.current.renderFrame(
        project,
        currentTime,
        isPlaying,
        boxWidth,
        canvasHeight,
      );
    }

    return () => {
      if (pendingRaf !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(pendingRaf);
      }
      if (scrubSettleTimerRef.current) {
        clearTimeout(scrubSettleTimerRef.current);
      }
      if (rendererRef.current) {
        rendererRef.current.cleanup();
        setActiveVideoRenderer(null);
      }
    };
  }, [project.aspectRatio]);

  // Prune unused media elements when video track clips change
  useEffect(() => {
    if (rendererRef.current && project.tracks.video) {
      const activeKeys = new Set<string>();
      project.tracks.video.forEach((c) => {
        if (c.id) activeKeys.add(c.id);
        if (c.url) activeKeys.add(c.url);
        if (c.sourceMediaId) activeKeys.add(c.sourceMediaId);
      });
      rendererRef.current.pruneUnusedMedia(activeKeys);
      project.tracks.video.forEach((clip) => {
        rendererRef.current?.preloadClip(clip);
      });
    }
  }, [project.tracks.video]);

  // Rehydrate live media URLs from IndexedDB for blob URLs on initial project load only
  useEffect(() => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const clips = project.tracks.video || [];
      clips.forEach(async (clip) => {
        if (clip.url && clip.url.startsWith("blob:")) {
          // Verify if element is genuinely working and loaded in DOM
          const existingEl =
            rendererRef.current?.videoElements.get(clip.id) ||
            rendererRef.current?.videoElements.get(clip.url);
          const isMediaWorking =
            existingEl instanceof HTMLVideoElement
              ? !(existingEl as any).error && existingEl.readyState >= 1
              : existingEl instanceof HTMLImageElement
                ? existingEl.complete && existingEl.naturalWidth > 0
                : false;
          if (isMediaWorking) {
            return;
          }

          try {
            const lookupId = clip.sourceMediaId || clip.id;
            const freshUrl = await getLiveMediaUrl(lookupId, clip.title || (clip as any).name);
            if (freshUrl) {
              clip.url = freshUrl;
              if (clip.type === "photo" && (!clip.thumbnail || clip.thumbnail.startsWith("blob:"))) {
                clip.thumbnail = freshUrl;
              }
              if (rendererRef.current) {
                rendererRef.current.videoElements.delete(clip.id);
                rendererRef.current.videoElements.delete(clip.url);
                rendererRef.current.preloadClip(clip);
                if (canvasRef.current) {
                  rendererRef.current.renderFrame(
                    projectRef.current,
                    currentTimeRef.current,
                    isPlaying,
                    boxWidthRef.current,
                    canvasHeightRef.current,
                  );
                }
              }
            }
          } catch (e) {}
        }
      });
    }
  }, [project.id]);

  // Instantly pause hardware decoders when playback stops
  useEffect(() => {
    if (!isPlaying && rendererRef.current) {
      rendererRef.current.isScrubbing = false;
      rendererRef.current.pauseAll();
    }
  }, [isPlaying]);

  // Render frame synchronously on timestamp, project, or paused state / dimension change before browser paint
  useIsomorphicLayoutEffect(() => {
    if (rendererRef.current && canvasRef.current) {
      if (rendererRef.current.canvas !== canvasRef.current) {
        rendererRef.current.setCanvas(canvasRef.current);
      }
      const effectiveBw = canvasBufferWidth ?? boxWidth;
      const effectiveBh = canvasBufferHeight ?? canvasHeight;
      const dimsChanged =
        lastDimsRef.current.w !== boxWidth ||
        lastDimsRef.current.h !== canvasHeight ||
        lastDimsRef.current.bw !== effectiveBw ||
        lastDimsRef.current.bh !== effectiveBh;
      lastDimsRef.current = {
        w: boxWidth,
        h: canvasHeight,
        bw: effectiveBw,
        bh: effectiveBh,
      };

      // When playing, the hardware animation loop in usePlaybackLoop renders frames at 60fps;
      // force a synchronous draw if the canvas CSS or backing buffer dimensions just changed
      // (e.g. fullscreen toggle or mobile dynamic DPR switch) so HTML5 canvas never flashes blank.
      if (isPlaying && !dimsChanged) {
        return;
      }
      // While actively resizing/dragging layout, skip clearing and re-rendering every sub-pixel.
      // CSS scales the existing canvas buffer butter-smooth without context clears or flickering!
      if (isResizing) {
        return;
      }

      const now = performance.now();
      const timeSinceLastRender = now - lastRenderTimeRef.current;
      lastRenderTimeRef.current = now;

      // When frames arrive in rapid succession while paused (< 80ms), user is actively scrubbing the timeline!
      // Set isScrubbing = true so background/cutout renders at lightweight preview resolution (60fps fluid).
      const isScrubbingActive = timeSinceLastRender < 80;
      rendererRef.current.isScrubbing = isScrubbingActive;

      rendererRef.current.renderFrame(
        project,
        currentTime,
        isPlaying,
        boxWidth,
        canvasHeight,
      );

      // Settle timer: Once user releases or stops scrubbing (100ms idle), automatically render in full pristine 1080p quality!
      if (scrubSettleTimerRef.current) {
        clearTimeout(scrubSettleTimerRef.current);
      }
      if (isScrubbingActive) {
        scrubSettleTimerRef.current = setTimeout(() => {
          if (rendererRef.current && !isPlayingRef.current) {
            rendererRef.current.isScrubbing = false;
            rendererRef.current.renderFrame(
              projectRef.current,
              currentTimeRef.current,
              false,
              boxWidthRef.current,
              canvasHeightRef.current,
            );
          }
        }, 100);
      }
    }
  }, [
    currentTime,
    project,
    isPlaying,
    boxWidth,
    canvasHeight,
    canvasBufferWidth,
    canvasBufferHeight,
    isResizing,
  ]);

  return {
    canvasRef,
    canvasBoxRef,
    rendererRef,
  };
}
