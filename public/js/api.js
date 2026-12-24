/** `code` is the server's reason, or "network" when it couldn't be reached. */
export class ApiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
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
export const videoUrl = (id) => `/api/wishes/${id}/video`;

// XMLHttpRequest, because fetch can't report how much of an upload has gone.
function put(path, type, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", path);
    xhr.setRequestHeader("Content-Type", type);
    xhr.responseType = "json";
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(xhr.response?.error ?? "server"));
    xhr.onerror = xhr.onabort = () => reject(new ApiError("network"));
    xhr.send(body);
  });
}

/** Safe to repeat with the same draft: the server keeps one wish per id. */
export async function sendWish({ video, words }, onProgress) {
  const { id, blob, duration, poster } = video;
  await put(`/api/wishes/${id}`, "application/json", JSON.stringify({ ...words, duration, poster }));
  await put(`/api/wishes/${id}/video`, blob.type.split(";")[0], blob, onProgress);
}
