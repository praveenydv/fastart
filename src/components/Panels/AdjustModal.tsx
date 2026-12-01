import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { TactileTouchable as TouchableOpacity } from '../Common/TactileTouchable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { CompactSliderInput } from '../Common/CompactSliderInput';
import { ModalHeader } from '../Common/ModalHeader';
import { ColorWheelControl } from './ColorWheelControl';
import { ToneCurveGraph } from './ToneCurveGraph';
import HSLAdjustModal from './HSLAdjustModal';
import { isToneCurveActive } from '../../utils/toneCurve';
import {
  ColorGradingValues,
  ColorWheelValue,
  ColorWheelsConfig,
  ToneCurvesConfig,
} from '../../types/project';

export interface AdjustmentValues extends ColorGradingValues {
  opacity?: number;
}

export interface AdjustModalProps {
  visible: boolean;
  onClose: () => void;
  onApply: (adjustments: AdjustmentValues, targetClipId?: string) => void;
  onAddAdjustmentLayer?: () => string | null | void;
  initialValues?: AdjustmentValues;
  isInline?: boolean;
  isAdjustmentLayer?: boolean;
  selectedClip?: any;
}

type GradingTab = 'looks' | 'adjust' | 'hsl' | 'curves' | 'wheels';

const DEFAULT_WHEEL: ColorWheelValue = { x: 0, y: 0, luma: 0 };

const DEFAULT_VALUES: Required<Omit<AdjustmentValues, 'colorWheels' | 'toneCurves' | 'hslAdjustments' | 'gradingBypass'>> & {
  colorWheels: ColorWheelsConfig;
  toneCurves: ToneCurvesConfig;
  gradingBypass: boolean;
} = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  vibrance: 0,
  fade: 0,
  vignette: 0,
  sharpness: 0,
  opacity: 100,
  colorWheels: {},
  toneCurves: {},
  gradingBypass: false,
};

interface GradingPreset {
  id: string;
  name: string;
  colors: [string, string];
  values: Partial<AdjustmentValues>;
}

const GRADING_PRESETS: GradingPreset[] = [
  {
    id: 'natural',
    name: 'Natural',
    colors: ['#52525B', '#A1A1AA'],
    values: {},
  },
  {
    id: 'teal_orange',
    name: 'Teal & Orange',
    colors: ['#0EA5E9', '#F97316'],
    values: {
      contrast: 16,
      vibrance: 22,
      temperature: 12,
      highlights: -10,
      shadows: 14,
      colorWheels: {
        shadows: { x: -38, y: 12, luma: -6 },
        highlights: { x: 34, y: -14, luma: 4 },
      },
    },
  },
  {
    id: 'moody_film',
    name: 'Moody Film',
    colors: ['#1E293B', '#B45309'],
    values: {
      exposure: -8,
      contrast: 22,
      saturation: -18,
      fade: 24,
      vignette: 32,
      blacks: -12,
      colorWheels: {
        shadows: { x: -24, y: 18, luma: -8 },
        midtones: { x: 14, y: -10, luma: 0 },
      },
    },
  },
  {
    id: 'golden_hour',
    name: 'Golden Hour',
    colors: ['#F59E0B', '#FDE047'],
    values: {
      exposure: 8,
      temperature: 34,
      tint: 8,
      vibrance: 18,
      highlights: -12,
      shadows: 18,
      colorWheels: {
        midtones: { x: 24, y: -12, luma: 4 },
        highlights: { x: 30, y: -18, luma: 6 },
      },
    },
  },
  {
    id: 'crisp_studio',
    name: 'Crisp Studio',
    colors: ['#E4E4E7', '#38BDF8'],
    values: {
      contrast: 14,
      clarity: 0,
      sharpness: 28,
      whites: 14,
      blacks: -10,
      vibrance: 14,
    } as Partial<AdjustmentValues>,
  },
  {
    id: 'noir_bw',
    name: 'Noir B&W',
    colors: ['#18181B', '#F4F4F5'],
    values: {
      saturation: -100,
      contrast: 36,
      whites: 18,
      blacks: -22,
      vignette: 38,
      sharpness: 20,
    },
  },
  {
    id: 'vintage_matte',
    name: 'Vintage Matte',
    colors: ['#78716C', '#D6D3D1'],
    values: {
      contrast: -10,
      saturation: -20,
      temperature: 14,
      fade: 36,
      vignette: 24,
      colorWheels: {
        shadows: { x: 12, y: 20, luma: 10 },
      },
    },
  },
  {
    id: 'cyber_neon',
    name: 'Cyber Neon',
    colors: ['#EC4899', '#06B6D4'],
    values: {
      contrast: 24,
      vibrance: 36,
      tint: 26,
      temperature: -18,
      blacks: -14,
      colorWheels: {
        shadows: { x: -40, y: -18, luma: -6 },
        highlights: { x: 36, y: 28, luma: 6 },
      },
    },
  },
];

const TABS: { id: GradingTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'looks', label: 'Looks', icon: 'sparkles-outline' },
  { id: 'adjust', label: 'Adjust', icon: 'options-outline' },
  { id: 'hsl', label: 'HSL', icon: 'color-palette-outline' },
  { id: 'curves', label: 'Curves', icon: 'analytics-outline' },
  { id: 'wheels', label: 'Wheels', icon: 'aperture-outline' },
];

function isWheelModified(w?: ColorWheelValue): boolean {
  return Boolean(w && ((w.x || 0) !== 0 || (w.y || 0) !== 0 || (w.luma || 0) !== 0));
}

export default function AdjustModal({
  visible,
  onClose,
  onApply,
  onAddAdjustmentLayer,
  initialValues,
  isInline = false,
  isAdjustmentLayer = false,
  selectedClip,
}: AdjustModalProps) {
  const [createdLayerId, setCreatedLayerId] = useState<string | null>(null);
  const isLayer = isAdjustmentLayer || Boolean(createdLayerId);

  const [activeTab, setActiveTab] = useState<GradingTab>('adjust');
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [values, setValues] = useState<AdjustmentValues>(() => ({
    ...DEFAULT_VALUES,
    ...(initialValues || {}),
  }));

  useEffect(() => {
    if (initialValues) {
      setValues({
        ...DEFAULT_VALUES,
        ...initialValues,
      });
    }
  }, [initialValues]);

  const emitUpdate = useCallback(
    (next: AdjustmentValues) => {
      setValues(next);
      onApply(next, createdLayerId || undefined);
    },
    [onApply, createdLayerId],
  );

  const handleFieldChange = useCallback(
    (key: keyof AdjustmentValues, val: number) => {
      setActivePresetId(null);
      emitUpdate({
        ...values,
        gradingBypass: false,
        [key]: Math.round(val),
      });
    },
    [values, emitUpdate],
  );

  const handleWheelChange = useCallback(
    (zone: keyof ColorWheelsConfig, nextWheel: ColorWheelValue) => {
      setActivePresetId(null);
      emitUpdate({
        ...values,
        gradingBypass: false,
        colorWheels: {
          ...(values.colorWheels || {}),
          [zone]: nextWheel,
        },
      });
    },
    [values, emitUpdate],
  );

  const handleCurvesChange = useCallback(
    (nextCurves: ToneCurvesConfig) => {
      setActivePresetId(null);
      emitUpdate({
        ...values,
        gradingBypass: false,
        toneCurves: nextCurves,
      });
    },
    [values, emitUpdate],
  );

  const handleApplyPreset = useCallback(
    (preset: GradingPreset) => {
      setActivePresetId(preset.id);
      emitUpdate({
        ...DEFAULT_VALUES,
        opacity: values.opacity ?? 100,
        ...preset.values,
        gradingBypass: false,
      });
    },
    [values.opacity, emitUpdate],
  );

  const handleToggleCompare = useCallback(() => {
    emitUpdate({
      ...values,
      gradingBypass: !values.gradingBypass,
    });
  }, [values, emitUpdate]);

  const handleResetAll = useCallback(() => {
    setActivePresetId('natural');
    emitUpdate({
      ...DEFAULT_VALUES,
      colorWheels: {},
      toneCurves: {},
      gradingBypass: false,
    });
  }, [emitUpdate]);

  const handleAddLayerPress = () => {
    if (onAddAdjustmentLayer) {
      const newId = onAddAdjustmentLayer();
      if (newId) {
        setCreatedLayerId(newId);
      }
      setActivePresetId(null);
      setValues({ ...DEFAULT_VALUES });
    }
  };

  const tabModifiedMap = useMemo<Record<GradingTab, boolean>>(() => {
    const adjustMod =
      (values.exposure || 0) !== 0 ||
      (values.contrast || 0) !== 0 ||
      (values.brightness || 0) !== 0 ||
      (values.highlights || 0) !== 0 ||
      (values.shadows || 0) !== 0 ||
      (values.temperature || 0) !== 0 ||
      (values.tint || 0) !== 0 ||
      (values.vibrance || 0) !== 0 ||
      (values.saturation || 0) !== 0 ||
      (values.fade || 0) !== 0 ||
      (values.vignette || 0) !== 0 ||
      (values.sharpness || 0) !== 0 ||
      (values.opacity ?? 100) !== 100;

    const wheelsMod =
      isWheelModified(values.colorWheels?.shadows) ||
      isWheelModified(values.colorWheels?.midtones) ||
      isWheelModified(values.colorWheels?.highlights);

    const curvesMod = isToneCurveActive(values.toneCurves);
    const hslMod = Boolean(
      values.hslAdjustments &&
        Object.values(values.hslAdjustments).some(
          (ch: any) => ch && ((ch.hue || 0) !== 0 || (ch.saturation || 0) !== 0 || (ch.luminance || 0) !== 0),
        ),
    );

    return {
      looks: Boolean(activePresetId && activePresetId !== 'natural'),
      adjust: adjustMod,
      hsl: hslMod,
      curves: curvesMod,
      wheels: wheelsMod,
    };
  }, [values, activePresetId]);

  const hasChanges =
    tabModifiedMap.adjust ||
    tabModifiedMap.hsl ||
    tabModifiedMap.curves ||
    tabModifiedMap.wheels;

  if (!visible) return null;

  const isBypassed = Boolean(values.gradingBypass);

  return (
    <View style={[styles.inlineWrapper, isInline && styles.inlineWrapperDocked]}>
      <View style={styles.sheetContainer}>
        {!isInline && (
          <ModalHeader
            title={isLayer ? 'Adjustment Layer' : 'Color Grading'}
            iconName="color-filter-outline"
            onClose={onClose}
          />
        )}

        {/* Top Action Bar */}
        <View style={styles.actionBar}>
          {onAddAdjustmentLayer && !isLayer ? (
            <TouchableOpacity
              style={styles.addLayerBtn}
              onPress={handleAddLayerPress}
              activeOpacity={0.7}
            >
              <Ionicons name="layers-outline" size={14} color="#F59E0B" />
              <Text style={styles.addLayerBtnText}>+ Adjustment Layer</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.layerBadge}>
              <Ionicons name="options-outline" size={13} color="#F59E0B" />
              <Text style={styles.layerBadgeText}>
                {isLayer ? 'Adjustment Layer' : 'Clip Grade'}
              </Text>
            </View>
          )}

          <View style={styles.actionRightGroup}>
            <TouchableOpacity
              style={[
                styles.compareBtn,
                isBypassed && styles.compareBtnActive,
                !hasChanges && { opacity: 0.4 },
              ]}
              onPress={handleToggleCompare}
              disabled={!hasChanges}
              activeOpacity={0.7}
            >
              <Ionicons
                name={isBypassed ? 'eye-off-outline' : 'eye-outline'}
                size={13}
                color={isBypassed ? '#F59E0B' : '#D4D4D8'}
              />
              <Text style={[styles.compareBtnText, isBypassed && { color: '#F59E0B' }]}>
                {isBypassed ? 'Original' : 'Compare'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.resetBtn, !hasChanges && { opacity: 0.4 }]}
              onPress={handleResetAll}
              disabled={!hasChanges}
              activeOpacity={0.7}
            >
              <Ionicons name="refresh" size={13} color="#A1A1AA" />
              <Text style={styles.resetBtnText}>Reset</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Studio Segmented Tab Bar */}
        <View style={styles.tabBarWrap}>
          <View style={styles.tabBarRow}>
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              const isModified = tabModifiedMap[tab.id];
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.tabPill, isActive && styles.tabPillActive]}
                  onPress={() => setActiveTab(tab.id)}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name={tab.icon}
                    size={13}
                    color={isActive ? '#FFFFFF' : '#A1A1AA'}
                  />
                  <Text style={[styles.tabText, isActive && styles.tabTextActive]}>
                    {tab.label}
                  </Text>
                  {isModified && <View style={styles.tabDot} />}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Active Tab Content */}
        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={styles.contentContainer}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!isDragging}
          nestedScrollEnabled={true}
          keyboardShouldPersistTaps="handled"
        >
          {activeTab === 'looks' && (
            <View>
              <Text style={styles.sectionHeader}>CINEMATIC LOOKS</Text>
              <View style={styles.presetGrid}>
                {GRADING_PRESETS.map((preset) => {
                  const selected = activePresetId === preset.id;
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      style={[styles.presetCard, selected && styles.presetCardSelected]}
                      onPress={() => handleApplyPreset(preset)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.presetSwatchRow}>
                        <View
                          style={[styles.presetSwatchHalf, { backgroundColor: preset.colors[0] }]}
                        />
                        <View
                          style={[styles.presetSwatchHalf, { backgroundColor: preset.colors[1] }]}
                        />
                      </View>
                      <Text
                        style={[styles.presetName, selected && styles.presetNameSelected]}
                        numberOfLines={1}
                      >
                        {preset.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {activeTab === 'adjust' && (
            <View>
              {[
                {
                  title: 'LIGHT',
                  items: [
                    { key: 'exposure', label: 'Exposure', min: -100, max: 100, def: 0, color: '#FFFFFF' },
                    { key: 'contrast', label: 'Contrast', min: -100, max: 100, def: 0, color: '#FFFFFF' },
                    { key: 'highlights', label: 'Highlights', min: -100, max: 100, def: 0, color: '#E4E4E7' },
                    { key: 'shadows', label: 'Shadows', min: -100, max: 100, def: 0, color: '#E4E4E7' },
                    { key: 'brightness', label: 'Brightness', min: -100, max: 100, def: 0, color: '#FFFFFF' },
                  ],
                },
                {
                  title: 'COLOR',
                  items: [
                    { key: 'temperature', label: 'Temperature (Cool ↔ Warm)', min: -100, max: 100, def: 0, color: '#F59E0B' },
                    { key: 'tint', label: 'Tint (Green ↔ Magenta)', min: -100, max: 100, def: 0, color: '#EC4899' },
                    { key: 'vibrance', label: 'Vibrance', min: -100, max: 100, def: 0, color: '#38BDF8' },
                    { key: 'saturation', label: 'Saturation', min: -100, max: 100, def: 0, color: '#FFFFFF' },
                  ],
                },
                {
                  title: 'FINISH',
                  items: [
                    { key: 'fade', label: 'Matte Fade', min: 0, max: 100, def: 0, color: '#A1A1AA' },
                    { key: 'vignette', label: 'Vignette', min: 0, max: 100, def: 0, color: '#FFFFFF' },
                    { key: 'sharpness', label: 'Sharpness', min: 0, max: 100, def: 0, color: '#38BDF8' },
                    { key: 'opacity', label: 'Layer Opacity', min: 0, max: 100, def: 100, color: '#FFFFFF', unit: '%' },
                  ],
                },
              ].map((section) => (
                <View key={section.title}>
                  <Text style={styles.sectionHeader}>{section.title}</Text>
                  <View style={styles.sliderGroup}>
                    {section.items.map((item) => (
                      <CompactSliderInput
                        key={item.key}
                        label={item.label}
                        value={(values[item.key as keyof AdjustmentValues] as number | undefined) ?? item.def}
                        min={item.min}
                        max={item.max}
                        step={1}
                        decimals={0}
                        unit={item.unit}
                        defaultValue={item.def}
                        accentColor={item.color}
                        showSteppers={true}
                        onDragStart={() => setIsDragging(true)}
                        onDragEnd={() => setIsDragging(false)}
                        onChange={(val) => handleFieldChange(item.key as keyof AdjustmentValues, val)}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}

          {activeTab === 'wheels' && (
            <View>
              <Text style={styles.sectionHeader}>3-WAY COLOR WHEELS</Text>
              <View style={styles.wheelsGrid}>
                <ColorWheelControl
                  label="Shadows"
                  value={values.colorWheels?.shadows || DEFAULT_WHEEL}
                  onChange={(w) => handleWheelChange('shadows', w)}
                  onReset={() => handleWheelChange('shadows', { ...DEFAULT_WHEEL })}
                  onDragStateChange={setIsDragging}
                />
                <ColorWheelControl
                  label="Midtones"
                  value={values.colorWheels?.midtones || DEFAULT_WHEEL}
                  onChange={(w) => handleWheelChange('midtones', w)}
                  onReset={() => handleWheelChange('midtones', { ...DEFAULT_WHEEL })}
                  onDragStateChange={setIsDragging}
                />
                <ColorWheelControl
                  label="Highlights"
                  value={values.colorWheels?.highlights || DEFAULT_WHEEL}
                  onChange={(w) => handleWheelChange('highlights', w)}
                  onReset={() => handleWheelChange('highlights', { ...DEFAULT_WHEEL })}
                  onDragStateChange={setIsDragging}
                />
              </View>
            </View>
          )}

          {activeTab === 'hsl' && (
            <HSLAdjustModal
              visible={true}
              isInline={true}
              onClose={onClose}
              initialAdjustments={values.hslAdjustments}
              onApply={(hsl) => {
                setActivePresetId(null);
                emitUpdate({
                  ...values,
                  gradingBypass: false,
                  hslAdjustments: hsl,
                });
              }}
            />
          )}

          {activeTab === 'curves' && (
            <View>
              <Text style={styles.sectionHeader}>TONE CURVES (RGB)</Text>
              <ToneCurveGraph
                curves={values.toneCurves || {}}
                onChange={handleCurvesChange}
                onDragStateChange={setIsDragging}
              />
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  inlineWrapper: {
    flex: 1,
    width: '100%',
    backgroundColor: '#09090B',
  },
  inlineWrapperDocked: {
    backgroundColor: 'transparent',
  },
  sheetContainer: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  actionRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  addLayerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  addLayerBtnText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '600',
  },
  layerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  layerBadgeText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '600',
  },
  compareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  compareBtnActive: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderColor: 'rgba(245, 158, 11, 0.45)',
  },
  compareBtnText: {
    color: '#D4D4D8',
    fontSize: 11,
    fontWeight: '600',
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  resetBtnText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '500',
  },
  tabBarWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  tabBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'transparent',
  },
  tabPillActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
  },
  tabText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  tabDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#F59E0B',
  },
  contentScroll: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 28,
  },
  sectionHeader: {
    color: '#71717A',
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginTop: 4,
  },
  sliderGroup: {
    gap: 11,
    marginBottom: 14,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetCard: {
    width: '23%',
    minWidth: 74,
    flexGrow: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    padding: 8,
    alignItems: 'center',
    gap: 6,
  },
  presetCardSelected: {
    borderColor: '#F59E0B',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
  },
  presetSwatchRow: {
    flexDirection: 'row',
    width: 34,
    height: 20,
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  presetSwatchHalf: {
    flex: 1,
    height: '100%',
  },
  presetName: {
    color: '#D4D4D8',
    fontSize: 10.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  presetNameSelected: {
    color: '#FFFFFF',
  },
  wheelsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
});
