import { cachePostMedia, clearAllBlobs, deletePostBlobs, getCacheStats, getMediaBlob } from "../lib/db";
import { computeImageDHash, groupSimilarHashes, type HashEntry } from "../lib/dhash";
import { guessExt } from "../lib/downloader";
import { canonicalMediaKey, type MediaItem, type ParsedPost } from "../lib/parser";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type VaultSettings } from "../lib/settings";
import { buildMediaArchiveZip } from "../lib/zip";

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
const sortSelect = document.getElementById("sort-select") as HTMLSelectElement;
const loginOnlyBtn = document.getElementById("login-only-btn") as HTMLButtonElement;
const sensitiveToggleBtn = document.getElementById("sensitive-toggle-btn") as HTMLButtonElement;
const protectedToggleBtn = document.getElementById("protected-toggle-btn") as HTMLButtonElement;
const exclusiveToggleBtn = document.getElementById("exclusive-toggle-btn") as HTMLButtonElement;
const dupOnlyBtn = document.getElementById("dup-only-btn") as HTMLButtonElement;
const threadClearBtn = document.getElementById("thread-clear-btn") as HTMLButtonElement;
const viewModeBtn = document.getElementById("view-mode-btn") as HTMLButtonElement;
const quickChipsEl = document.getElementById("quick-chips") as HTMLElement;

const privacyHideBtn = document.getElementById("privacy-hide-btn") as HTMLButtonElement;
const privacyMaskEl = document.getElementById("privacy-mask") as HTMLElement;
const settingsToggleBtn = document.getElementById("settings-toggle-btn") as HTMLButtonElement;
const settingsPanelEl = document.getElementById("settings-panel") as HTMLElement;
const setAutoCacheFav = document.getElementById("set-auto-cache-fav") as HTMLInputElement;
const setShowBadge = document.getElementById("set-show-badge") as HTMLInputElement;
const setBlurSensitive = document.getElementById("set-blur-sensitive") as HTMLInputElement;
const setVideoLoop = document.getElementById("set-video-loop") as HTMLInputElement;
const setMaxCaptured = document.getElementById("set-max-captured") as HTMLInputElement;
const setBlurTags = document.getElementById("set-blur-tags") as HTMLInputElement;
const setDlTemplate = document.getElementById("set-dl-template") as HTMLInputElement;
const settingsSaveBtn = document.getElementById("settings-save-btn") as HTMLButtonElement;
const settingsCloseBtn = document.getElementById("settings-close-btn") as HTMLButtonElement;

const openTabBtn = document.getElementById("open-tab-btn") as HTMLButtonElement;
const exportAllBtn = document.getElementById("export-all-btn") as HTMLButtonElement;
const cacheAllBtn = document.getElementById("cache-all-btn") as HTMLButtonElement;
const zipExportBtn = document.getElementById("zip-export-btn") as HTMLButtonElement;
const albumExportBtn = document.getElementById("album-export-btn") as HTMLButtonElement;
const backupExportBtn = document.getElementById("backup-export-btn") as HTMLButtonElement;
const backupImportBtn = document.getElementById("backup-import-btn") as HTMLButtonElement;
const backupFileInput = document.getElementById("backup-file-input") as HTMLInputElement;
const dedupeScanBtn = document.getElementById("dedupe-scan-btn") as HTMLButtonElement;
const selectModeBtn = document.getElementById("select-mode-btn") as HTMLButtonElement;
const clearCapturedBtn = document.getElementById("clear-captured-btn") as HTMLButtonElement;
const clearCacheBtn = document.getElementById("clear-cache-btn") as HTMLButtonElement;
const cacheInfoEl = document.getElementById("cache-info") as HTMLSpanElement;

const bulkBarEl = document.getElementById("bulk-bar") as HTMLElement;
const bulkCountEl = document.getElementById("bulk-count") as HTMLSpanElement;
const bulkSelectAllBtn = document.getElementById("bulk-select-all") as HTMLButtonElement;
const bulkClearSelBtn = document.getElementById("bulk-clear-sel") as HTMLButtonElement;
const bulkTagBtn = document.getElementById("bulk-tag-btn") as HTMLButtonElement;
const bulkFavBtn = document.getElementById("bulk-fav-btn") as HTMLButtonElement;
const bulkCacheBtn = document.getElementById("bulk-cache-btn") as HTMLButtonElement;
const bulkZipBtn = document.getElementById("bulk-zip-btn") as HTMLButtonElement;
const bulkDeleteBtn = document.getElementById("bulk-delete-btn") as HTMLButtonElement;

const tabSavedBtn = document.getElementById("tab-saved") as HTMLButtonElement;
const tabFavoritesBtn = document.getElementById("tab-favorites") as HTMLButtonElement;
const tabCapturedBtn = document.getElementById("tab-captured") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLParagraphElement;
const collectionEl = document.getElementById("collection") as HTMLElement;
const loadMoreWrap = document.getElementById("load-more-wrap") as HTMLElement;

const lightboxEl = document.getElementById("lightbox") as HTMLElement;
const lightboxCaption = document.getElementById("lightbox-caption") as HTMLElement;
const lightboxBody = document.getElementById("lightbox-body") as HTMLElement;
const lbPrevBtn = document.getElementById("lb-prev") as HTMLButtonElement;
const lbNextBtn = document.getElementById("lb-next") as HTMLButtonElement;
const lbFavBtn = document.getElementById("lb-fav") as HTMLButtonElement;
const lbLoopBtn = document.getElementById("lb-loop") as HTMLButtonElement;
const lbSpeedSel = document.getElementById("lb-speed") as HTMLSelectElement;
const lbFrameSaveBtn = document.getElementById("lb-frame-save") as HTMLButtonElement;
const lbFrameCopyBtn = document.getElementById("lb-frame-copy") as HTMLButtonElement;
const lbTabBtn = document.getElementById("lb-tab") as HTMLButtonElement;
const lbDownloadBtn = document.getElementById("lb-download") as HTMLButtonElement;
const lbCloseBtn = document.getElementById("lb-close") as HTMLButtonElement;

interface FlatMedia {
  post: ParsedPost;
  item: MediaItem;
  index: number;
  src: string;
  cached: boolean;
}

type SortMode = "saved_desc" | "saved_asc" | "created_desc" | "created_asc" | "media_desc" | "author_asc";

let savedPosts: ParsedPost[] = [];
let capturedPosts: ParsedPost[] = [];
let settings: VaultSettings = { ...DEFAULT_SETTINGS };
let activeTab: "saved" | "favorites" | "captured" = "saved";
let renderSeq = 0;
let loginOnly = false;
let showSensitive = true;
let showProtected = true;
let showExclusive = true;
let dupOnly = false;
let activeThreadId: string | null = null;
let galleryMode = false;
let selectMode = false;
let sortMode: SortMode = "saved_desc";
let renderLimit = PAGE_SIZE;

const selectedIds = new Set<string>();
let duplicateGroups = new Map<string, number>();
let flatMediaList: FlatMedia[] = [];
let currentLightboxIdx = -1;
let activeObjectUrls: string[] = [];
let activeLightboxVideo: HTMLVideoElement | null = null;

function revokeObjectUrls(): void {
  for (const u of activeObjectUrls) URL.revokeObjectURL(u);
  activeObjectUrls = [];
}

function setStatus(message: string, isError = false): void {
  statusEl.textContent = message;
  statusEl.className = isError ? "status error" : "status";
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function updateCacheInfo(): Promise<void> {
  const stats = await getCacheStats();
  const mb = (stats.bytes / (1024 * 1024)).toFixed(1);
  cacheInfoEl.textContent = `キャッシュ: ${stats.count}件 (${mb} MB)`;
}

async function saveCollection(): Promise<void> {
  await chrome.storage.local.set({ [SAVED_KEY]: savedPosts });
}

async function toggleFavoriteById(postId: string): Promise<ParsedPost | null> {
  const idx = savedPosts.findIndex((p) => p.id === postId);
  let target: ParsedPost | null = null;
  if (idx >= 0) {
    const nextFav = !savedPosts[idx].favorite;
    target = { ...savedPosts[idx], favorite: nextFav };
    savedPosts = savedPosts.map((p, i) => (i === idx ? target! : p));
  } else {
    const cap = capturedPosts.find((p) => p.id === postId);
    if (!cap) return null;
    target = {
      ...cap,
      favorite: true,
      tags: cap.tags ?? [],
      savedAt: cap.savedAt ?? Date.now(),
    };
    savedPosts = [target, ...savedPosts];
  }
  await saveCollection();
  if (target.favorite && settings.autoCacheOnFavorite) {
    cachePostMedia(target).then(() => updateCacheInfo()).catch(() => {});
  }
  return target;
}

function openMediaInFullTab(postId: string, index: number): void {
  const url = chrome.runtime.getURL(`viewer.html?mode=tab&openPost=${encodeURIComponent(postId)}&openIndex=${index}`);
  chrome.tabs.create({ url });
}

async function resolveMediaSrc(post: ParsedPost, item: MediaItem, index: number): Promise<{ src: string; cached: boolean; blob: Blob | null }> {
  const blob = await getMediaBlob(post.id, index);
  if (blob) {
    const url = URL.createObjectURL(blob);
    return { src: url, cached: true, blob };
  }
  return { src: item.url, cached: false, blob: null };
}

async function triggerDownload(post: ParsedPost, item: MediaItem, index: number): Promise<void> {
  try {
    const res = await chrome.runtime.sendMessage({ type: "DOWNLOAD_ITEM", post, item, index }) as { ok: boolean };
    if (res?.ok) return;
  } catch {
    // fallback to cached blob download
  }
  const cachedBlob = await getMediaBlob(post.id, index);
  if (cachedBlob) {
    const ext = guessExt(item);
    downloadBlob(cachedBlob, `${post.authorHandle}_${post.id}_${index + 1}.${ext}`);
  }
}

function shouldBlurPost(post: ParsedPost): boolean {
  if (settings.blurSensitive && (post.restrictedReasons ?? []).includes("sensitive")) return true;
  if (settings.blurTags.length > 0 && post.tags?.length) {
    const lowerSet = new Set(settings.blurTags.map((t) => t.toLowerCase()));
    if (post.tags.some((t) => lowerSet.has(t.toLowerCase()))) return true;
  }
  return false;
}

function formatRestrictedLabel(reasons?: string[]): string {
  if (!reasons || reasons.length === 0) return "ログイン必須";
  const map: Record<string, string> = {
    sensitive: "センシティブ",
    protected: "鍵垢",
    exclusive: "限定投稿",
    restricted: "表示制限",
  };
  return reasons.map((r) => map[r] ?? r).join(" / ");
}

function updateLightboxFavBtn(post: ParsedPost): void {
  lbFavBtn.textContent = post.favorite ? "★ お気に入り (F)" : "☆ お気に入り (F)";
  lbFavBtn.className = post.favorite ? "btn-fav is-fav" : "btn-fav";
}

function captureVideoFrame(): HTMLCanvasElement | null {
  const v = activeLightboxVideo;
  if (!v || v.videoWidth === 0 || v.videoHeight === 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = v.videoWidth;
  canvas.height = v.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function showLightbox(idx: number): void {
  if (idx < 0 || idx >= flatMediaList.length) return;
  currentLightboxIdx = idx;
  activeLightboxVideo = null;
  const entry = flatMediaList[idx];
  lightboxCaption.textContent = `@${entry.post.authorHandle} (${idx + 1}/${flatMediaList.length})${entry.cached ? " [Offline]" : ""}`;
  updateLightboxFavBtn(entry.post);
  lightboxBody.innerHTML = "";

  const isVideo = entry.item.type === "video" || entry.item.type === "gif";
  lbLoopBtn.classList.toggle("hidden", !isVideo);
  lbSpeedSel.classList.toggle("hidden", !isVideo);
  lbFrameSaveBtn.classList.toggle("hidden", !isVideo);
  lbFrameCopyBtn.classList.toggle("hidden", !isVideo);

  if (entry.item.type === "photo") {
    const img = document.createElement("img");
    img.src = entry.src;
    lightboxBody.appendChild(img);
  } else {
    const video = document.createElement("video");
    video.src = entry.src;
    video.controls = true;
    video.autoplay = true;
    video.loop = entry.item.type === "gif" ? true : settings.videoLoop;
    video.volume = settings.videoVolume;
    video.playbackRate = Number(lbSpeedSel.value) || 1;
    video.addEventListener("volumechange", () => {
      settings.videoVolume = video.volume;
      void saveSettings(settings);
    });
    lbLoopBtn.textContent = `ループ: ${video.loop ? "ON" : "OFF"}`;
    lbLoopBtn.classList.toggle("active-toggle", video.loop);
    activeLightboxVideo = video;
    lightboxBody.appendChild(video);
  }
  lightboxEl.classList.remove("hidden");
}

function closeLightbox(): void {
  lightboxEl.classList.add("hidden");
  lightboxBody.innerHTML = "";
  activeLightboxVideo = null;
  currentLightboxIdx = -1;
}

function getSourceList(): ParsedPost[] {
  if (activeTab === "saved") return savedPosts;
  if (activeTab === "favorites") return savedPosts.filter((p) => p.favorite);
  return capturedPosts;
}

function parseTimestamp(createdAt: string): number {
  const t = Date.parse(createdAt);
  return Number.isNaN(t) ? 0 : t;
}

function getFilteredPosts(): ParsedPost[] {
  const source = getSourceList();
  const q = searchInput.value.trim().toLowerCase();
  const mFilter = mediaFilter.value;

  const filtered = source.filter((p) => {
    if (loginOnly && !p.loginRequired) return false;
    const reasons = p.restrictedReasons ?? [];
    if (!showSensitive && reasons.includes("sensitive")) return false;
    if (!showProtected && reasons.includes("protected")) return false;
    if (!showExclusive && reasons.includes("exclusive")) return false;
    if (dupOnly && !duplicateGroups.has(p.id)) return false;
    if (activeThreadId && p.conversationId !== activeThreadId) return false;

    if (mFilter === "media" && p.media.length === 0) return false;
    if (mFilter === "photo" && !p.media.some((m) => m.type === "photo")) return false;
    if (mFilter === "video" && !p.media.some((m) => m.type === "video" || m.type === "gif")) return false;

    if (!q) return true;
    const tagStr = (p.tags ?? []).join(" ");
    const hay = `${p.text} ${p.note ?? ""} ${p.authorName} @${p.authorHandle} ${tagStr} ${p.id}`.toLowerCase();
    return hay.includes(q);
  });

  filtered.sort((a, b) => {
    if (sortMode === "saved_desc") return (b.savedAt ?? 0) - (a.savedAt ?? 0);
    if (sortMode === "saved_asc") return (a.savedAt ?? 0) - (b.savedAt ?? 0);
    if (sortMode === "created_desc") return parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt);
    if (sortMode === "created_asc") return parseTimestamp(a.createdAt) - parseTimestamp(b.createdAt);
    if (sortMode === "media_desc") return b.media.length - a.media.length;
    if (sortMode === "author_asc") return a.authorHandle.localeCompare(b.authorHandle);
    return 0;
  });

  return filtered;
}

function renderQuickChips(): void {
  const source = getSourceList();
  const tagCounts = new Map<string, number>();
  const authorCounts = new Map<string, number>();
  for (const p of source) {
    for (const t of p.tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    if (p.authorHandle && p.authorHandle !== "unknown") {
      authorCounts.set(p.authorHandle, (authorCounts.get(p.authorHandle) ?? 0) + 1);
    }
  }
  const topTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topAuthors = Array.from(authorCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const currentQ = searchInput.value.trim().toLowerCase();

  quickChipsEl.innerHTML = "";
  for (const [tag, count] of topTags) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip-btn${currentQ === tag.toLowerCase() ? " active" : ""}`;
    btn.textContent = `#${tag} (${count})`;
    btn.addEventListener("click", () => {
      searchInput.value = currentQ === tag.toLowerCase() ? "" : tag;
      renderLimit = PAGE_SIZE;
      void render();
    });
    quickChipsEl.appendChild(btn);
  }
  for (const [handle, count] of topAuthors) {
    const token = `@${handle}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip-btn author-chip${currentQ === token.toLowerCase() ? " active" : ""}`;
    btn.textContent = `${token} (${count})`;
    btn.addEventListener("click", () => {
      searchInput.value = currentQ === token.toLowerCase() ? "" : token;
      renderLimit = PAGE_SIZE;
      void render();
    });
    quickChipsEl.appendChild(btn);
  }
}

function updateBulkBar(): void {
  bulkBarEl.classList.toggle("hidden", !selectMode);
  bulkCountEl.textContent = `${selectedIds.size}件選択中`;
  selectModeBtn.classList.toggle("active-toggle", selectMode);
}

function syncToggleButtons(): void {
  loginOnlyBtn.classList.toggle("active-toggle", loginOnly);
  sensitiveToggleBtn.textContent = `センシティブ: ${showSensitive ? "ON" : "OFF"}`;
  sensitiveToggleBtn.classList.toggle("active-toggle", showSensitive);
  protectedToggleBtn.textContent = `鍵垢: ${showProtected ? "ON" : "OFF"}`;
  protectedToggleBtn.classList.toggle("active-toggle", showProtected);
  exclusiveToggleBtn.textContent = `限定投稿: ${showExclusive ? "ON" : "OFF"}`;
  exclusiveToggleBtn.classList.toggle("active-toggle", showExclusive);
  dupOnlyBtn.classList.toggle("hidden", duplicateGroups.size === 0);
  dupOnlyBtn.classList.toggle("active-toggle", dupOnly);
  threadClearBtn.classList.toggle("hidden", !activeThreadId);
  viewModeBtn.textContent = galleryMode ? "リスト表示" : "ギャラリー表示";
  viewModeBtn.classList.toggle("active-toggle", galleryMode);
  const favCount = savedPosts.filter((p) => p.favorite).length;
  tabSavedBtn.textContent = `コレクション (${savedPosts.length})`;
  tabFavoritesBtn.textContent = `お気に入り (${favCount})`;
  tabCapturedBtn.textContent = `自動傍受 (${capturedPosts.length})`;
  tabSavedBtn.classList.toggle("active", activeTab === "saved");
  tabFavoritesBtn.classList.toggle("active", activeTab === "favorites");
  tabCapturedBtn.classList.toggle("active", activeTab === "captured");
  updateBulkBar();
}

async function render(): Promise<void> {
  const seq = ++renderSeq;
  syncToggleButtons();
  renderQuickChips();

  const filtered = getFilteredPosts();
  const visible = filtered.slice(0, renderLimit);
  const nextFlat: FlatMedia[] = [];
  const nextObjectUrls: string[] = [];
  const frag = document.createDocumentFragment();

  // Count conversation threads in current source
  const convCounts = new Map<string, number>();
  for (const p of getSourceList()) {
    if (p.conversationId) convCounts.set(p.conversationId, (convCounts.get(p.conversationId) ?? 0) + 1);
  }

  if (visible.length === 0) {
    if (seq !== renderSeq) return;
    revokeObjectUrls();
    collectionEl.className = galleryMode ? "collection gallery-mode" : "collection";
    collectionEl.innerHTML = `<p class="status">表示できる投稿がありません。</p>`;
    loadMoreWrap.innerHTML = "";
    flatMediaList = [];
    return;
  }

  if (galleryMode) {
    const seenGalleryMedia = new Set<string>();
    for (const post of visible) {
      const blur = shouldBlurPost(post);
      for (let i = 0; i < post.media.length; i += 1) {
        const item = post.media[i];
        const key = canonicalMediaKey(item.url);
        if (seenGalleryMedia.has(key)) continue;
        seenGalleryMedia.add(key);

        const resolved = await resolveMediaSrc(post, item, i);
        if (seq !== renderSeq) return;
        if (resolved.cached) nextObjectUrls.push(resolved.src);
        const flatIdx = nextFlat.length;
        nextFlat.push({ post, item, index: i, src: resolved.src, cached: resolved.cached });

        const tile = document.createElement("div");
        tile.className = "gallery-tile";
        if (item.type === "photo") {
          const img = document.createElement("img");
          img.src = resolved.src;
          img.loading = "lazy";
          if (blur) img.classList.add("blurred");
          tile.appendChild(img);
        } else {
          const v = document.createElement("video");
          v.src = resolved.src;
          v.muted = true;
          v.playsInline = true;
          if (!resolved.cached && item.thumbnailUrl) v.poster = item.thumbnailUrl;
          if (blur) v.classList.add("blurred");
          tile.appendChild(v);
        }
        const label = document.createElement("div");
        label.className = "gallery-label";
        label.textContent = `@${post.authorHandle}${item.type !== "photo" ? ` [${item.type.toUpperCase()}]` : ""}`;
        tile.appendChild(label);
        tile.addEventListener("click", () => showLightbox(flatIdx));
        frag.appendChild(tile);
      }
    }
  } else {
    for (const post of visible) {
      const card = document.createElement("article");
      card.className = `card${selectedIds.has(post.id) ? " selected-card" : ""}`;
      const blur = shouldBlurPost(post);

      const head = document.createElement("div");
      head.className = "card-head";

      const headLeft = document.createElement("div");
      headLeft.className = "card-head-left";
      if (selectMode) {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedIds.has(post.id);
        cb.addEventListener("change", () => {
          if (cb.checked) selectedIds.add(post.id);
          else selectedIds.delete(post.id);
          card.classList.toggle("selected-card", cb.checked);
          updateBulkBar();
        });
        headLeft.appendChild(cb);
      }
      const authorEl = document.createElement("span");
      authorEl.className = "author";
      authorEl.textContent = post.authorName;
      const handleEl = document.createElement("span");
      handleEl.className = "handle";
      handleEl.textContent = `@${post.authorHandle}`;
      authorEl.appendChild(handleEl);
      headLeft.appendChild(authorEl);
      head.appendChild(headLeft);

      const badges = document.createElement("div");
      badges.className = "card-head-badges";
      if (duplicateGroups.has(post.id)) {
        const dupBadge = document.createElement("span");
        dupBadge.className = "badge badge-dup";
        dupBadge.textContent = `重複候補 #${duplicateGroups.get(post.id)}`;
        badges.appendChild(dupBadge);
      }
      if (post.conversationId && (convCounts.get(post.conversationId) ?? 0) >= 2) {
        const thBadge = document.createElement("button");
        thBadge.type = "button";
        thBadge.className = "badge badge-thread";
        thBadge.textContent = `スレッド (${convCounts.get(post.conversationId)}件)`;
        thBadge.addEventListener("click", () => {
          activeThreadId = activeThreadId === post.conversationId ? null : (post.conversationId ?? null);
          renderLimit = PAGE_SIZE;
          void render();
        });
        badges.appendChild(thBadge);
      }
      if (post.loginRequired) {
        const rBadge = document.createElement("span");
        rBadge.className = "badge badge-restricted";
        rBadge.textContent = formatRestrictedLabel(post.restrictedReasons);
        badges.appendChild(rBadge);
      }
      const srcBadge = document.createElement("span");
      srcBadge.className = "badge";
      srcBadge.textContent = post.source === "passive" ? "傍受" : "FxEmbed";
      badges.appendChild(srcBadge);
      head.appendChild(badges);
      card.appendChild(head);

      if (post.text) {
        const textEl = document.createElement("p");
        textEl.className = "text";
        textEl.textContent = post.text;
        card.appendChild(textEl);
      }

      if (post.note) {
        const noteEl = document.createElement("div");
        noteEl.className = "note-box";
        noteEl.textContent = `メモ: ${post.note}`;
        card.appendChild(noteEl);
      }

      if (post.quotedPost) {
        const q = post.quotedPost;
        const details = document.createElement("details");
        details.className = "quote-box";
        const sum = document.createElement("summary");
        sum.textContent = `引用元: ${q.authorName} (@${q.authorHandle})`;
        details.appendChild(sum);
        const qp = document.createElement("p");
        qp.textContent = q.text;
        details.appendChild(qp);
        const qa = document.createElement("a");
        qa.className = "link";
        qa.href = q.url;
        qa.target = "_blank";
        qa.rel = "noreferrer";
        qa.textContent = "引用元を開く";
        details.appendChild(qa);
        card.appendChild(details);
      }

      if (post.tags && post.tags.length > 0) {
        const tagsRow = document.createElement("div");
        tagsRow.className = "tags-row";
        for (const t of post.tags) {
          const pill = document.createElement("span");
          pill.className = "tag-pill";
          pill.textContent = `#${t}`;
          pill.addEventListener("click", () => {
            searchInput.value = t;
            renderLimit = PAGE_SIZE;
            void render();
          });
          tagsRow.appendChild(pill);
        }
        card.appendChild(tagsRow);
      }

      if (post.media.length > 0) {
        const mediaGrid = document.createElement("div");
        mediaGrid.className = "media-grid";
        for (let i = 0; i < post.media.length; i += 1) {
          const item = post.media[i];
          const resolved = await resolveMediaSrc(post, item, i);
          if (seq !== renderSeq) return;
          if (resolved.cached) nextObjectUrls.push(resolved.src);
        if (seq !== renderSeq) return;
        if (resolved.cached) nextObjectUrls.push(resolved.src);
          const flatIdx = nextFlat.length;
          nextFlat.push({ post, item, index: i, src: resolved.src, cached: resolved.cached });

          const box = document.createElement("div");
          box.className = "media-box";
          if (item.type === "photo") {
            const img = document.createElement("img");
            img.src = resolved.src;
            img.loading = "lazy";
            if (blur) img.classList.add("blurred");
            img.addEventListener("click", () => showLightbox(flatIdx));
            box.appendChild(img);
          } else {
            const video = document.createElement("video");
            video.src = resolved.src;
            video.controls = true;
            video.loop = item.type === "gif" ? true : settings.videoLoop;
            video.playsInline = true;
            if (!resolved.cached && item.thumbnailUrl) video.poster = item.thumbnailUrl;
            if (blur) video.classList.add("blurred");
            box.appendChild(video);
          }

          const bar = document.createElement("div");
          bar.className = "media-bar";
          const label = document.createElement("span");
          label.textContent = `${item.type.toUpperCase()} #${i + 1}${resolved.cached ? " [Offline]" : ""}`;
          bar.appendChild(label);

          const btns = document.createElement("div");
          btns.className = "media-bar-btns";
          const zoomBtn = document.createElement("button");
          zoomBtn.type = "button";
          zoomBtn.className = "btn-secondary btn-xs";
          zoomBtn.textContent = "拡大";
          zoomBtn.addEventListener("click", () => showLightbox(flatIdx));
          btns.appendChild(zoomBtn);

          if (!isFullTab) {
            const fullBtn = document.createElement("button");
            fullBtn.type = "button";
            fullBtn.className = "btn-secondary btn-xs";
            fullBtn.textContent = "タブ拡大";
            fullBtn.addEventListener("click", () => openMediaInFullTab(post.id, i));
            btns.appendChild(fullBtn);
          }

          const dlBtn = document.createElement("button");
          dlBtn.type = "button";
          dlBtn.className = "btn-primary btn-xs";
          dlBtn.textContent = "保存";
          dlBtn.addEventListener("click", () => { void triggerDownload(post, item, i); });
          btns.appendChild(dlBtn);

          bar.appendChild(btns);
          box.appendChild(bar);
          mediaGrid.appendChild(box);
        }
        card.appendChild(mediaGrid);
      }

      const actions = document.createElement("div");
      actions.className = "card-actions";

      if (activeTab === "captured") {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn-primary";
        addBtn.textContent = "コレクションへ保存";
        addBtn.addEventListener("click", async () => {
          const existing = savedPosts.find((p) => p.id === post.id);
          const merged: ParsedPost = {
            ...post,
            favorite: existing?.favorite ?? false,
            tags: existing?.tags ?? [],
            note: existing?.note,
            savedAt: existing?.savedAt ?? Date.now(),
          };
          savedPosts = [merged, ...savedPosts.filter((p) => p.id !== post.id)];
          await saveCollection();
          const n = await cachePostMedia(merged);
          await updateCacheInfo();
          setStatus(`コレクションに保存しました (オフラインキャッシュ: ${n}件)`);
          void render();
        });
        actions.appendChild(addBtn);
        const alreadyFav = savedPosts.some((p) => p.id === post.id && p.favorite);
        const capFavBtn = document.createElement("button");
        capFavBtn.type = "button";
        capFavBtn.className = alreadyFav ? "btn-fav is-fav" : "btn-fav";
        capFavBtn.textContent = alreadyFav ? "★ お気に入り" : "☆ お気に入り";
        capFavBtn.addEventListener("click", async () => {
          capFavBtn.disabled = true;
          try {
            const updated = await toggleFavoriteById(post.id);
            if (updated) {
              setStatus(updated.favorite ? "コレクションに保存してお気に入り登録しました" : "お気に入りを解除しました");
            }
            await render();
          } finally {
            capFavBtn.disabled = false;
          }
        });
        actions.appendChild(capFavBtn);
      } else {
        const favBtn = document.createElement("button");
        favBtn.type = "button";
        favBtn.className = post.favorite ? "btn-fav is-fav" : "btn-fav";
        favBtn.textContent = post.favorite ? "★ お気に入り" : "☆ お気に入り";
        favBtn.addEventListener("click", async () => {
          favBtn.disabled = true;
          try {
            await toggleFavoriteById(post.id);
            await render();
          } finally {
            favBtn.disabled = false;
          }
        });
        actions.appendChild(favBtn);

        const tagBtn = document.createElement("button");
        tagBtn.type = "button";
        tagBtn.className = "btn-secondary";
        tagBtn.textContent = "タグ";
        tagBtn.addEventListener("click", async () => {
          const raw = window.prompt("タグをカンマ区切りで入力してください", (post.tags ?? []).join(", "));
          if (raw === null) return;
          post.tags = raw.split(",").map((s) => s.trim()).filter(Boolean);
          await saveCollection();
          void render();
        });
        actions.appendChild(tagBtn);

        const noteBtn = document.createElement("button");
        noteBtn.type = "button";
        noteBtn.className = "btn-secondary";
        noteBtn.textContent = post.note ? "メモ編集" : "メモ";
        noteBtn.addEventListener("click", async () => {
          const raw = window.prompt("この投稿のメモを入力してください", post.note ?? "");
          if (raw === null) return;
          post.note = raw.trim() || undefined;
          await saveCollection();
          void render();
        });
        actions.appendChild(noteBtn);

        const savePostBtn = document.createElement("button");
        savePostBtn.type = "button";
        savePostBtn.className = "btn-secondary";
        savePostBtn.textContent = "一括PC保存";
        savePostBtn.addEventListener("click", async () => {
          for (let i = 0; i < post.media.length; i += 1) {
            await triggerDownload(post, post.media[i], i);
          }
          setStatus(`${post.media.length}件のダウンロードを開始しました`);
        });
        actions.appendChild(savePostBtn);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn-danger";
        delBtn.textContent = "削除";
        delBtn.addEventListener("click", async () => {
          savedPosts = savedPosts.filter((p) => p.id !== post.id);
          selectedIds.delete(post.id);
          await saveCollection();
          await deletePostBlobs(post.id);
          await updateCacheInfo();
          void render();
        });
        actions.appendChild(delBtn);
      }

      const link = document.createElement("a");
      link.className = "link";
      link.href = post.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "元ポスト";
      actions.appendChild(link);
      card.appendChild(actions);

      frag.appendChild(card);
    }
  }

  if (seq !== renderSeq) return;
  for (const u of activeObjectUrls) {
    if (!nextObjectUrls.includes(u)) URL.revokeObjectURL(u);
  }
  activeObjectUrls = nextObjectUrls;
  collectionEl.className = galleryMode ? "collection gallery-mode" : "collection";
  collectionEl.replaceChildren(frag);
  loadMoreWrap.innerHTML = "";
  flatMediaList = nextFlat;

  if (filtered.length > renderLimit) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn-secondary";
    moreBtn.textContent = `さらに読み込む (${visible.length}/${filtered.length}件)`;
    moreBtn.addEventListener("click", () => {
      renderLimit += PAGE_SIZE;
      void render();
    });
    loadMoreWrap.appendChild(moreBtn);
  }
}

async function saveVisibilityFlags(): Promise<void> {
  await chrome.storage.local.set({
    [VISIBILITY_KEY]: { showSensitive, showProtected, showExclusive },
  });
}

function populateSettingsForm(): void {
  setAutoCacheFav.checked = settings.autoCacheOnFavorite;
  setShowBadge.checked = settings.showCapturedBadge;
  setBlurSensitive.checked = settings.blurSensitive;
  setVideoLoop.checked = settings.videoLoop;
  setMaxCaptured.value = String(settings.maxCaptured);
  setBlurTags.value = settings.blurTags.join(", ");
  setDlTemplate.value = settings.downloadTemplate;
}

async function exportZipArchive(posts: ParsedPost[], includeHtml: boolean): Promise<void> {
  if (posts.length === 0) {
    setStatus("出力対象の投稿がありません", true);
    return;
  }
  setStatus(`ZIPアーカイブを作成中... (0/${posts.length}件)`);
  try {
    const { blob, mediaCount } = await buildMediaArchiveZip(posts, getMediaBlob, includeHtml, (done, total) => {
      setStatus(`ZIPアーカイブを作成中... メディア ${done}/${total}`);
    });
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = includeHtml
      ? `x-media-vault-album-${stamp}.zip`
      : `x-media-vault-archive-${stamp}.zip`;
    downloadBlob(blob, filename);
    setStatus(`${includeHtml ? "HTMLアルバム" : "メディア込みZIP"}を出力しました (${posts.length}投稿 / メディア${mediaCount}点)`);
  } catch (e) {
    setStatus(`ZIP出力失敗: ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

// Event listeners
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = urlInput.value.trim();
  if (!input) return;
  fetchBtn.disabled = true;
  setStatus("投稿を取得してオフラインキャッシュ中...");
  try {
    const res = await chrome.runtime.sendMessage({ type: "FETCH_POST", input }) as { ok: boolean; post?: ParsedPost; error?: string };
    if (!res?.ok || !res.post) throw new Error(res?.error || "取得に失敗しました");
    const existing = savedPosts.find((p) => p.id === res.post!.id);
    const merged: ParsedPost = {
      ...res.post,
      favorite: existing?.favorite ?? false,
      tags: existing?.tags ?? [],
      note: existing?.note,
      savedAt: existing?.savedAt ?? Date.now(),
    };
    savedPosts = [merged, ...savedPosts.filter((p) => p.id !== merged.id)];
    await saveCollection();
    const cached = await cachePostMedia(merged);
    await updateCacheInfo();
    urlInput.value = "";
    activeTab = "saved";
    setStatus(`保存完了: @${merged.authorHandle} (メディア ${merged.media.length}件 / キャッシュ ${cached}件)`);
    await render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
  } finally {
    fetchBtn.disabled = false;
  }
});

searchInput.addEventListener("input", () => { renderLimit = PAGE_SIZE; void render(); });
mediaFilter.addEventListener("change", () => { renderLimit = PAGE_SIZE; void render(); });
sortSelect.addEventListener("change", () => {
  sortMode = sortSelect.value as SortMode;
  renderLimit = PAGE_SIZE;
  void render();
});

xSearchBtn.addEventListener("click", () => {
  const q = searchInput.value.trim();
  const base = "https:" + "//x.com/search?q=";
  const url = q ? `${base}${encodeURIComponent(q)}&f=live` : "https:" + "//x.com/explore";
  chrome.tabs.create({ url });
});

loginOnlyBtn.addEventListener("click", () => { loginOnly = !loginOnly; renderLimit = PAGE_SIZE; void render(); });
sensitiveToggleBtn.addEventListener("click", async () => { showSensitive = !showSensitive; await saveVisibilityFlags(); void render(); });
protectedToggleBtn.addEventListener("click", async () => { showProtected = !showProtected; await saveVisibilityFlags(); void render(); });
exclusiveToggleBtn.addEventListener("click", async () => { showExclusive = !showExclusive; await saveVisibilityFlags(); void render(); });
dupOnlyBtn.addEventListener("click", () => { dupOnly = !dupOnly; renderLimit = PAGE_SIZE; void render(); });
threadClearBtn.addEventListener("click", () => { activeThreadId = null; renderLimit = PAGE_SIZE; void render(); });
viewModeBtn.addEventListener("click", () => { galleryMode = !galleryMode; void render(); });

tabSavedBtn.addEventListener("click", () => { activeTab = "saved"; renderLimit = PAGE_SIZE; void render(); });
tabFavoritesBtn.addEventListener("click", () => { activeTab = "favorites"; renderLimit = PAGE_SIZE; void render(); });
tabCapturedBtn.addEventListener("click", () => { activeTab = "captured"; renderLimit = PAGE_SIZE; void render(); });

openTabBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html?mode=tab") });
});

privacyHideBtn.addEventListener("click", () => {
  privacyMaskEl.classList.toggle("hidden");
});
privacyMaskEl.addEventListener("click", () => {
  privacyMaskEl.classList.add("hidden");
});

settingsToggleBtn.addEventListener("click", () => {
  populateSettingsForm();
  settingsPanelEl.classList.toggle("hidden");
});
settingsCloseBtn.addEventListener("click", () => {
  settingsPanelEl.classList.add("hidden");
});
settingsSaveBtn.addEventListener("click", async () => {
  settings = {
    ...settings,
    autoCacheOnFavorite: setAutoCacheFav.checked,
    showCapturedBadge: setShowBadge.checked,
    blurSensitive: setBlurSensitive.checked,
    videoLoop: setVideoLoop.checked,
    maxCaptured: Math.min(5000, Math.max(50, Number(setMaxCaptured.value) || 500)),
    blurTags: setBlurTags.value.split(",").map((s) => s.trim()).filter(Boolean),
    downloadTemplate: setDlTemplate.value.trim() || DEFAULT_SETTINGS.downloadTemplate,
  };
  await saveSettings(settings);
  try {
    await chrome.runtime.sendMessage({ type: "REFRESH_BADGE" });
  } catch {
    // ignore
  }
  settingsPanelEl.classList.add("hidden");
  setStatus("設定を保存しました");
  void render();
});

cacheAllBtn.addEventListener("click", async () => {
  const targets = getSourceList();
  if (targets.length === 0) return;
  cacheAllBtn.disabled = true;
  let cachedTotal = 0;
  for (let i = 0; i < targets.length; i += 1) {
    setStatus(`未キャッシュを取得中... (${i + 1}/${targets.length})`);
    cachedTotal += await cachePostMedia(targets[i]);
  }
  await updateCacheInfo();
  cacheAllBtn.disabled = false;
  setStatus(`一括キャッシュ完了 (${cachedTotal}件キャッシュ済み)`);
  void render();
});

exportAllBtn.addEventListener("click", async () => {
  const filtered = getFilteredPosts();
  let count = 0;
  for (const post of filtered) {
    for (let i = 0; i < post.media.length; i += 1) {
      await triggerDownload(post, post.media[i], i);
      count += 1;
    }
  }
  setStatus(`${count}件のダウンロードを開始しました`);
});

zipExportBtn.addEventListener("click", () => {
  void exportZipArchive(getFilteredPosts(), false);
});

albumExportBtn.addEventListener("click", () => {
  void exportZipArchive(getFilteredPosts(), true);
});

backupExportBtn.addEventListener("click", () => {
  const payload = { version: 2, exportedAt: new Date().toISOString(), posts: savedPosts };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  downloadBlob(blob, `x-media-vault-backup-${new Date().toISOString().slice(0, 10)}.json`);
  setStatus(`JSONバックアップを出力しました (${savedPosts.length}件)`);
});

backupImportBtn.addEventListener("click", () => backupFileInput.click());
backupFileInput.addEventListener("change", async () => {
  const file = backupFileInput.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text()) as { posts?: ParsedPost[] } | ParsedPost[];
    const incoming = Array.isArray(parsed) ? parsed : (parsed.posts ?? []);
    const map = new Map<string, ParsedPost>();
    for (const p of savedPosts) map.set(p.id, p);
    let added = 0;
    for (const p of incoming) {
      if (p?.id && !map.has(p.id)) {
        map.set(p.id, p);
        added += 1;
      }
    }
    savedPosts = Array.from(map.values());
    await saveCollection();
    setStatus(`JSON復元完了: ${added}件を追加しました`);
    await render();
  } catch (err) {
    setStatus(`JSON復元失敗: ${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    backupFileInput.value = "";
  }
});

dedupeScanBtn.addEventListener("click", async () => {
  const source = getSourceList();
  const entries: HashEntry[] = [];
  dedupeScanBtn.disabled = true;
  let scanned = 0;
  for (const post of source) {
    for (let i = 0; i < post.media.length; i += 1) {
      const item = post.media[i];
      if (item.type !== "photo") continue;
      scanned += 1;
      setStatus(`類似画像を解析中... (${scanned}枚目)`);
      const blob = await getMediaBlob(post.id, i);
      const hash = await computeImageDHash(blob ?? item.url);
      if (hash !== null) entries.push({ postId: post.id, mediaIndex: i, hash });
    }
  }
  duplicateGroups = groupSimilarHashes(entries, 8);
  dedupeScanBtn.disabled = false;
  if (duplicateGroups.size === 0) {
    dupOnly = false;
    setStatus(`解析完了 (${entries.length}枚): 類似・重複画像は見つかりませんでした`);
  } else {
    dupOnly = true;
    setStatus(`解析完了 (${entries.length}枚): ${duplicateGroups.size}件の投稿に類似・重複候補が見つかりました`);
  }
  await render();
});

selectModeBtn.addEventListener("click", () => {
  selectMode = !selectMode;
  if (!selectMode) selectedIds.clear();
  void render();
});

bulkSelectAllBtn.addEventListener("click", () => {
  for (const p of getFilteredPosts()) selectedIds.add(p.id);
  void render();
});

bulkClearSelBtn.addEventListener("click", () => {
  selectedIds.clear();
  void render();
});

bulkTagBtn.addEventListener("click", async () => {
  if (selectedIds.size === 0) return;
  const raw = window.prompt(`選択中の ${selectedIds.size} 件に追加するタグ（カンマ区切り）`);
  if (!raw) return;
  const addTags = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (addTags.length === 0) return;
  for (const p of savedPosts) {
    if (!selectedIds.has(p.id)) continue;
    const set = new Set([...(p.tags ?? []), ...addTags]);
    p.tags = Array.from(set);
  }
  await saveCollection();
  setStatus(`${selectedIds.size}件にタグを追加しました`);
  void render();
});

bulkFavBtn.addEventListener("click", async () => {
  if (selectedIds.size === 0) return;
  for (const p of savedPosts) {
    if (selectedIds.has(p.id)) p.favorite = true;
  }
  await saveCollection();
  setStatus(`${selectedIds.size}件をお気に入り登録しました`);
  void render();
});

bulkCacheBtn.addEventListener("click", async () => {
  if (selectedIds.size === 0) return;
  const targets = getSourceList().filter((p) => selectedIds.has(p.id));
  let total = 0;
  for (let i = 0; i < targets.length; i += 1) {
    setStatus(`選択分をキャッシュ中... (${i + 1}/${targets.length})`);
    total += await cachePostMedia(targets[i]);
  }
  await updateCacheInfo();
  setStatus(`${targets.length}投稿（メディア${total}件）をキャッシュしました`);
  void render();
});

bulkZipBtn.addEventListener("click", () => {
  const targets = getSourceList().filter((p) => selectedIds.has(p.id));
  void exportZipArchive(targets, false);
});

bulkDeleteBtn.addEventListener("click", async () => {
  if (selectedIds.size === 0 || activeTab === "captured") return;
  if (!window.confirm(`選択中の ${selectedIds.size} 件をコレクションから削除しますか？`)) return;
  const ids = Array.from(selectedIds);
  savedPosts = savedPosts.filter((p) => !selectedIds.has(p.id));
  selectedIds.clear();
  await saveCollection();
  for (const id of ids) await deletePostBlobs(id);
  await updateCacheInfo();
  setStatus(`${ids.length}件を削除しました`);
  void render();
});

clearCapturedBtn.addEventListener("click", async () => {
  if (!window.confirm("自動傍受の一覧をすべて消去しますか？")) return;
  capturedPosts = [];
  await chrome.storage.local.set({ [CAPTURED_KEY]: [] });
  try { await chrome.runtime.sendMessage({ type: "REFRESH_BADGE" }); } catch { /* ignore */ }
  setStatus("自動傍受を消去しました");
  void render();
});

clearCacheBtn.addEventListener("click", async () => {
  if (!window.confirm("オフラインメディアキャッシュをすべて消去しますか？")) return;
  await clearAllBlobs();
  await updateCacheInfo();
  setStatus("オフラインキャッシュを消去しました");
  void render();
});

// Lightbox controls
lbPrevBtn.addEventListener("click", () => showLightbox(currentLightboxIdx - 1));
lbNextBtn.addEventListener("click", () => showLightbox(currentLightboxIdx + 1));
lbCloseBtn.addEventListener("click", closeLightbox);
lbTabBtn.addEventListener("click", () => {
  const entry = flatMediaList[currentLightboxIdx];
  if (entry) openMediaInFullTab(entry.post.id, entry.index);
});
lbDownloadBtn.addEventListener("click", () => {
  const entry = flatMediaList[currentLightboxIdx];
  if (entry) void triggerDownload(entry.post, entry.item, entry.index);
});
lbFavBtn.addEventListener("click", async () => {
  const entry = flatMediaList[currentLightboxIdx];
  if (!entry) return;
  const updated = await toggleFavoriteById(entry.post.id);
  if (!updated) return;
  entry.post.favorite = updated.favorite;
  updateLightboxFavBtn(updated);
});
lbLoopBtn.addEventListener("click", () => {
  if (!activeLightboxVideo) return;
  activeLightboxVideo.loop = !activeLightboxVideo.loop;
  lbLoopBtn.textContent = `ループ: ${activeLightboxVideo.loop ? "ON" : "OFF"}`;
  lbLoopBtn.classList.toggle("active-toggle", activeLightboxVideo.loop);
});
lbSpeedSel.addEventListener("change", () => {
  if (activeLightboxVideo) activeLightboxVideo.playbackRate = Number(lbSpeedSel.value) || 1;
});
lbFrameSaveBtn.addEventListener("click", () => {
  const entry = flatMediaList[currentLightboxIdx];
  const canvas = captureVideoFrame();
  if (!canvas || !entry) {
    setStatus("動画フレームを取得できませんでした", true);
    return;
  }
  canvas.toBlob((blob) => {
    if (!blob) return;
    const sec = Math.floor(activeLightboxVideo?.currentTime ?? 0);
    downloadBlob(blob, `${entry.post.authorHandle}_${entry.post.id}_frame_${sec}s.png`);
    setStatus("動画フレームをPNGで保存しました");
  }, "image/png");
});
lbFrameCopyBtn.addEventListener("click", async () => {
  const canvas = captureVideoFrame();
  if (!canvas) {
    setStatus("動画フレームを取得できませんでした", true);
    return;
  }
  canvas.toBlob(async (blob) => {
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setStatus("動画フレームをクリップボードにコピーしました");
    } catch {
      setStatus("クリップボードへのコピーに失敗しました（PNG保存をお試しください）", true);
    }
  }, "image/png");
});

lightboxEl.addEventListener("click", (e) => {
  if (e.target === lightboxEl || e.target === lightboxBody) closeLightbox();
});

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  if (e.shiftKey && e.key.toLowerCase() === "h") {
    e.preventDefault();
    privacyMaskEl.classList.toggle("hidden");
    return;
  }
  if (lightboxEl.classList.contains("hidden")) return;
  if (e.key === "Escape") closeLightbox();
  else if (e.key === "ArrowLeft") showLightbox(currentLightboxIdx - 1);
  else if (e.key === "ArrowRight") showLightbox(currentLightboxIdx + 1);
  else if (e.key.toLowerCase() === "f") lbFavBtn.click();
  else if (e.key.toLowerCase() === "d") lbDownloadBtn.click();
  else if (e.key.toLowerCase() === "s" && activeLightboxVideo) lbFrameSaveBtn.click();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[SAVED_KEY]) savedPosts = (changes[SAVED_KEY].newValue as ParsedPost[]) ?? [];
  if (changes[CAPTURED_KEY]) capturedPosts = (changes[CAPTURED_KEY].newValue as ParsedPost[]) ?? [];
  void render();
});

async function init(): Promise<void> {
  settings = await loadSettings();
  const data = await chrome.storage.local.get([SAVED_KEY, CAPTURED_KEY, VISIBILITY_KEY]);
  savedPosts = Array.isArray(data[SAVED_KEY]) ? (data[SAVED_KEY] as ParsedPost[]) : [];
  capturedPosts = Array.isArray(data[CAPTURED_KEY]) ? (data[CAPTURED_KEY] as ParsedPost[]) : [];
  const vis = data[VISIBILITY_KEY] as { showSensitive?: boolean; showProtected?: boolean; showExclusive?: boolean } | undefined;
  if (vis) {
    if (typeof vis.showSensitive === "boolean") showSensitive = vis.showSensitive;
    if (typeof vis.showProtected === "boolean") showProtected = vis.showProtected;
    if (typeof vis.showExclusive === "boolean") showExclusive = vis.showExclusive;
  }
  await updateCacheInfo();
  await render();

  const openPost = params.get("openPost");
  const openIndex = Number(params.get("openIndex") ?? "0");
  if (openPost) {
    const idx = flatMediaList.findIndex((m) => m.post.id === openPost && m.index === openIndex);
    if (idx >= 0) showLightbox(idx);
  }
}

void init();
