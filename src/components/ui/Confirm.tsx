import { Trash2, type LucideIcon } from 'lucide-react-native';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { colors, ICON_STROKE } from '@/theme/tokens';

import { Button } from './Button';
import { Rise } from './Rise';
import { Text } from './Text';
import { ToastInModal } from './Toast';

/** Centred question before something is gone for good. Keeping it is the prominent answer; the scrim keeps it too. */
export function Confirm({
  visible,
  title,
  message,
  keep,
  action,
  busy,
  icon: Icon = Trash2,
  onKeep,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  message: string;
  keep: string;
  action: string;
  busy?: boolean;
  icon?: LucideIcon;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const close = () => {
    if (!busy) onKeep();
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={styles.scrim} onPress={close} />
        <Rise from={12} style={styles.box}>
          <View style={styles.medal}>
            <Icon size={24} strokeWidth={ICON_STROKE} color={colors.maroon} />
          </View>
          <View style={{ gap: 6 }}>
            <Text variant="title" color="maroon" align="center" accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            <Text color="muted" align="center">
              {message}
            </Text>
          </View>
          <View style={{ gap: 12 }}>
            <Button title={keep} variant="secondary" fullWidth disabled={busy} onPress={onKeep} />
            <Button title={action} variant="danger" fullWidth loading={busy} onPress={onConfirm} />
          </View>
        </Rise>
        <ToastInModal />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', padding: 22 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  box: {
    width: '100%',
    maxWidth: 400,
    alignSelf: 'center',
    borderRadius: 30,
    backgroundColor: colors.background,
    paddingTop: 28,
    paddingHorizontal: 20,
    paddingBottom: 14,
    gap: 16,
  },
  medal: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  title: { fontSize: 28, lineHeight: 33 },
});
