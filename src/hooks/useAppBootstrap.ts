import { useState, useEffect, useCallback } from "react";
import * as ExpoSplashScreen from "expo-splash-screen";
import {
  deleteMedia,
  cleanupOrphanedProjectStorage,
  isLiveBlobUrl,
  rehydrateProjectMedia,
  rehydrateProjectsMedia,
  setupAutoReconnectListener,
} from "../utils/largeMediaStorage";
import { restoreClipMasksFromStorage, restoreProjectCutoutMasks } from "../services/selfieSegmentationService";
import {
  FastArtProject,
  createDefaultProject,
} from "../types/project";
import { cloneProjectSnapshot } from "./useProjectHistory";
import {
  loadAllProjects,
  saveProject,
  deleteProject,
  loadSettings,
  saveSettings,
  loadNotifications,
  saveNotifications,
  addNotification,
  loadLastSession,
  saveLastSession,
  LastEditSession,
  AppSettings,
  AppNotification,
  initNativeStorageAsync,
} from "../utils/storage";
import { setMediaHasAudio } from "../utils/mediaAudioDetector";

const refreshProjectAudioPresence = (proj: any) => {
  if (!proj || !proj.tracks) return;
  (proj.tracks.video || []).forEach((v: any) => {
    if (v.url && v.type !== "photo" && !v.isEnding) {
      if (v.hasAudio === false) {
        delete v.hasAudio;
      }
      setMediaHasAudio(v.url, true);
      if (v.id) setMediaHasAudio(v.id, true);
      if (v.sourceMediaId) setMediaHasAudio(v.sourceMediaId, true);
    }
  });
  (proj.tracks.audio || []).forEach((a: any) => {
    if (a.url) {
      if (a.hasAudio === false) {
        delete a.hasAudio;
      }
      setMediaHasAudio(a.url, true);
      if (a.id) setMediaHasAudio(a.id, true);
      if (a.sourceMediaId) setMediaHasAudio(a.sourceMediaId, true);
    }
  });
};

interface UseAppBootstrapParams {
  route: any;
  navigate: (path: string, options?: any) => void;
  setCurrentTime: (time: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setSelectedClipId: (id: string | null) => void;
  setActiveModal: (modal: string | null) => void;
  setIsFullscreen: (full: boolean) => void;
  closeModal: () => void;
  setZoom?: (zoom: number) => void;
}

const projectHasUncachedBlobUrl = (proj: any): boolean => {
  if (!proj) return false;
  if (!isLiveBlobUrl(proj.thumbnailUrl)) return true;
  if (typeof proj.canvasBackground === "string" && proj.canvasBackground.startsWith("image:")) {
    if (!isLiveBlobUrl(proj.canvasBackground.slice("image:".length))) return true;
  }
  const vTracks = proj.tracks?.video || [];
  for (const c of vTracks) {
    if (!isLiveBlobUrl(c?.url) || !isLiveBlobUrl(c?.thumbnail)) return true;
  }
  const aTracks = proj.tracks?.audio || [];
  for (const c of aTracks) {
    if (!isLiveBlobUrl(c?.url)) return true;
  }
  return false;
};

export function useAppBootstrap({
  route,
  navigate,
  setCurrentTime,
  setIsPlaying,
  setSelectedClipId,
  setActiveModal,
  setIsFullscreen,
  closeModal,
  setZoom,
}: UseAppBootstrapParams) {
  const [projects, setProjects] = useState<FastArtProject[]>(() =>
    loadAllProjects(),
  );
  const [project, setProject] = useState<FastArtProject | null>(null);
  const [lastSession, setLastSession] = useState<LastEditSession | null>(() =>
    loadLastSession(),
  );
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    loadNotifications(),
  );

  const [isAppLoading, setIsAppLoading] = useState(true);
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashStatus, setSplashStatus] = useState("Initializing FastArt Studio...");

  // Load and hydrate projects, settings & notifications on startup
  useEffect(() => {
    let isMounted = true;
    if (settings) {
    }

    setSplashStatus("Connecting local workspace...");
    initNativeStorageAsync()
      .then(async () => {
        if (!isMounted) return;
        setSplashStatus("Loading projects & settings...");
        let projs = loadAllProjects();
        const currentSettings = loadSettings();
        const currentNotifs = loadNotifications();
        const session = loadLastSession();
        setSettings(currentSettings);
        setNotifications(currentNotifs);
        setLastSession(session);

        if (route.screen === "editor" && route.projectKey) {
          const key = route.projectKey;
          let matched = projs.find((p) => p.id === key);
          if (!matched) {
            const num = parseInt(key, 10);
            if (!isNaN(num) && num > 0 && num <= projs.length) {
              matched = projs[num - 1];
            }
          }
          if (!matched) {
            matched = projs.find(
              (p) =>
                p.id.toLowerCase() === key.toLowerCase() ||
                p.title.toLowerCase() === key.toLowerCase() ||
                p.title.toLowerCase().replace(/\s+/g, "-") === key.toLowerCase()
            );
          }
          if (matched) {
            if (!matched.title || /^proj[_-]\d+/i.test(matched.title) || matched.title === matched.id) {
              matched.title = "Project 1";
            }
            let readyProject = matched;
            try {
              const hydrated = await rehydrateProjectMedia(matched);
              if (!isMounted) return;
              if (hydrated) {
                readyProject = hydrated;
                if (hydrated !== matched) {
                  saveProject(hydrated);
                  projs = projs.map((p) => (p.id === hydrated.id ? hydrated : p));
                }
              }
            } catch {}
            setProjects(projs);
            setProject(readyProject);
            refreshProjectAudioPresence(readyProject);
            restoreProjectCutoutMasks(readyProject).catch(() => {});
            const resumeTime =
              session &&
              session.projectId === readyProject.id &&
              typeof session.currentTime === "number"
                ? session.currentTime
                : readyProject.currentTime || 0;
            setCurrentTime(resumeTime);
            setSelectedClipId(
              session && session.projectId === readyProject.id
                ? session.selectedClipId || null
                : null
            );
            if (setZoom) {
              const resumeZoom =
                session &&
                session.projectId === readyProject.id &&
                typeof session.zoom === "number"
                  ? session.zoom
                  : readyProject.zoom || 60;
              setZoom(resumeZoom);
            }
          } else {
            setProjects(projs);
          }
        } else {
          setProjects(projs);
        }

        // Lazy media rehydration: only rehydrate media library when on home screen to avoid startup I/O bottlenecks
        if (route.screen !== "editor") {
          rehydrateProjectsMedia(projs).then((hydratedProjs: any) => {
            if (isMounted && hydratedProjs) {
              setProjects(hydratedProjs);
            }
          });
        }

        setupAutoReconnectListener((lookupId, liveUrl) => {
          if (!isMounted) return;
          setProject((prev: any) => {
            if (!prev || !prev.tracks) return prev;
            let changed = false;
            const video = (prev.tracks.video || []).map((c: any) => {
              const match =
                c.sourceMediaId === lookupId ||
                c.id === lookupId ||
                (c.title && (c.title === lookupId || lookupId.includes(c.title))) ||
                (c.name && (c.name === lookupId || lookupId.includes(c.name)));
              if (match && (c.needsPermission || c.isMissing || c.url !== liveUrl)) {
                changed = true;
                return { ...c, url: liveUrl, isMissing: false, needsPermission: false };
              }
              return c;
            });
            const audio = (prev.tracks.audio || []).map((c: any) => {
              const match =
                c.sourceMediaId === lookupId ||
                c.id === lookupId ||
                (c.title && (c.title === lookupId || lookupId.includes(c.title))) ||
                (c.name && (c.name === lookupId || lookupId.includes(c.name)));
              if (match && (c.needsPermission || c.isMissing || c.url !== liveUrl)) {
                changed = true;
                return { ...c, url: liveUrl, isMissing: false, needsPermission: false };
              }
              return c;
            });
            if (!changed) return prev;
            const updated = { ...prev, tracks: { ...prev.tracks, video, audio } };
            saveProject(updated);
            return updated;
          });
        });

        setSplashStatus("Ready");
        setTimeout(() => {
          if (isMounted) {
            setIsAppLoading(false);
            ExpoSplashScreen.hideAsync().catch(() => {});
          }
        }, 300);
      })
      .catch((err) => {
        console.warn("Storage hydration error:", err);
        if (isMounted) {
          setIsAppLoading(false);
          ExpoSplashScreen.hideAsync().catch(() => {});
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Shared project activation + lazy blob rehydration helper (avoids mounting dead blob URLs)
  const activateProjectForEditor = useCallback(
    (target: FastArtProject) => {
      const needsHydration = projectHasUncachedBlobUrl(target);
      if (!needsHydration) {
        setProject(target);
        refreshProjectAudioPresence(target);
        restoreProjectCutoutMasks(target).catch(() => {});
      }
      rehydrateProjectMedia(target).then((hydrated: any) => {
        if (!hydrated) return;
        setProject(hydrated);
        refreshProjectAudioPresence(hydrated);
        if (hydrated !== target) {
          saveProject(hydrated);
          setProjects((prev) => prev.map((p) => (p.id === hydrated.id ? hydrated : p)));
        }
        restoreProjectCutoutMasks(hydrated).catch(() => {});
      });
    },
    [],
  );

  // Project management handlers
  const handleOpenProject = useCallback((id: string) => {
    const target = projects.find((p) => p.id === id);
    if (target) {
      activateProjectForEditor(target);
      const session = loadLastSession();
      const resumeTime =
        session &&
        session.projectId === target.id &&
        typeof session.currentTime === "number"
          ? session.currentTime
          : target.currentTime || 0;
      setCurrentTime(resumeTime);
      setSelectedClipId(
        session && session.projectId === target.id
          ? session.selectedClipId || null
          : null
      );
      if (setZoom) {
        const resumeZoom =
          session &&
          session.projectId === target.id &&
          typeof session.zoom === "number"
            ? session.zoom
            : target.zoom || 60;
        setZoom(resumeZoom);
      }
    }
    navigate(`/project/${id}`);
  }, [projects, navigate, setCurrentTime, setSelectedClipId, setZoom, activateProjectForEditor]);

  const handleCreateNewProject = useCallback(() => {
    const newProj = createDefaultProject(`Project ${projects.length + 1}`);
    newProj.aspectRatio = settings?.defaultAspectRatio || "9:16";
    newProj.resolution = settings?.defaultResolution || "1080p";
    newProj.fps = settings?.defaultFps || 30;

    saveProject(newProj);
    setProjects((prev) => [newProj, ...prev]);
    setProject(newProj);
    setCurrentTime(0);
    setIsPlaying(false);
    setSelectedClipId(null);
    navigate(`/project/${newProj.id}`);

    addNotification({
      title: "Project Created",
      message: `"${newProj.title}" is ready for editing.`,
      projectId: newProj.id,
      projectTitle: newProj.title,
      actionText: "Open in Editor",
      icon: "film-outline",
    });
  }, [projects.length, settings, navigate, setCurrentTime, setIsPlaying, setSelectedClipId]);

  const handleDuplicateProject = useCallback((id: string) => {
    const found = projects.find((p) => p.id === id);
    if (found) {
      const clone = {
        ...cloneProjectSnapshot(found),
        id: "proj-" + Date.now(),
        title: `${found.title} (Copy)`,
        updatedAt: Date.now(),
      };
      saveProject(clone);
      setProjects((prev) => [clone, ...prev]);

      addNotification({
        title: "Project Duplicated",
        message: `Created duplicate "${clone.title}".`,
        projectId: clone.id,
        projectTitle: clone.title,
        actionText: "Open Project",
        icon: "copy-outline",
      });
    }
  }, [projects]);

  const handleDeleteProject = useCallback((id: string) => {
    const target = projects.find((p) => p.id === id);
    const updated = deleteProject(id);
    setProjects(updated);
    if (project?.id === id) {
      setProject(null);
    }
    navigate("/", { replace: true });

    const candidateIds: string[] = [];
    if (target) {
      (target.assets || []).forEach((a: any) => {
        if (a?.id) candidateIds.push(String(a.id));
      });
      if (target.tracks) {
        (target.tracks.video || []).forEach((v: any) => {
          if (v?.id) candidateIds.push(String(v.id));
          if (v?.sourceMediaId) candidateIds.push(String(v.sourceMediaId));
        });
        (target.tracks.audio || []).forEach((a: any) => {
          if (a?.id) candidateIds.push(String(a.id));
          if (a?.sourceMediaId) candidateIds.push(String(a.sourceMediaId));
        });
      }
    }
    cleanupOrphanedProjectStorage(updated, candidateIds).catch(() => {
      candidateIds.forEach((cid) => deleteMedia(cid).catch(() => {}));
    });

    addNotification({
      title: "Project Deleted",
      message: `"${target?.title || "Project"}" was removed.`,
      icon: "trash-outline",
    });
  }, [projects, project?.id, navigate]);

  const handleRenameProject = useCallback((id: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const updated = projects.map((p) =>
      p.id === id ? { ...p, title: trimmed } : p,
    );
    setProjects(updated);
    const targetProj = updated.find((p) => p.id === id);
    if (targetProj) saveProject(targetProj);
    if (project?.id === id) {
      setProject((prev: any) => (prev ? { ...prev, title: trimmed } : null));
    }
  }, [projects, project?.id]);

  const handleUpdateSettings = useCallback((newSettings: any) => {
    const updated = saveSettings(newSettings);
    setSettings(updated);
  }, []);

  const handleReloadAllData = useCallback(() => {
    const projs = loadAllProjects();
    const currentSettings = loadSettings();
    const currentNotifs = loadNotifications();
    const currentSession = loadLastSession();
    setProjects(projs);
    setSettings(currentSettings);
    setNotifications(currentNotifs);
    setLastSession(currentSession);
    setProject(projs.length > 0 ? projs[0] : null);
  }, []);

  const handleMarkAllAsRead = useCallback(() => {
    const updated = notifications.map((n) => ({ ...n, unread: false }));
    setNotifications(updated);
    saveNotifications(updated);
  }, [notifications]);

  const handleClearAllNotifications = useCallback(() => {
    setNotifications([]);
    saveNotifications([]);
  }, []);

  const handleDeleteNotification = useCallback((id: string) => {
    const updated = notifications.filter((n) => n.id !== id);
    setNotifications(updated);
    saveNotifications(updated);
  }, [notifications]);

  const handleNotificationAction = useCallback((notification: AppNotification) => {
    const updated = notifications.map((n) =>
      n.id === notification.id ? { ...n, unread: false } : n,
    );
    setNotifications(updated);
    saveNotifications(updated);

    if (notification.projectId) {
      const target = projects.find((p) => p.id === notification.projectId);
      if (target) {
        setProject(target);
        setCurrentTime(0);
        setIsPlaying(false);
        setSelectedClipId(null);
        navigate(`/project/${target.id}`);
        return;
      }
    }

    if (projects.length > 0) {
      const target = project || projects[0];
      setProject(target);
      navigate(`/project/${target.id}`);
    } else {
      handleCreateNewProject();
    }
  }, [notifications, projects, project, navigate, setCurrentTime, setIsPlaying, setSelectedClipId, handleCreateNewProject]);

  const handleAutoCutGenerated = useCallback((newProj: FastArtProject) => {
    saveProject(newProj);
    setProjects((prev: any) => [newProj, ...prev]);
    setProject(newProj);
    setCurrentTime(0);
    setIsPlaying(false);
    setSelectedClipId(null);
    closeModal();
    navigate(`/project/${newProj.id}`);
  }, [navigate, setCurrentTime, setIsPlaying, setSelectedClipId, closeModal]);

  // Sync route and project selection
  useEffect(() => {
    if (projects.length === 0) return;

    if (route.screen === "editor") {
      const key = route.projectKey;
      if (!key) {
        navigate(`/project/${projects[0].id}`, { replace: true });
        return;
      }
      if (key === "new") {
        handleCreateNewProject();
        return;
      }

      let matched = projects.find((p) => p.id === key);
      if (!matched) {
        const num = parseInt(key, 10);
        if (!isNaN(num) && num > 0 && num <= projects.length) {
          matched = projects[num - 1];
        }
      }
      if (!matched) {
        matched = projects.find(
          (p) =>
            p.id.toLowerCase() === key.toLowerCase() ||
            p.title.toLowerCase() === key.toLowerCase() ||
            p.title.toLowerCase().replace(/\s+/g, "-") === key.toLowerCase(),
        );
      }

      if (matched) {
        if (!project || project.id !== matched.id) {
          activateProjectForEditor(matched);
          const session = loadLastSession();
          const resumeTime =
            session &&
            session.projectId === matched.id &&
            typeof session.currentTime === "number"
              ? session.currentTime
              : matched.currentTime || 0;
          setCurrentTime(resumeTime);
          setIsPlaying(false);
          setSelectedClipId(
            session && session.projectId === matched.id
              ? session.selectedClipId || null
              : null,
          );
        }
      } else {
        setProject(null);
      }

      if (route.tool) {
        setActiveModal(route.tool);
      }
    } else {
      setIsPlaying(false);
      setIsFullscreen(false);
    }
  }, [route.screen, route.projectKey, route.tool, projects, activateProjectForEditor]);

  return {
    projects,
    setProjects,
    project,
    setProject,
    lastSession,
    setLastSession,
    settings,
    setSettings,
    notifications,
    setNotifications,
    isAppLoading,
    setIsAppLoading,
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
  };
}
