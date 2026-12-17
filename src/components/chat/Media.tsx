import { Image } from 'expo-image';
import { Globe, Play } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

export type Photo = { uri: string; mimeType?: string | null };

const W = 250;
const GAP = 3;

/** WhatsApp's album layout: 1 photo tall, 2 side by side, 3–4 as a 2×2 grid. */
export function PhotoGrid({ photos, onOpen }: { photos: Photo[]; onOpen?: (i: number) => void }) {
  const n = photos.length;
  const cell = (W - GAP) / 2;
  const sizes =
    n === 1
      ? [{ width: W, height: 300 }]
      : n === 2
        ? [{ width: cell, height: 200 }, { width: cell, height: 200 }]
        : photos.map(() => ({ width: cell, height: cell }));
  return (
    <View style={[styles.grid, { width: W }]}>
      {photos.slice(0, 4).map((p, i) => (
        <Pressable key={p.uri} onPress={() => onOpen?.(i)} accessibilityLabel={`Photo ${i + 1}`}>
          <Image source={{ uri: p.uri }} style={[styles.photo, sizes[i] ?? sizes[0]]} contentFit="cover" />
        </Pressable>
      ))}
      {n === 3 && <View style={{ width: cell, height: cell }} />}
    </View>
  );
}

export function youTubeId(url: string) {
  const m = url.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  return m?.[1] ?? null;
}

export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\.|^m\./, '');
  } catch {
    return url;
  }
}

/** The preview block WhatsApp puts above a shared link: a thumbnail for YouTube, the site for anything else. */
export function LinkPreview({ url }: { url: string }) {
  const id = youTubeId(url);
  if (id) {
    return (
      <View style={styles.preview}>
        <View>
          <Image source={{ uri: `https://img.youtube.com/vi/${id}/hqdefault.jpg` }} style={styles.thumb} contentFit="cover" />
          <View style={styles.playWrap}>
            <View style={styles.play}>
              <Play size={20} color={colors.white} fill={colors.white} />
            </View>
          </View>
        </View>
        <View style={styles.previewText}>
          <Text variant="bodyStrong" numberOfLines={1}>
            YouTube video
          </Text>
          <Text variant="caption" color="muted" style={{ fontWeight: '400' }}>
            youtube.com
          </Text>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.preview, styles.previewRow]}>
      <View style={styles.siteIcon}>
        <Globe size={22} color={colors.maroon} />
      </View>
      <View style={[styles.previewText, { flex: 1 }]}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {hostOf(url)}
        </Text>
        <Text variant="caption" color="muted" style={{ fontWeight: '400' }}>
          Recipe page
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  photo: { borderRadius: radii.sm, backgroundColor: colors.skeleton },
  preview: { width: W, borderRadius: radii.sm, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.05)' },
  previewRow: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: W, height: 140, backgroundColor: colors.skeleton },
  playWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  play: {
    width: 46,
    height: 32,
    borderRadius: 9,
    backgroundColor: 'rgba(204,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewText: { paddingHorizontal: spacing.sm, paddingVertical: 6 },
  siteIcon: {
    width: 52,
    height: 52,
    backgroundColor: colors.cream2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
