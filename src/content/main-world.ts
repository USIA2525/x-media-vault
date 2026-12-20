import { extractPostsFromGraphQL } from "../lib/parser";

const CHANNEL = "X_MEDIA_VAULT_CAPTURED";

function isTargetApi(url: string): boolean {
  return url.includes("/i/api/graphql/") || url.includes("/i/api/2/");
}

function emitFromJsonText(text: string): void {
  try {
    const json: unknown = JSON.parse(text);
    const posts = extractPostsFromGraphQL(json);
    if (posts.length > 0) {
      window.postMessage({ channel: CHANNEL, posts }, "*");
    }
  } catch {
    // ignore non-JSON
  }
}

const origFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const res = await origFetch(input, init);
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (isTargetApi(url)) {
    res.clone().text().then(emitFromJsonText).catch(() => {});
  }
  return res;
};

const xhrUrls = new WeakMap<XMLHttpRequest, string>();
const origOpen = XMLHttpRequest.prototype.open;
const origSend = XMLHttpRequest.prototype.send;

XMLHttpRequest.prototype.open = function (
  this: XMLHttpRequest,
  method: string,
  url: string | URL,
  async: boolean = true,
  username?: string | null,
  password?: string | null
): void {
  xhrUrls.set(this, typeof url === "string" ? url : url.href);
  origOpen.call(this, method, url, async, username ?? null, password ?? null);
};

XMLHttpRequest.prototype.send = function (
  this: XMLHttpRequest,
  body?: Document | XMLHttpRequestBodyInit | null
): void {
  const url = xhrUrls.get(this) ?? "";
  if (isTargetApi(url)) {
    this.addEventListener("load", () => {
      if (this.responseType === "" || this.responseType === "text") {
        emitFromJsonText(this.responseText);
      }
    });
  }
  origSend.call(this, body);
};
