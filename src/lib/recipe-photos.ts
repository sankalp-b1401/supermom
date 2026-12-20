import { getUrl, remove, uploadData } from 'aws-amplify/storage';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';

import { toast } from '@/components/ui';

import { onAccountChange } from './account';

/**
 * Recipe cover photos. Stored at recipe-photos/{identityId}/… (owner writes, any signed-in user reads);
 * Recipe.imageKey holds that path. A recipe saved with its photo skipped gets a picture made by the backend, under
 * recipe-photos/generated/ (services/recipe_images). Sample recipes use "sample:<slug>" instead (see sample-photos.ts).
 */
export const PHOTO_PREFIX = 'recipe-photos/';
export const isStoredPhoto = (key: string | null | undefined): key is string => !!key?.startsWith(PHOTO_PREFIX);
/** A picture made by AI, or a shared copy of one. Nobody's own photo, and never proof of what was cooked or eaten. */
export const isMadePicture = (key: string | null | undefined) => /^recipe-photos\/(shared\/)?generated\//.test(key ?? '');

export type PickedPhoto = { uri: string; mimeType?: string | null };

/** Camera or gallery, cropped to the card's 4:3 and compressed. Null when cancelled or not allowed. */
export async function pickRecipePhoto(camera: boolean): Promise<PickedPhoto | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [4, 3], quality: 0.6 };
  if (camera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      toast({ kind: 'error', message: 'Allow the camera to take a photo of your dish.' });
      return null;
    }
  }
  const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets[0]) return null;
  return { uri: res.assets[0].uri, mimeType: res.assets[0].mimeType };
}

/** Upload a picked photo; returns the key to store in Recipe.imageKey. */
export async function uploadRecipePhoto(photo: PickedPhoto) {
  const ext = photo.mimeType?.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  const blob = await (await fetch(photo.uri)).blob();
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { path } = await uploadData({
    path: ({ identityId }) => `${PHOTO_PREFIX}${identityId}/${name}`,
    data: blob,
    options: { contentType: photo.mimeType ?? 'image/jpeg' },
  }).result;
  urls.set(path, { url: photo.uri, until: Date.now() + 60 * 60 * 1000 }); // show the local copy straight away
  return path;
}

/** Best effort: drop a replaced photo. A failure only leaves an orphan file. The backend drops the pictures it made. */
export function deleteRecipePhoto(key: string | null | undefined) {
  if (isStoredPhoto(key) && !isMadePicture(key)) void remove({ path: key }).catch(() => {});
}

// Signed URLs last an hour; keep them so lists don't re-sign on every render.
const urls = new Map<string, { url: string; until: number }>();
const EXPIRES_S = 60 * 60;
onAccountChange(() => urls.clear());

export async function recipePhotoUrl(key: string) {
  const hit = urls.get(key);
  if (hit && hit.until > Date.now() + 60_000) return hit.url;
  const { url } = await getUrl({ path: key, options: { expiresIn: EXPIRES_S } });
  urls.set(key, { url: url.toString(), until: Date.now() + EXPIRES_S * 1000 });
  return url.toString();
}

/** The photo's URL for <Image>, or null while it loads / when there's no stored photo. */
export function useRecipePhotoUrl(key: string | null | undefined) {
  const cached = isStoredPhoto(key) ? urls.get(key)?.url ?? null : null;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!isStoredPhoto(key) || cached) return;
    let alive = true;
    recipePhotoUrl(key)
      .then((url) => alive && setLoaded({ key, url }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, cached]);
  if (!isStoredPhoto(key)) return null;
  return cached ?? (loaded?.key === key ? loaded.url : null);
}

/** A signed URL for one of the user's own stored files (a voice note under imports/), or null while it loads. */
export function useSignedUrl(key: string | null | undefined) {
  const cached = key ? urls.get(key)?.url ?? null : null;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!key || cached) return;
    let alive = true;
    recipePhotoUrl(key)
      .then((url) => alive && setLoaded({ key, url }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, cached]);
  if (!key) return null;
  return cached ?? (loaded?.key === key ? loaded.url : null);
}
