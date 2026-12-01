import React, { useState } from "react";
import { View, Text } from "react-native";
import { TactileTouchable as TouchableOpacity } from "../../Common/TactileTouchable";
import Ionicons from "@expo/vector-icons/Ionicons";
import { KeyframePoint, MaskKeyframePoint } from "../../../types/project";
import { styles } from "./KeyframeModalStyles";

interface KeyframePointsListProps {
  keyframes: KeyframePoint[];
  maskKeyframes?: MaskKeyframePoint[];
  localTime: number;
  clipStart: number;
  formatSec: (s: number) => string;
  onJumpToKeyframe: (time: number) => void;
  onDeleteKeyframeAtTime?: (time: number) => void;
  onDeleteMaskKeyframeAtTime?: (time: number) => void;
  onClearAllKeyframes?: () => void;
  onClearAllMaskKeyframes?: () => void;
}

export default function KeyframePointsList({
  keyframes,
  maskKeyframes,
  localTime,
  clipStart,
  formatSec,
  onJumpToKeyframe,
  onDeleteKeyframeAtTime,
  onDeleteMaskKeyframeAtTime,
  onClearAllKeyframes,
  onClearAllMaskKeyframes,
}: KeyframePointsListProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmClearMask, setConfirmClearMask] = useState(false);

  const hasMotionKfs = keyframes && keyframes.length > 0;
  const hasMaskKfs = maskKeyframes && maskKeyframes.length > 0;

  if (!hasMotionKfs && !hasMaskKfs) return null;

  return (
    <View style={styles.keyframesListCard}>
      {/* 1. Motion / Transform Keyframe Points */}
      {hasMotionKfs && (
        <>
          <Text style={styles.sectionHeader}>
            MOTION KEYFRAME POINTS ({keyframes.length})
          </Text>

          {keyframes.map((kf, idx) => {
            const isCurrent = Math.abs(kf.time - localTime) < 0.12;
            const kfScale = kf.transform?.scale ?? 1;
            const kfRot = kf.transform?.rotation ?? 0;
            const kfOp = kf.opacity !== undefined ? kf.opacity : 1.0;

            return (
              <View
                key={`motion-${idx}`}
                style={[styles.keyframeItem, isCurrent && styles.keyframeItemActive]}
              >
                <TouchableOpacity
                  style={styles.keyframeItemLeft}
                  onPress={() => onJumpToKeyframe(kf.time)}
                  activeOpacity={0.7}
                >
                  <View
                    style={[
                      styles.kfDiamondBadge,
                      isCurrent && styles.kfDiamondBadgeActive,
                    ]}
                  >
                    <Ionicons
                      name="diamond"
                      size={12}
                      color={isCurrent ? "#000000" : "#EDEDED"}
                    />
                  </View>
                  <View>
                    <Text style={styles.keyframeItemTime}>
                      {formatSec(clipStart + kf.time)} (+{kf.time.toFixed(2)}s)
                    </Text>
                    <Text style={styles.keyframeItemDetails}>
                      {kfScale.toFixed(1)}x • {kfRot}° • {Math.round(kfOp * 100)}% op
                    </Text>
                  </View>
                </TouchableOpacity>

                <View style={styles.keyframeItemActions}>
                  <TouchableOpacity
                    style={styles.kfJumpBtn}
                    onPress={() => onJumpToKeyframe(kf.time)}
                    accessibilityLabel={isCurrent ? "Active keyframe" : "Jump to keyframe"}
                  >
                    <Ionicons
                      name={isCurrent ? "locate" : "arrow-forward"}
                      size={13}
                      color={isCurrent ? "#FFFFFF" : "#8E8E93"}
                    />
                  </TouchableOpacity>

                  {onDeleteKeyframeAtTime && (
                    <TouchableOpacity
                      style={styles.kfDeleteBtn}
                      onPress={() => {
                        onDeleteKeyframeAtTime(kf.time);
                      }}
                      accessibilityLabel="Delete keyframe"
                    >
                      <Ionicons name="trash-outline" size={13} color="#EF4444" />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })}

          {/* Clear All Transform Keyframes Button */}
          {onClearAllKeyframes && (
            <View style={styles.clearAllContainer}>
              {confirmClear ? (
                <View style={styles.confirmClearRow}>
                  <Text style={styles.confirmClearText}>Remove all motion keyframes?</Text>
                  <TouchableOpacity
                    style={styles.confirmClearYesBtn}
                    onPress={() => {
                      onClearAllKeyframes();
                      setConfirmClear(false);
                    }}
                  >
                    <Text style={styles.confirmClearYesText}>Yes, Clear All</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.confirmClearCancelBtn}
                    onPress={() => setConfirmClear(false)}
                  >
                    <Text style={styles.confirmClearCancelText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.clearAllBtn}
                  onPress={() => setConfirmClear(true)}
                >
                  <Ionicons name="trash-bin-outline" size={13} color="#8E8E93" />
                  <Text style={styles.clearAllBtnText}>
                    Clear Motion Keyframes
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </>
      )}

      {/* 2. Mask Keyframe Points */}
      {hasMaskKfs && (
        <View style={{ marginTop: hasMotionKfs ? 14 : 0 }}>
          <Text style={[styles.sectionHeader, { color: "#C084FC" }]}>
            MASK KEYFRAME POINTS ({maskKeyframes.length})
          </Text>

          {maskKeyframes.map((mkf, idx) => {
            const isCurrent = Math.abs(mkf.time - localTime) < 0.12;
            const shape = mkf.mask?.shape || "mask";
            const size = Math.round(mkf.mask?.size ?? 60);
            const feather = Math.round(mkf.mask?.feather ?? 0);
            const rot = Math.round(mkf.mask?.rotation ?? 0);
            const posX = Math.round(mkf.mask?.x ?? 0);
            const posY = Math.round(mkf.mask?.y ?? 0);

            return (
              <View
                key={`mask-${idx}`}
                style={[
                  styles.keyframeItem,
                  isCurrent && [styles.keyframeItemActive, { borderColor: "#00E5FF" }],
                ]}
              >
                <TouchableOpacity
                  style={styles.keyframeItemLeft}
                  onPress={() => onJumpToKeyframe(mkf.time)}
                  activeOpacity={0.7}
                >
                  <View
                    style={[
                      styles.kfDiamondBadge,
                      { backgroundColor: isCurrent ? "#FFFFFF" : "rgba(255, 255, 255, 0.10)" },
                      isCurrent && { borderColor: "#00E5FF" },
                    ]}
                  >
                    <Ionicons
                      name="diamond"
                      size={12}
                      color={isCurrent ? "#000000" : "#8E8E93"}
                    />
                  </View>
                  <View>
                    <Text style={styles.keyframeItemTime}>
                      {formatSec(clipStart + mkf.time)} (+{mkf.time.toFixed(2)}s)
                    </Text>
                    <Text style={styles.keyframeItemDetails}>
                      {shape.toUpperCase()} • ({posX > 0 ? `+${posX}` : posX}, {posY > 0 ? `+${posY}` : posY}) • {size}% sz • {feather}px ftr • {rot}°
                    </Text>
                  </View>
                </TouchableOpacity>

                <View style={styles.keyframeItemActions}>
                  <TouchableOpacity
                    style={[styles.kfJumpBtn, { backgroundColor: isCurrent ? "rgba(168, 85, 247, 0.25)" : "#182030" }]}
                    onPress={() => onJumpToKeyframe(mkf.time)}
                    accessibilityLabel={isCurrent ? "Active mask keyframe" : "Jump to mask keyframe"}
                  >
                    <Ionicons
                      name={isCurrent ? "locate" : "arrow-forward"}
                      size={13}
                      color={isCurrent ? "#C084FC" : "#8E95A5"}
                    />
                  </TouchableOpacity>

                  {onDeleteMaskKeyframeAtTime && (
                    <TouchableOpacity
                      style={styles.kfDeleteBtn}
                      onPress={() => {
                        onDeleteMaskKeyframeAtTime(mkf.time);
                      }}
                      accessibilityLabel="Delete mask keyframe"
                    >
                      <Ionicons name="trash-outline" size={13} color="#EF4444" />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })}

          {/* Clear All Mask Keyframes Button */}
          {onClearAllMaskKeyframes && (
            <View style={styles.clearAllContainer}>
              {confirmClearMask ? (
                <View style={styles.confirmClearRow}>
                  <Text style={styles.confirmClearText}>Remove all mask keyframes?</Text>
                  <TouchableOpacity
                    style={styles.confirmClearYesBtn}
                    onPress={() => {
                      onClearAllMaskKeyframes();
                      setConfirmClearMask(false);
                    }}
                  >
                    <Text style={styles.confirmClearYesText}>Yes, Clear All</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.confirmClearCancelBtn}
                    onPress={() => setConfirmClearMask(false)}
                  >
                    <Text style={styles.confirmClearCancelText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.clearAllBtn}
                  onPress={() => setConfirmClearMask(true)}
                >
                  <Ionicons name="trash-bin-outline" size={13} color="#C084FC" />
                  <Text style={[styles.clearAllBtnText, { color: "#C084FC" }]}>
                    Clear Mask Keyframes
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}
