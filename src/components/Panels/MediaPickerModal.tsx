import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { showAlert } from '../../utils/platformAlert';
import { TactileTouchable as TouchableOpacity } from '../Common/TactileTouchable';
import { ModalHeader } from '../Common';
import { Image as ExpoImage } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { addNotification } from '../../utils/storage';
import {
  persistLargeMedia,
  pickWebMedia,
  persistNativeMediaCopy,
} from '../../utils/largeMediaStorage';
import { registerMediaDimensions } from '../Player/playerUtils';
import { FastArtProject } from '../../types/project';

interface MediaPickerModalProps {
  visible: boolean;
  onClose: () => void;
  onAddMedia: (clip: any) => void;
  project?: FastArtProject;
  onDeleteMedia?: (clipId: string, clipType?: string) => void;
  isInline?: boolean;
  isReplaceMode?: boolean;
}

export default function MediaPickerModal({ visible, onClose, onAddMedia, project, onDeleteMedia, isInline = false, isReplaceMode = false }: MediaPickerModalProps) {
  const [isLoading, setIsLoading] = useState(false);
  const importedAssets = useMemo(() => {
    if (Array.isArray(project?.assets)) {
      return project.assets.filter((a) => a.type === 'video' || a.type === 'photo');
    }
    const map = new Map<string, any>();
    (project?.tracks?.video || []).forEach((c) => {
      const key = c.sourceMediaId || c.url || c.id;
      if (!map.has(key)) {
        map.set(key, c);
      }
    });
    return Array.from(map.values());
  }, [project?.assets, project?.tracks?.video]);

  // Handle local device file upload (video / photo)
  // Web: Links directly to file location (zero bytes duplicate)
  // App: Copies to permanent app storage
  const handleDeviceUpload = async () => {
    try {
      if (Platform.OS === 'web') {
        const picked = await pickWebMedia('all');
        if (!picked) return;

        setIsLoading(true);
        try {
          const { file, handle, isLinked } = picked;
          const isVideo = file.type.startsWith('video');
          const mediaId = 'clip-' + Date.now();
          const title = file.name.replace(/\.[^/.]+$/, '');

          const saved = await persistLargeMedia(file, mediaId, title, isVideo ? 'video' : 'photo', {
            handle,
            isLinked,
          });

          const clip = {
            id: mediaId,
            sourceMediaId: mediaId,
            title,
            type: isVideo ? 'video' : 'photo',
            url: saved.url,
            thumbnail: saved.thumbnail,
            duration: saved.duration,
            startTime: 0,
            trimIn: 0,
            trimOut: saved.duration,
            mediaDuration: isVideo ? saved.duration : undefined,
            speed: 1.0,
            volume: 1.0,
            filter: 'normal',
            effect: 'none',
            width: saved.width,
            height: saved.height,
            naturalWidth: saved.width,
            naturalHeight: saved.height,
            transform: { scale: 1, rotation: 0, x: 0, y: 0 },
            isLinked,
          };

          if (saved.width && saved.height) {
            registerMediaDimensions(saved.url, saved.width, saved.height);
            registerMediaDimensions(mediaId, saved.width, saved.height);
          }

          addNotification({
            title: 'Media Added',
            message: `Added "${clip.title}" to project timeline.`,
            icon: clip.type === 'video' ? 'videocam-outline' : 'image-outline',
          });

          onAddMedia(clip);
          onClose();
        } finally {
          setIsLoading(false);
        }
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert(
            'Permission Required',
            'FastArt needs media library access to import photos and videos into your project.'
          );
          return;
        }

        setIsLoading(true);
        try {
          const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images', 'videos'],
            allowsEditing: false,
            quality: 1,
          });
          if (!result.canceled && result.assets?.[0]) {
            const asset = result.assets[0];
            const isVideo = asset.type === 'video';
            const mediaId = 'clip-' + Date.now();
            let dur = asset.duration ? (asset.duration > 1000 ? asset.duration / 1000 : asset.duration) : isVideo ? 6.0 : 4.0;

            // On Mobile: Copy to app's persistent Documents/media directory
            const persistentUri = await persistNativeMediaCopy(
              asset.uri,
              mediaId,
              asset.fileName
            );

            if (isVideo && (Platform.OS === 'android' || Platform.OS === 'ios')) {
              try {
                const { rustCoreBridge } = await import('../../services/rustCoreBridge');
                const info = await rustCoreBridge.getNativeVideoFrameInfo(persistentUri);
                if (info && typeof info.duration === 'number' && info.duration > 0) {
                  dur = info.duration;
                }
              } catch (_) {}
            }

            let thumbnailUri: string | undefined = !isVideo ? persistentUri : undefined;
            if (isVideo) {
              try {
                const { getThumbnailAsync } = await import('expo-video-thumbnails');
                const thumb = await getThumbnailAsync(persistentUri, { time: 500 });
                if (thumb && thumb.uri) {
                  thumbnailUri = thumb.uri;
                }
              } catch (thumbErr) {
                console.warn('Video thumbnail generation fallback:', thumbErr);
              }
            }

            const assetW = asset.width || undefined;
            const assetH = asset.height || undefined;

            const clip = {
              id: mediaId,
              sourceMediaId: mediaId,
              title: asset.fileName || (isVideo ? 'Imported Video' : 'Imported Photo'),
              type: isVideo ? 'video' : 'photo',
              url: persistentUri,
              thumbnail: thumbnailUri,
              duration: dur,
              startTime: 0,
              trimIn: 0,
              trimOut: dur,
              mediaDuration: isVideo ? dur : undefined,
              speed: 1.0,
              volume: 1.0,
              filter: 'normal',
              effect: 'none',
              width: assetW,
              height: assetH,
              naturalWidth: assetW,
              naturalHeight: assetH,
              transform: { scale: 1, rotation: 0, x: 0, y: 0 },
            };

            if (assetW && assetH) {
              registerMediaDimensions(persistentUri, assetW, assetH);
              registerMediaDimensions(mediaId, assetW, assetH);
            }

            addNotification({
              title: 'Media Added',
              message: `Added "${clip.title}" to project timeline.`,
              icon: clip.type === 'video' ? 'videocam-outline' : 'image-outline',
            });

            onAddMedia(clip);
            onClose();
          }
        } finally {
          setIsLoading(false);
        }
      }
    } catch (err: any) {
      console.warn('Error picking media from device:', err);
      showAlert(
        'Import Failed',
        err?.message || 'Unable to import selected media from your device. Please try again.'
      );
      setIsLoading(false);
    }
  };

  if (!visible) return null;

  const sheetContent = (
    <View style={[styles.sheetContainer, isInline && styles.inlineSheetContainer]}>
      {/* Sheet Handle */}
      {!isInline && <View style={styles.sheetHandle} />}

      {/* Standardized Header */}
      {!isInline && (
        <ModalHeader
          title={isReplaceMode ? "Replace Media" : "Media"}
          iconName={isReplaceMode ? "sync" : "images-outline"}
          onClose={onClose}
          onDone={onClose}
        />
      )}

      <ScrollView
        style={styles.sheetBody}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Full-Width Import Action Button */}
        <TouchableOpacity
          style={styles.fullWidthUploadButton}
          onPress={handleDeviceUpload}
          disabled={isLoading}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color="#EDEDED" />
          ) : (
            <Ionicons name="cloud-upload-outline" size={16} color="#EDEDED" />
          )}
          <Text style={styles.fullWidthUploadButtonText}>
            {isLoading ? 'Importing Media...' : '+ Import Video / Photo'}
          </Text>
        </TouchableOpacity>

        {/* Section: Project Assets */}
        <View style={styles.importedSection}>
          <View style={styles.importedHeaderRow}>
            <Text style={styles.importedSectionTitle}>PROJECT ASSETS</Text>
            <Text style={styles.importedCountText}>{importedAssets.length} items</Text>
          </View>

          {importedAssets.length === 0 ? (
            <View style={styles.emptyStateBox}>
              <Ionicons name="film-outline" size={24} color="#636366" />
              <Text style={styles.emptyStateTitle}>No media imported yet</Text>
              <Text style={styles.emptyStateSubtitle}>Click + Import above to add video or photos</Text>
            </View>
          ) : (
            <View style={styles.importedGrid}>
              {importedAssets.map((clip, idx) => (
                <View
                  key={clip.id || idx}
                  style={[styles.importedCard, Platform.OS === 'web' && ({ cursor: 'grab' } as any)]}
                  {...(Platform.OS === 'web'
                    ? {
                        draggable: true,
                        onDragStart: (e: any) => {
                          const payload = {
                            type: 'media',
                            clip: {
                              ...clip,
                              id: `clip-${Date.now()}`,
                              sourceMediaId: clip.sourceMediaId || clip.id,
                              duration: clip.duration || 4.0,
                            },
                          };
                          e.dataTransfer?.setData('application/fastart-clip', JSON.stringify(payload));
                          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
                        },
                      }
                    : {})}
                >
                  <View style={styles.importedThumbBox}>
                    {clip.thumbnail ? (
                      <ExpoImage
                        source={{ uri: clip.thumbnail }}
                        style={styles.importedThumbImg}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                        transition={120}
                      />
                    ) : (
                      <View style={styles.importedThumbFallback}>
                        <Ionicons
                          name={clip.type === 'photo' ? 'image-outline' : 'videocam-outline'}
                          size={18}
                          color="#EDEDED"
                        />
                      </View>
                    )}
                    <View style={styles.importedDurBadge}>
                      <Text style={styles.importedDurText}>
                        {clip.duration ? `${clip.duration.toFixed(1)}s` : '0.0s'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.importedCardInfo}>
                    <Text style={styles.importedTitle} numberOfLines={1}>
                      {clip.title || `Clip ${idx + 1}`}
                    </Text>
                    <View style={styles.importedMetaRow}>
                      <Text style={styles.importedTypeTag}>
                        {clip.type === 'photo' ? 'PHOTO' : 'VIDEO'}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {onDeleteMedia && (
                          <TouchableOpacity
                            style={styles.importedDeleteBtn}
                            onPress={() => {
                              onDeleteMedia(clip.id, clip.type || 'video');
                            }}
                            activeOpacity={0.7}
                            accessibilityLabel="Delete clip from project assets"
                          >
                            <Ionicons name="trash-outline" size={12} color="#EF4444" />
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.importedAddBtn}
                          onPress={() => {
                            onAddMedia({
                              ...clip,
                              id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                              sourceMediaId: clip.sourceMediaId || clip.id,
                              startTime: 0,
                            });
                            onClose();
                          }}
                          activeOpacity={0.7}
                          accessibilityLabel="Add to timeline"
                        >
                          <Ionicons name="add" size={13} color="#000000" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );

  if (isInline) {
    return <View style={styles.inlineWrapper}>{sheetContent}</View>;
  }

  return (
    <Modal visible={visible} animationType={Platform.OS === "web" ? "fade" : "none"} transparent onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        {sheetContent}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  inlineWrapper: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#0A0A0C',
  },
  inlineSheetContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
    maxHeight: '100%',
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderWidth: 0,
    borderRadius: 0,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#0A0A0C',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: '80%',
    borderWidth: 1,
    borderColor: '#27272A',
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  sheetHandle: {
    width: 32,
    height: 3,
    backgroundColor: '#27272A',
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#141416',
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  sheetTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#18181A',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: {
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  scrollContent: {
    paddingBottom: 56,
  },
  fullWidthUploadButton: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#18181A',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  fullWidthUploadButtonText: {
    color: '#EDEDED',
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  emptyStateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    borderStyle: 'dashed',
    gap: 4,
  },
  emptyStateTitle: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  emptyStateSubtitle: {
    color: '#636366',
    fontSize: 10.5,
  },
  importedSection: {
    marginTop: 6,
  },
  importedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  importedSectionTitle: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  importedCountText: {
    color: '#EDEDED',
    fontSize: 10.5,
    fontWeight: '700',
  },
  importedGrid: {
    gap: 8,
  },
  importedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181A',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    overflow: 'hidden',
    paddingRight: 8,
  },
  importedThumbBox: {
    width: 60,
    height: 48,
    backgroundColor: '#141416',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  importedThumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  importedThumbFallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  importedDurBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: 2,
  },
  importedDurText: {
    color: '#FFFFFF',
    fontSize: 8,
    fontWeight: '700',
  },
  importedCardInfo: {
    flex: 1,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  importedTitle: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '600',
  },
  importedMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  importedTypeTag: {
    color: '#636366',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  importedDeleteBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  importedAddBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
