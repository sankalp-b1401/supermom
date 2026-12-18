/**
 * Photos bundled for the development sample recipes (credits: assets/images/samples/CREDITS.md, not shown in the app).
 * A sample recipe stores `imageKey: "sample:<slug>"`; real recipes use Storage keys. A `plate` is a cut-out of the whole
 * plate (transparent corners), drawn as it is; the others are cropped to a circle. They belong to these sample records
 * only: a recipe without a photo never borrows another dish's picture.
 */
export const PLATES = {
  rajma: require('../../assets/images/dishes/rajma-chawal.webp'),
  poha: require('../../assets/images/dishes/kanda-poha.webp'),
  paneer: require('../../assets/images/dishes/paneer-butter-masala.webp'),
  halwa: require('../../assets/images/dishes/gajar-halwa.webp'),
} as const;

const PHOTOS: Record<string, { source: number; plate?: boolean }> = {
  'rajma-chawal': { source: PLATES.rajma, plate: true },
  'kanda-poha': { source: PLATES.poha, plate: true },
  'paneer-butter-masala': { source: PLATES.paneer, plate: true },
  'gajar-halwa': { source: PLATES.halwa, plate: true },
  'adrak-chai': { source: require('../../assets/images/samples/adrak-chai.jpg') },
  'paneer-bhurji': { source: require('../../assets/images/samples/paneer-bhurji.jpg') },
};

export const SAMPLE_PREFIX = 'sample:';

/** The bundled photo for a sample recipe's imageKey, or null. */
export function samplePhoto(imageKey: string | null | undefined) {
  if (!imageKey?.startsWith(SAMPLE_PREFIX)) return null;
  return PHOTOS[imageKey.slice(SAMPLE_PREFIX.length)] ?? null;
}

/** "Rajma chawal" → "rajma-chawal"; matches a photo slug when one exists. */
export function sampleSlug(title: string) {
  return title.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
}
