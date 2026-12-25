import { cachePostMedia, clearAllBlobs, deletePostBlobs, getCacheStats, getMediaBlob } from "../lib/db";
import { canonicalMediaKey, type MediaItem, type ParsedPost } from "../lib/parser";

const SAVED_KEY = "posts";
const CAPTURED_KEY = "capturedPosts";
const VISIBILITY_KEY = "visibilityFlags";
const PAGE_SIZE = 30;

const params = new URLSearchParams(location.search);
const isFullTab = params.get("mode") === "tab";
if (isFullTab) document.body.classList.add("full-tab");

const form = document.getElementById("fetch-form") as HTMLFormElement;
const urlInput = document.getElementById("url-input") as HTMLInputElement;
const fetchBtn = document.getElementById("fetch-btn") as HTMLButtonElement;
const searchInput = document.getElementById("search-input") as HTMLInputElement;
const xSearchBtn = document.getElementById("x-search-btn") as HTMLButtonElement;
const mediaFilter = document.getElementById("media-filter") as HTMLSelectElement;
const favFilterBtn = document.getElementById("fav-filter-btn") as HTMLButtonElement;
const loginOnlyBtn = document.getElementById("login-only-btn") as HTMLButtonElement;
const sensitiveToggleBtn = document.getElementById("sensitive-toggle-btn") as HTMLButtonElement;
const protectedToggleBtn = document.getElementById("protected-toggle-btn") as HTMLButtonElement;
const exclusiveToggleBtn = document.getElementById("exclusive-toggle-btn") as HTMLButtonElement;
const viewModeBtn = document.getElementById("view-mode-btn") as HTMLButtonElement;
const openTabBtn = document.getElementById("open-tab-btn") as HTMLButtonElement;
const exportAllBtn = document.getElementById("export-all-btn") as HTMLButtonElement;
const backupExportBtn = document.getElementById("backup-export-btn") as HTMLButtonElement;
const backupImportBtn = document.getElementById("backup-import-btn") as HTMLButtonElement;
const backupFileInput = document.getElementById("backup-file-input") as HTMLInputElement;
const clearCapturedBtn = document.getElementById("clear-captured-btn") as HTMLButtonElement;
const clearCacheBtn = document.getElementById("clear-cache-btn") as HTMLButtonElement;
const cacheInfoEl = document.getElementById("cache-info") as HTMLSpanElement;
const tabSavedBtn = document.getElementById("tab-saved") as HTMLButtonElement;
const tabCapturedBtn = document.getElementById("tab-captured") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLParagraphElement;
const collectionEl = document.getElementById("collection") as HTMLElement;
const loadMoreWrap = document.getElementById("load-more-wrap") as HTMLElement;

const lightboxEl = document.getElementById("lightbox") as HTMLElement;
const lightboxCaption = document.getElementById("lightbox-caption") as HTMLSpanElement;
const lightboxBody = document.getElementById("lightbox-body") as HTMLElement;
const lbPrevBtn = document.getElementById("lb-prev") as HTMLButtonElement;
const lbNextBtn = document.getElementById("lb-next") as HTMLButtonElement;
const lbTabBtn = document.getElementById("lb-tab") as HTMLButtonElement;
const lbDownloadBtn = document.getElementById("lb-download") as HTMLButtonElement;
const lbCloseBtn = document.getElementById("lb-close") as HTMLButtonElement;

if (isFullTab) {
  openTabBtn.style.display = "none";
  lbTabBtn.style.display = "none";
}

interface FlatMediaEntry {
  post: ParsedPost;
  item: MediaItem;
  index: number;
  src: string;
  cached: boolean;
}

let savedPosts: ParsedPost[] = [];
let capturedPosts: ParsedPost[] = [];
let activeTab: "saved" | "captured" = "saved";
let viewMode: "card" | "gallery" = "card";
let favOnly = false;
let loginOnly = false;
let visibilityFlags = { sensitive: true, protected: true, exclusive: true };
let visibleLimit = PAGE_SIZE;
let activeObjectUrls: string[] = [];
let flatMediaList: FlatMediaEntry[] = [];
let lightboxIdx = -1;
let renderSeq = 0;
let searchTimer: number | undefined;

function revokeObjectUrls(): void {
  for (const url of activeObjectUrls) URL.revokeObjectURL(url);
  activeObjectUrls = [];
}

function setStatus(message: string, isError = false): void {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

async function updateCacheInfo(): Promise<void> {
  const stats = await getCacheStats();
  const mb = (stats.bytes / (1024 * 1024)).toFixed(1);
  cacheInfoEl.textContent = `キャッシュ: ${stats.count}件 (${mb} MB)`;
}

async function saveCollection(): Promise<void> {
  await chrome.storage.local.set({ [SAVED_KEY]: savedPosts });
}

function openMediaInFullTab(postId: string, index: number): void {
  const url = chrome.runtime.getURL(`viewer.html?mode=tab&focus=${encodeURIComponent(postId)}&media=${index}`);
  chrome.tabs.create({ url });
}

async function resolveMediaSrc(post: ParsedPost, item: MediaItem, index: number): Promise<{ src: string; cached: boolean; blob: Blob | null }> {
  const blob = await getMediaBlob(post.id, index);
  if (blob) {
    const url = URL.createObjectURL(blob);
    activeObjectUrls.push(url);
    return { src: url, cached: true, blob };
  }
  return { src: item.url, cached: false, blob: null };
}

async function triggerDownload(post: ParsedPost, item: MediaItem, index: number): Promise<void> {
  const cachedBlob = await getMediaBlob(post.id, index);
  if (cachedBlob) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(cachedBlob);
    a.href = url;
    const ext = item.type === "photo" ? "jpg" : "mp4";
    a.download = `${post.authorHandle}_${post.id}_${index + 1}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatus("オフラインキャッシュからダウンロードを開始しました");
    return;
  }
  const res = await chrome.runtime.sendMessage({ type: "DOWNLOAD_ITEM", post, item, index });
  setStatus(res?.ok ? "ダウンロードフォルダへ保存を開始しました" : `保存失敗: ${res?.error ?? ""}`, !res?.ok);
}

function showLightbox(idx: number): void {
  if (idx < 0 || idx >= flatMediaList.length) return;
  lightboxIdx = idx;
  const entry = flatMediaList[idx];
  lightboxCaption.textContent = `@${entry.post.authorHandle} (${idx + 1}/${flatMediaList.length})`;
  lightboxBody.textContent = "";

  if (entry.item.type === "video" || entry.item.type === "gif") {
    const video = document.createElement("video");
    video.src = entry.src;
    video.controls = true;
    video.autoplay = true;
    video.playsInline = true;
    if (entry.item.type === "gif") video.loop = true;
    if (!isFullTab) video.setAttribute("controlsList", "nofullscreen");
    lightboxBody.appendChild(video);
  } else {
    const img = document.createElement("img");
    img.src = entry.src;
    img.alt = entry.post.authorHandle;
    lightboxBody.appendChild(img);
  }
  lightboxEl.classList.remove("hidden");
}

function closeLightbox(): void {
  lightboxBody.textContent = "";
  lightboxEl.classList.add("hidden");
  lightboxIdx = -1;
}

function getFilteredPosts(): ParsedPost[] {
  const base = activeTab === "saved" ? savedPosts : capturedPosts;
  const query = searchInput.value.trim().toLowerCase();
  const filter = mediaFilter.value;

  return base.filter((p) => {
    if (favOnly && !p.favorite) return false;
    if (loginOnly && !p.loginRequired) return false;
    const reasons = p.restrictedReasons ?? [];
    if (!visibilityFlags.sensitive && reasons.includes("センシティブ")) return false;
    if (!visibilityFlags.protected && reasons.includes("鍵垢")) return false;
    if (!visibilityFlags.exclusive && reasons.includes("限定投稿")) return false;
    if (filter === "media" && p.media.length === 0) return false;
    if (filter === "photo" && !p.media.some((m) => m.type === "photo")) return false;
    if (filter === "video" && !p.media.some((m) => m.type === "video" || m.type === "gif")) return false;
    if (!query) return true;
    const tagStr = (p.tags ?? []).join(" ");
    const hay = `${p.text} ${p.authorName} @${p.authorHandle} ${tagStr} ${p.id}`.toLowerCase();
    return query.split(/\s+/).every((term) => hay.includes(term));
  });
}

async function render(): Promise<void> {
  const seq = ++renderSeq;
  tabSavedBtn.textContent = `コレクション (${savedPosts.length})`;
  tabCapturedBtn.textContent = `自動傍受 (${capturedPosts.length})`;
  tabSavedBtn.classList.toggle("active", activeTab === "saved");
  tabCapturedBtn.classList.toggle("active", activeTab === "captured");
  favFilterBtn.classList.toggle("active-toggle", favOnly);
  loginOnlyBtn.classList.toggle("active-toggle", loginOnly);
  sensitiveToggleBtn.textContent = visibilityFlags.sensitive ? "センシティブ: ON" : "センシティブ: OFF";
  sensitiveToggleBtn.classList.toggle("active-toggle", visibilityFlags.sensitive);
  protectedToggleBtn.textContent = visibilityFlags.protected ? "鍵垢: ON" : "鍵垢: OFF";
  protectedToggleBtn.classList.toggle("active-toggle", visibilityFlags.protected);
  exclusiveToggleBtn.textContent = visibilityFlags.exclusive ? "限定投稿: ON" : "限定投稿: OFF";
  exclusiveToggleBtn.classList.toggle("active-toggle", visibilityFlags.exclusive);
  viewModeBtn.textContent = viewMode === "card" ? "ギャラリー表示" : "カード表示";
  collectionEl.classList.toggle("gallery-mode", viewMode === "gallery");

  const filtered = getFilteredPosts();
  const slice = filtered.slice(0, visibleLimit);
  const frag = document.createDocumentFragment();
  const nextFlat: FlatMediaEntry[] = [];
  revokeObjectUrls();

  if (slice.length === 0) {
    const empty = document.createElement("p");
    empty.className = "status";
    empty.textContent = activeTab === "saved"
      ? "該当する投稿がありません。URL入力やX上のVaultボタンから追加できます。"
      : "まだ傍受データがありません。Xでタイムラインや検索を開くと自動で取り込まれます。";
    frag.appendChild(empty);
  } else if (viewMode === "gallery") {
    const seenUrls = new Set<string>();
    for (const post of slice) {
      for (let i = 0; i < post.media.length; i += 1) {
        const item = post.media[i];
        const key = canonicalMediaKey(item.url);
        if (seenUrls.has(key)) continue;
        seenUrls.add(key);
        const resolved = await resolveMediaSrc(post, item, i);
        if (seq !== renderSeq) return;
        const flatIdx = nextFlat.length;
        nextFlat.push({ post, item, index: i, src: resolved.src, cached: resolved.cached });

        const tile = document.createElement("div");
        tile.className = "gallery-tile";
        if (item.type === "video" || item.type === "gif") {
          const v = document.createElement("video");
          v.src = resolved.src;
          v.muted = true;
          v.playsInline = true;
          if (!resolved.cached && item.thumbnailUrl) v.poster = item.thumbnailUrl;
          tile.appendChild(v);
        } else {
          const img = document.createElement("img");
          img.src = resolved.src;
          img.loading = "lazy";
          tile.appendChild(img);
        }
        const cap = document.createElement("div");
        cap.className = "gallery-label";
        cap.textContent = `${item.type.toUpperCase()} @${post.authorHandle}`;
        tile.appendChild(cap);
        tile.addEventListener("click", () => showLightbox(flatIdx));
        frag.appendChild(tile);
      }
    }
  } else {
    for (const post of slice) {
      const card = document.createElement("article");
      card.className = "card";

      const head = document.createElement("div");
      head.className = "card-head";
      const author = document.createElement("div");
      author.className = "author";
      author.textContent = post.authorName;
      const handle = document.createElement("span");
      handle.className = "handle";
      handle.textContent = `@${post.authorHandle}`;
      author.appendChild(handle);
      head.appendChild(author);

      if (post.loginRequired) {
        const rBadge = document.createElement("span");
        rBadge.className = "badge badge-restricted";
        rBadge.textContent = post.restrictedReasons?.includes("protected") ? "鍵垢" : "要ログイン";
        head.appendChild(rBadge);
      }
      if (post.source) {
        const badge = document.createElement("span");
        badge.className = "badge";
        badge.textContent = post.source === "passive" ? "傍受" : "FxEmbed";
        head.appendChild(badge);
      }

      const text = document.createElement("p");
      text.className = "text";
      text.textContent = post.text;

      const tagsRow = document.createElement("div");
      tagsRow.className = "tags-row";
      for (const t of post.tags ?? []) {
        const pill = document.createElement("span");
        pill.className = "tag-pill";
        pill.textContent = `#${t}`;
        tagsRow.appendChild(pill);
      }

      const grid = document.createElement("div");
      grid.className = "media-grid";
      for (let i = 0; i < post.media.length; i += 1) {
        const item = post.media[i];
        const resolved = await resolveMediaSrc(post, item, i);
        if (seq !== renderSeq) return;
        const flatIdx = nextFlat.length;
        nextFlat.push({ post, item, index: i, src: resolved.src, cached: resolved.cached });

        const box = document.createElement("div");
        box.className = "media-box";
        if (item.type === "video" || item.type === "gif") {
          const video = document.createElement("video");
          video.src = resolved.src;
          video.controls = true;
          video.playsInline = true;
          if (item.type === "gif") video.loop = true;
          if (!resolved.cached && item.thumbnailUrl) video.poster = item.thumbnailUrl;
          if (!isFullTab) video.setAttribute("controlsList", "nofullscreen");
          box.appendChild(video);
        } else {
          const img = document.createElement("img");
          img.src = resolved.src;
          img.loading = "lazy";
          img.alt = `${post.authorHandle} media ${i + 1}`;
          img.addEventListener("click", () => showLightbox(flatIdx));
          box.appendChild(img);
        }

        const bar = document.createElement("div");
        bar.className = "media-bar";
        const label = document.createElement("span");
        label.textContent = `${item.type.toUpperCase()} #${i + 1}${resolved.cached ? " [Offline]" : ""}`;

        const btns = document.createElement("div");
        btns.className = "media-bar-btns";

        const zoomBtn = document.createElement("button");
        zoomBtn.type = "button";
        zoomBtn.className = "btn-secondary";
        zoomBtn.textContent = "拡大";
        zoomBtn.addEventListener("click", () => showLightbox(flatIdx));
        btns.appendChild(zoomBtn);

        if (!isFullTab && (item.type === "video" || item.type === "gif")) {
          const fullBtn = document.createElement("button");
          fullBtn.type = "button";
          fullBtn.className = "btn-secondary";
          fullBtn.textContent = "タブで全画面";
          fullBtn.addEventListener("click", () => openMediaInFullTab(post.id, i));
          btns.appendChild(fullBtn);
        }

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn-secondary";
        dlBtn.textContent = "PC保存";
        dlBtn.addEventListener("click", () => { void triggerDownload(post, item, i); });
        btns.appendChild(dlBtn);

        bar.append(label, btns);
        box.appendChild(bar);
        grid.appendChild(box);
      }

      const actions = document.createElement("div");
      actions.className = "card-actions";

      if (activeTab === "captured") {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn-primary";
        addBtn.textContent = "コレクション保存";
        addBtn.addEventListener("click", async () => {
          setStatus("オフラインキャッシュを保存中...");
          savedPosts = [post, ...savedPosts.filter((p) => p.id !== post.id)];
          await saveCollection();
          const n = await cachePostMedia(post);
          await updateCacheInfo();
          await render();
          setStatus(`追加しました（オフライン保存: ${n}/${post.media.length}件）`);
        });
        actions.appendChild(addBtn);
      } else {
        const favBtn = document.createElement("button");
        favBtn.type = "button";
        favBtn.className = `btn-fav${post.favorite ? " is-fav" : ""}`;
        favBtn.textContent = post.favorite ? "お気に入り済" : "お気に入り";
        favBtn.addEventListener("click", async () => {
          post.favorite = !post.favorite;
          await saveCollection();
          await render();
        });
        actions.appendChild(favBtn);

        const tagBtn = document.createElement("button");
        tagBtn.type = "button";
        tagBtn.className = "btn-secondary";
        tagBtn.textContent = "タグ編集";
        tagBtn.addEventListener("click", async () => {
          const raw = window.prompt("タグをカンマ区切りで入力してください", (post.tags ?? []).join(", "));
          if (raw === null) return;
          post.tags = raw.split(",").map((s) => s.trim()).filter(Boolean);
          await saveCollection();
          await render();
        });
        actions.appendChild(tagBtn);
      }

      if (post.media.length > 0) {
        const savePostBtn = document.createElement("button");
        savePostBtn.type = "button";
        savePostBtn.className = "btn-secondary";
        savePostBtn.textContent = `PC全保存 (${post.media.length})`;
        savePostBtn.addEventListener("click", async () => {
          const res = await chrome.runtime.sendMessage({ type: "DOWNLOAD_POST", post });
          setStatus(res?.ok ? `${post.media.length}件のPC保存を開始しました` : `保存失敗: ${res?.error ?? ""}`, !res?.ok);
        });
        actions.appendChild(savePostBtn);
      }

      if (activeTab === "saved") {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn-danger";
        delBtn.textContent = "削除";
        delBtn.addEventListener("click", async () => {
          savedPosts = savedPosts.filter((p) => p.id !== post.id);
          await saveCollection();
          await deletePostBlobs(post.id);
          await updateCacheInfo();
          await render();
          setStatus("コレクションとオフラインキャッシュから削除しました");
        });
        actions.appendChild(delBtn);
      }

      const link = document.createElement("a");
      link.className = "link";
      link.href = post.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Xで開く";
      actions.appendChild(link);

      card.append(head, text);
      if ((post.tags ?? []).length > 0) card.appendChild(tagsRow);
      card.append(grid, actions);
      frag.appendChild(card);
    }
  }

  if (seq !== renderSeq) return;
  flatMediaList = nextFlat;
  collectionEl.textContent = "";
  collectionEl.appendChild(frag);

  loadMoreWrap.textContent = "";
  if (filtered.length > visibleLimit) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn-secondary";
    moreBtn.textContent = `もっと見る (残り ${filtered.length - visibleLimit} 件)`;
    moreBtn.addEventListener("click", () => {
      visibleLimit += PAGE_SIZE;
      void render();
    });
    loadMoreWrap.appendChild(moreBtn);
  }
}

async function loadAll(): Promise<void> {
  const data = await chrome.storage.local.get([SAVED_KEY, CAPTURED_KEY, VISIBILITY_KEY]);
  savedPosts = Array.isArray(data[SAVED_KEY]) ? (data[SAVED_KEY] as ParsedPost[]) : [];
  capturedPosts = Array.isArray(data[CAPTURED_KEY]) ? (data[CAPTURED_KEY] as ParsedPost[]) : [];
  if (data[VISIBILITY_KEY] && typeof data[VISIBILITY_KEY] === "object") {
    const saved = data[VISIBILITY_KEY] as Partial<typeof visibilityFlags>;
    visibilityFlags = {
      sensitive: typeof saved.sensitive === "boolean" ? saved.sensitive : true,
      protected: typeof saved.protected === "boolean" ? saved.protected : true,
      exclusive: typeof saved.exclusive === "boolean" ? saved.exclusive : true,
    };
  }
  await updateCacheInfo();
  await render();

  const focusPostId = params.get("focus");
  const focusMediaIdx = Number(params.get("media") ?? "0");
  if (focusPostId) {
    const hitIdx = flatMediaList.findIndex((e) => e.post.id === focusPostId && e.index === focusMediaIdx);
    if (hitIdx >= 0) {
      showLightbox(hitIdx);
    } else if (activeTab === "saved" && capturedPosts.some((p) => p.id === focusPostId)) {
      activeTab = "captured";
      await render();
      const capIdx = flatMediaList.findIndex((e) => e.post.id === focusPostId && e.index === focusMediaIdx);
      if (capIdx >= 0) showLightbox(capIdx);
    }
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = urlInput.value.trim();
  if (!input) return;
  fetchBtn.disabled = true;
  setStatus("取得・オフラインキャッシュ保存中...");
  try {
    const res = await chrome.runtime.sendMessage({ type: "FETCH_POST", input });
    if (!res?.ok || !res.post) {
      setStatus(res?.error || "取得に失敗しました", true);
      return;
    }
    const post = res.post as ParsedPost;
    savedPosts = [post, ...savedPosts.filter((p) => p.id !== post.id)];
    await saveCollection();
    const cached = await cachePostMedia(post);
    await updateCacheInfo();
    urlInput.value = "";
    activeTab = "saved";
    visibleLimit = PAGE_SIZE;
    await render();
    setStatus(`追加しました（オフライン保存: ${cached}/${post.media.length}件）`);
  } finally {
    fetchBtn.disabled = false;
  }
});

xSearchBtn.addEventListener("click", () => {
  const q = searchInput.value.trim();
  if (!q) {
    setStatus("検索キーワードを入力してください", true);
    return;
  }
  const suffix = mediaFilter.value === "photo"
    ? " filter:images"
    : mediaFilter.value === "video"
      ? " filter:videos"
      : mediaFilter.value === "media"
        ? " filter:media"
        : "";
  const url = `https://x.com/search?q=${encodeURIComponent(q + suffix)}&src=typed_query&f=live`;
  activeTab = "captured";
  visibleLimit = PAGE_SIZE;
  void render();
  chrome.tabs.create({ url });
  setStatus("Xで検索を開きました。結果が読み込まれると「自動傍受」に反映されます");
});

openTabBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html?mode=tab") });
});

favFilterBtn.addEventListener("click", () => {
  favOnly = !favOnly;
  visibleLimit = PAGE_SIZE;
  void render();
});

loginOnlyBtn.addEventListener("click", () => {
  loginOnly = !loginOnly;
  visibleLimit = PAGE_SIZE;
  void render();
});

async function toggleVisibility(key: keyof typeof visibilityFlags, label: string): Promise<void> {
  visibilityFlags[key] = !visibilityFlags[key];
  await chrome.storage.local.set({ [VISIBILITY_KEY]: visibilityFlags });
  visibleLimit = PAGE_SIZE;
  await render();
  setStatus(visibilityFlags[key] ? `${label}を表示しています` : `${label}を非表示にしました`);
}

sensitiveToggleBtn.addEventListener("click", () => { void toggleVisibility("sensitive", "センシティブ投稿"); });
protectedToggleBtn.addEventListener("click", () => { void toggleVisibility("protected", "鍵垢投稿"); });
exclusiveToggleBtn.addEventListener("click", () => { void toggleVisibility("exclusive", "限定投稿"); });

viewModeBtn.addEventListener("click", () => {
  viewMode = viewMode === "card" ? "gallery" : "card";
  void render();
});

backupExportBtn.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(savedPosts, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `x-media-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  setStatus(`コレクション ${savedPosts.length} 件をJSON出力しました`);
});

backupImportBtn.addEventListener("click", () => backupFileInput.click());
backupFileInput.addEventListener("change", async () => {
  const file = backupFileInput.files?.[0];
  if (!file) return;
  try {
    const parsed: unknown = JSON.parse(await file.text());
    if (!Array.isArray(parsed)) throw new Error("配列形式のJSONではありません");
    const map = new Map<string, ParsedPost>();
    for (const p of savedPosts) map.set(p.id, p);
    let added = 0;
    for (const item of parsed as ParsedPost[]) {
      if (item && typeof item.id === "string" && !map.has(item.id)) {
        map.set(item.id, item);
        added += 1;
      }
    }
    savedPosts = Array.from(map.values());
    await saveCollection();
    await render();
    setStatus(`${added} 件の投稿をJSONから復元しました`);
  } catch (err) {
    setStatus(`復元失敗: ${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    backupFileInput.value = "";
  }
});

clearCapturedBtn.addEventListener("click", async () => {
  capturedPosts = [];
  await chrome.storage.local.set({ [CAPTURED_KEY]: [] });
  visibleLimit = PAGE_SIZE;
  await render();
  setStatus("自動傍受キャッシュをクリアしました");
});

clearCacheBtn.addEventListener("click", async () => {
  await clearAllBlobs();
  await updateCacheInfo();
  await render();
  setStatus("オフラインキャッシュをすべて削除しました");
});

exportAllBtn.addEventListener("click", async () => {
  const targets = getFilteredPosts().filter((p) => p.media.length > 0);
  if (targets.length === 0) {
    setStatus("表示中に保存対象のメディアがありません", true);
    return;
  }
  setStatus("表示中のメディアをPC保存しています...");
  for (const post of targets) {
    await chrome.runtime.sendMessage({ type: "DOWNLOAD_POST", post });
  }
  setStatus(`${targets.length}件の投稿メディアをダウンロードフォルダへ保存開始しました`);
});

tabSavedBtn.addEventListener("click", () => { activeTab = "saved"; visibleLimit = PAGE_SIZE; void render(); });
tabCapturedBtn.addEventListener("click", () => { activeTab = "captured"; visibleLimit = PAGE_SIZE; void render(); });
mediaFilter.addEventListener("change", () => { visibleLimit = PAGE_SIZE; void render(); });
searchInput.addEventListener("input", () => {
  if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    visibleLimit = PAGE_SIZE;
    void render();
  }, 150);
});

lbPrevBtn.addEventListener("click", () => { if (lightboxIdx > 0) showLightbox(lightboxIdx - 1); });
lbNextBtn.addEventListener("click", () => { if (lightboxIdx < flatMediaList.length - 1) showLightbox(lightboxIdx + 1); });
lbTabBtn.addEventListener("click", () => {
  const cur = flatMediaList[lightboxIdx];
  if (cur) openMediaInFullTab(cur.post.id, cur.index);
});
lbDownloadBtn.addEventListener("click", () => {
  const cur = flatMediaList[lightboxIdx];
  if (cur) void triggerDownload(cur.post, cur.item, cur.index);
});
lbCloseBtn.addEventListener("click", closeLightbox);
lightboxEl.addEventListener("click", (e) => { if (e.target === lightboxEl) closeLightbox(); });
window.addEventListener("keydown", (e) => {
  if (lightboxEl.classList.contains("hidden")) return;
  if (e.key === "Escape") closeLightbox();
  if (e.key === "ArrowLeft" && lightboxIdx > 0) showLightbox(lightboxIdx - 1);
  if (e.key === "ArrowRight" && lightboxIdx < flatMediaList.length - 1) showLightbox(lightboxIdx + 1);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[CAPTURED_KEY]) {
    capturedPosts = Array.isArray(changes[CAPTURED_KEY].newValue)
      ? (changes[CAPTURED_KEY].newValue as ParsedPost[])
      : [];
    if (activeTab === "captured") void render();
    else tabCapturedBtn.textContent = `自動傍受 (${capturedPosts.length})`;
  }
  if (changes[SAVED_KEY]) {
    savedPosts = Array.isArray(changes[SAVED_KEY].newValue)
      ? (changes[SAVED_KEY].newValue as ParsedPost[])
      : [];
    void updateCacheInfo();
    if (activeTab === "saved") void render();
    else tabSavedBtn.textContent = `コレクション (${savedPosts.length})`;
  }
});

window.addEventListener("unload", revokeObjectUrls);
loadAll().catch((err) => setStatus(`読み込み失敗: ${String(err)}`, true));
