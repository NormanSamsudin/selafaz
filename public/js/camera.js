import { MAX_SECONDS, MAX_VIDEO_BYTES } from "./config.js";

// MP4 first, because every phone can play it. WebM is for browsers that can't record MP4.
const FORMATS = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];
const POSTER_WIDTH = 480;

export const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export function openCamera(facing) {
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
    audio: { echoCancellation: true, noiseSuppression: true },
  });
}

export const closeCamera = (stream) => stream?.getTracks().forEach((track) => track.stop());

function takePoster(video) {
  const { videoWidth, videoHeight } = video;
  if (!videoWidth) return null;
  const scale = Math.min(1, POSTER_WIDTH / videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(videoWidth * scale);
  canvas.height = Math.round(videoHeight * scale);
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.75);
}

/** Records until stop() is called or the time is up. `preview` is the element showing the stream. */
export function record(stream, preview, onTick) {
  const mimeType = FORMATS.find((format) => MediaRecorder.isTypeSupported(format));
  const recorder = new MediaRecorder(stream, {
    ...(mimeType && { mimeType }),
    videoBitsPerSecond: 2_500_000,
    audioBitsPerSecond: 96_000,
  });
  const chunks = [];
  const started = performance.now();
  const elapsed = () => Math.min(MAX_SECONDS, (performance.now() - started) / 1000);
  const stop = () => recorder.state !== "inactive" && recorder.stop();
  let poster = null;

  const timer = setInterval(() => {
    // A second in, the guest has usually looked up at the camera.
    if (!poster && elapsed() >= 1) poster = takePoster(preview);
    onTick(Math.floor(elapsed()));
    if (elapsed() >= MAX_SECONDS) stop();
  }, 200);

  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onerror = () => reject(new Error("recording"));
    recorder.onstop = () => {
      const type = (recorder.mimeType || mimeType || "video/mp4").split(";")[0];
      const video = { blob: new Blob(chunks, { type }), duration: elapsed(), poster: poster ?? takePoster(preview) };
      if (video.blob.size && video.poster) resolve(video);
      else reject(new Error("recording"));
    };
  }).finally(() => clearInterval(timer));

  recorder.start(1000);
  return { stop, done };
}

/** Reads a video from the guest's gallery. Throws "too_long", "too_big" or "unreadable". */
export async function readVideoFile(file) {
  if (file.size > MAX_VIDEO_BYTES) throw new Error("too_big");
  if (!["video/mp4", "video/webm", "video/quicktime"].includes(file.type)) throw new Error("unreadable");

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = URL.createObjectURL(file);
  try {
    const wait = (event) =>
      new Promise((resolve, reject) => {
        video.addEventListener(event, resolve, { once: true });
        video.addEventListener("error", () => reject(new Error("unreadable")), { once: true });
        setTimeout(() => reject(new Error("unreadable")), 15_000);
      });
    await wait("loadedmetadata");
    const { duration } = video;
    if (Number.isFinite(duration) && duration > MAX_SECONDS + 1) throw new Error("too_long");
    // iPhones don't draw a frame until the video has moved.
    const moved = wait("seeked");
    video.currentTime = Math.min(1, Number.isFinite(duration) ? duration / 2 : 0.1);
    await moved;
    const poster = takePoster(video);
    if (!poster) throw new Error("unreadable");
    // Copied, because a phone can withdraw access to a gallery file before it is sent.
    const blob = new Blob([await file.arrayBuffer()], { type: file.type });
    return { blob, duration: Number.isFinite(duration) ? duration : 0, poster };
  } finally {
    URL.revokeObjectURL(video.src);
  }
}
