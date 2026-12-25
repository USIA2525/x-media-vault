import type { ParsedPost } from "../lib/parser";

const CHANNEL = "X_MEDIA_VAULT_CAPTURED";
const SAVED_KEY = "posts";

let savedIds = new Set<string>();
let scheduled = false;

function isContextValid(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

window.addEventListener("message", (event: MessageEvent) => {
  if (!isContextValid()) return;
  if (event.source !== window || !event.data || typeof event.data !== "object") return;
  const payload = event.data as { channel?: string; posts?: ParsedPost[] };
  if (payload.channel !== CHANNEL || !Array.isArray(payload.posts) || payload.posts.length === 0) return;
  try {
    chrome.runtime.sendMessage({ type: "CAPTURED_POSTS", posts: payload.posts }).catch(() => {});
  } catch {
    // extension reloaded
  }
});

function styleButton(btn: HTMLButtonElement, isSaved: boolean): void {
  btn.textContent = isSaved ? "Saved" : "Vault";
  btn.style.color = isSaved ? "#4ade80" : "#8b98a5";
  btn.style.borderColor = isSaved ? "#166534" : "#2f3336";
  btn.style.background = isSaved ? "rgba(22, 101, 52, 0.25)" : "transparent";
}

function refreshAllButtons(): void {
  document.querySelectorAll<HTMLButtonElement>("button[data-xmv-id]").forEach((btn) => {
    const id = btn.dataset.xmvId;
    if (id) styleButton(btn, savedIds.has(id));
  });
}

function getTweetIdFromArticle(article: Element): string | null {
  const timeLink = article.querySelector("time")?.closest('a[href*="/status/"]') as HTMLAnchorElement | null;
  const timeMatch = timeLink?.getAttribute("href")?.match(/\/status\/(\d+)/);
  if (timeMatch) return timeMatch[1];

  for (const a of article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')) {
    const m = a.getAttribute("href")?.match(/\/status\/(\d+)/);
    if (m) return m[1];
  }
  return null;
}

function injectButtons(): void {
  scheduled = false;
  if (!isContextValid()) {
    observer.disconnect();
    return;
  }
  for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
    const group = article.querySelector('[role="group"]');
    if (!group || group.querySelector("button[data-xmv-id]")) continue;

    const postId = getTweetIdFromArticle(article);
    if (!postId) continue;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.xmvId = postId;
    btn.style.marginLeft = "8px";
    btn.style.padding = "2px 8px";
    btn.style.borderRadius = "999px";
    btn.style.border = "1px solid #2f3336";
    btn.style.fontSize = "11px";
    btn.style.fontWeight = "600";
    btn.style.cursor = "pointer";
    btn.style.alignSelf = "center";
    styleButton(btn, savedIds.has(postId));

    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isContextValid()) return;
      btn.disabled = true;
      btn.textContent = "...";
      try {
        const res = await chrome.runtime.sendMessage({ type: "SAVE_BY_ID", postId });
        if (res?.ok) {
          savedIds.add(postId);
          styleButton(btn, true);
        } else {
          btn.textContent = "Retry";
          btn.style.color = "#f87171";
        }
      } catch {
        btn.textContent = "Retry";
        btn.style.color = "#f87171";
      } finally {
        btn.disabled = false;
      }
    });

    group.appendChild(btn);
  }
}

function scheduleInject(): void {
  if (scheduled || !isContextValid()) return;
  scheduled = true;
  requestAnimationFrame(injectButtons);
}

const observer = new MutationObserver(scheduleInject);
observer.observe(document.documentElement, { childList: true, subtree: true });

if (isContextValid()) {
  chrome.storage.local.get(SAVED_KEY).then((data) => {
    const list = Array.isArray(data[SAVED_KEY]) ? (data[SAVED_KEY] as ParsedPost[]) : [];
    savedIds = new Set(list.map((p) => p.id));
    refreshAllButtons();
    scheduleInject();
  }).catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[SAVED_KEY]) return;
    const list = Array.isArray(changes[SAVED_KEY].newValue) ? (changes[SAVED_KEY].newValue as ParsedPost[]) : [];
    savedIds = new Set(list.map((p) => p.id));
    refreshAllButtons();
  });
}
