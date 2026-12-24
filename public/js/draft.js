// The guest's unfinished wish, kept on their phone so that a lost signal or a closed tab doesn't lose it.
// `media` is { id, blob, duration, poster }, where the blob is a video or a photo. `words` is { message, name, emblem }.

import { defaultEmblem } from "/theme/theme.js";

const emptyWords = () => ({ message: "", name: "", emblem: defaultEmblem });

export const draft = { media: null, words: emptyWords(), queued: false };

let opening;
function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("selafaz", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("draft");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(mode, action) {
  try {
    const store = (await database()).transaction("draft", mode).objectStore("draft");
    return await new Promise((resolve, reject) => {
      const request = action(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch {
    // Private browsing can refuse storage. The draft then lives only in memory.
    return undefined;
  }
}

export async function loadDraft() {
  draft.media = (await run("readonly", (s) => s.get("video"))) ?? null;
  draft.words = (await run("readonly", (s) => s.get("words"))) ?? emptyWords();
  draft.queued = (await run("readonly", (s) => s.get("queued"))) ?? false;
}

export function saveMedia(media) {
  draft.media = media;
  return run("readwrite", (s) => s.put(media, "video"));
}

export function saveWords(changes) {
  Object.assign(draft.words, changes);
  return run("readwrite", (s) => s.put(draft.words, "words"));
}

export function setQueued(queued) {
  draft.queued = queued;
  return run("readwrite", (s) => s.put(queued, "queued"));
}

export function clearDraft() {
  Object.assign(draft, { media: null, words: emptyWords(), queued: false });
  return run("readwrite", (s) => s.clear());
}
