import { useState, useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";
import { FastArtProject } from "../types/project";
import {
  saveProject,
  getStorageItem,
  setStorageItem,
  removeStorageItem,
} from "../utils/storage";

function deepCloneFallback<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneFallback(item)) as unknown as T;
  }
  const copy: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (typeof v !== "function") {
      copy[k] = deepCloneFallback(v);
    }
  }
  return copy as T;
}

// Reuse immutable customLut Float32Array tables in memory without deep cloning 400KB arrays per undo edit.
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (ArrayBuffer.isView(value)) return value;
  if (typeof globalThis.structuredClone === "function") {
    try {
      return globalThis.structuredClone(value);
    } catch {
      return deepCloneFallback(value);
    }
  }
  return deepCloneFallback(value);
}

// High-performance structured clone of project snapshot without JSON.stringify/parse overhead
export function cloneProjectSnapshot(project: FastArtProject): FastArtProject {
  return deepClone(project);
}

function loadStack(key: string): FastArtProject[] {
  try {
    let raw = getStorageItem(key);
    if (!raw && typeof window !== "undefined" && window.sessionStorage) {
      raw = window.sessionStorage.getItem(key);
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

// Persist a compact undo slice (latest 3 states) to prevent storage thrashing while retaining recovery.
// On web, keep large stacks in sessionStorage so scarce 5MB mobile localStorage stays reserved for project saves.
function saveStack(key: string, stack: FastArtProject[]) {
  try {
    if (stack.length === 0) {
      removeStorageItem(key);
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.removeItem(key);
      }
    } else {
      // Omit large TypedArray LUT tables when serializing undo snapshots so storage stays lean.
      const serialized = JSON.stringify(stack.slice(-3), (_key, val) =>
        val instanceof Float32Array ? undefined : val,
      );
      const hasWebSessionStorage =
        Platform.OS === "web" &&
        typeof window !== "undefined" &&
        Boolean(window.sessionStorage);
      if (hasWebSessionStorage) {
        window.sessionStorage.setItem(key, serialized);
        if (serialized.length <= 80_000) {
          setStorageItem(key, serialized);
        } else {
          removeStorageItem(key);
        }
      } else {
        setStorageItem(key, serialized);
      }
    }
  } catch {}
}

interface UseProjectHistoryParams {
  projectRef: React.MutableRefObject<FastArtProject | null>;
  setProject: React.Dispatch<React.SetStateAction<FastArtProject | null>>;
  setProjects: React.Dispatch<React.SetStateAction<FastArtProject[]>>;
  projectId?: string;
}

export function useProjectHistory({
  projectRef,
  setProject,
  setProjects,
  projectId,
}: UseProjectHistoryParams) {
  const activeProjectId = projectId || projectRef.current?.id || "";
  const activeProjectRef = useRef(activeProjectId);

  const [historyStack, setHistoryStack] = useState<FastArtProject[]>(() =>
    activeProjectId ? loadStack(`@fastart_hist_${activeProjectId}`) : []
  );
  const [redoStack, setRedoStack] = useState<FastArtProject[]>(() =>
    activeProjectId ? loadStack(`@fastart_redo_${activeProjectId}`) : []
  );

  const pendingSaveTimerRef = useRef<any>(null);
  const pendingHistTimerRef = useRef<any>(null);
  const pendingRedoTimerRef = useRef<any>(null);
  const lastHistoryPushTimeRef = useRef<number>(0);
  const burstSnapshotRef = useRef<FastArtProject | null>(null);
  const hasPreviewChangesRef = useRef<boolean>(false);

  // Flush pending project save to disk immediately
  const flushPendingSave = useCallback(() => {
    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }
    if (projectRef.current) {
      saveProject(projectRef.current);
    }
  }, [projectRef]);

  // Clean up on unmount or beforeunload
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushPendingSave();
    };
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('beforeunload', handleBeforeUnload);
    }
    return () => {
      if (typeof window !== 'undefined' && window.removeEventListener) {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      }
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // Restore history across project navigation, page reloads, and close/reopen
  useEffect(() => {
    if (!activeProjectId) return;
    activeProjectRef.current = activeProjectId;
    const histKey = `@fastart_hist_${activeProjectId}`;
    const redoKey = `@fastart_redo_${activeProjectId}`;
    const savedHist = loadStack(histKey);
    const savedRedo = loadStack(redoKey);
    setHistoryStack(savedHist);
    setRedoStack(savedRedo);
  }, [activeProjectId]);

  // Persist undo stack to survive refresh, close, and reopen (debounced to avoid serializing during slider drags)
  useEffect(() => {
    if (!activeProjectId || activeProjectRef.current !== activeProjectId) return;
    if (pendingHistTimerRef.current) clearTimeout(pendingHistTimerRef.current);
    pendingHistTimerRef.current = setTimeout(() => {
      saveStack(`@fastart_hist_${activeProjectId}`, historyStack);
    }, 400);
    return () => {
      if (pendingHistTimerRef.current) clearTimeout(pendingHistTimerRef.current);
    };
  }, [activeProjectId, historyStack]);

  // Persist redo stack to survive refresh, close, and reopen (debounced)
  useEffect(() => {
    if (!activeProjectId || activeProjectRef.current !== activeProjectId) return;
    if (pendingRedoTimerRef.current) clearTimeout(pendingRedoTimerRef.current);
    pendingRedoTimerRef.current = setTimeout(() => {
      saveStack(`@fastart_redo_${activeProjectId}`, redoStack);
    }, 400);
    return () => {
      if (pendingRedoTimerRef.current) clearTimeout(pendingRedoTimerRef.current);
    };
  }, [activeProjectId, redoStack]);

  // Push state to undo stack with memory cap (max 20 snapshots) & debounced disk persistence
  const updateProjectWithHistory = useCallback((updatedProject: any) => {
    const current = projectRef.current;
    if (!current) return;
    if (
      !updatedProject ||
      typeof updatedProject !== "object" ||
      updatedProject.nativeEvent ||
      updatedProject.target ||
      (typeof Event !== "undefined" && updatedProject instanceof Event) ||
      (typeof window !== "undefined" && updatedProject === window) ||
      updatedProject.constructor?.name === "Window"
    ) {
      return;
    }
    const fullProject: FastArtProject = {
      ...current,
      ...(updatedProject || {}),
      tracks: updatedProject?.tracks ? updatedProject.tracks : current.tracks,
    };

    const now = Date.now();
    // Burst grouping: if calls occur within 400ms (e.g. dragging a slider),
    // retain the initial baseline snapshot so intermediate frames don't flood the undo stack
    if (now - lastHistoryPushTimeRef.current > 400 || !burstSnapshotRef.current) {
      burstSnapshotRef.current = cloneProjectSnapshot(current);
      setHistoryStack((prev) => [
        ...prev.slice(-20),
        burstSnapshotRef.current!,
      ]);
    }
    lastHistoryPushTimeRef.current = now;
    setRedoStack([]);

    // Update in-memory state and UI immediately (0ms latency, 120 FPS)
    projectRef.current = fullProject;
    setProject(fullProject);
    setProjects((prev) => prev.map((p) => (p.id === fullProject.id ? fullProject : p)));

    // Debounce expensive disk / localStorage writes so continuous slider moves never drop frames
    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
    }
    pendingSaveTimerRef.current = setTimeout(() => {
      pendingSaveTimerRef.current = null;
      if (projectRef.current) {
        saveProject(projectRef.current);
      }
    }, 300);
  }, [projectRef, setProject, setProjects]);

  // Transient live preview update: updates in-memory state without polluting undo history or saving to disk
  const updateProjectPreview = useCallback((updatedProject: any) => {
    const current = projectRef.current;
    if (!current) return;
    if (
      !updatedProject ||
      typeof updatedProject !== "object" ||
      updatedProject.nativeEvent ||
      updatedProject.target ||
      (typeof Event !== "undefined" && updatedProject instanceof Event) ||
      (typeof window !== "undefined" && updatedProject === window) ||
      updatedProject.constructor?.name === "Window"
    ) {
      return;
    }
    hasPreviewChangesRef.current = true;
    const fullProject: FastArtProject = {
      ...current,
      ...(updatedProject || {}),
      tracks: updatedProject?.tracks ? updatedProject.tracks : current.tracks,
    };
    projectRef.current = fullProject;
    setProject(fullProject);
  }, [projectRef, setProject]);

  // Commit changes made during a modal preview session:
  // Pushes the pre-modal snapshot to undo stack once, saves the current project, and clears redo stack.
  const commitPreview = useCallback((snapshot: FastArtProject, immediate: boolean = false) => {
    const current = projectRef.current;
    if (!current || current === snapshot || !hasPreviewChangesRef.current) {
      hasPreviewChangesRef.current = false;
      return;
    }
    hasPreviewChangesRef.current = false;
    setHistoryStack((prev) => [
      ...prev.slice(-20),
      cloneProjectSnapshot(snapshot),
    ]);
    setRedoStack([]);

    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }

    if (immediate) {
      if (projectRef.current) {
        const saved = saveProject(projectRef.current);
        setProjects((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
      }
    } else {
      pendingSaveTimerRef.current = setTimeout(() => {
        pendingSaveTimerRef.current = null;
        if (projectRef.current) {
          const saved = saveProject(projectRef.current);
          setProjects((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
        }
      }, 150);
    }
  }, [projectRef, setProjects]);

  // Discard preview changes: restores project to pre-modal snapshot without touching history stack
  const discardPreview = useCallback((snapshot: FastArtProject) => {
    hasPreviewChangesRef.current = false;
    const rollback = cloneProjectSnapshot(snapshot);
    projectRef.current = rollback;
    setProject(rollback);
    saveProject(rollback);
    setProjects((prev) => prev.map((p) => (p.id === rollback.id ? rollback : p)));
  }, [projectRef, setProject, setProjects]);

  const handleUndo = useCallback(() => {
    flushPendingSave();
    burstSnapshotRef.current = null;
    if (historyStack.length === 0) return;
    const current = projectRef.current;
    const prev = historyStack[historyStack.length - 1];
    setHistoryStack((s) => s.slice(0, -1));
    if (current) {
      setRedoStack((r) => [...r.slice(-20), cloneProjectSnapshot(current)]);
    }
    const saved = saveProject(prev);
    projectRef.current = saved;
    setProject(saved);
    setProjects((all) => all.map((p) => (p.id === saved.id ? saved : p)));
  }, [flushPendingSave, historyStack, projectRef, setProject, setProjects]);

  const handleRedo = useCallback(() => {
    flushPendingSave();
    burstSnapshotRef.current = null;
    if (redoStack.length === 0) return;
    const current = projectRef.current;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    if (current) {
      setHistoryStack((s) => [
        ...s.slice(-20),
        cloneProjectSnapshot(current),
      ]);
    }
    const saved = saveProject(next);
    projectRef.current = saved;
    setProject(saved);
    setProjects((all) => all.map((p) => (p.id === saved.id ? saved : p)));
  }, [flushPendingSave, redoStack, projectRef, setProject, setProjects]);

  const handleJumpToState = useCallback((targetIndex: number) => {
    flushPendingSave();
    burstSnapshotRef.current = null;
    if (targetIndex < 0 || targetIndex >= historyStack.length) return;
    const current = projectRef.current;
    const targetState = historyStack[targetIndex];
    
    // Everything after targetIndex moves to redoStack
    const remainingHistory = historyStack.slice(0, targetIndex);
    const statesToRedo = historyStack.slice(targetIndex + 1);
    if (current) {
      setRedoStack((r) => [...r, ...statesToRedo, cloneProjectSnapshot(current)].slice(-20));
    }
    setHistoryStack(remainingHistory);

    const saved = saveProject(targetState);
    projectRef.current = saved;
    setProject(saved);
    setProjects((all) => all.map((p) => (p.id === saved.id ? saved : p)));
  }, [flushPendingSave, historyStack, projectRef, setProject, setProjects]);

  return {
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
  };
}
