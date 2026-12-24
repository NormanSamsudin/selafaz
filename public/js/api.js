/** `code` is the server's reason, or "network" when it couldn't be reached. */
export class ApiError extends Error {
  constructor(code, detail = "") {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

async function getJson(path) {
  let res;
  try {
    res = await fetch(path);
  } catch {
    throw new ApiError("network");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? "server");
  return body;
}

export const listWishes = (before) => getJson(`/api/wishes${before ? `?before=${encodeURIComponent(before)}` : ""}`);
export const getWish = (id) => getJson(`/api/wishes/${id}`);
export const posterUrl = (id) => `/api/wishes/${id}/poster`;
export const mediaUrl = (id) => `/api/wishes/${id}/media`;

/** Asks for the first bytes of a video or photo. Throws an ApiError if they don't come. */
export async function checkMedia(id) {
  let res;
  try {
    res = await fetch(mediaUrl(id), { headers: { Range: "bytes=0-1" }, cache: "no-store" });
  } catch {
    throw new ApiError("network");
  }
  if (!res.ok) {
    const { error = "server", detail = res.status } = await res.json().catch(() => ({}));
    throw new ApiError(error, detail);
  }
  await res.body?.cancel();
}

// XMLHttpRequest, because fetch can't report how much of an upload has gone.
function put(path, headers, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", path);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.responseType = "json";
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(xhr.response?.error ?? `server ${xhr.status}`, xhr.response?.detail));
    xhr.onerror = xhr.onabort = () => reject(new ApiError("network"));
    xhr.send(body);
  });
}

async function sha1(blob) {
  const digest = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Safe to repeat with the same draft: the server keeps one wish per id. */
export async function sendWish({ media, words }, onProgress) {
  const { id, blob, duration, poster } = media;
  await put(`/api/wishes/${id}`, { "Content-Type": "application/json" }, JSON.stringify({ ...words, duration, poster }));
  const headers = { "Content-Type": blob.type.split(";")[0], "X-Media-Sha1": await sha1(blob) };
  await put(mediaUrl(id), headers, blob, onProgress);
}
