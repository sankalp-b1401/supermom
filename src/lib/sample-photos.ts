/**
 * Photos bundled for the development sample recipes (credits: assets/images/samples/CREDITS.md, not shown in the app).
 * A sample recipe stores `imageKey: "sample:<slug>"`; real recipes will use Storage keys once photo upload lands.
 */
const PHOTOS: Record<string, { source: number }> = {
  'rajma-chawal': { source: require('../../assets/images/samples/rajma-chawal.jpg') },
  'kanda-poha': { source: require('../../assets/images/samples/kanda-poha.jpg') },
  'adrak-chai': { source: require('../../assets/images/samples/adrak-chai.jpg') },
  'paneer-bhurji': { source: require('../../assets/images/samples/paneer-bhurji.jpg') },
  'gajar-halwa': { source: require('../../assets/images/samples/gajar-halwa.jpg') },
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
