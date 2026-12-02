import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { getActiveVideoRenderer, pauseActiveVideoRenderer } from "../utils/videoRenderer";
import { pauseAllAudio } from "../components/Player/usePlayerAudioSync";
import { playheadCoordinator } from "../utils/playheadCoordinator";
import { cancelLiveSegmentation } from "../services/selfieSegmentationService";
import { setPlaybackActiveState } from "../utils/playbackTimeStore";

interface UsePlaybackLoopParams {
  isPlaying: boolean;
  setIsPlaying: (playing: boolean) => void;
  totalDuration: number;
  setCurrentTime: React.Dispatch<React.SetStateAction<number>>;
  currentTimeRef: React.MutableRefObject<number>;
}

const isMobileWebRuntime =
  Platform.OS === "web" &&
  typeof navigator !== "undefined" &&
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "");

const getNow = () =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

export function usePlaybackLoop({
  isPlaying,
  setIsPlaying,
  totalDuration,
  setCurrentTime,
  currentTimeRef,
}: UsePlaybackLoopParams) {
  const animFrameRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);
  const lastReactUpdateRef = useRef<number>(0);
  const currentPosRef = useRef<number>(currentTimeRef.current || 0);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const totalDurationRef = useRef(totalDuration);
  totalDurationRef.current = totalDuration;
  const setIsPlayingRef = useRef(setIsPlaying);
  setIsPlayingRef.current = setIsPlaying;
  const setCurrentTimeRef = useRef(setCurrentTime);
  setCurrentTimeRef.current = setCurrentTime;

  useEffect(() => {
    if (!isPlaying || totalDuration <= 0) {
      setPlaybackActiveState(false);
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      return;
    }

    setPlaybackActiveState(true);

    // Initialize playhead start position from external ref
    currentPosRef.current = currentTimeRef.current || 0;
    lastTimeRef.current = getNow();
    lastReactUpdateRef.current = getNow();
    let lastCommittedLoopTime = currentPosRef.current;
    let lastRendererDrawTime = 0;

    const loop = (now: number) => {
      if (!isPlayingRef.current || totalDurationRef.current <= 0) {
        if (animFrameRef.current !== null) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }
        return;
      }

      // Instantaneous seek response: accept external timeline seek or frame step without 400ms deadband
      const externalTime = currentTimeRef.current || 0;
      if (Math.abs(externalTime - lastCommittedLoopTime) > 0.005) {
        currentPosRef.current = externalTime;
        lastCommittedLoopTime = externalTime;
      }

      const currentTimeStamp = typeof now === "number" ? now : getNow();
      const rawDelta = (currentTimeStamp - (lastTimeRef.current || currentTimeStamp)) / 1000;
      const delta = Math.min(0.1, Math.max(0.0005, rawDelta));
      lastTimeRef.current = currentTimeStamp;

      const nextTime = currentPosRef.current + delta;

      if (nextTime >= totalDurationRef.current) {
        currentPosRef.current = 0;
        currentTimeRef.current = 0;
        lastCommittedLoopTime = 0;
        playheadCoordinator.notify(0);
        if (animFrameRef.current !== null) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }
        pauseActiveVideoRenderer();
        pauseAllAudio();
        cancelLiveSegmentation();
        setIsPlayingRef.current(false);
        setCurrentTimeRef.current(0);
        return;
      }

      currentPosRef.current = nextTime;
      currentTimeRef.current = nextTime;
      lastCommittedLoopTime = nextTime;
      playheadCoordinator.notify(nextTime);

      // Cap mobile web renderer draws at ~60fps on 120Hz displays so GPU texture uploads keep up smoothly
      const renderer = getActiveVideoRenderer();
      if (renderer && renderer.onFrameNeeded) {
        if (!isMobileWebRuntime || currentTimeStamp - lastRendererDrawTime >= 15) {
          lastRendererDrawTime = currentTimeStamp;
          renderer.onFrameNeeded();
        }
      }

      // Keep the native preview and timeline responsive without invalidating
      // the full editor tree on every display frame. The playhead coordinator
      // above continues to receive every animation frame.
      const reactUpdateInterval =
        Platform.OS === "web"
          ? (isMobileWebRuntime ? 1000 / 10 : 1000 / 15)
          : 1000 / 12;
      if (currentTimeStamp - lastReactUpdateRef.current >= reactUpdateInterval) {
        lastReactUpdateRef.current = currentTimeStamp;
        setCurrentTimeRef.current(nextTime);
      }

      animFrameRef.current = requestAnimationFrame(loop);
    };

    animFrameRef.current = requestAnimationFrame(loop);

    return () => {
      setPlaybackActiveState(false);
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      cancelLiveSegmentation();
      // On stop, ensure exact final playhead is committed to React state and coordinator
      playheadCoordinator.notify(currentPosRef.current);
      setCurrentTimeRef.current(currentPosRef.current);
    };
  }, [isPlaying, totalDuration, currentTimeRef]);
}
