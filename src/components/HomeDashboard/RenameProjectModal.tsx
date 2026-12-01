import React from 'react';
import { View, Text, Modal, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import { TactileTouchable as TouchableOpacity } from '../Common/TactileTouchable';
import { styles } from './HomeDashboardStyles';

interface RenameProjectModalProps {
  renamingProject: { id: string; title: string } | null;
  newTitleText: string;
  setNewTitleText: (text: string) => void;
  onClose: () => void;
  onSave: () => void;
}

export const RenameProjectModal: React.FC<RenameProjectModalProps> = ({
  renamingProject,
  newTitleText,
  setNewTitleText,
  onClose,
  onSave,
}) => {
  return (
    <Modal
      visible={!!renamingProject}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={onClose}
        >
          <TouchableOpacity activeOpacity={1} style={styles.modalContent}>
            <Text style={styles.modalTitle}>Rename Project</Text>

            <TextInput
              style={styles.titleInput}
              value={newTitleText}
              onChangeText={setNewTitleText}
              placeholder="Project title..."
              placeholderTextColor="#71717A"
              autoFocus
              selectTextOnFocus
              maxLength={40}
              onSubmitEditing={onSave}
            />

            <View style={styles.modalButtonsRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => {
                  onClose();
                }}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.saveBtn,
                  !newTitleText.trim() && styles.saveBtnDisabled,
                ]}
                disabled={!newTitleText.trim()}
                onPress={onSave}
              >
                <Text style={styles.saveBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    </Modal>
  );
};

export default RenameProjectModal;
