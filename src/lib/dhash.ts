export async function computeImageDHash(src: string | Blob): Promise<bigint | null> {
  let objUrl: string | null = null;
  try {
    const imgUrl = typeof src === "string" ? src : (objUrl = URL.createObjectURL(src));
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("load failed"));
      el.src = imgUrl;
    });

    const w = 9;
    const h = 8;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
      const off = i * 4;
      gray[i] = data[off] * 0.299 + data[off + 1] * 0.587 + data[off + 2] * 0.114;
    }

    let hash = 0n;
    let bit = 0n;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w - 1; x += 1) {
        const left = gray[y * w + x];
        const right = gray[y * w + x + 1];
        if (left > right) hash |= 1n << bit;
        bit += 1n;
      }
    }
    return hash;
  } catch {
    return null;
  } finally {
    if (objUrl) URL.revokeObjectURL(objUrl);
  }
}

export function hammingDistance(a: bigint, b: bigint): number {
  let diff = a ^ b;
  let dist = 0;
  while (diff > 0n) {
    diff &= diff - 1n;
    dist += 1;
  }
  return dist;
}

export interface HashEntry {
  postId: string;
  mediaIndex: number;
  hash: bigint;
}

export function groupSimilarHashes(entries: HashEntry[], maxDistance = 8): Map<string, number> {
  const postToGroup = new Map<string, number>();
  let nextGroup = 1;
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      if (entries[i].postId === entries[j].postId) continue;
      if (hammingDistance(entries[i].hash, entries[j].hash) <= maxDistance) {
        const g1 = postToGroup.get(entries[i].postId);
        const g2 = postToGroup.get(entries[j].postId);
        const gid = g1 ?? g2 ?? nextGroup++;
        postToGroup.set(entries[i].postId, gid);
        postToGroup.set(entries[j].postId, gid);
      }
    }
  }
  return postToGroup;
}
