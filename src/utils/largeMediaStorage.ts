// High-Performance Large Media Storage & Metadata Engine
// Handles gigabyte-scale video, 4K footage, and audio with IndexedDB & hardware decoder safety

import { Platform } from 'react-native';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import { Buffer } from 'buffer';

const DB_NAME = 'fastart_media_db';
const DB_VERSION = 5;
const STORE_MEDIA = 'media_files';
const STORE_MASKS = 'cutout_masks';
const STORE_PROJECTS = 'projects_data';

export interface StoredMediaRecord {
  id: string;
  name: string;
  type: 'video' | 'photo' | 'audio';
  mimeType: string;
  size: number;
  blob?: Blob;
  handle?: any; // FileSystemFileHandle for zero-duplication direct disk linking
  isLinked?: boolean;
  nativePath?: string;
  duration?: number;
  width?: number;
  height?: number;
  thumbnail?: string;
  createdAt: number;
}

// In-memory object URL cache to avoid redundant URL.createObjectURL allocations
const objectUrlCache = new Map<string, string>();

class BoundedBlobCache extends Map<string, Blob | File> {
  private maxSize: number;
  constructor(maxSize: number = 30) {
    super();
    this.maxSize = maxSize;
  }
  override set(key: string, value: Blob | File): this {
    if (this.has(key)) {
      this.delete(key);
    } else if (this.size >= this.maxSize) {
      const first = this.keys().next().value;
      if (first !== undefined) {
        this.delete(first);
      }
    }
    super.set(key, value);
    return this;
  }
}

// Direct in-memory blob cache by URL (bounded to 30 media items to prevent RAM exhaustion)
const blobByUrlCache = new BoundedBlobCache(30);
// Direct in-memory FileSystemFileHandle cache to preserve transient user activation gestures across reconnects
const memoryHandleCache = new Map<string, any>();

export function cacheMediaHandle(id: string, handle: any, name?: string): void {
  if (!handle) return;
  memoryHandleCache.set(id, handle);
  if (name) {
    memoryHandleCache.set(name, handle);
    memoryHandleCache.set(name.toLowerCase(), handle);
  }
}

interface GlobalMediaDbState {
  dbPromise: Promise<IDBDatabase> | null;
  activeDb: IDBDatabase | null;
  externallyDeleted: boolean;
}

const GLOBAL_MEDIA_DB_KEY = '__fastartMediaDbState__';

function getGlobalDbState(): GlobalMediaDbState {
  const root = globalThis as unknown as Record<string, GlobalMediaDbState | undefined>;
  if (!root[GLOBAL_MEDIA_DB_KEY]) {
    root[GLOBAL_MEDIA_DB_KEY] = { dbPromise: null, activeDb: null, externallyDeleted: false };
  }
  return root[GLOBAL_MEDIA_DB_KEY]!;
}

function resetGlobalDbState(externallyDeleted: boolean = false): void {
  const state = getGlobalDbState();
  state.dbPromise = null;
  inFlightGetAllMediaPromise = null;
  if (externallyDeleted) {
    state.externallyDeleted = true;
  }
  if (state.activeDb) {
    try {
      state.activeDb.close();
    } catch {}
    state.activeDb = null;
  }
}

function attachIndexedDBLifecycle(db: IDBDatabase): IDBDatabase {
  const state = getGlobalDbState();
  if (state.activeDb && state.activeDb !== db) {
    try {
      state.activeDb.close();
    } catch {}
  }
  state.activeDb = db;
  state.externallyDeleted = false;
  db.onversionchange = (event: IDBVersionChangeEvent) => {
    // When DevTools or deleteDatabase triggers deletion (newVersion === null),
    // immediately close the open connection and pause background re-opening.
    resetGlobalDbState(event.newVersion === null);
  };
  db.onclose = () => {
    state.dbPromise = null;
    if (state.activeDb === db) {
      state.activeDb = null;
    }
  };
  return db;
}

function getIndexedDB(allowRecreateAfterExternalDelete: boolean = false): Promise<IDBDatabase> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.indexedDB) {
    return Promise.reject(new Error('IndexedDB not supported in this environment'));
  }
  const state = getGlobalDbState();
  if (state.externallyDeleted) {
    if (!allowRecreateAfterExternalDelete) {
      return Promise.reject(new Error('IndexedDB database was deleted externally'));
    }
    state.externallyDeleted = false;
  }
  if (state.activeDb) {
    return Promise.resolve(state.activeDb);
  }
  if (!state.dbPromise) {
    state.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          const store = db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_MASKS)) {
          db.createObjectStore(STORE_MASKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        }
      };
      request.onblocked = () => {
        console.warn('[largeMediaStorage] IndexedDB open blocked by another open connection');
      };
      request.onsuccess = () => {
        const db = request.result;
        if (
          !db.objectStoreNames.contains(STORE_MEDIA) ||
          !db.objectStoreNames.contains(STORE_MASKS) ||
          !db.objectStoreNames.contains(STORE_PROJECTS)
        ) {
          db.close();
          const upgradeReq = indexedDB.open(DB_NAME, (db.version || 1) + 1);
          upgradeReq.onupgradeneeded = () => {
            const upDb = upgradeReq.result;
            if (!upDb.objectStoreNames.contains(STORE_MEDIA)) {
              const store = upDb.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
              store.createIndex('createdAt', 'createdAt', { unique: false });
            }
            if (!upDb.objectStoreNames.contains(STORE_MASKS)) {
              upDb.createObjectStore(STORE_MASKS, { keyPath: 'id' });
            }
            if (!upDb.objectStoreNames.contains(STORE_PROJECTS)) {
              upDb.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
            }
          };
          upgradeReq.onsuccess = () => resolve(attachIndexedDBLifecycle(upgradeReq.result));
          upgradeReq.onerror = () => resolve(attachIndexedDBLifecycle(db));
          return;
        }
        resolve(attachIndexedDBLifecycle(db));
      };
      request.onerror = () => {
        // Fallback: If version mismatch, open without version argument to safely read existing DB
        if (request.error?.name === 'VersionError') {
          const fallbackReq = indexedDB.open(DB_NAME);
          fallbackReq.onsuccess = () => resolve(attachIndexedDBLifecycle(fallbackReq.result));
          fallbackReq.onerror = () => {
            resetGlobalDbState();
            reject(fallbackReq.error);
          };
          return;
        }
        resetGlobalDbState();
        reject(request.error);
      };
    });
  }
  return state.dbPromise;
}

/**
 * Verifies or prompts user permission for a stored FileSystemFileHandle
 */
export async function verifyHandlePermission(handle: any): Promise<boolean> {
  if (!handle || typeof handle.queryPermission !== 'function') return false;
  try {
    const status = await handle.queryPermission({ mode: 'read' });
    if (status === 'granted') return true;
    if (status === 'prompt' && typeof handle.requestPermission === 'function') {
      const requestStatus = await handle.requestPermission({ mode: 'read' });
      return requestStatus === 'granted';
    }
  } catch (e) {
    console.warn('Handle permission check error:', e);
  }
  return false;
}

export interface WebMediaPickResult {
  file: File;
  handle?: any; // FileSystemFileHandle
  isLinked: boolean;
}

/**
 * Universal Web file picker:
 * - Prioritizes File System Access API (showOpenFilePicker): links directly to user's file location with 0 duplicate bytes!
 * - Fallbacks to HTML5 file input when unavailable (Safari, Firefox)
 */
export async function pickWebMedia(
  acceptTypes: 'all' | 'video' | 'photo' | 'audio' = 'all'
): Promise<WebMediaPickResult | null> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;

  // 1. Prioritize File System Access API (Zero-Duplication Local File Linking)
  if ('showOpenFilePicker' in window) {
    try {
      const acceptMap: Record<string, string[]> = {};
      if (acceptTypes === 'all' || acceptTypes === 'video') {
        acceptMap['video/*'] = ['.mp4', '.mov', '.webm', '.m4v', '.mkv'];
      }
      if (acceptTypes === 'all' || acceptTypes === 'photo') {
        acceptMap['image/*'] = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'];
      }
      if (acceptTypes === 'all' || acceptTypes === 'audio') {
        acceptMap['audio/*'] = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'];
      }

      const handles = await (window as any).showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Media Files',
            accept: acceptMap,
          },
        ],
      });

      if (handles && handles.length > 0) {
        const handle = handles[0];
        const file = await handle.getFile();
        cacheMediaHandle(file.name, handle);
        return { file, handle, isLinked: true };
      }
      return null;
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return null; // User cancelled dialog
      }
      console.warn('showOpenFilePicker error, falling back to input:', err);
    }
  }

  // 2. Standard HTML5 file picker fallback (must invoke click() synchronously inside user gesture for iOS Safari)
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    let accept = 'video/*,image/*,audio/*';
    if (acceptTypes === 'video') accept = 'video/*';
    else if (acceptTypes === 'photo') accept = 'image/*';
    else if (acceptTypes === 'audio') accept = 'audio/*';
    input.accept = accept;
    input.style.position = 'fixed';
    input.style.top = '-100px';
    input.style.left = '-100px';
    input.style.width = '1px';
    input.style.height = '1px';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';

    let settled = false;
    let focusTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      window.removeEventListener('focus', onWindowFocus);
      input.onchange = null;
      input.oncancel = null;
      if (input.parentNode) {
        try {
          input.parentNode.removeChild(input);
        } catch {}
      }
    };

    const finish = (result: WebMediaPickResult | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onWindowFocus = () => {
      // Fallback for iOS Safari versions that do not fire input.oncancel when picker is dismissed
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          finish(null);
        }
      }, 450);
    };

    input.onchange = () => {
      const file = input.files?.[0];
      if (file) {
        finish({ file, isLinked: false });
      } else {
        finish(null);
      }
    };

    input.oncancel = () => finish(null);

    if (document.body) {
      document.body.appendChild(input);
    }
    window.addEventListener('focus', onWindowFocus, { once: true });

    try {
      input.click();
    } catch {
      finish(null);
    }
  });
}

/**
 * On Mobile (iOS & Android): Copies media from ephemeral picker cache to the application's permanent Documents/media/ directory.
 * Survives app restarts, system cache cleanups, and device reboot.
 */
export async function persistNativeMediaCopy(
  sourceUri: string,
  id: string,
  fileName?: string
): Promise<string> {
  if (Platform.OS === 'web') return sourceUri;
  try {
    const FileSystemLegacy = await import('expo-file-system/legacy');
    const docDir = FileSystemLegacy.documentDirectory;
    if (!docDir) return sourceUri;

    const mediaDir = `${docDir}media/`;
    const dirInfo = await FileSystemLegacy.getInfoAsync(mediaDir);
    if (!dirInfo.exists) {
      await FileSystemLegacy.makeDirectoryAsync(mediaDir, { intermediates: true });
    }

    const cleanName = (fileName || 'media').replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = cleanName.includes('.') ? '' : '.mp4';
    const targetPath = `${mediaDir}${id}_${cleanName}${ext}`;

    const targetInfo = await FileSystemLegacy.getInfoAsync(targetPath);
    if (targetInfo.exists) {
      return targetPath;
    }

    await FileSystemLegacy.copyAsync({
      from: sourceUri,
      to: targetPath,
    });

    return targetPath;
  } catch (err) {
    console.warn('[largeMediaStorage] Failed to copy media on native:', err);
    return sourceUri;
  }
}

/**
 * Checks if a stored media record exists in IndexedDB and whether it has a handle or blob.
 */
export async function getStoredMediaStatus(
  id: string,
  hintName?: string
): Promise<{ exists: boolean; hasHandle: boolean; hasBlob: boolean; name?: string }> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') {
    return { exists: false, hasHandle: false, hasBlob: false };
  }
  try {
    const all = await getAllStoredMedia();
    let record =
      all.find(
        (r) =>
          r.id === id ||
          r.id.startsWith(id) ||
          id.startsWith(r.id) ||
          (hintName &&
            (r.name === hintName ||
              r.name.toLowerCase().includes(hintName.toLowerCase()) ||
              hintName.toLowerCase().includes(r.name.toLowerCase())))
      ) || null;

    if (!record && all.length === 1) {
      record = all[0];
    }

    if (!record) return { exists: false, hasHandle: false, hasBlob: false };
    return {
      exists: true,
      hasHandle: Boolean(record.handle),
      hasBlob: Boolean(record.blob),
      name: record.name,
    };
  } catch {
    return { exists: false, hasHandle: false, hasBlob: false };
  }
}

/**
 * Attempts to reconnect a linked media file using its existing FileSystemFileHandle without opening a file picker.
 * Called during a user interaction (gesture) so Chrome/WebKit permits querying/requesting permission.
 */
export async function reconnectLinkedMedia(
  mediaId: string,
  hintName?: string
): Promise<{ url: string; title: string } | null> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;

  // 1. FAST ZERO-DELAY IN-MEMORY PATH: Use handle directly from memoryHandleCache with active user gesture!
  const fastHandle =
    memoryHandleCache.get(mediaId) ||
    (hintName ? memoryHandleCache.get(hintName) : null) ||
    (hintName ? memoryHandleCache.get(hintName.toLowerCase()) : null);

  if (fastHandle) {
    try {
      let hasPerm = false;
      const permStatus =
        typeof fastHandle.queryPermission === 'function'
          ? await fastHandle.queryPermission({ mode: 'read' })
          : 'granted';

      if (permStatus === 'granted') {
        hasPerm = true;
      } else if (typeof fastHandle.requestPermission === 'function') {
        // Invoked immediately in the user gesture callback — guaranteed fresh activation!
        const reqStatus = await fastHandle.requestPermission({ mode: 'read' });
        hasPerm = reqStatus === 'granted';
      }

      if (hasPerm) {
        const file = await fastHandle.getFile();
        if (file) {
          const live = URL.createObjectURL(file);
          objectUrlCache.set(mediaId, live);
          objectUrlCache.set(live, live);
          blobByUrlCache.set(live, file);
          return { url: live, title: file.name || hintName || 'Media' };
        }
      }
    } catch (fastErr) {
      console.warn('[reconnectLinkedMedia] Fast memory handle check:', fastErr);
    }
  }

  // 2. Fallback path via IndexedDB query
  try {
    const db = await getIndexedDB();
    const all = await getAllStoredMedia();
    let record =
      all.find(
        (r) =>
          r.id === mediaId ||
          r.id.startsWith(mediaId) ||
          mediaId.startsWith(r.id) ||
          (hintName &&
            (r.name === hintName ||
              r.name.toLowerCase().includes(hintName.toLowerCase()) ||
              hintName.toLowerCase().includes(r.name.toLowerCase())))
      ) || null;

    if (!record && all.length === 1) {
      record = all[0];
    }

    if (!record) return null;

    if (record.handle) {
      cacheMediaHandle(record.id, record.handle, record.name);
    }

    // If record already has a blob, create and cache URL immediately
    if (record.blob) {
      const live = URL.createObjectURL(record.blob);
      objectUrlCache.set(mediaId, live);
      objectUrlCache.set(live, live);
      if (record.id) objectUrlCache.set(record.id, live);
      blobByUrlCache.set(live, record.blob);
      return { url: live, title: record.name };
    }

    if (!record.handle) return null;

    let hasPerm = false;
    try {
      const status = await record.handle.queryPermission({ mode: 'read' });
      if (status === 'granted') {
        hasPerm = true;
      } else if (typeof record.handle.requestPermission === 'function') {
        const req = await record.handle.requestPermission({ mode: 'read' });
        hasPerm = req === 'granted';
      }
    } catch (e) {
      console.warn('[reconnectLinkedMedia] Permission check:', e);
    }

    if (hasPerm) {
      const file = await record.handle.getFile();
      if (file) {
        const live = URL.createObjectURL(file);
        objectUrlCache.set(mediaId, live);
        objectUrlCache.set(live, live);
        if (record.id) objectUrlCache.set(record.id, live);
        blobByUrlCache.set(live, file);

        return { url: live, title: record.name };
      }
    }
  } catch (err) {
    console.warn('[reconnectLinkedMedia] Error reconnecting:', err);
  }
  return null;
}

/**
 * Relinks a missing or moved media file by selecting a new location from the user's filesystem.
 */
export async function relinkMediaFile(
  mediaId: string,
  type: 'all' | 'video' | 'photo' | 'audio' = 'all'
): Promise<{ url: string; title: string } | null> {
  const result = await pickWebMedia(type as any);
  if (!result) return null;

  const { file, handle } = result;
  const title = file.name.replace(/\.[^/.]+$/, '');
  const mediaType =
    type === 'all'
      ? file.type.startsWith('video')
        ? 'video'
        : file.type.startsWith('audio')
          ? 'audio'
          : 'photo'
      : type;

  const saved = await persistLargeMedia(file, mediaId, title, mediaType, {
    handle,
    isLinked: !!handle,
  });

  return { url: saved.url, title };
}

// Store a large media file (or linked FileSystemFileHandle) safely in IndexedDB
export async function persistLargeMedia(
  fileOrBlob: Blob | File,
  id: string,
  name: string,
  type: 'video' | 'photo' | 'audio',
  metadata?: {
    duration?: number;
    width?: number;
    height?: number;
    thumbnail?: string;
    handle?: any; // FileSystemFileHandle for zero-duplication linking
    nativePath?: string;
    isLinked?: boolean;
  }
): Promise<{ id: string; url: string; size: number; duration: number; thumbnail?: string; isLinked?: boolean; width?: number; height?: number }> {
  const mimeType = fileOrBlob.type || (type === 'video' ? 'video/mp4' : type === 'audio' ? 'audio/mpeg' : 'image/jpeg');
  const size = fileOrBlob.size;

  let duration = metadata?.duration || (type === 'video' ? 6.0 : type === 'audio' ? 10.0 : 4.0);
  let width = metadata?.width || (type === 'video' ? 1920 : 1080);
  let height = metadata?.height || (type === 'video' ? 1080 : 1920);
  let thumbnail = metadata?.thumbnail;

  // Extract real metadata if missing
  if (Platform.OS === 'web' && (!metadata || !metadata.duration)) {
    try {
      if (type === 'video') {
        const extracted = await extractVideoMetadata(fileOrBlob);
        duration = extracted.duration || duration;
        width = extracted.width || width;
        height = extracted.height || height;
        thumbnail = extracted.thumbnail || thumbnail;
      } else if (type === 'audio') {
        const extracted = await extractAudioMetadata(fileOrBlob);
        duration = extracted.duration || duration;
      } else if (type === 'photo') {
        const extracted = await extractImageMetadata(fileOrBlob);
        width = extracted.width || width;
        height = extracted.height || height;
        thumbnail = extracted.thumbnail || thumbnail;
      }
    } catch (e) {
      console.warn('Metadata extraction fallback:', e);
    }
  } else if (Platform.OS !== 'web' && type === 'video' && !thumbnail && typeof fileOrBlob === 'string') {
    try {
      const { getThumbnailAsync } = await import('expo-video-thumbnails');
      const thumb = await getThumbnailAsync(fileOrBlob, { time: 500 });
      thumbnail = thumb?.uri || thumbnail;
    } catch (e) {
      console.warn('Native thumbnail extraction fallback:', e);
    }
  }

  // Create or reuse object URL
  let liveUrl = objectUrlCache.get(id);
  if (!liveUrl) {
    liveUrl = URL.createObjectURL(fileOrBlob);
    objectUrlCache.set(id, liveUrl);
    objectUrlCache.set(liveUrl, liveUrl);
    blobByUrlCache.set(liveUrl, fileOrBlob);
  }

  const isLinked = !!metadata?.handle || metadata?.isLinked === true;
  if (metadata?.handle) {
    cacheMediaHandle(id, metadata.handle, name);
  }

  // Save to IndexedDB if on web
  if (Platform.OS === 'web' && typeof indexedDB !== 'undefined') {
    try {
      const db = await getIndexedDB(true);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        const store = tx.objectStore(STORE_MEDIA);
        const record: StoredMediaRecord = {
          id,
          name,
          type,
          mimeType,
          size,
          // Zero-duplication: For linked files with a disk handle, NEVER copy the giant blob into IndexedDB!
          // Only unlinked ephemeral files (clipboard / recordings) store a local blob.
          blob: isLinked ? undefined : fileOrBlob,
          handle: metadata?.handle,
          isLinked,
          nativePath: metadata?.nativePath,
          duration,
          width,
          height,
          thumbnail,
          createdAt: Date.now(),
        };
        const putReq = store.put(record);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      });
    } catch (err) {
      console.warn('IndexedDB persist warning (continuing with in-memory URL):', err);
    }
  }

  return { id, url: liveUrl, size, duration, thumbnail, isLinked, width, height };
}

// Retrieve live object URL for a media ID from IndexedDB
export async function getLiveMediaUrl(id: string, hintName?: string): Promise<string | null> {
  if (objectUrlCache.has(id)) {
    return objectUrlCache.get(id)!;
  }
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return null;

  try {
    const db = await getIndexedDB();
    let record = await new Promise<StoredMediaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });

    // Fallback: If not found by exact id, match against all records
    if (!record) {
      const all = await getAllStoredMedia();
      record =
        all.find(
          (r) =>
            r.id === id ||
            id.startsWith(r.id) ||
            r.id.startsWith(id) ||
            (hintName &&
              (r.name === hintName ||
                r.name.includes(hintName) ||
                hintName.includes(r.name)))
        ) || null;

      // Secondary fallback: case-insensitive name match or single media stored
      if (!record && all.length > 0) {
        if (hintName) {
          const hn = hintName.toLowerCase();
          record =
            all.find(
              (r) =>
                r.name.toLowerCase().includes(hn) ||
                hn.includes(r.name.toLowerCase())
            ) || null;
        }
        if (!record && all.length === 1) {
          record = all[0];
        }
      }
    }

    if (record) {
      // 1. Prioritize stored blob (instant, reliable, no user-gesture permission hurdle)
      if (record.blob) {
        const url = URL.createObjectURL(record.blob);
        objectUrlCache.set(id, url);
        objectUrlCache.set(url, url);
        if (record.id) {
          objectUrlCache.set(record.id, url);
        }
        blobByUrlCache.set(url, record.blob);
        return url;
      }

      // 2. Direct local disk handle
      if (record.handle) {
        try {
          const file = await record.handle.getFile();
          if (file) {
            const url = URL.createObjectURL(file);
            objectUrlCache.set(id, url);
            objectUrlCache.set(url, url);
            if (record.id) objectUrlCache.set(record.id, url);
            blobByUrlCache.set(url, file);

            // Cache blob into store only for non-linked media so linked files never duplicate on disk
            if (!record.isLinked) {
              try {
                const writeTx = db.transaction(STORE_MEDIA, 'readwrite');
                const writeStore = writeTx.objectStore(STORE_MEDIA);
                record.blob = file;
                writeStore.put(record);
              } catch {}
            }

            return url;
          }
        } catch (handleErr: any) {
          if (handleErr.name === 'NotAllowedError') {
            const granted = await verifyHandlePermission(record.handle);
            if (granted) {
              const file = await record.handle.getFile();
              if (file) {
                const url = URL.createObjectURL(file);
                objectUrlCache.set(id, url);
                objectUrlCache.set(url, url);
                if (record.id) objectUrlCache.set(record.id, url);
                blobByUrlCache.set(url, file);

                if (!record.isLinked) {
                  try {
                    const writeTx = db.transaction(STORE_MEDIA, 'readwrite');
                    const writeStore = writeTx.objectStore(STORE_MEDIA);
                    record.blob = file;
                    writeStore.put(record);
                  } catch {}
                }

                return url;
              }
            }
          }
          console.warn(`[largeMediaStorage] Linked file "${record.name}" could not be opened:`, handleErr);
          return null;
        }
      }
    }
  } catch (err) {
    console.warn('Failed to load media from IndexedDB:', err);
  }
  return null;
}

// Retrieve live File or Blob for a media ID from IndexedDB
export async function getLiveMediaBlob(id: string): Promise<Blob | File | null> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return null;
  try {
    const db = await getIndexedDB();
    const record = await new Promise<StoredMediaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });

    if (record?.blob) {
      return record.blob;
    }

    if (record?.handle) {
      try {
        const file = await record.handle.getFile();
        if (file) return file;
      } catch (err: any) {
        if (err.name === 'NotAllowedError') {
          const granted = await verifyHandlePermission(record.handle);
          if (granted) {
            const file = await record.handle.getFile();
            if (file) return file;
          }
        }
      }
    }

    return null;
  } catch (err) {
    console.warn('Failed to load media blob from IndexedDB:', err);
    return null;
  }
}

/** Zero-copy File/Blob resolver returning cached File handles or IndexedDB Blobs without materializing ArrayBuffers. */
export async function getMediaBlobDirect(
  url?: string,
  lookupId?: string,
): Promise<Blob | File | null> {
  if (Platform.OS !== 'web') return null;
  if (url && blobByUrlCache.has(url)) {
    return blobByUrlCache.get(url) || null;
  }
  if (lookupId) {
    const byId = await getLiveMediaBlob(lookupId);
    if (byId) return byId;
  }
  if (url && !url.startsWith('blob:') && !url.startsWith('data:') && !url.startsWith('http')) {
    const byUrlKey = await getLiveMediaBlob(url);
    if (byUrlKey) return byUrlKey;
  }
  return null;
}

// Robust multi-strategy ArrayBuffer loader for media (handles in-memory blob cache, blob URLs, XHR, and IndexedDB)
export async function getMediaBinaryBuffer(
  url: string,
  lookupId?: string,
  maxBytes: number = 16 * 1024 * 1024,
): Promise<ArrayBuffer | null> {
  if (!url && !lookupId) return null;

  // Never route native local media through fetch/XHR: React Native may buffer
  // the entire file before later size checks. Video preview uses native
  // streaming decoders, and waveform analysis is not worth loading a full
  // multi-GB source into the JS heap.
  if (
    Platform.OS !== 'web' &&
    url &&
    (url.startsWith('file:') || url.startsWith('content:') || url.startsWith('/'))
  ) {
    const cleanLower = url.split(/[?#]/, 1)[0].toLowerCase();
    if (/\.(mp4|mov|webm|m4v|3gp|mkv|ts)$/.test(cleanLower)) return null;
    try {
      const FileSystemLegacy = await import('expo-file-system/legacy');
      const fileInfo = await FileSystemLegacy.getInfoAsync(url);
      if (!fileInfo.exists || typeof fileInfo.size !== 'number' || fileInfo.size > maxBytes) {
        return null;
      }

      try {
        const { File } = await import('expo-file-system');
        const file = new File(url);
        const buffer = await file.arrayBuffer();
        if (buffer.byteLength > 0 && buffer.byteLength <= maxBytes) return buffer;
      } catch (_) {}

      const base64Data = await FileSystemLegacy.readAsStringAsync(url, {
        encoding: FileSystemLegacy.EncodingType.Base64,
      });
      if (!base64Data || base64Data.length > Math.ceil(maxBytes * 4 / 3) + 8) return null;
      const buffer = base64ToArrayBuffer(base64Data);
      return buffer.byteLength > 0 && buffer.byteLength <= maxBytes ? buffer : null;
    } catch (_) {
      return null;
    }
  }

  // 0. Direct in-memory Blob/File cache (0ms, 100% reliable, zero network/CORS failure)
  if (url && blobByUrlCache.has(url)) {
    try {
      const b = blobByUrlCache.get(url)!;
      if (b.size > maxBytes) return null;
      const buf = await b.arrayBuffer();
      if (buf && buf.byteLength > 0) return buf;
    } catch (_) {}
  }

  // 0b. Data URI base64 decoder
  if (url && url.startsWith('data:')) {
    try {
      const commaIdx = url.indexOf(',');
      if (commaIdx >= 0 && url.length - commaIdx - 1 <= Math.ceil(maxBytes * 4 / 3) + 8) {
        const base64 = url.slice(commaIdx + 1);
        const buf = base64ToArrayBuffer(base64);
        if (buf && buf.byteLength > 0 && buf.byteLength <= maxBytes) return buf;
      }
    } catch (_) {}
  }

  // 1. Try standard fetch if URL exists
  if (url) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const contentLength = Number(resp.headers.get('content-length'));
        if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
        const reader = resp.body?.getReader();
        if (reader) {
          const chunks: Uint8Array[] = [];
          let totalBytes = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
              await reader.cancel();
              return null;
            }
            chunks.push(value);
          }
          if (totalBytes > 0) {
            const merged = new Uint8Array(totalBytes);
            let offset = 0;
            for (const chunk of chunks) {
              merged.set(chunk, offset);
              offset += chunk.byteLength;
            }
            return merged.buffer;
          }
        } else if (Number.isFinite(contentLength) && contentLength > 0 && contentLength <= maxBytes) {
          const buf = await resp.arrayBuffer();
          if (buf.byteLength > 0 && buf.byteLength <= maxBytes) return buf;
        }
      }
    } catch (_) {}

    // 2. XMLHttpRequest fallback (Chrome and Safari permit XHR reading local blob: URLs even when fetch rejects)
    if (typeof XMLHttpRequest !== 'undefined') {
      try {
        const buf = await new Promise<ArrayBuffer | null>((resolve) => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.responseType = 'arraybuffer';
          xhr.onprogress = (event) => {
            if (event.loaded > maxBytes) xhr.abort();
          };
          xhr.onload = () => {
            if ((xhr.status === 200 || xhr.status === 0) && xhr.response?.byteLength <= maxBytes) {
              resolve(xhr.response);
            } else {
              resolve(null);
            }
          };
          xhr.onerror = () => resolve(null);
          xhr.onabort = () => resolve(null);
          xhr.send();
        });
        if (buf && buf.byteLength > 0 && buf.byteLength <= maxBytes) return buf;
      } catch (_) {}
    }
  }

  // 4. Retrieve directly from IndexedDB if lookupId is provided
  if (lookupId) {
    try {
      const blob = await getLiveMediaBlob(lookupId);
      if (blob) {
        if (blob.size > maxBytes) return null;
        const buf = await blob.arrayBuffer();
        if (buf && buf.byteLength > 0) return buf.slice(0);
      }
    } catch (_) {}
  }

  // 5. Try searching IndexedDB for matching record
  if (Platform.OS === 'web' && typeof indexedDB !== 'undefined') {
    try {
      const records = await getAllStoredMedia();
      for (const rec of records) {
        if (rec.id === lookupId || (lookupId && rec.id.includes(lookupId))) {
          if (!rec.blob || rec.blob.size > maxBytes) return null;
          const buf = await rec.blob.arrayBuffer();
          if (buf && buf.byteLength > 0) return buf.slice(0);
        }
      }
      if (records.length > 0 && records[0].blob) {
        if (records[0].blob.size > maxBytes) return null;
        const buf = await records[0].blob.arrayBuffer();
        if (buf && buf.byteLength > 0) return buf.slice(0);
      }
    } catch (_) {}
  }

  return null;
}

/**
 * High-speed pure JS base64 to ArrayBuffer converter
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) {
    lookup[chars.charCodeAt(i)] = i;
  }
  let len = base64.length;
  let bufferLength = base64.length * 0.75;
  if (base64[base64.length - 1] === '=') {
    bufferLength--;
    if (base64[base64.length - 2] === '=') {
      bufferLength--;
    }
  }
  const arrayBuffer = new ArrayBuffer(Math.max(0, Math.floor(bufferLength)));
  const bytes = new Uint8Array(arrayBuffer);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const enc1 = lookup[base64.charCodeAt(i)];
    const enc2 = lookup[base64.charCodeAt(i + 1)];
    const enc3 = lookup[base64.charCodeAt(i + 2)];
    const enc4 = lookup[base64.charCodeAt(i + 3)];
    bytes[p++] = (enc1 << 2) | (enc2 >> 4);
    if (base64[i + 2] !== '=') {
      bytes[p++] = ((enc2 & 15) << 4) | (enc3 >> 2);
    }
    if (base64[i + 3] !== '=') {
      bytes[p++] = ((enc3 & 3) << 6) | enc4;
    }
  }
  return arrayBuffer;
}

// Extract exact video duration, dimensions, and generate crisp lightweight thumbnail
export function extractVideoMetadata(
  fileOrBlob: Blob | File | string
): Promise<{ duration: number; width: number; height: number; thumbnail: string }> {
  return new Promise((resolve) => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') {
      return resolve({ duration: 6.0, width: 1920, height: 1080, thumbnail: '' });
    }

    const url = typeof fileOrBlob === 'string' ? fileOrBlob : URL.createObjectURL(fileOrBlob);
    const vid = document.createElement('video');
    vid.muted = true;
    vid.defaultMuted = true;
    vid.playsInline = true;
    vid.setAttribute('playsinline', 'true');
    vid.setAttribute('webkit-playsinline', 'true');
    vid.preload = 'metadata'; // Fast header-only load: avoids buffering the full multi-GB video
    vid.style.position = 'fixed';
    vid.style.top = '-9999px';
    vid.style.left = '-9999px';
    vid.style.width = '1px';
    vid.style.height = '1px';
    vid.style.opacity = '0';
    vid.style.pointerEvents = 'none';

    try {
      document.body.appendChild(vid);
    } catch (e) {}

    let resolved = false;
    let thumbTimer: any = null;
    let knownDuration = 0;
    let knownWidth = 1920;
    let knownHeight = 1080;

    const cleanup = () => {
      if (thumbTimer) clearTimeout(thumbTimer);
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
        if (vid.parentNode) {
          vid.parentNode.removeChild(vid);
        }
      } catch (e) {}
      if (typeof fileOrBlob !== 'string' && url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(url); } catch {}
      }
    };

    const finish = (duration: number, width: number, height: number, thumbnail = '') => {
      if (resolved) return;
      resolved = true;
      cleanup();
      const finalDuration = duration > 0 ? duration : (knownDuration > 0 ? knownDuration : 6.0);
      const finalWidth = width > 0 ? width : knownWidth;
      const finalHeight = height > 0 ? height : knownHeight;
      resolve({ duration: finalDuration, width: finalWidth, height: finalHeight, thumbnail });
    };

    // 15-second safety timeout for large 20+ minute or 4K video files
    const timeout = setTimeout(() => {
      const dur = vid.duration && isFinite(vid.duration) && vid.duration > 0
        ? Number(vid.duration.toFixed(2))
        : (knownDuration > 0 ? knownDuration : 6.0);
      finish(dur, vid.videoWidth || knownWidth, vid.videoHeight || knownHeight);
    }, 15000);

    const tryCaptureThumbnail = () => {
      let thumb = '';
      try {
        const vw = vid.videoWidth || 640;
        const vh = vid.videoHeight || 360;
        const thumbCanvas = document.createElement('canvas');
        const tw = Math.min(320, vw);
        const aspect = vw / (vh || 1);
        const th = Math.round(tw / aspect);
        thumbCanvas.width = tw;
        thumbCanvas.height = th;
        const ctx = thumbCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(vid, 0, 0, tw, th);
          thumb = thumbCanvas.toDataURL('image/jpeg', 0.7);
        }
      } catch (e) {}

      clearTimeout(timeout);
      finish(knownDuration, knownWidth, knownHeight, thumb);
    };

    vid.onloadedmetadata = () => {
      if (vid.videoWidth > 0) knownWidth = vid.videoWidth;
      if (vid.videoHeight > 0) knownHeight = vid.videoHeight;

      if (vid.duration && isFinite(vid.duration) && vid.duration > 0) {
        knownDuration = Number(vid.duration.toFixed(2));
      }

      // Handle Chromium infinite duration quirk for blob / streamed video
      if (vid.duration === Infinity) {
        vid.currentTime = 1e10;
        vid.ontimeupdate = () => {
          vid.ontimeupdate = null;
          if (vid.duration && isFinite(vid.duration) && vid.duration > 0) {
            knownDuration = Number(vid.duration.toFixed(2));
          }
          vid.currentTime = Math.min(0.5, Math.max(0, knownDuration * 0.05));
        };
        return;
      }

      if (knownDuration > 0) {
        // Thumbnail seek attempt with tight 2.5s timeout
        thumbTimer = setTimeout(() => {
          clearTimeout(timeout);
          finish(knownDuration, knownWidth, knownHeight, '');
        }, 2500);

        try {
          vid.currentTime = Math.min(0.5, Math.max(0, knownDuration * 0.05));
        } catch (e) {
          clearTimeout(timeout);
          finish(knownDuration, knownWidth, knownHeight, '');
        }
      }
    };

    vid.onseeked = () => {
      if (thumbTimer) clearTimeout(thumbTimer);
      tryCaptureThumbnail();
    };

    vid.onerror = () => {
      clearTimeout(timeout);
      if (thumbTimer) clearTimeout(thumbTimer);
      finish(knownDuration > 0 ? knownDuration : 6.0, knownWidth, knownHeight, '');
    };

    // Assign source to begin metadata loading
    vid.src = url;
  });
}

// Extract exact audio duration from file or blob
export function extractAudioMetadata(fileOrBlob: Blob | File | string): Promise<{ duration: number }> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve({ duration: 15.0 });

    const url = typeof fileOrBlob === 'string' ? fileOrBlob : URL.createObjectURL(fileOrBlob);
    const audio = new Audio();
    audio.preload = 'metadata';

    let resolved = false;
    const finish = (duration: number) => {
      if (resolved) return;
      resolved = true;
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch (e) {}
      if (typeof fileOrBlob !== 'string' && url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(url); } catch {}
      }
      resolve({ duration });
    };

    const timeout = setTimeout(() => {
      const dur = audio.duration && isFinite(audio.duration) && audio.duration > 0
        ? Number(audio.duration.toFixed(2))
        : 15.0;
      finish(dur);
    }, 15000);

    audio.onloadedmetadata = () => {
      clearTimeout(timeout);
      const dur = audio.duration && isFinite(audio.duration) && audio.duration > 0
        ? Number(audio.duration.toFixed(2))
        : 15.0;
      finish(dur);
    };

    audio.onerror = () => {
      clearTimeout(timeout);
      finish(15.0);
    };

    audio.src = url;
  });
}

// Extract image dimensions and generate a persistent lightweight base64 thumbnail
export function extractImageMetadata(
  fileOrBlob: Blob | File | string
): Promise<{ width: number; height: number; thumbnail: string }> {
  return new Promise((resolve) => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') {
      return resolve({ width: 1080, height: 1920, thumbnail: '' });
    }

    const url = typeof fileOrBlob === 'string' ? fileOrBlob : URL.createObjectURL(fileOrBlob);
    const img = new Image();

    let resolved = false;
    const finish = (width: number, height: number, thumbnail = '') => {
      if (resolved) return;
      resolved = true;
      if (typeof fileOrBlob !== 'string' && url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(url); } catch {}
      }
      resolve({ width, height, thumbnail });
    };

    const timeout = setTimeout(() => {
      finish(1080, 1920, '');
    }, 3000);

    img.onload = () => {
      clearTimeout(timeout);
      const w = img.naturalWidth || 1080;
      const h = img.naturalHeight || 1920;
      let thumb = '';
      try {
        const canvas = document.createElement('canvas');
        const aspect = (w || 1) / (h || 1);
        const targetW = Math.min(320, w);
        const targetH = Math.round(targetW / aspect);
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetW, targetH);
          thumb = canvas.toDataURL('image/jpeg', 0.85);
        }
      } catch (e) {}
      finish(w, h, thumb);
    };

    img.onerror = () => {
      clearTimeout(timeout);
      finish(1080, 1920, '');
    };

    img.src = url;
  });
}

// Delete media from IndexedDB & revoke live object URL
export async function deleteMedia(id: string): Promise<void> {
  const cachedUrl = objectUrlCache.get(id);
  if (cachedUrl) {
    try {
      URL.revokeObjectURL(cachedUrl);
    } catch (e) {}
    objectUrlCache.delete(id);
    blobByUrlCache.delete(cachedUrl);
  }

  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return;

  try {
    const db = await getIndexedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Failed to delete media from IndexedDB:', err);
  }
}

let inFlightGetAllMediaPromise: Promise<StoredMediaRecord[]> | null = null;

// Retrieve all stored media records from IndexedDB (coalescing concurrent startup scans)
export async function getAllStoredMedia(): Promise<StoredMediaRecord[]> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return [];
  if (inFlightGetAllMediaPromise) return inFlightGetAllMediaPromise;
  inFlightGetAllMediaPromise = (async () => {
    try {
      const db = await getIndexedDB();
      return await new Promise<StoredMediaRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readonly');
        const store = tx.objectStore(STORE_MEDIA);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = req.result || [];
          for (const r of list) {
            if (r.handle) {
              cacheMediaHandle(r.id, r.handle, r.name);
            }
          }
          resolve(list);
        };
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('Failed to get all stored media:', err);
      return [];
    } finally {
      inFlightGetAllMediaPromise = null;
    }
  })();
  return inFlightGetAllMediaPromise;
}

// Prune orphaned media records from IndexedDB to free disk space
export async function pruneUnusedMediaFiles(activeIds: Set<string>): Promise<number> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return 0;
  let deletedCount = 0;

  try {
    const db = await getIndexedDB();
    const allRecords = await new Promise<StoredMediaRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    for (const rec of allRecords) {
      if (!activeIds.has(rec.id)) {
        await deleteMedia(rec.id);
        deletedCount++;
      }
    }
  } catch (err) {
    console.warn('Failed to prune unused media files:', err);
  }

  return deletedCount;
}

// Prune orphaned cutout mask entries from IndexedDB to free storage
export async function pruneUnusedCutoutMasks(activeIds: Set<string>): Promise<number> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return 0;
  let deletedCount = 0;

  try {
    const db = await getIndexedDB();
    if (!db.objectStoreNames.contains(STORE_MASKS)) return 0;
    const keys = await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MASKS, 'readonly');
      const store = tx.objectStore(STORE_MASKS);
      const req = store.getAllKeys();
      req.onsuccess = () => resolve((req.result || []).map((k) => String(k)));
      req.onerror = () => reject(req.error);
    });

    const staleKeys = keys.filter((k) => !activeIds.has(k));
    if (staleKeys.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_MASKS, 'readwrite');
        const store = tx.objectStore(STORE_MASKS);
        for (const k of staleKeys) {
          store.delete(k);
          deletedCount++;
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    }
  } catch (err) {
    console.warn('Failed to prune unused cutout masks:', err);
  }

  return deletedCount;
}

/**
 * Deletes orphaned media blobs and cutout masks from IndexedDB when a project is deleted
 * while keeping any media/masks still referenced by remaining projects.
 */
export async function cleanupOrphanedProjectStorage(
  remainingProjects: any[],
  candidateIds: string[] = []
): Promise<void> {
  const activeIds = new Set<string>();
  for (const proj of remainingProjects || []) {
    if (!proj) continue;
    for (const asset of proj.assets || []) {
      if (asset?.id) activeIds.add(String(asset.id));
    }
    for (const v of proj.tracks?.video || []) {
      if (v?.id) activeIds.add(String(v.id));
      if (v?.sourceMediaId) activeIds.add(String(v.sourceMediaId));
    }
    for (const a of proj.tracks?.audio || []) {
      if (a?.id) activeIds.add(String(a.id));
      if (a?.sourceMediaId) activeIds.add(String(a.sourceMediaId));
    }
  }

  for (const cid of candidateIds) {
    if (cid && !activeIds.has(cid)) {
      await deleteMedia(cid).catch(() => {});
      await removeMasksRLE(cid).catch(() => {});
    }
  }

  if (Platform.OS === 'web') {
    await pruneUnusedMediaFiles(activeIds).catch(() => {});
    await pruneUnusedCutoutMasks(activeIds).catch(() => {});
  }
}

/**
 * Explicitly closes the singleton IndexedDB connection and deletes `fastart_media_db`.
 */
export async function deleteFastArtIndexedDB(): Promise<void> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') return;
  resetGlobalDbState(true);
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

// Estimate total storage used by media files in IndexedDB (in MB)
export async function estimateMediaStorageUsage(): Promise<{ totalBytes: number; count: number }> {
  if (Platform.OS !== 'web' || typeof indexedDB === 'undefined') {
    return { totalBytes: 0, count: 0 };
  }

  try {
    const db = await getIndexedDB();
    const records = await new Promise<StoredMediaRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    let totalBytes = 0;
    records.forEach((r) => {
      totalBytes += r.size || (r.blob ? r.blob.size : 0);
    });

    return { totalBytes, count: records.length };
  } catch (err) {
    console.warn('Failed to estimate media storage:', err);
    return { totalBytes: 0, count: 0 };
  }
}

export function isLiveBlobUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  if (!url.startsWith('blob:')) return true;
  return objectUrlCache.has(url);
}

// Rehydrate all dead blob URLs across video, photo, audio, background, and assets upon page refresh
export async function rehydrateProjectMedia(project: any): Promise<any> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return project;
  if (!project || !project.tracks) return project;

  // Pre-load all stored media records and cache handles / thumbnails in one pass
  const mediaThumbById = new Map<string, string>();
  try {
    const all = await getAllStoredMedia();
    for (const r of all) {
      if (r.handle) {
        cacheMediaHandle(r.id, r.handle, r.name);
      }
      if (r.thumbnail && !r.thumbnail.startsWith('blob:')) {
        mediaThumbById.set(r.id, r.thumbnail);
        if (r.name) mediaThumbById.set(r.name, r.thumbnail);
      }
    }
  } catch {}

  let hasChanges = false;
  const rehydratedUrlByMediaId = new Map<string, string>();

  const resolveThumb = (
    rawThumb: any,
    lookupId: string,
    titleOrName: string | undefined,
    type: string | undefined,
    liveUrl: string | undefined,
  ): string | undefined => {
    if (rawThumb && (!rawThumb.startsWith('blob:') || objectUrlCache.has(rawThumb))) {
      return rawThumb;
    }
    const storedThumb =
      mediaThumbById.get(lookupId) ||
      (titleOrName ? mediaThumbById.get(titleOrName) : undefined);
    if (storedThumb) return storedThumb;
    if (type === 'photo' && liveUrl) return liveUrl;
    return rawThumb && rawThumb.startsWith('blob:') ? undefined : rawThumb;
  };

  const updatedVideo = await Promise.all(
    (project.tracks.video || []).map(async (clip: any) => {
      const lookupId = clip.sourceMediaId || clip.id;
      const isBlob = clip.url && clip.url.startsWith('blob:');
      const isKnown = isBlob && objectUrlCache.has(clip.url);

      let clipResult = clip;
      if (!isKnown) {
        const freshUrl = await getLiveMediaUrl(lookupId, clip.title || clip.name);
        if (freshUrl && freshUrl !== clip.url) {
          hasChanges = true;
          rehydratedUrlByMediaId.set(lookupId, freshUrl);
          if (clip.id) rehydratedUrlByMediaId.set(clip.id, freshUrl);
          clipResult = {
            ...clip,
            sourceMediaId: clip.sourceMediaId || lookupId,
            url: freshUrl,
            isMissing: false,
            needsPermission: false,
            thumbnail: resolveThumb(
              clip.thumbnail,
              lookupId,
              clip.title || clip.name,
              clip.type,
              freshUrl,
            ),
          };
        } else if (!freshUrl && isBlob) {
          hasChanges = true;
          const status = await getStoredMediaStatus(lookupId, clip.title || clip.name);
          const safeThumb = resolveThumb(
            clip.thumbnail,
            lookupId,
            clip.title || clip.name,
            clip.type,
            undefined,
          );
          if (clip.isLinked || status.hasHandle || status.exists) {
            return {
              ...clip,
              thumbnail: safeThumb,
              isLinked: true,
              needsPermission: true,
              isMissing: false, // Guaranteed: linked files on user's disk are NEVER falsely marked missing!
              missingTitle: status.name || clip.title || clip.name,
            };
          }
          return {
            ...clip,
            thumbnail: safeThumb,
            isLinked: true,
            needsPermission: true,
            isMissing: false,
            missingTitle: clip.title || clip.name,
          };
        }
      } else {
        if (clip.url) {
          rehydratedUrlByMediaId.set(lookupId, clip.url);
          if (clip.id) rehydratedUrlByMediaId.set(clip.id, clip.url);
        }
        const repairedThumb = resolveThumb(
          clip.thumbnail,
          lookupId,
          clip.title || clip.name,
          clip.type,
          clip.url,
        );
        if (repairedThumb !== clip.thumbnail) {
          hasChanges = true;
          clipResult = { ...clipResult, thumbnail: repairedThumb };
        }
      }

      // Auto-heal clips where duration was previously defaulted to 6.0s due to the metadata bug
      if (clipResult.type === 'video' && clipResult.url && !clipResult.isMissing && !clipResult.needsPermission) {
        const isDefaultDuration = Math.abs((clipResult.duration || 0) - 6.0) < 0.05 && (clipResult.trimIn || 0) === 0;
        if (isDefaultDuration) {
          try {
            const meta = await extractVideoMetadata(clipResult.url);
            if (meta.duration && meta.duration > 6.1) {
              hasChanges = true;
              return {
                ...clipResult,
                duration: meta.duration,
                trimOut: meta.duration,
                mediaDuration: meta.duration,
              };
            }
          } catch (e) {}
        }
      }

      return clipResult;
    })
  );

  const updatedAudio = await Promise.all(
    (project.tracks.audio || []).map(async (clip: any) => {
      const lookupId = clip.sourceMediaId || clip.id;
      const isBlob = clip.url && clip.url.startsWith('blob:');
      const isKnown = isBlob && objectUrlCache.has(clip.url);

      if (!isKnown) {
        const freshUrl = await getLiveMediaUrl(lookupId, clip.title || clip.name);
        if (freshUrl && freshUrl !== clip.url) {
          hasChanges = true;
          rehydratedUrlByMediaId.set(lookupId, freshUrl);
          if (clip.id) rehydratedUrlByMediaId.set(clip.id, freshUrl);
          return {
            ...clip,
            sourceMediaId: clip.sourceMediaId || lookupId,
            url: freshUrl,
            isMissing: false,
            needsPermission: false,
          };
        } else if (!freshUrl && isBlob) {
          hasChanges = true;
          const status = await getStoredMediaStatus(lookupId, clip.title || clip.name);
          if (clip.isLinked || status.hasHandle || status.exists) {
            return {
              ...clip,
              isLinked: true,
              needsPermission: true,
              isMissing: false,
              missingTitle: status.name || clip.title || clip.name,
            };
          }
          return {
            ...clip,
            isLinked: true,
            needsPermission: true,
            isMissing: false,
            missingTitle: clip.title || clip.name,
          };
        }
      } else if (clip.url) {
        rehydratedUrlByMediaId.set(lookupId, clip.url);
        if (clip.id) rehydratedUrlByMediaId.set(clip.id, clip.url);
      }
      return clip;
    })
  );

  const updatedAssets = Array.isArray(project.assets)
    ? await Promise.all(
        project.assets.map(async (asset: any) => {
          const lookupId = asset.sourceMediaId || asset.id;
          const urlIsDeadBlob =
            asset.url && asset.url.startsWith('blob:') && !objectUrlCache.has(asset.url);
          let nextUrl = asset.url;
          if (urlIsDeadBlob) {
            nextUrl =
              rehydratedUrlByMediaId.get(lookupId) ||
              (await getLiveMediaUrl(lookupId, asset.title || asset.name)) ||
              asset.url;
          }
          const nextThumb = resolveThumb(
            asset.thumbnail,
            lookupId,
            asset.title || asset.name,
            asset.type,
            nextUrl,
          );
          if (nextUrl !== asset.url || nextThumb !== asset.thumbnail) {
            hasChanges = true;
            return { ...asset, url: nextUrl, thumbnail: nextThumb };
          }
          return asset;
        }),
      )
    : project.assets;

  let nextCanvasBackground = project.canvasBackground;
  const bgMediaId = project.canvasBackgroundMediaId;
  if (
    bgMediaId &&
    typeof nextCanvasBackground === 'string' &&
    nextCanvasBackground.startsWith('image:')
  ) {
    const bgUrl = nextCanvasBackground.slice('image:'.length);
    const isBlob = bgUrl.startsWith('blob:');
    const isKnown = isBlob && objectUrlCache.has(bgUrl);
    if (!isKnown) {
      const freshBgUrl = await getLiveMediaUrl(bgMediaId);
      if (freshBgUrl && freshBgUrl !== bgUrl) {
        hasChanges = true;
        nextCanvasBackground = `image:${freshBgUrl}`;
      }
    }
  }

  let nextThumbnailUrl = project.thumbnailUrl;
  if (
    nextThumbnailUrl &&
    typeof nextThumbnailUrl === 'string' &&
    nextThumbnailUrl.startsWith('blob:') &&
    !objectUrlCache.has(nextThumbnailUrl)
  ) {
    const firstClip = updatedVideo[0];
    nextThumbnailUrl =
      firstClip?.thumbnail ||
      (firstClip?.type === 'photo' ? firstClip.url : undefined);
    if (nextThumbnailUrl !== project.thumbnailUrl) {
      hasChanges = true;
    }
  }

  if (hasChanges) {
    return {
      ...project,
      thumbnailUrl: nextThumbnailUrl,
      canvasBackground: nextCanvasBackground,
      assets: updatedAssets,
      tracks: {
        ...project.tracks,
        video: updatedVideo,
        audio: updatedAudio,
      },
    };
  }

  return project;
}

export async function rehydrateProjectsMedia(projects: any[]): Promise<any[]> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return projects;
  return Promise.all(projects.map(rehydrateProjectMedia));
}

/**
 * Listens for the first user interaction to transparently query and reconnect any linked files
 * that Chrome held back permissions for during page load.
 */
export function setupAutoReconnectListener(
  onReconnected?: (lookupId: string, url: string) => void
) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  const tryReconnectAll = async () => {
    window.removeEventListener('click', tryReconnectAll, true);
    window.removeEventListener('keydown', tryReconnectAll, true);

    try {
      // 1. Fast in-memory handles reconnection directly with the active user gesture
      for (const [id, handle] of memoryHandleCache.entries()) {
        try {
          if (typeof handle.requestPermission === 'function') {
            const req = await handle.requestPermission({ mode: 'read' });
            if (req === 'granted') {
              const file = await handle.getFile();
              if (file) {
                const live = URL.createObjectURL(file);
                objectUrlCache.set(id, live);
                objectUrlCache.set(live, live);
                blobByUrlCache.set(live, file);
                if (onReconnected) onReconnected(id, live);
              }
            }
          }
        } catch {}
      }

      // 2. Also check all stored media in DB
      const all = await getAllStoredMedia();
      for (const record of all) {
        if (record.handle && !record.blob) {
          cacheMediaHandle(record.id, record.handle, record.name);
          const res = await reconnectLinkedMedia(record.id, record.name);
          if (res && onReconnected) {
            onReconnected(record.id, res.url);
          }
        }
      }
    } catch (e) {
      console.warn('[setupAutoReconnectListener] error:', e);
    }
  };

  window.addEventListener('click', tryReconnectAll, { capture: true, once: true });
  window.addEventListener('keydown', tryReconnectAll, { capture: true, once: true });
}

function getMobileMaskDir(): string {
  const base = FileSystemLegacy.cacheDirectory || FileSystemLegacy.documentDirectory || '';
  return `${base}fastart_masks/`;
}

async function ensureMobileMaskDir(): Promise<string> {
  const dir = getMobileMaskDir();
  try {
    const info = await FileSystemLegacy.getInfoAsync(dir);
    if (!info.exists) {
      await FileSystemLegacy.makeDirectoryAsync(dir, { intermediates: true });
    }
  } catch {}
  return dir;
}

export const CURRENT_CUTOUT_STORAGE_VERSION = 31;

/**
 * Persists compressed 8-bit RLE cutout masks and frame rate into IndexedDB (web) or filesystem cache (mobile)
 * for instant, persistent recovery.
 */
export async function persistMasksRLE(
  clipId: string,
  masks: Record<string, Uint8Array>,
  fps?: number,
  crop?: { dx: number; dy: number; dw: number; dh: number } | null,
): Promise<void> {
  if (!clipId || !masks) return;

  if (Platform.OS !== 'web') {
    try {
      const sanitized = clipId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = await ensureMobileMaskDir();
      const filePath = `${dir}${sanitized}.json`;
      const serializable: Record<string, string> = {};
      for (const [k, v] of Object.entries(masks)) {
        serializable[k] = Buffer.from(v).toString('base64');
      }
      await FileSystemLegacy.writeAsStringAsync(filePath, JSON.stringify({ masks: serializable, fps, crop, version: CURRENT_CUTOUT_STORAGE_VERSION }));
    } catch (e) {
      console.warn('[largeMediaStorage] Failed to persist mobile masks:', e);
    }
    return;
  }

  if (typeof window === 'undefined') return;
  try {
    const db = await getIndexedDB(true);
    if (!db.objectStoreNames.contains(STORE_MASKS)) return;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_MASKS, 'readwrite');
      const store = tx.objectStore(STORE_MASKS);
      store.put({ id: clipId, masks, fps, crop, version: CURRENT_CUTOUT_STORAGE_VERSION, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn('[largeMediaStorage] Failed to persist masks:', e);
  }
}

/**
 * Loads compressed 8-bit RLE cutout masks from IndexedDB (web) or filesystem cache (mobile).
 */
export async function loadMasksRLE(
  clipId: string,
): Promise<{ masks: Record<string, Uint8Array>; fps?: number; crop?: { dx: number; dy: number; dw: number; dh: number } } | null> {
  if (!clipId) return null;

  if (Platform.OS !== 'web') {
    try {
      const sanitized = clipId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getMobileMaskDir();
      const filePath = `${dir}${sanitized}.json`;
      const info = await FileSystemLegacy.getInfoAsync(filePath);
      if (!info.exists) return null;
      const raw = await FileSystemLegacy.readAsStringAsync(filePath);
      const parsed = JSON.parse(raw);
      if (parsed.version !== CURRENT_CUTOUT_STORAGE_VERSION) {
        // Discard stale masks from older engine versions
        return null;
      }
      const rawMasks = parsed.masks || parsed;
      const result: Record<string, Uint8Array> = {};
      for (const [k, v] of Object.entries(rawMasks)) {
        if (typeof v === 'string') {
          const buf = Buffer.from(v, 'base64');
          result[k] = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        }
      }
      return { masks: result, fps: typeof parsed.fps === 'number' ? parsed.fps : undefined, crop: parsed.crop };
    } catch {
      return null;
    }
  }

  if (typeof window === 'undefined') return null;
  try {
    const db = await getIndexedDB();
    if (!db.objectStoreNames.contains(STORE_MASKS)) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_MASKS, 'readonly');
      const store = tx.objectStore(STORE_MASKS);
      const req = store.get(clipId);
      req.onsuccess = () => {
        const item = req.result;
        if (!item) {
          resolve(null);
          return;
        }
        if (item.version !== CURRENT_CUTOUT_STORAGE_VERSION) {
          // Invalidate and discard stale cutout masks generated by older engine versions
          resolve(null);
          return;
        }
        const masks = item.masks || item;
        resolve({ masks, fps: typeof item.fps === 'number' ? item.fps : undefined, crop: item.crop });
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/** Removes a clip's persisted cutout masks after reset or clip deletion. */
export async function removeMasksRLE(clipId?: string): Promise<void> {
  if (!clipId) {
    if (Platform.OS !== 'web') {
      try {
        const dir = getMobileMaskDir();
        await FileSystemLegacy.deleteAsync(dir, { idempotent: true });
      } catch {}
      return;
    }
    if (typeof window === 'undefined') return;
    try {
      const db = await getIndexedDB();
      if (!db.objectStoreNames.contains(STORE_MASKS)) return;
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_MASKS, 'readwrite');
        tx.objectStore(STORE_MASKS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {}
    return;
  }

  if (Platform.OS !== 'web') {
    try {
      const sanitized = clipId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getMobileMaskDir();
      const filePath = `${dir}${sanitized}.json`;
      await FileSystemLegacy.deleteAsync(filePath, { idempotent: true });
    } catch {}
    return;
  }

  if (typeof window === 'undefined') return;
  try {
    const db = await getIndexedDB();
    if (!db.objectStoreNames.contains(STORE_MASKS)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_MASKS, 'readwrite');
      tx.objectStore(STORE_MASKS).delete(clipId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Cache cleanup must not prevent the clip from resetting.
  }
}

/**
 * Persists all projects JSON into IndexedDB (web) or document storage (mobile)
 * as a resilient tier-2 storage backup that survives app crashes and storage resets.
 */
export async function persistProjectsToIndexedDB(projectsJson: string): Promise<void> {
  if (!projectsJson) return;

  if (Platform.OS !== 'web') {
    try {
      const base = FileSystemLegacy.documentDirectory || FileSystemLegacy.cacheDirectory || '';
      const filePath = `${base}fastart_projects_backup.json`;
      await FileSystemLegacy.writeAsStringAsync(filePath, projectsJson);
    } catch (e) {
      console.warn('[largeMediaStorage] Failed to persist mobile projects backup:', e);
    }
    return;
  }

  if (typeof window === 'undefined' || getGlobalDbState().externallyDeleted) return;
  try {
    const db = await getIndexedDB();
    if (!db.objectStoreNames.contains(STORE_PROJECTS)) return;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      store.put({ id: 'all_projects', data: projectsJson, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

/**
 * Loads projects JSON backup from IndexedDB (web) or document storage (mobile)
 * if primary local storage is missing or corrupted.
 */
export async function loadProjectsFromIndexedDB(): Promise<string | null> {
  if (Platform.OS !== 'web') {
    try {
      const base = FileSystemLegacy.documentDirectory || FileSystemLegacy.cacheDirectory || '';
      const filePath = `${base}fastart_projects_backup.json`;
      const info = await FileSystemLegacy.getInfoAsync(filePath);
      if (info.exists) {
        return await FileSystemLegacy.readAsStringAsync(filePath);
      }
    } catch {}
    return null;
  }

  if (typeof window === 'undefined') return null;
  try {
    const db = await getIndexedDB();
    if (!db.objectStoreNames.contains(STORE_PROJECTS)) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.get('all_projects');
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
