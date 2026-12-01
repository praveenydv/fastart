import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { TactileTouchable as TouchableOpacity } from '../Common/TactileTouchable';
import { ModalHeader } from '../Common/ModalHeader';
import { VideoClip } from '../../types/project';

export interface AutoReframeConfig {
  targetRatio: string;
  trackingSpeed: 'slow' | 'default' | 'fast';
  enabled: boolean;
}

export interface AutoReframeModalProps {
  visible: boolean;
  onClose: () => void;
  onApply: (config: AutoReframeConfig) => void;
  selectedClip?: VideoClip | null;
  isInline?: boolean;
}

interface RatioPreset {
  id: string;
  label: string;
  boxW: number;
  boxH: number;
}

const RATIO_PRESETS: RatioPreset[] = [
  { id: '9:16', label: '9:16', boxW: 11, boxH: 18 },
  { id: '1:1', label: '1:1', boxW: 15, boxH: 15 },
  { id: '4:5', label: '4:5', boxW: 13, boxH: 16 },
  { id: '16:9', label: '16:9', boxW: 18, boxH: 11 },
  { id: '2.35:1', label: '2.35:1', boxW: 20, boxH: 9 },
];

const SPEED_OPTIONS: { id: 'slow' | 'default' | 'fast'; label: string }[] = [
  { id: 'slow', label: 'Slow' },
  { id: 'default', label: 'Normal' },
  { id: 'fast', label: 'Fast' },
];

export default function AutoReframeModal({
  visible,
  onClose,
  onApply,
  selectedClip,
  isInline = false,
}: AutoReframeModalProps) {
  const currentReframe = selectedClip?.autoReframe;

  const [targetRatio, setTargetRatio] = useState<string>(
    currentReframe?.targetRatio || '9:16'
  );
  const [trackingSpeed, setTrackingSpeed] = useState<'slow' | 'default' | 'fast'>(
    currentReframe?.trackingSpeed || 'default'
  );
  const [enabled, setEnabled] = useState<boolean>(
    currentReframe?.enabled ?? true
  );

  useEffect(() => {
    if (selectedClip?.autoReframe) {
      setTargetRatio(selectedClip.autoReframe.targetRatio || '9:16');
      setTrackingSpeed(selectedClip.autoReframe.trackingSpeed || 'default');
      setEnabled(selectedClip.autoReframe.enabled ?? true);
    }
  }, [selectedClip]);

  if (!visible) return null;

  const handleSelectRatio = (ratioId: string) => {
    setTargetRatio(ratioId);
    onApply({
      targetRatio: ratioId,
      trackingSpeed,
      enabled: true,
    });
  };

  const handleSelectSpeed = (speedId: 'slow' | 'default' | 'fast') => {
    setTrackingSpeed(speedId);
    onApply({
      targetRatio,
      trackingSpeed: speedId,
      enabled: true,
    });
  };

  const handleToggleEnabled = () => {
    const next = !enabled;
    setEnabled(next);
    onApply({
      targetRatio,
      trackingSpeed,
      enabled: next,
    });
  };

  return (
    <View style={[styles.inlineWrapper, isInline && styles.inlineWrapperDocked]}>
      <View style={styles.sheetContainer}>
        {!isInline && (
          <ModalHeader
            title="Auto-Reframe"
            onClose={onClose}
          />
        )}

        {/* Compact CapCut-style Auto-Reframe Toggle Row */}
        <View style={styles.toggleRow}>
          <View style={styles.toggleLeft}>
            <Text style={styles.toggleTitle}>Auto reframe</Text>
            <Text style={styles.toggleSub}>Keep subject centered</Text>
          </View>

          <TouchableOpacity
            style={[styles.switchPill, enabled && styles.switchPillActive]}
            onPress={handleToggleEnabled}
            activeOpacity={0.8}
          >
            <Text style={[styles.switchPillText, enabled && styles.switchPillTextActive]}>
              {enabled ? 'ON' : 'OFF'}
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={styles.contentContainer}
          showsVerticalScrollIndicator={false}
        >
          {/* Target Aspect Ratios - Horizontal Compact Chips */}
          <Text style={styles.sectionHeader}>ASPECT RATIO</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.ratioRow}
          >
            {RATIO_PRESETS.map((preset) => {
              const isSelected = targetRatio === preset.id;
              return (
                <TouchableOpacity
                  key={preset.id}
                  style={[
                    styles.ratioChip,
                    isSelected && styles.ratioChipActive,
                  ]}
                  onPress={() => handleSelectRatio(preset.id)}
                  activeOpacity={0.7}
                >
                  <View
                    style={[
                      styles.ratioFrameIcon,
                      {
                        width: preset.boxW,
                        height: preset.boxH,
                        borderColor: isSelected ? '#00E5FF' : '#8E8E93',
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.ratioLabel,
                      isSelected && styles.ratioLabelActive,
                    ]}
                  >
                    {preset.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Camera Moving Speed - Segmented Pill */}
          <Text style={styles.sectionHeader}>CAMERA MOVING SPEED</Text>
          <View style={styles.speedSegmented}>
            {SPEED_OPTIONS.map((opt) => {
              const isSelected = trackingSpeed === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[
                    styles.speedSegment,
                    isSelected && styles.speedSegmentActive,
                  ]}
                  onPress={() => handleSelectSpeed(opt.id)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.speedSegmentLabel,
                      isSelected && styles.speedSegmentLabelActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  inlineWrapper: {
    flex: 1,
    width: '100%',
    backgroundColor: '#0A0A0C',
  },
  inlineWrapperDocked: {
    backgroundColor: 'transparent',
  },
  sheetContainer: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 14,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#141416',
  },
  toggleLeft: {
    flex: 1,
    paddingRight: 12,
  },
  toggleTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  toggleSub: {
    color: '#8E8E93',
    fontSize: 11,
    marginTop: 1,
  },
  switchPill: {
    backgroundColor: '#242426',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  switchPillActive: {
    backgroundColor: '#00E5FF',
  },
  switchPillText: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '700',
  },
  switchPillTextActive: {
    color: '#000000',
  },
  contentScroll: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 20,
  },
  sectionHeader: {
    color: '#8E8E93',
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.6,
    marginBottom: 8,
    marginTop: 10,
  },
  ratioRow: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 4,
  },
  ratioChip: {
    width: 64,
    height: 62,
    borderRadius: 8,
    backgroundColor: '#141416',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  ratioChipActive: {
    backgroundColor: '#141416',
    borderWidth: 1.5,
    borderColor: '#00E5FF',
  },
  ratioFrameIcon: {
    borderWidth: 1.5,
    borderRadius: 2,
  },
  ratioLabel: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '600',
  },
  ratioLabelActive: {
    color: '#00E5FF',
    fontWeight: '700',
  },
  speedSegmented: {
    flexDirection: 'row',
    backgroundColor: '#141416',
    borderRadius: 8,
    padding: 3,
    gap: 3,
  },
  speedSegment: {
    flex: 1,
    height: 32,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedSegmentActive: {
    backgroundColor: '#262629',
  },
  speedSegmentLabel: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '500',
  },
  speedSegmentLabelActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});
