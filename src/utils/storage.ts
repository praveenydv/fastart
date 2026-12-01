// Universal Multi-Platform Storage and Persistence Engine (TypeScript)
// Seamless persistent data support across Web (localStorage) and Mobile (expo-file-system)
import { Platform } from 'react-native';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import {
  persistProjectsToIndexedDB,
  loadProjectsFromIndexedDB,
} from './largeMediaStorage';
import {
  createDefaultProject,
  computeTotalDuration,
  FastArtProject,
  AspectRatio,
  Resolution,
  FPS,
} from '../types/project';
import { cleanAndSortMaskKeyframes } from './keyframeEngine';

// Storage keys
export const PROJECTS_STORAGE_KEY = '@fastart_projects_v2';
export const LEGACY_PROJECTS_KEY = '@fastart_projects_v1';
export const SETTINGS_STORAGE_KEY = '@fastart_settings_v1';
export const NOTIFICATIONS_STORAGE_KEY = '@fastart_notifications_v1';
export const LAST_SESSION_STORAGE_KEY = '@fastart_last_session_v2';
export const UPLOADED_MEDIA_KEY = '@fastart_uploaded_media_v2';
export const UPLOADED_AUDIO_KEY = '@fastart_uploaded_audio_v2';
export const CAPTION_SETTINGS_KEY = '@fastart_caption_settings_v1';

// In-memory cache for synchronous instant lookups
let memoryStore: Record<string, string | null> = {};
let isStorageInitialized = Platform.OS === 'web';
let syncTimer: any = null;

// Determine native documents directory safely
const getNativeFilePath = (): string | null => {
  if (Platform.OS === 'web') return null;
  try {
    const dir = FileSystemLegacy.documentDirectory;
    if (dir) {
      return `${dir}fastart_persistent_store_v2.json`;
    }
  } catch (e) {
    // Ignore in unsupported environments
  }
  return null;
};

let isSyncingDisk = false;

// Schedule debounced background write to mobile native flash storage
const scheduleNativeDiskSync = () => {
  if (Platform.OS === 'web') return;
  if (syncTimer) clearTimeout(syncTimer);

  syncTimer = setTimeout(async () => {
    if (isSyncingDisk) {
      scheduleNativeDiskSync();
      return;
    }
    const targetFile = getNativeFilePath();
    if (!targetFile) return;

    try {
      isSyncingDisk = true;
      const payload = JSON.stringify(memoryStore);
      await FileSystemLegacy.writeAsStringAsync(targetFile, payload);
    } catch (err) {
      console.warn('FastArt native storage disk sync error:', err);
    } finally {
      isSyncingDisk = false;
    }
  }, 1200);
};

// Initialize storage engine on app start (IndexedDB on Web, Disk File on Mobile)
export const initNativeStorageAsync = async (): Promise<boolean> => {
  if (Platform.OS === 'web') {
    try {
      const raw = getStorageItem(PROJECTS_STORAGE_KEY);
      const idbData = await loadProjectsFromIndexedDB();
      if (idbData && idbData !== '[]') {
        if (!raw || raw === '[]') {
          setStorageItem(PROJECTS_STORAGE_KEY, idbData);
        } else {
          try {
            const parsedRaw = JSON.parse(raw);
            const parsedIdb = JSON.parse(idbData);
            if (Array.isArray(parsedRaw) && Array.isArray(parsedIdb)) {
              const rawMaxUpdate = Math.max(...parsedRaw.map((p: any) => p.updatedAt || 0), 0);
              const idbMaxUpdate = Math.max(...parsedIdb.map((p: any) => p.updatedAt || 0), 0);
              if (idbMaxUpdate > rawMaxUpdate) {
                setStorageItem(PROJECTS_STORAGE_KEY, idbData);
              }
            }
          } catch {}
        }
      }
    } catch (err) {
      console.warn('FastArt web IndexedDB backup restoration warning:', err);
    } finally {
      cachedProjectsList = null;
      isStorageInitialized = true;
    }
    return true;
  }

  const targetFile = getNativeFilePath();
  if (!targetFile) {
    isStorageInitialized = true;
    return true;
  }

  try {
    const fileInfo = await FileSystemLegacy.getInfoAsync(targetFile);
    if (fileInfo.exists) {
      const raw = await FileSystemLegacy.readAsStringAsync(targetFile);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          // Merge disk data into memory store
          memoryStore = { ...parsed, ...memoryStore };
        }
      }
    }
  } catch (err) {
    console.warn('FastArt native disk load warning:', err);
  } finally {
    isStorageInitialized = true;
  }

  return true;
};

// Low-level synchronous get
export const getStorageItem = (key: string): string | null => {
  if (memoryStore[key] !== undefined) {
    return memoryStore[key];
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const val = window.localStorage.getItem(key);
      memoryStore[key] = val;
      return val;
    }
  } catch (e) {
    // Graceful fallback
  }
  return null;
};

const stripHeavyClipFieldsForQuota = (c: any) => {
  if (!c || typeof c !== 'object') return c;
  const next: any = {
    ...c,
    thumbnail: c.thumbnail && c.thumbnail.length < 500 ? c.thumbnail : undefined,
  };
  if (next.customLut && next.customLut.data) {
    const { data: _ignoredData, ...lutMeta } = next.customLut;
    next.customLut = lutMeta;
  }
  return next;
};

// Low-level synchronous set
export const setStorageItem = (key: string, value: string): void => {
  memoryStore[key] = value;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
    if (Platform.OS !== 'web') {
      scheduleNativeDiskSync();
    }
  } catch (e) {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage && key === PROJECTS_STORAGE_KEY) {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) {
          const lean = parsed.map((p) => ({
            ...p,
            thumbnailUrl: (p.thumbnailUrl && p.thumbnailUrl.length < 500) ? p.thumbnailUrl : undefined,
            customLut: p.customLut?.data ? { ...p.customLut, data: undefined } : p.customLut,
            tracks: {
              ...p.tracks,
              video: (p.tracks?.video || []).map(stripHeavyClipFieldsForQuota),
              effects: (p.tracks?.effects || []).map(stripHeavyClipFieldsForQuota),
              filters: (p.tracks?.filters || []).map(stripHeavyClipFieldsForQuota),
            },
            assets: (p.assets || []).map(stripHeavyClipFieldsForQuota),
          }));
          window.localStorage.setItem(key, JSON.stringify(lean));
        }
      } catch (innerErr) {
        console.warn('FastArt localStorage quota fallback failed:', innerErr);
      }
    }
  }
};

// Low-level synchronous remove
export const removeStorageItem = (key: string): void => {
  memoryStore[key] = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
    if (Platform.OS !== 'web') {
      scheduleNativeDiskSync();
    }
  } catch (e) {}
};

// --- Last Edit Session Persistence ---
export interface LastEditSession {
  projectId: string;
  currentTime: number;
  zoom?: number;
  selectedClipId?: string | null;
  updatedAt: number;
}

export const loadLastSession = (): LastEditSession | null => {
  try {
    const raw = getStorageItem(LAST_SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.projectId) {
        return parsed;
      }
    }
  } catch (e) {}
  return null;
};

let lastSavedSessionSignature = '';

export const saveLastSession = (session: LastEditSession): void => {
  try {
    const signature = `${session.projectId}|${session.currentTime}|${session.zoom ?? ''}|${session.selectedClipId ?? ''}`;
    if (signature === lastSavedSessionSignature) return;
    lastSavedSessionSignature = signature;
    setStorageItem(LAST_SESSION_STORAGE_KEY, safeJsonStringify(session));
  } catch (e) {}
};

/**
 * Safe JSON serializer with circular reference protection and stripping of Window/DOM elements
 */
export function safeJsonStringify(obj: any, indent?: number): string {
  try {
    const ancestors: any[] = [];
    return JSON.stringify(
      obj,
      function (this: any, key: string, value: any) {
        if (typeof value === 'function') return undefined;
        if (value instanceof Float32Array) {
          const arr = new Array<number>(value.length);
          for (let i = 0; i < value.length; i++) {
            arr[i] = Math.round(value[i] * 100000) / 100000;
          }
          return arr;
        }
        if (typeof value === 'object' && value !== null) {
          try {
            if (
              (typeof window !== 'undefined' && value === window) ||
              (typeof document !== 'undefined' && value === document) ||
              (typeof Node !== 'undefined' && value instanceof Node) ||
              (typeof Event !== 'undefined' && value instanceof Event) ||
              value?.constructor?.name === 'Window' ||
              value?.constructor?.name === 'HTMLVideoElement' ||
              value?.constructor?.name === 'HTMLCanvasElement' ||
              value?.constructor?.name === 'HTMLImageElement' ||
              value?.constructor?.name === 'HTMLAudioElement'
            ) {
              return undefined;
            }
          } catch {
            return undefined;
          }
          // Ancestor stack tracking: pop ancestors that are no longer in the current descent path
          while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
            ancestors.pop();
          }
          if (ancestors.includes(value)) {
            return undefined; // Genuine circular ancestor reference
          }
          ancestors.push(value);
        }
        return value;
      },
      indent,
    );
  } catch (e) {
    return Array.isArray(obj) ? '[]' : '{}';
  }
}

const normalizeCustomLut = (lut: any): any => {
  if (!lut || typeof lut !== 'object' || !lut.data) return lut;
  if (lut.data instanceof Float32Array) return lut;
  if (Array.isArray(lut.data)) {
    return { ...lut, data: new Float32Array(lut.data) };
  }
  if (typeof lut.data === 'object') {
    const keys = Object.keys(lut.data);
    if (keys.length > 0) {
      const f32 = new Float32Array(keys.length);
      for (let i = 0; i < keys.length; i++) {
        f32[i] = Number(lut.data[i] ?? lut.data[String(i)] ?? 0);
      }
      return { ...lut, data: f32 };
    }
  }
  return lut;
};

const sanitizeClip = (clip: any): any => {
  if (!clip || typeof clip !== 'object') return clip;
  const clean: any = {};
  for (const [k, v] of Object.entries(clip)) {
    if (
      k === 'window' ||
      k === 'view' ||
      k === 'target' ||
      k === 'currentTarget' ||
      k === 'nativeEvent' ||
      typeof v === 'function' ||
      (typeof window !== 'undefined' && v === window) ||
      (typeof document !== 'undefined' && v === document) ||
      (typeof Node !== 'undefined' && v instanceof Node) ||
      (typeof Event !== 'undefined' && v instanceof Event) ||
      (v as any)?.constructor?.name === 'Window' ||
      (v as any)?.constructor?.name === 'HTMLVideoElement' ||
      (v as any)?.constructor?.name === 'HTMLCanvasElement'
    ) {
      continue;
    }
    clean[k] = v;
  }

  if (clean.customLut) {
    clean.customLut = normalizeCustomLut(clean.customLut);
  }

  // Ensure mask keyframes are properly preserved, sorted, and mirrored across properties
  const rawMaskKfs = clean.maskKeyframes || clean.mask?.keyframes;
  if (Array.isArray(rawMaskKfs) && rawMaskKfs.length > 0) {
    const sorted = cleanAndSortMaskKeyframes(rawMaskKfs);
    clean.maskKeyframes = sorted;
    clean.mask = {
      ...(clean.mask || {}),
      keyframes: sorted,
    };
    if (clean.transform) {
      clean.transform = {
        ...clean.transform,
        mask: {
          ...(clean.transform.mask || {}),
          ...clean.mask,
          keyframes: sorted,
        },
      };
    }
  }

  return clean;
};

// Sanitize project to guarantee all tracks and properties are defined and free from circular references
const sanitizeProject = (proj: any): FastArtProject => {
  if (!proj || typeof proj !== 'object') return proj;
  const cleanProj: any = {};
  for (const [k, v] of Object.entries(proj)) {
    if (
      k === 'window' ||
      k === 'view' ||
      k === 'target' ||
      k === 'currentTarget' ||
      k === 'nativeEvent' ||
      typeof v === 'function' ||
      (typeof window !== 'undefined' && v === window) ||
      (typeof document !== 'undefined' && v === document) ||
      (typeof Node !== 'undefined' && v instanceof Node) ||
      (typeof Event !== 'undefined' && v instanceof Event) ||
      (v as any)?.constructor?.name === 'Window'
    ) {
      continue;
    }
    cleanProj[k] = v;
  }

  const tracks = cleanProj.tracks || {};
  const computedDur = computeTotalDuration(tracks);
  const duration = computedDur > 0 ? computedDur : (typeof cleanProj.duration === 'number' ? cleanProj.duration : 0);
  return {
    ...cleanProj,
    duration,
    id: cleanProj.id || 'proj-' + Date.now(),
    title: cleanProj.title || 'Untitled Project',
    aspectRatio: cleanProj.aspectRatio || '9:16',
    canvasBackground: cleanProj.canvasBackground || '#000000',
    customLut: cleanProj.customLut ? normalizeCustomLut(cleanProj.customLut) : undefined,
    resolution: cleanProj.resolution || '1080p',
    fps: cleanProj.fps || 30,
    currentTime: typeof cleanProj.currentTime === 'number' ? cleanProj.currentTime : 0,
    zoom: typeof cleanProj.zoom === 'number' ? cleanProj.zoom : 60,
    thumbnailUrl:
      cleanProj.thumbnailUrl ||
      tracks.video?.[0]?.thumbnail ||
      tracks.video?.[0]?.url,
    createdAt: cleanProj.createdAt || Date.now(),
    updatedAt: cleanProj.updatedAt || Date.now(),
    assets: Array.isArray(cleanProj.assets)
      ? cleanProj.assets
      : [
          ...(tracks.video || []).map((v: any) => ({
            id: v.sourceMediaId || v.id,
            sourceMediaId: v.sourceMediaId || v.id,
            title: v.title || 'Video Clip',
            type: v.type || 'video',
            url: v.url,
            thumbnail: v.thumbnail,
            duration: v.duration,
            importedAt: v.createdAt || cleanProj.createdAt || Date.now(),
          })),
          ...(tracks.audio || []).map((a: any) => ({
            id: a.sourceMediaId || a.id,
            sourceMediaId: a.sourceMediaId || a.id,
            title: a.title || 'Audio Clip',
            type: 'audio',
            url: a.url,
            duration: a.duration,
            importedAt: a.createdAt || cleanProj.createdAt || Date.now(),
          })),
        ].filter(
          (item, idx, arr) =>
            arr.findIndex(
              (x) => (x.sourceMediaId || x.id) === (item.sourceMediaId || item.id)
            ) === idx
        ),
    tracks: {
      video: Array.isArray(tracks.video) ? tracks.video.map(sanitizeClip) : [],
      audio: Array.isArray(tracks.audio) ? tracks.audio.map(sanitizeClip) : [],
      text: Array.isArray(tracks.text) ? tracks.text.filter((c: any) => !c.id?.startsWith('cap-')).map(sanitizeClip) : [],
      captions: Array.isArray(tracks.captions)
        ? tracks.captions.map(sanitizeClip)
        : Array.isArray(tracks.text)
          ? tracks.text.filter((c: any) => c.id?.startsWith('cap-')).map(sanitizeClip)
          : [],
      stickers: Array.isArray(tracks.stickers) ? tracks.stickers.map(sanitizeClip) : [],
      effects: Array.isArray(tracks.effects) ? tracks.effects.map(sanitizeClip) : [],
      filters: Array.isArray(tracks.filters) ? tracks.filters.map(sanitizeClip) : [],
    },
  };
};

// --- Projects Persistence with In-Memory Cache for 0ms operations ---
let cachedProjectsList: FastArtProject[] | null = null;

export const invalidateProjectsCache = (): void => {
  cachedProjectsList = null;
};

export const loadAllProjects = (): FastArtProject[] => {
  if (cachedProjectsList !== null) {
    return cachedProjectsList;
  }

  try {
    // 1. Try modern storage key
    let raw = getStorageItem(PROJECTS_STORAGE_KEY);

    // 2. Fallback to legacy key if needed
    if (!raw) {
      const legacyRaw = getStorageItem(LEGACY_PROJECTS_KEY);
      if (legacyRaw) {
        raw = legacyRaw;
        // Migrate to v2
        setStorageItem(PROJECTS_STORAGE_KEY, legacyRaw);
      }
    }

    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (parsed.length > 0) {
          const sanitizedList = parsed.map(sanitizeProject);
          cachedProjectsList = sanitizedList;
          return sanitizedList;
        }
        // User explicitly deleted all projects, return empty list
        cachedProjectsList = [];
        return [];
      }
    }
  } catch (err) {
    console.warn('Error loading projects:', err);
  }

  // Only create default project if storage is fully ready and truly no projects exist
  if (isStorageInitialized) {
    const initial = [createDefaultProject('Project 1')];
    saveAllProjects(initial);
    return initial;
  }

  return [];
};

export const saveAllProjects = (
  projects: FastArtProject[],
  skipSanitize = false,
): void => {
  try {
    const sanitized = skipSanitize ? projects : projects.map(sanitizeProject);
    cachedProjectsList = sanitized;
    const json = safeJsonStringify(sanitized);
    setStorageItem(PROJECTS_STORAGE_KEY, json);
    if (Platform.OS === 'web') {
      persistProjectsToIndexedDB(json).catch(() => {});
    }
  } catch (err) {
    console.warn('Error saving projects:', err);
  }
};

export const saveProject = (project: FastArtProject): FastArtProject => {
  const projects = loadAllProjects();
  const idx = projects.findIndex((p) => p.id === project.id);

  // Recalculate duration & auto thumbnail if available
  const sanitized = sanitizeProject(project);
  const updated: FastArtProject = {
    ...sanitized,
    updatedAt: Date.now(),
  };

  const nextProjects = [...projects];
  if (idx >= 0) {
    nextProjects[idx] = updated;
  } else {
    nextProjects.unshift(updated);
  }

  saveAllProjects(nextProjects, true);

  // Auto-record as last active session while preserving live playhead/zoom/selection for the active project
  const existingSession = loadLastSession();
  const isSameSessionProj = Boolean(existingSession && existingSession.projectId === updated.id);
  saveLastSession({
    projectId: updated.id,
    currentTime:
      isSameSessionProj && typeof existingSession?.currentTime === 'number'
        ? existingSession.currentTime
        : (updated.currentTime || 0),
    zoom:
      isSameSessionProj && typeof existingSession?.zoom === 'number'
        ? existingSession.zoom
        : (updated.zoom || 60),
    selectedClipId: isSameSessionProj ? existingSession?.selectedClipId : undefined,
    updatedAt: Date.now(),
  });

  return updated;
};

export const deleteProject = (projectId: string): FastArtProject[] => {
  const projects = loadAllProjects();
  const filtered = projects.filter((p) => p.id !== projectId);
  saveAllProjects(filtered, true);

  // Clean up persistent undo/redo history stacks for the deleted project
  removeStorageItem(`@fastart_hist_${projectId}`);
  removeStorageItem(`@fastart_redo_${projectId}`);
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(`@fastart_hist_${projectId}`);
      window.sessionStorage.removeItem(`@fastart_redo_${projectId}`);
    } catch {}
  }

  // Update last session if deleted project was active
  const lastSession = loadLastSession();
  if (lastSession && lastSession.projectId === projectId) {
    if (filtered.length > 0) {
      saveLastSession({
        projectId: filtered[0].id,
        currentTime: filtered[0].currentTime || 0,
        zoom: filtered[0].zoom || 60,
        updatedAt: Date.now(),
      });
    } else {
      removeStorageItem(LAST_SESSION_STORAGE_KEY);
    }
  }

  return filtered;
};

// --- Uploaded Media & Audio Persistence ---
export const loadUploadedMedia = (): any[] => {
  try {
    const raw = getStorageItem(UPLOADED_MEDIA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

export const saveUploadedMedia = (items: any[]): void => {
  try {
    setStorageItem(UPLOADED_MEDIA_KEY, safeJsonStringify(items));
  } catch (e) {}
};

export const deleteUploadedMedia = (id: string): any[] => {
  const list = loadUploadedMedia().filter((item) => item.id !== id);
  saveUploadedMedia(list);
  return list;
};

export const loadUploadedAudio = (): any[] => {
  try {
    const raw = getStorageItem(UPLOADED_AUDIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

export const saveUploadedAudio = (items: any[]): void => {
  try {
    setStorageItem(UPLOADED_AUDIO_KEY, safeJsonStringify(items));
  } catch (e) {}
};

export const deleteUploadedAudio = (id: string): any[] => {
  const list = loadUploadedAudio().filter((item) => item.id !== id);
  saveUploadedAudio(list);
  return list;
};

// --- Settings ---
export interface AppSettings {
  defaultResolution: Resolution;
  defaultFps: FPS;
  defaultAspectRatio: AspectRatio;
  autoAddEnding: boolean;
  magneticSnapping: boolean;
  hapticFeedback: boolean;
  hardwareAcceleration: boolean;
  cachedSizeMb: number;
  language: string;
  themePreset?: 'obsidian' | 'oled' | 'slate' | 'high_contrast';
  accentColor?: string;
  timelineTrackHeight?: 'compact' | 'standard' | 'expanded';
  pinnedTools?: string[];
}

export const defaultSettings: AppSettings = {
  defaultResolution: '1080p',
  defaultFps: 30,
  defaultAspectRatio: '9:16',
  autoAddEnding: false,
  magneticSnapping: true,
  hapticFeedback: true,
  hardwareAcceleration: true,
  cachedSizeMb: 142.8,
  language: 'English (US)',
  themePreset: 'obsidian',
  accentColor: '#00F2FE',
  timelineTrackHeight: 'standard',
  pinnedTools: ['split', 'speed', 'volume', 'animation', 'cutout', 'filters'],
};

export const loadSettings = (): AppSettings => {
  try {
    const raw = getStorageItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      return { ...defaultSettings, ...JSON.parse(raw) };
    }
  } catch (e) {}
  return defaultSettings;
};

export const saveSettings = (settings: Partial<AppSettings>): AppSettings => {
  try {
    const current = loadSettings();
    const updated = { ...current, ...settings };
    setStorageItem(SETTINGS_STORAGE_KEY, safeJsonStringify(updated));
    return updated;
  } catch (e) {
    return defaultSettings;
  }
};

export const clearAppCache = (): number => {
  try {
    saveSettings({ cachedSizeMb: 0.0 });
  } catch (e) {}
  return 0.0;
};

// --- Caption Style Settings Persistence ---
export interface CaptionSettings {
  presetId?: string;
  enableHighlight: boolean;
  highlightColor: string;
  highlightStyle: 'color' | 'box' | 'scale' | 'glow' | 'underline';
  autoEmoji?: boolean;
  fontSize: number;
  fontFamily: string;
  fontWeight: string;
  textColor: string;
  strokeColor: string;
  strokeWidth: number;
  backgroundColor: string;
  textEffect: string;
  animation: string;
  positionY: number;
  textAlign: 'center' | 'left' | 'right';
  uppercase: boolean;
  maxWordsPerCue: number;
  chunkMode: 'punchy' | 'balanced' | 'sentence';
}

export const defaultCaptionSettings: CaptionSettings = {
  presetId: 'custom',
  enableHighlight: true,
  highlightColor: '#FFE600',
  highlightStyle: 'color',
  autoEmoji: true,
  fontSize: 26,
  fontFamily: 'Impact, Arial Black, sans-serif',
  fontWeight: '900',
  textColor: '#FFE600',
  strokeColor: '#000000',
  strokeWidth: 4,
  backgroundColor: 'transparent',
  textEffect: '3d',
  animation: 'bounce',
  positionY: 82,
  textAlign: 'center',
  uppercase: true,
  maxWordsPerCue: 3,
  chunkMode: 'punchy',
};

export const loadCaptionSettings = (): CaptionSettings => {
  try {
    const raw = getStorageItem(CAPTION_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return { ...defaultCaptionSettings, ...parsed };
      }
    }
  } catch (e) {}
  return defaultCaptionSettings;
};

export const saveCaptionSettings = (settings: Partial<CaptionSettings>): CaptionSettings => {
  try {
    const current = loadCaptionSettings();
    const updated = { ...current, ...settings };
    setStorageItem(CAPTION_SETTINGS_KEY, safeJsonStringify(updated));
    return updated;
  } catch (e) {
    return defaultCaptionSettings;
  }
};

// --- Notifications ---
export interface AppNotification {
  id: string;
  title: string;
  message: string;
  body?: string;
  description?: string;
  timestamp: string;
  createdAt: number;
  unread: boolean;
  projectId?: string;
  projectTitle?: string;
  actionText?: string;
  actionType?: 'open_project' | 'navigate' | string;
  icon?: string;
  type?: 'success' | 'info' | 'warning' | 'error';
}

export const formatNotificationTime = (timestamp: number | string): string => {
  const time = typeof timestamp === 'number' ? timestamp : Date.now();
  const diffSec = Math.floor((Date.now() - time) / 1000);
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' });
};

// No hardcoded fake promo notifications; notifications reflect real project events
export const defaultNotifications: AppNotification[] = [];

export const loadNotifications = (): AppNotification[] => {
  try {
    const raw = getStorageItem(NOTIFICATIONS_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // Strip out old hardcoded dummy notifications
        const cleaned = parsed
          .filter(
            (n: any) =>
              n &&
              n.id !== 'notif-1' &&
              n.id !== 'notif-2' &&
              n.id !== 'notif-3' &&
              !n.title?.includes('Viral Phonk') &&
              !n.title?.includes('New Shaders') &&
              !n.title?.includes('Welcome to FastArt Pro')
          )
          .map((n: any) => ({
            id: n.id || 'notif-' + Date.now(),
            title: n.title || 'Notification',
            message: n.message || n.body || n.description || '',
            body: n.message || n.body || n.description || '',
            description: n.message || n.body || n.description || '',
            timestamp:
              n.timestamp ||
              (n.createdAt ? formatNotificationTime(n.createdAt) : 'Recently'),
            createdAt: typeof n.createdAt === 'number' ? n.createdAt : Date.now(),
            unread: n.unread !== false,
            projectId: n.projectId,
            projectTitle: n.projectTitle,
            actionText: n.actionText || (n.projectId ? 'Open Project' : undefined),
            actionType: n.actionType || (n.projectId ? 'open_project' : undefined),
            icon: n.icon || (n.projectId ? 'videocam' : 'notifications-outline'),
          }));

        if (cleaned.length !== parsed.length) {
          saveNotifications(cleaned);
        }
        return cleaned;
      }
    }
  } catch (e) {}

  return defaultNotifications;
};

export const saveNotifications = (notifs: AppNotification[]): void => {
  try {
    setStorageItem(NOTIFICATIONS_STORAGE_KEY, safeJsonStringify(notifs));
  } catch (e) {}
};

export const addNotification = (
  notif: Partial<AppNotification> & { title: string; message?: string; body?: string }
): AppNotification => {
  const current = loadNotifications();
  const now = Date.now();
  const msg = notif.message || notif.body || notif.description || '';
  const newNotif: AppNotification = {
    id: notif.id || 'notif-' + now + '-' + Math.random().toString(36).substring(2, 7),
    title: notif.title,
    message: msg,
    body: msg,
    description: msg,
    timestamp: notif.timestamp || formatNotificationTime(now),
    createdAt: notif.createdAt || now,
    unread: notif.unread !== undefined ? notif.unread : true,
    projectId: notif.projectId,
    projectTitle: notif.projectTitle,
    actionText: notif.actionText || (notif.projectId ? 'Open Project' : undefined),
    actionType: notif.actionType || (notif.projectId ? 'open_project' : undefined),
    icon: notif.icon || (notif.projectId ? 'videocam' : 'notifications-outline'),
  };

  const updated = [newNotif, ...current].slice(0, 50);
  saveNotifications(updated);

  if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent !== 'undefined'
  ) {
    try {
      window.dispatchEvent(
        new CustomEvent('fastart:notification_added', { detail: newNotif })
      );
    } catch (_) {}
  }

  return newNotif;
};

export const deleteNotification = (id: string): AppNotification[] => {
  const current = loadNotifications().filter((n) => n.id !== id);
  saveNotifications(current);
  if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent !== 'undefined'
  ) {
    try {
      window.dispatchEvent(
        new CustomEvent('fastart:notifications_changed', { detail: current })
      );
    } catch (_) {}
  }
  return current;
};

// --- Clean Export / Backup & Import All App Data ---
export interface FastArtBackupData {
  version: string;
  exportedAt: number;
  projects: FastArtProject[];
  settings: AppSettings;
  notifications: AppNotification[];
  uploadedMedia: any[];
  uploadedAudio: any[];
  lastSession: LastEditSession | null;
}

export const exportAllAppData = (): string => {
  const backup: FastArtBackupData = {
    version: '2.0.0',
    exportedAt: Date.now(),
    projects: loadAllProjects(),
    settings: loadSettings(),
    notifications: loadNotifications(),
    uploadedMedia: loadUploadedMedia(),
    uploadedAudio: loadUploadedAudio(),
    lastSession: loadLastSession(),
  };
  return JSON.stringify(backup, null, 2);
};

export const importAllAppData = (jsonStr: string): boolean => {
  try {
    const data = JSON.parse(jsonStr);
    if (!data || typeof data !== 'object') return false;

    if (Array.isArray(data.projects)) {
      saveAllProjects(data.projects);
    }
    if (data.settings && typeof data.settings === 'object') {
      saveSettings(data.settings);
    }
    if (Array.isArray(data.notifications)) {
      saveNotifications(data.notifications);
    }
    if (Array.isArray(data.uploadedMedia)) {
      saveUploadedMedia(data.uploadedMedia);
    }
    if (Array.isArray(data.uploadedAudio)) {
      saveUploadedAudio(data.uploadedAudio);
    }
    if (data.lastSession && typeof data.lastSession === 'object') {
      saveLastSession(data.lastSession);
    }
    return true;
  } catch (err) {
    console.error('FastArt data import error:', err);
    return false;
  }
};

export const resetAllAppData = (): void => {
  try {
    removeStorageItem(PROJECTS_STORAGE_KEY);
    removeStorageItem(LEGACY_PROJECTS_KEY);
    removeStorageItem(SETTINGS_STORAGE_KEY);
    removeStorageItem(NOTIFICATIONS_STORAGE_KEY);
    removeStorageItem(LAST_SESSION_STORAGE_KEY);
    removeStorageItem(UPLOADED_MEDIA_KEY);
    removeStorageItem(UPLOADED_AUDIO_KEY);
    memoryStore = {};
    if (Platform.OS !== 'web') {
      scheduleNativeDiskSync();
    }
  } catch (e) {}
};
