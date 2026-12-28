import type { MediaItem, ParsedPost } from "./parser";
import { loadSettings } from "./settings";

export function guessExt(item: MediaItem): string {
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

function safePart(v: string): string {
  return v.replace(/[^a-zA-Z0-9_-]/g, "_") || "unknown";
}

function formatDateToken(createdAt: string): string {
  const d = createdAt ? new Date(createdAt) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

export function formatDownloadFilename(template: string, post: ParsedPost, item: MediaItem, index: number): string {
  const ext = guessExt(item);
  const replaced = template
    .replace(/\{handle\}/g, safePart(post.authorHandle))
    .replace(/\{id\}/g, safePart(post.id))
    .replace(/\{index\}/g, String(index + 1))
    .replace(/\{date\}/g, formatDateToken(post.createdAt))
    .replace(/\{ext\}/g, ext);

  const segments = replaced
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => seg.trim().replace(/[<>:"|?*\x00-\x1f]/g, "_"))
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..");

  if (segments.length === 0) {
    return `${safePart(post.authorHandle)}_${post.id}_${index + 1}.${ext}`;
  }
  const last = segments[segments.length - 1];
  if (!last.includes(".")) {
    segments[segments.length - 1] = `${last}.${ext}`;
  }
  return segments.join("/");
}

export async function downloadMediaItem(
  post: ParsedPost,
  item: MediaItem,
  index: number,
  templateOverride?: string
): Promise<number> {
  const template = templateOverride ?? (await loadSettings()).downloadTemplate;
  const filename = formatDownloadFilename(template, post, item, index);
  return chrome.downloads.download({
    url: item.url,
    filename,
    saveAs: false,
    conflictAction: "uniquify",
  });
}

export async function downloadPostMedia(post: ParsedPost): Promise<number[]> {
  const template = (await loadSettings()).downloadTemplate;
  const ids: number[] = [];
  for (let i = 0; i < post.media.length; i += 1) {
    ids.push(await downloadMediaItem(post, post.media[i], i, template));
  }
  return ids;
}
