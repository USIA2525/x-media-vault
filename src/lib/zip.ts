import { guessExt } from "./downloader";
import type { ParsedPost } from "./parser";

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosTimeDate(d: Date): { time: number; date: number } {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const year = Math.max(1980, d.getFullYear()) - 1980;
  const date = ((year & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

export function createZipBlob(entries: ZipEntry[]): Blob {
  const encoder = new TextEncoder();
  const { time, date } = dosTimeDate(new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + data.length;
  }

  let centralSize = 0;
  for (const c of centralParts) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [
    ...localParts.map((u) => new Uint8Array(u)),
    ...centralParts.map((u) => new Uint8Array(u)),
    new Uint8Array(eocd),
  ];
  return new Blob(blobParts, { type: "application/zip" });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeSeg(v: string): string {
  return v.replace(/[^a-zA-Z0-9_-]/g, "_") || "unknown";
}

export async function buildMediaArchiveZip(
  posts: ParsedPost[],
  getBlob: (postId: string, index: number) => Promise<Blob | null>,
  includeHtmlAlbum: boolean,
  onProgress?: (done: number, total: number) => void
): Promise<{ blob: Blob; mediaCount: number }> {
  const entries: ZipEntry[] = [];
  const encoder = new TextEncoder();
  const totalMedia = posts.reduce((acc, p) => acc + p.media.length, 0);
  let processed = 0;
  let mediaCount = 0;

  const fileMap = new Map<string, string>();

  for (const post of posts) {
    for (let i = 0; i < post.media.length; i += 1) {
      const item = post.media[i];
      let mediaBlob = await getBlob(post.id, i);
      if (!mediaBlob) {
        try {
          const res = await fetch(item.url);
          if (res.ok) mediaBlob = await res.blob();
        } catch {
          // skip unreachable
        }
      }
      if (mediaBlob) {
        const ext = guessExt(item);
        const relPath = `media/${safeSeg(post.authorHandle)}/${post.id}_${i + 1}.${ext}`;
        const buf = new Uint8Array(await mediaBlob.arrayBuffer());
        entries.push({ name: relPath, data: buf });
        fileMap.set(`${post.id}_${i}`, relPath);
        mediaCount += 1;
      }
      processed += 1;
      onProgress?.(processed, totalMedia);
    }
  }

  const meta = {
    version: 2,
    exportedAt: new Date().toISOString(),
    postCount: posts.length,
    mediaCount,
    posts,
  };
  entries.push({ name: "metadata.json", data: encoder.encode(JSON.stringify(meta, null, 2)) });

  if (includeHtmlAlbum) {
    const cards = posts.map((post) => {
      const mediaHtml = post.media.map((item, idx) => {
        const rel = fileMap.get(`${post.id}_${idx}`);
        const src = rel ?? item.url;
        if (item.type === "photo") {
          return `<a href="${escapeHtml(src)}" target="_blank"><img src="${escapeHtml(src)}" loading="lazy" alt="" /></a>`;
        }
        return `<video src="${escapeHtml(src)}" controls loop playsinline></video>`;
      }).join("");
      const tagsHtml = (post.tags ?? []).map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join("");
      const noteHtml = post.note ? `<div class="note">${escapeHtml(post.note)}</div>` : "";
      return `<article class="card">
        <div class="head"><strong>${escapeHtml(post.authorName)}</strong> <span>@${escapeHtml(post.authorHandle)}</span> <a href="${escapeHtml(post.url)}" target="_blank">元ポスト</a></div>
        <p class="text">${escapeHtml(post.text)}</p>
        ${noteHtml}
        ${tagsHtml ? `<div class="tags">${tagsHtml}</div>` : ""}
        <div class="media">${mediaHtml}</div>
      </article>`;
    }).join("\n");

    const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>X Media Vault Album (${posts.length} posts)</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:16px;background:#0f1419;color:#e7e9ea;font-family:system-ui,sans-serif;font-size:14px}
header{max-width:1100px;margin:0 auto 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
input{padding:8px 12px;border-radius:8px;border:1px solid #2f3336;background:#16181c;color:#e7e9ea;min-width:240px}
main{max-width:1100px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}
.card{background:#16181c;border:1px solid #2f3336;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
.head{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px}
.head span{color:#8b98a5}
.head a{margin-left:auto;color:#1d9bf0;text-decoration:none}
.text{margin:0;white-space:pre-wrap;word-break:break-word;line-height:1.45}
.note{padding:6px 8px;border-radius:6px;background:#1f2937;color:#fde68a;font-size:12px}
.tags{display:flex;gap:4px;flex-wrap:wrap}
.tag{font-size:11px;padding:2px 7px;border-radius:999px;background:#1d2d3a;color:#7dd3fc}
.media{display:flex;flex-direction:column;gap:8px}
.media img,.media video{width:100%;max-height:360px;object-fit:contain;border-radius:8px;background:#000}
</style>
</head>
<body>
<header>
  <h1>X Media Vault Album (${posts.length}件 / メディア${mediaCount}点)</h1>
  <input id="q" type="search" placeholder="キーワード・@handle・タグで絞込..." />
</header>
<main id="grid">${cards}</main>
<script>
document.getElementById("q").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  for (const el of document.querySelectorAll(".card")) {
    el.style.display = !q || el.textContent.toLowerCase().includes(q) ? "" : "none";
  }
});
</script>
</body>
</html>`;
    entries.unshift({ name: "index.html", data: encoder.encode(html) });
  }

  return { blob: createZipBlob(entries), mediaCount };
}
