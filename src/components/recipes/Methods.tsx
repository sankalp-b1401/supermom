import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Ticket } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Sheet, Text } from '@/components/ui';
import { discardSession, loadSession, useUnfinishedImports } from '@/lib/import-sessions';
import { isImportMode, type ImportMode } from '@/lib/imports';
import { getRecipe, type Recipe } from '@/lib/recipes';
import { colors, radii } from '@/theme/tokens';

import { CodeSheet } from './CodeSheet';
import { Dish } from './Dish';

export type Method = ImportMode | 'FORM';

/** The four ways to save a recipe, in the order they are always shown. */
export const METHODS: { key: Method; title: string; hint: string; art: number }[] = [
  { key: 'VOICE', title: 'Voice', hint: 'Say it in your own words', art: require('@/assets/icons/add-recipe/voice.svg') },
  { key: 'IMAGE', title: 'Photo', hint: 'Scan a page or handwritten note', art: require('@/assets/icons/add-recipe/photo.svg') },
  { key: 'LINK', title: 'Link', hint: 'Import from YouTube or a website', art: require('@/assets/icons/add-recipe/link.svg') },
  { key: 'FORM', title: 'Write', hint: 'Type the recipe yourself', art: require('@/assets/icons/add-recipe/write.svg') },
];

function openMethod(key: Method) {
  if (key === 'FORM') router.push('/recipe/edit');
  else router.push({ pathname: '/recipe/import', params: { mode: key } });
}

const FROM: Record<ImportMode, string> = { VOICE: 'From a voice note', LINK: 'From a link', IMAGE: 'From photos' };

/**
 * Opening a way in, with the unfinished check: a way that has an unfinished import (it shows a red dot,
 * `unfinished[key]`) first asks "pick up, or start over?" in a sheet. Render `sheet` once.
 */
export function useMethods() {
  const unfinished = useUnfinishedImports();
  const [asking, setAsking] = useState<{ mode: ImportMode; recipe: Recipe | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const mode = asking?.mode;
  const close = () => setAsking(null);
  const open = async (key: Method) => {
    if (!isImportMode(key) || !unfinished[key]) return openMethod(key);
    const id = (await loadSession(key))?.recipeId;
    const recipe = id ? await getRecipe(id).catch(() => null) : null;
    setAsking({ mode: key, recipe });
  };
  const sheet = (
    <Sheet
      visible={!!asking}
      onClose={close}
      title="Finish your recipe?"
      footer={
        <>
          <Button
            title="Pick up where I left off"
            fullWidth
            onPress={() => {
              close();
              if (mode) router.push({ pathname: '/recipe/import', params: { mode, resume: '1' } });
            }}
          />
          <Button
            title="Discard and start over"
            variant="danger"
            fullWidth
            loading={busy}
            onPress={async () => {
              if (!mode) return;
              setBusy(true);
              await discardSession(mode); // deletes the old draft
              setBusy(false);
              close();
              openMethod(mode);
            }}
          />
        </>
      }>
      {asking && (
        <View style={styles.unfinished}>
          <Dish title={asking.recipe?.title ?? 'Unfinished recipe'} imageKey={asking.recipe?.imageKey} size={88} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="bodyStrong">{asking.recipe?.title ?? 'Unfinished recipe'}</Text>
            <Text variant="small" color="muted">
              {FROM[asking.mode]}
            </Text>
          </View>
        </View>
      )}
      <Text color="muted">Starting over removes your unfinished draft.</Text>
    </Sheet>
  );
  return { open, unfinished, sheet };
}

/** The red dot on a button that has an unfinished import behind it. */
export function UnfinishedDot({ style }: { style?: object }) {
  return <View style={[styles.dot, style]} accessibilityElementsHidden />;
}

type Pick = { onPick: (key: Method) => void; unfinished?: Partial<Record<ImportMode, true>> };
const isOpen = (key: Method, unfinished: Pick['unfinished']) => isImportMode(key) && !!unfinished?.[key];

/** The four ways as large tiles, two by two. */
export function MethodTiles({ onPick, unfinished, except }: Pick & { except?: Method }) {
  return (
    <View style={styles.tiles}>
      {METHODS.filter((m) => m.key !== except).map((m) => (
        <Pressable
          key={m.key}
          accessibilityRole="button"
          accessibilityLabel={`${m.title}. ${m.hint}${isOpen(m.key, unfinished) ? '. Unfinished' : ''}`}
          onPress={() => onPick(m.key)}
          style={({ pressed }) => [styles.tile, pressed && { backgroundColor: colors.cream }]}>
          <Image source={m.art} style={styles.tileArt} contentFit="contain" />
          <View style={{ gap: 4, alignSelf: 'stretch' }}>
            <Text variant="heading" style={{ fontSize: 21 }}>
              {m.title}
            </Text>
            <Text variant="small" color="muted">
              {m.hint}
            </Text>
          </View>
          {isOpen(m.key, unfinished) && <UnfinishedDot style={{ position: 'absolute', top: 14, right: 14 }} />}
        </Pressable>
      ))}
    </View>
  );
}

/** Home's row of the four ways. */
export function MethodShortcuts({ onPick, unfinished }: Pick) {
  return (
    <View style={styles.shortcuts}>
      {METHODS.map((m) => (
        <Pressable
          key={m.key}
          accessibilityRole="button"
          accessibilityLabel={`Save a recipe: ${m.title}. ${m.hint}${isOpen(m.key, unfinished) ? '. Unfinished' : ''}`}
          onPress={() => onPick(m.key)}
          style={({ pressed }) => [styles.shortcut, pressed && { opacity: 0.7 }]}>
          <View style={styles.shortcutBox}>
            <Image source={m.art} style={styles.shortcutArt} contentFit="contain" />
            {isOpen(m.key, unfinished) && <UnfinishedDot style={{ position: 'absolute', top: -3, right: -3 }} />}
          </View>
          <Text variant="small" style={{ fontWeight: '600' }}>
            {m.title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** "Save a recipe": the four ways and the share code, over Home or the cookbook. */
export function SaveRecipeSheet({
  visible,
  onClose,
  onPick,
  unfinished,
}: Pick & { visible: boolean; onClose: () => void }) {
  const [code, setCode] = useState(false);
  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        title="Save a recipe"
        footer={
          <Button
            title="Enter a share code"
            icon={Ticket}
            variant="secondary"
            fullWidth
            onPress={() => {
              onClose();
              setCode(true);
            }}
          />
        }>
        <MethodTiles
          unfinished={unfinished}
          onPick={(key) => {
            onClose();
            onPick(key);
          }}
        />
      </Sheet>
      <CodeSheet visible={code} onClose={() => setCode(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  unfinished: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  dot: { width: 11, height: 11, borderRadius: 6, backgroundColor: colors.alert, borderWidth: 1.5, borderColor: colors.white },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 190,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 18,
    paddingHorizontal: 13,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cream2,
  },
  tileArt: { width: 61, height: 61, marginTop: 10 },
  shortcuts: { flexDirection: 'row', justifyContent: 'space-between' },
  shortcut: { flex: 1, alignItems: 'center', gap: 6 },
  shortcutBox: { width: 59, height: 59, borderRadius: 20, backgroundColor: colors.cream2, alignItems: 'center', justifyContent: 'center' },
  shortcutArt: { width: 47, height: 47 },
});
