/** Reading a video's page on the phone. YouTube often refuses the page to our server, but not to a phone. */

const WAIT_MS = 6000;
const MAX_DESCRIPTION = 8000;
const UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128 Mobile Safari/537.36';
const VIDEO_ID = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;

/** The text under the video, and the code of the language it was made in (not of a dubbed voice). */
export function readVideoPage(page: string) {
  let description = '';
  const written = page.match(/"shortDescription":("(?:[^"\\]|\\.)*")/);
  if (written) {
    try {
      description = String(JSON.parse(written[1])).slice(0, MAX_DESCRIPTION);
    } catch {}
  }
  const language =
    page.match(/"audioTrack":\{[^{}]*?"id":"([a-z]{2,3})[^"]*","audioIsDefault":true/)?.[1] ??
    page.match(/"vssId":"a\.([a-z]{2,3})/)?.[1] ?? // YouTube's own captions, made from the sound
    '';
  return { description, language };
}

/** What startImport takes along with a video link, or null: the import works without it, only less exactly. */
export async function videoDetails(url: string): Promise<string | null> {
  const id = url.match(VIDEO_ID)?.[1];
  if (!id) return null;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, {
      signal: stop.signal,
      credentials: 'omit',
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-IN,en;q=0.9' },
    });
    const found = readVideoPage(await res.text());
    return found.description || found.language ? JSON.stringify(found) : null;
  } catch {
    return null; // offline, slow, or a browser, which isn't allowed to read other sites
  } finally {
    clearTimeout(timer);
  }
}
