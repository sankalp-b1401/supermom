import { Image } from 'expo-image';
import { Plus, SendHorizontal, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

import type { Photo } from './Media';

/**
 * WhatsApp's send-photos screen: the chosen photo large, a strip of all of them (tap to view, × to drop),
 * a + tile to add more, and send.
 */
export function PhotoPreview({
  photos,
  max,
  onAdd,
  onRemove,
  onClose,
  onSend,
}: {
  photos: Photo[];
  max: number;
  onAdd: () => void;
  onRemove: (uri: string) => void;
  onClose: () => void;
  onSend: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [picked, setCurrent] = useState(0);
  const current = Math.max(0, Math.min(picked, photos.length - 1));
  const shown = photos[current];

  return (
    <Modal visible={photos.length > 0} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={[styles.root, { paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.top}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={10} onPress={onClose}>
            <X size={26} color={colors.white} />
          </Pressable>
          <Text variant="bodyStrong" color="white">
            {photos.length} of {max} photos
          </Text>
          <View style={{ width: 26 }} />
        </View>

        <View style={styles.stage}>
          {shown && <Image source={{ uri: shown.uri }} style={StyleSheet.absoluteFill} contentFit="contain" />}
        </View>

        <View style={styles.bottom}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
            {photos.map((p, i) => (
              <Pressable
                key={p.uri}
                accessibilityLabel={`Photo ${i + 1}`}
                onPress={() => setCurrent(i)}
                style={[styles.thumb, i === current && styles.thumbOn]}>
                <Image source={{ uri: p.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                <Pressable
                  accessibilityLabel={`Remove photo ${i + 1}`}
                  hitSlop={8}
                  style={styles.remove}
                  onPress={() => onRemove(p.uri)}>
                  <X size={12} color={colors.white} />
                </Pressable>
              </Pressable>
            ))}
            {photos.length < max && (
              <Pressable accessibilityRole="button" accessibilityLabel="Add more photos" onPress={onAdd} style={[styles.thumb, styles.add]}>
                <Plus size={24} color={colors.white} />
              </Pressable>
            )}
          </ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel="Send photos" onPress={onSend} style={styles.send}>
            <SendHorizontal size={22} color={colors.white} />
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0E0B0C' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  stage: { flex: 1, marginVertical: spacing.md },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  strip: { gap: spacing.sm, paddingRight: spacing.sm },
  thumb: { width: 56, height: 56, borderRadius: radii.sm, overflow: 'hidden', backgroundColor: '#2A2426' },
  thumbOn: { borderWidth: 2, borderColor: colors.white },
  add: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' },
  remove: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  send: {
    marginLeft: 'auto',
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.maroon,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
