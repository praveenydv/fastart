import React, { useState, useEffect, useRef, useMemo } from 'react';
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
import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { AudioClip, FastArtProject } from '../../types/project';
import { ModalHeader } from '../Common/ModalHeader';
import {
  pickWebMedia,
  persistLargeMedia,
  persistNativeMediaCopy,
} from '../../utils/largeMediaStorage';
import { addNotification } from '../../utils/storage';

interface AudioModalProps {
  visible: boolean;
  onClose: () => void;
  onAddAudio: (clip: AudioClip) => void;
  project?: FastArtProject | null;
  onUpdateProject?: (updates: any) => void;
  onDeleteAudio?: (clipId: string, clipType?: string) => void;
  isInline?: boolean;
  currentTime?: number;
}

export default function AudioModal({
  visible,
  onClose,
  onAddAudio,
  project,
  onDeleteAudio,
  isInline = false,
  currentTime = 0,
}: AudioModalProps) {
  const [isLoading, setIsLoading] = useState(false);
  const probeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      probeCleanupRef.current?.();
      probeCleanupRef.current = null;
    };
  }, []);

  const importedAudioAssets = useMemo(() => {
    if (Array.isArray(project?.assets)) {
      return project.assets.filter((a) => a.type === 'audio');
    }
    const map = new Map<string, any>();
    (project?.tracks?.audio || []).forEach((a) => {
      const key = a.sourceMediaId || a.url || a.id;
      if (!map.has(key)) {
        map.set(key, a);
      }
    });
    return Array.from(map.values());
  }, [project?.assets, project?.tracks?.audio]);

  const handleDeviceAudioUpload = async () => {
    try {
      if (Platform.OS === 'web') {
        const picked = await pickWebMedia('audio');
        if (!picked) return;

        setIsLoading(true);
        const { file, handle, isLinked } = picked;
        const fileName = file.name.replace(/\.[^/.]+$/, '');
        const trackId = 'user-audio-' + Date.now();

        const probeUrl = URL.createObjectURL(file);
        const probe = new Audio(probeUrl);
        let handled = false;
        let probeTimer: ReturnType<typeof setTimeout> | null = null;

        const cleanupProbe = () => {
          if (probeTimer) {
            clearTimeout(probeTimer);
            probeTimer = null;
          }
          if (probeCleanupRef.current === cleanupProbe) {
            probeCleanupRef.current = null;
          }
          try {
            probe.onloadedmetadata = null;
            probe.onerror = null;
            probe.src = '';
            URL.revokeObjectURL(probeUrl);
          } catch {}
        };
        probeCleanupRef.current = cleanupProbe;

        const commitAudio = async (dur: number) => {
          if (handled) return;
          handled = true;
          cleanupProbe();
          try {
            const validDuration =
              dur && !isNaN(dur) && isFinite(dur) && dur > 0
                ? Math.round(dur * 10) / 10
                : 15.0;

            const saved = await persistLargeMedia(file, trackId, fileName, 'audio', {
              duration: validDuration,
              handle,
              isLinked,
            });

            const audioClip: AudioClip = {
              id: 'clip-a-' + Date.now(),
              sourceMediaId: saved.id || trackId,
              title: fileName,
              artist: 'Device Audio',
              duration: validDuration,
              startTime: Math.max(0, Number(currentTime.toFixed(3))),
              trimIn: 0,
              trimOut: validDuration,
              mediaDuration: validDuration,
              volume: 1.0,
              url: saved.url,
            };

            addNotification({
              title: 'Audio Added',
              message: `Added "${audioClip.title}" to project timeline.`,
              icon: 'musical-notes-outline',
            });

            onAddAudio(audioClip);
            onClose();
          } finally {
            setIsLoading(false);
          }
        };

        probe.onloadedmetadata = () => {
          commitAudio(probe.duration);
        };
        probe.onerror = () => {
          commitAudio(15.0);
        };
        probeTimer = setTimeout(() => {
          commitAudio(probe.duration || 15.0);
        }, 1000);
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert(
            'Permission Required',
            'FastArt needs media library access to import audio files from your device.'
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
            const dur = asset.duration
              ? asset.duration > 1000
                ? asset.duration / 1000
                : asset.duration
              : 15.0;
            const fileName = asset.fileName || 'Imported Audio';
            const trackId = 'user-audio-' + Date.now();

            const persistentUri = await persistNativeMediaCopy(
              asset.uri,
              trackId,
              fileName
            );

            const audioClip: AudioClip = {
              id: 'clip-a-' + Date.now(),
              sourceMediaId: trackId,
              title: fileName,
              artist: 'Device Audio',
              duration: dur,
              startTime: Math.max(0, Number(currentTime.toFixed(3))),
              trimIn: 0,
              trimOut: dur,
              mediaDuration: dur,
              volume: 1.0,
              url: persistentUri,
            };

            addNotification({
              title: 'Audio Added',
              message: `Added "${audioClip.title}" to project timeline.`,
              icon: 'musical-notes-outline',
            });

            onAddAudio(audioClip);
            onClose();
          }
        } finally {
          setIsLoading(false);
        }
      }
    } catch (err: any) {
      console.warn('Audio upload failed:', err);
      showAlert(
        'Import Failed',
        err?.message || 'Unable to import selected audio from your device. Please try again.'
      );
      setIsLoading(false);
    }
  };

  if (!visible) return null;

  const sheetContent = (
    <View style={[styles.sheetContainer, isInline && styles.inlineSheetContainer]}>
      {!isInline && <View style={styles.sheetHandle} />}

      {!isInline && (
        <ModalHeader
          title="Audio"
          iconName="musical-notes-outline"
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
          onPress={handleDeviceAudioUpload}
          disabled={isLoading}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color="#EDEDED" />
          ) : (
            <Ionicons name="cloud-upload-outline" size={16} color="#EDEDED" />
          )}
          <Text style={styles.fullWidthUploadButtonText}>
            {isLoading ? 'Importing Audio...' : '+ Import Audio'}
          </Text>
        </TouchableOpacity>

        {/* Section: Project Audio Assets */}
        <View style={styles.importedSection}>
          <View style={styles.importedHeaderRow}>
            <Text style={styles.importedSectionTitle}>PROJECT AUDIO</Text>
            <Text style={styles.importedCountText}>{importedAudioAssets.length} items</Text>
          </View>

          {importedAudioAssets.length === 0 ? (
            <View style={styles.emptyStateBox}>
              <Ionicons name="musical-notes-outline" size={24} color="#636366" />
              <Text style={styles.emptyStateTitle}>No audio imported yet</Text>
              <Text style={styles.emptyStateSubtitle}>
                Tap + Import above to add audio files
              </Text>
            </View>
          ) : (
            <View style={styles.importedList}>
              {importedAudioAssets.map((asset, idx) => {
                const rawDur = asset.duration
                  ? asset.duration > 1000
                    ? asset.duration / 1000
                    : asset.duration
                  : 0;
                return (
                  <View key={asset.id || idx} style={styles.importedCard}>
                    <View style={styles.importedIconBox}>
                      <Ionicons name="musical-note" size={16} color="#EDEDED" />
                    </View>

                    <View style={styles.importedCardInfo}>
                      <Text style={styles.importedTitle} numberOfLines={1}>
                        {asset.title || asset.name || `Audio ${idx + 1}`}
                      </Text>
                      <Text style={styles.importedSubtitle}>
                        {rawDur > 0 ? `${rawDur.toFixed(1)}s` : '0.0s'} • AUDIO
                      </Text>
                    </View>

                    <View style={styles.cardActions}>
                      {onDeleteAudio && (
                        <TouchableOpacity
                          style={styles.importedDeleteBtn}
                          onPress={() => onDeleteAudio(asset.id, 'audio')}
                          activeOpacity={0.7}
                          accessibilityLabel="Delete audio from project assets"
                        >
                          <Ionicons name="trash-outline" size={12} color="#EF4444" />
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.importedAddBtn}
                        onPress={() => {
                          const dur = rawDur > 0 ? rawDur : 15;
                          onAddAudio({
                            id: `audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                            sourceMediaId: asset.sourceMediaId || asset.id,
                            title: asset.title || asset.name || 'Audio Clip',
                            artist: asset.artist || 'Device Audio',
                            url: asset.url,
                            startTime: Math.max(0, Number(currentTime.toFixed(3))),
                            trimIn: 0,
                            trimOut: dur,
                            mediaDuration: dur,
                            duration: dur,
                            volume: 1.0,
                            fadeIn: 0,
                            fadeOut: 0,
                          });
                          onClose();
                        }}
                        activeOpacity={0.7}
                        accessibilityLabel="Add audio to timeline"
                      >
                        <Ionicons name="add" size={13} color="#000000" />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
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
    <Modal
      visible={visible}
      animationType={Platform.OS === 'web' ? 'fade' : 'none'}
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>{sheetContent}</View>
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
    marginBottom: 4,
  },
  sheetBody: {
    paddingHorizontal: 14,
  },
  scrollContent: {
    paddingTop: 12,
    paddingBottom: 24,
  },
  fullWidthUploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: 6,
    backgroundColor: '#18181A',
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 16,
  },
  fullWidthUploadButtonText: {
    color: '#EDEDED',
    fontSize: 12,
    fontWeight: '600',
  },
  importedSection: {
    marginTop: 4,
  },
  importedHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  importedSectionTitle: {
    color: '#71717A',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  importedCountText: {
    color: '#71717A',
    fontSize: 10,
    fontFamily: 'monospace',
  },
  emptyStateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
    backgroundColor: '#141416',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    borderStyle: 'dashed',
    gap: 4,
  },
  emptyStateTitle: {
    color: '#EDEDED',
    fontSize: 12,
    fontWeight: '500',
    marginTop: 4,
  },
  emptyStateSubtitle: {
    color: '#71717A',
    fontSize: 10,
    textAlign: 'center',
  },
  importedList: {
    gap: 8,
  },
  importedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181A',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 8,
    gap: 10,
  },
  importedIconBox: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  importedCardInfo: {
    flex: 1,
  },
  importedTitle: {
    color: '#EDEDED',
    fontSize: 11,
    fontWeight: '500',
  },
  importedSubtitle: {
    color: '#71717A',
    fontSize: 9,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  importedDeleteBtn: {
    width: 24,
    height: 24,
    borderRadius: 4,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  importedAddBtn: {
    width: 24,
    height: 24,
    borderRadius: 4,
    backgroundColor: '#EDEDED',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
