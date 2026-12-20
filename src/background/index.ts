import { cachePostMedia } from "../lib/db";
import { downloadMediaItem, downloadPostMedia } from "../lib/downloader";
import { extractPostId, parseFxEmbedResponse, type MediaItem, type ParsedPost } from "../lib/parser";

const SAVED_KEY = "posts";
const CAPTURED_KEY = "capturedPosts";
const MAX_CAPTURED = 500;
const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);

function openViewerTab(): void {
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html?mode=tab") });
}

chrome.action.onClicked.addListener(openViewerTab);

function setupActionBehavior(): void {
  if (!chrome.sidePanel?.setPanelBehavior) return;
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: !isMobile })
    .catch(() => {});
}

chrome.runtime.onInstalled.addListener(setupActionBehavior);
setupActionBehavior();

type Req =
  | { type: "FETCH_POST"; input: string }
  | { type: "SAVE_BY_ID"; postId: string }
  | { type: "CAPTURED_POSTS"; posts: ParsedPost[] }
  | { type: "DOWNLOAD_ITEM"; post: ParsedPost; item: MediaItem; index: number }
  | { type: "DOWNLOAD_POST"; post: ParsedPost };

async function getList(key: string): Promise<ParsedPost[]> {
  const data = await chrome.storage.local.get(key);
  return Array.isArray(data[key]) ? (data[key] as ParsedPost[]) : [];
}

async function mergeCapturedPosts(incoming: ParsedPost[]): Promise<number> {
  const existing = await getList(CAPTURED_KEY);
  const map = new Map<string, ParsedPost>();
  for (const p of incoming) map.set(p.id, p);
  for (const p of existing) {
    if (!map.has(p.id)) map.set(p.id, p);
  }
  const merged = Array.from(map.values()).slice(0, MAX_CAPTURED);
  await chrome.storage.local.set({ [CAPTURED_KEY]: merged });
  return merged.length;
}

async function fetchPost(input: string): Promise<ParsedPost> {
  const postId = extractPostId(input);
  if (!postId) throw new Error("有効なXの投稿URLまたは投稿IDを入力してください");

  const captured = await getList(CAPTURED_KEY);
  const hit = captured.find((p) => p.id === postId);
  if (hit) return hit;

  const res = await fetch(`https://api.fxtwitter.com/2/status/${postId}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`FxEmbed取得失敗 (HTTP ${res.status})。ログイン必須投稿はX上で一度開くと自動傍受されます`);
  }
  return parseFxEmbedResponse(await res.json(), postId);
}

async function savePostById(postId: string): Promise<ParsedPost> {
  const post = await fetchPost(postId);
  const saved = await getList(SAVED_KEY);
  const prev = saved.find((p) => p.id === post.id);
  const mergedPost: ParsedPost = {
    ...post,
    favorite: prev?.favorite ?? false,
    tags: prev?.tags ?? [],
  };
  const next = [mergedPost, ...saved.filter((p) => p.id !== post.id)];
  await chrome.storage.local.set({ [SAVED_KEY]: next });
  await cachePostMedia(mergedPost);
  return mergedPost;
}

chrome.runtime.onMessage.addListener((msg: Req, _sender, sendResponse) => {
  const run = async () => {
    if (msg.type === "FETCH_POST") return { ok: true, post: await fetchPost(msg.input) };
    if (msg.type === "SAVE_BY_ID") return { ok: true, post: await savePostById(msg.postId) };
    if (msg.type === "CAPTURED_POSTS") return { ok: true, count: await mergeCapturedPosts(msg.posts) };
    if (msg.type === "DOWNLOAD_ITEM") return { ok: true, id: await downloadMediaItem(msg.post, msg.item, msg.index) };
    if (msg.type === "DOWNLOAD_POST") return { ok: true, ids: await downloadPostMedia(msg.post) };
    return { ok: false, error: "Unknown message" };
  };
  run()
    .then(sendResponse)
    .catch((e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});
