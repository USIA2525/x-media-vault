export interface MediaItem {
  type: "photo" | "video" | "gif";
  url: string;
  thumbnailUrl?: string;
}

export interface QuotedPost {
  id: string;
  authorHandle: string;
  authorName: string;
  text: string;
  url: string;
}

export interface ParsedPost {
  id: string;
  url: string;
  authorName: string;
  authorHandle: string;
  text: string;
  createdAt: string;
  media: MediaItem[];
  source?: "fxembed" | "passive";
  favorite?: boolean;
  tags?: string[];
  loginRequired?: boolean;
  restrictedReasons?: string[];
  savedAt?: number;
  note?: string;
  replyToId?: string;
  conversationId?: string;
  quotedPost?: QuotedPost;
}


export function canonicalMediaKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return rawUrl.split("?")[0];
  }
}

function dedupeMedia(items: MediaItem[]): MediaItem[] {
  const seen = new Set<string>();
  const out: MediaItem[] = [];
  for (const item of items) {
    const key = canonicalMediaKey(item.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function extractPostId(input: string): string | null {
  const s = input.trim();
  if (/^\d{5,}$/.test(s)) return s;
  const m = s.match(/(?:x\.com|twitter\.com)\/[^/]+\/status\/(\d+)/i);
  return m ? m[1] : null;
}

function toOrigImageUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.hostname === "pbs.twimg.com") {
      u.searchParams.set("name", "orig");
      return u.toString();
    }
    return raw;
  } catch {
    return raw;
  }
}

interface RawVariant { url?: string; content_type?: string; bitrate?: number; }
interface RawMedia { type?: string; url?: string; thumbnail_url?: string; variants?: RawVariant[]; }
interface RawStatus {
  id?: string;
  url?: string;
  text?: string;
  created_at?: string;
  author?: { name?: string; screen_name?: string };
  media?: { all?: RawMedia[]; photos?: RawMedia[]; videos?: RawMedia[] };
}
interface RawFxResponse { message?: string; status?: RawStatus; tweet?: RawStatus; }

function pickBestVariant(variants?: RawVariant[]): string | null {
  if (!Array.isArray(variants) || variants.length === 0) return null;
  const mp4s = variants
    .filter((v) => v.content_type === "video/mp4" && typeof v.url === "string")
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
  return mp4s[0]?.url ?? null;
}

export function parseFxEmbedResponse(data: unknown, fallbackId: string): ParsedPost {
  const payload = data as RawFxResponse;
  const raw = payload.status ?? payload.tweet;
  if (!raw) throw new Error(payload.message || "投稿データを取得できませんでした");

  const entries: RawMedia[] = raw.media?.all ?? [
    ...(raw.media?.photos ?? []),
    ...(raw.media?.videos ?? []),
  ];

  const media: MediaItem[] = [];
  for (const e of entries) {
    if (e.type === "video" || e.type === "gif") {
      const videoUrl = pickBestVariant(e.variants) ?? (typeof e.url === "string" ? e.url : null);
      if (videoUrl) {
        media.push({
          type: e.type === "gif" ? "gif" : "video",
          url: videoUrl,
          thumbnailUrl: e.thumbnail_url,
        });
      }
    } else if (typeof e.url === "string") {
      media.push({ type: "photo", url: toOrigImageUrl(e.url) });
    }
  }

  const id = raw.id ?? fallbackId;
  const handle = raw.author?.screen_name ?? "unknown";
  return {
    id,
    url: raw.url ?? `https://x.com/${handle}/status/${id}`,
    authorName: raw.author?.name ?? handle,
    authorHandle: handle,
    text: raw.text ?? "",
    createdAt: raw.created_at ?? "",
    media: dedupeMedia(media),
    source: "fxembed",
  };
}

type AnyRec = Record<string, unknown>;

function asRec(v: unknown): AnyRec | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as AnyRec) : null;
}

function extractQuotedPost(node: AnyRec, origin: string): QuotedPost | undefined {
  const qRes = asRec(asRec(node.quoted_status_result)?.result);
  if (!qRes) return undefined;
  const qTarget = qRes.__typename === "TweetWithVisibilityResults" && asRec(qRes.tweet)
    ? (qRes.tweet as AnyRec)
    : qRes;
  const qId = typeof qTarget.rest_id === "string" ? qTarget.rest_id : null;
  const qLegacy = asRec(qTarget.legacy);
  if (!qId || !qLegacy) return undefined;
  const qUserRes = asRec(asRec(asRec(qTarget.core)?.user_results)?.result);
  const qUserCore = asRec(qUserRes?.core);
  const qUserLegacy = asRec(qUserRes?.legacy);
  const qHandle = (typeof qUserCore?.screen_name === "string" ? qUserCore.screen_name : null)
    ?? (typeof qUserLegacy?.screen_name === "string" ? qUserLegacy.screen_name : null)
    ?? "unknown";
  const qAuthorName = (typeof qUserCore?.name === "string" ? qUserCore.name : null)
    ?? (typeof qUserLegacy?.name === "string" ? qUserLegacy.name : null)
    ?? qHandle;
  const qNote = asRec(asRec(asRec(qTarget.note_tweet)?.note_tweet_results)?.result)?.text;
  const qText = typeof qNote === "string"
    ? qNote
    : typeof qLegacy.full_text === "string"
      ? qLegacy.full_text
      : "";
  return {
    id: qId,
    authorHandle: qHandle,
    authorName: qAuthorName,
    text: qText,
    url: `${origin}/${qHandle}/status/${qId}`,
  };
}

function parseGraphQLTweetNode(node: AnyRec): ParsedPost | null {
  const target = node.__typename === "TweetWithVisibilityResults" && asRec(node.tweet)
    ? (node.tweet as AnyRec)
    : node;

  const id = typeof target.rest_id === "string" ? target.rest_id : null;
  const legacy = asRec(target.legacy);
  if (!id || !legacy) return null;
  if (legacy.retweeted_status_result) return null;

  const userRes = asRec(asRec(asRec(target.core)?.user_results)?.result);
  const userCore = asRec(userRes?.core);
  const userLegacy = asRec(userRes?.legacy);
  const handle = (typeof userCore?.screen_name === "string" ? userCore.screen_name : null)
    ?? (typeof userLegacy?.screen_name === "string" ? userLegacy.screen_name : null)
    ?? "unknown";
  const authorName = (typeof userCore?.name === "string" ? userCore.name : null)
    ?? (typeof userLegacy?.name === "string" ? userLegacy.name : null)
    ?? handle;

  const noteText = asRec(asRec(asRec(target.note_tweet)?.note_tweet_results)?.result)?.text;
  const text = typeof noteText === "string"
    ? noteText
    : typeof legacy.full_text === "string"
      ? legacy.full_text
      : "";

  const extMedia = asRec(legacy.extended_entities)?.media;
  const entMedia = asRec(legacy.entities)?.media;
  const rawList = Array.isArray(extMedia) ? extMedia : Array.isArray(entMedia) ? entMedia : [];

  const media: MediaItem[] = [];
  for (const item of rawList) {
    const m = asRec(item);
    if (!m) continue;
    const mType = m.type;
    const mediaUrl = typeof m.media_url_https === "string" ? m.media_url_https : null;
    if (mType === "video" || mType === "animated_gif") {
      const variants = asRec(m.video_info)?.variants as RawVariant[] | undefined;
      const videoUrl = pickBestVariant(variants);
      if (videoUrl) {
        media.push({
          type: mType === "animated_gif" ? "gif" : "video",
          url: videoUrl,
          thumbnailUrl: mediaUrl ?? undefined,
        });
      }
    } else if (mType === "photo" && mediaUrl) {
      media.push({ type: "photo", url: toOrigImageUrl(mediaUrl) });
    }
  }

  const restrictedReasons: string[] = [];
  if (legacy.possibly_sensitive === true) restrictedReasons.push("sensitive");
  const isProtected =
    userLegacy?.protected === true ||
    userCore?.protected === true ||
    asRec(userRes?.privacy)?.protected === true;
  if (isProtected) restrictedReasons.push("protected");
  if (target.exclusive_tweet_content) restrictedReasons.push("exclusive");
  const hasMediaWarning = rawList.some((item) => {
    const m = asRec(item);
    return Boolean(m && m.sensitive_media_warning);
  });
  if (node.__typename === "TweetWithVisibilityResults" || hasMediaWarning) {
    if (!restrictedReasons.includes("sensitive")) restrictedReasons.push("restricted");
  }

  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    authorName,
    authorHandle: handle,
    text,
    createdAt: typeof legacy.created_at === "string" ? legacy.created_at : "",
    media: dedupeMedia(media),
    source: "passive",
    loginRequired: restrictedReasons.length > 0,
    restrictedReasons,
    replyToId: typeof legacy.in_reply_to_status_id_str === "string" && legacy.in_reply_to_status_id_str ? legacy.in_reply_to_status_id_str : undefined,
    conversationId: typeof legacy.conversation_id_str === "string" && legacy.conversation_id_str ? legacy.conversation_id_str : undefined,
    quotedPost: extractQuotedPost(target, new URL(`https:` + `//x.com`).origin),
  };
}

export function extractPostsFromGraphQL(root: unknown): ParsedPost[] {
  const byId = new Map<string, ParsedPost>();
  const visited = new Set<unknown>();
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== "object" || visited.has(cur)) continue;
    visited.add(cur);

    if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item);
      continue;
    }

    const rec = cur as AnyRec;
    const parsed = parseGraphQLTweetNode(rec);
    if (parsed && (!byId.has(parsed.id) || parsed.media.length > (byId.get(parsed.id)?.media.length ?? 0))) {
      byId.set(parsed.id, parsed);
    }

    for (const val of Object.values(rec)) {
      if (val && typeof val === "object") stack.push(val);
    }
  }

  return Array.from(byId.values());
}
