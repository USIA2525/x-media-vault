import { cachePostMedia } from "../lib/db";
import { downloadMediaItem, downloadPostMedia } from "../lib/downloader";
import { extractPostId, parseFxEmbedResponse, type MediaItem, type ParsedPost } from "../lib/parser";
import { loadSettings } from "../lib/settings";

const SAVED_KEY = "posts";
const CAPTURED_KEY = "capturedPosts";
const MENU_SAVE_ID = "xmv-save-post";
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

function setupContextMenus(): void {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_SAVE_ID,
      title: "X Media Vault に保存",
      contexts: ["page", "link", "image", "video"],
    });
  });
}

async function refreshBadge(): Promise<void> {
  if (!chrome.action?.setBadgeText) return;
  const settings = await loadSettings();
  if (!settings.showCapturedBadge) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  const captured = await getList(CAPTURED_KEY);
  const text = captured.length > 0 ? (captured.length > 99 ? "99+" : String(captured.length)) : "";
  await chrome.action.setBadgeBackgroundColor({ color: "#1d9bf0" });
  await chrome.action.setBadgeText({ text });
}

chrome.runtime.onInstalled.addListener(() => {
  setupActionBehavior();
  setupContextMenus();
  void refreshBadge();
});
setupActionBehavior();
void refreshBadge();

chrome.contextMenus?.onClicked.addListener((info) => {
  if (info.menuItemId !== MENU_SAVE_ID) return;
  const candidate = info.linkUrl || info.pageUrl || "";
  const postId = extractPostId(candidate);
  if (!postId) return;
  savePostById(postId)
    .then(async () => {
      if (chrome.action?.setBadgeText) {
        await chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
        await chrome.action.setBadgeText({ text: "OK" });
        setTimeout(() => { void refreshBadge(); }, 2000);
      }
    })
    .catch(() => {});
});

type Req =
  | { type: "FETCH_POST"; input: string }
  | { type: "SAVE_BY_ID"; postId: string }
  | { type: "CAPTURED_POSTS"; posts: ParsedPost[] }
  | { type: "DOWNLOAD_ITEM"; post: ParsedPost; item: MediaItem; index: number }
  | { type: "DOWNLOAD_POST"; post: ParsedPost }
  | { type: "REFRESH_BADGE" };

async function getList(key: string): Promise<ParsedPost[]> {
  const data = await chrome.storage.local.get(key);
  return Array.isArray(data[key]) ? (data[key] as ParsedPost[]) : [];
}

async function mergeCapturedPosts(incoming: ParsedPost[]): Promise<number> {
  const settings = await loadSettings();
  const existing = await getList(CAPTURED_KEY);
  const map = new Map<string, ParsedPost>();
  const now = Date.now();
  for (const p of incoming) map.set(p.id, { ...p, savedAt: p.savedAt ?? now });
  for (const p of existing) {
    if (!map.has(p.id)) map.set(p.id, p);
  }
  const merged = Array.from(map.values()).slice(0, settings.maxCaptured);
  await chrome.storage.local.set({ [CAPTURED_KEY]: merged });
  await refreshBadge();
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
    note: prev?.note,
    savedAt: prev?.savedAt ?? Date.now(),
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
    if (msg.type === "REFRESH_BADGE") { await refreshBadge(); return { ok: true }; }
    return { ok: false, error: "Unknown message" };
  };
  run()
    .then(sendResponse)
    .catch((e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});
