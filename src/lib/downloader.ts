import type { MediaItem, ParsedPost } from "./parser";

function guessExt(item: MediaItem): string {
  if (item.type === "video" || item.type === "gif") return "mp4";
  try {
    const u = new URL(item.url);
    const fmt = u.searchParams.get("format");
    if (fmt && /^[a-z0-9]+$/i.test(fmt)) return fmt.toLowerCase();
    const m = u.pathname.match(/\.([a-z0-9]+)$/i);
    if (m) return m[1].toLowerCase();
  } catch {
    // fallback
  }
  return "jpg";
}

function safeName(v: string): string {
  return v.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export async function downloadMediaItem(post: ParsedPost, item: MediaItem, index: number): Promise<number> {
  const filename = `${safeName(post.authorHandle)}_${post.id}_${index + 1}.${guessExt(item)}`;
  return chrome.downloads.download({
    url: item.url,
    filename,
    saveAs: false,
    conflictAction: "uniquify",
  });
}

export async function downloadPostMedia(post: ParsedPost): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < post.media.length; i += 1) {
    ids.push(await downloadMediaItem(post, post.media[i], i));
  }
  return ids;
}
