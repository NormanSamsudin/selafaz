import { MAX_SECONDS, MAX_VIDEO_BYTES } from "./config.js";

// MP4 comes first, because every phone can play it.
// WebM is for browsers that can't record MP4, or that record it badly.
const MP4 = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4"];
const WEBM = ["video/webm;codecs=vp8,opus", "video/webm"];
const VIDEO_BITS = 2_500_000;
const TRIAL_MS = 1200;
const TRIAL_MIN_BYTES = 20_000; // A working recorder makes several times this in the trial.
const POSTER_WIDTH = 480;
const POSTER_HEIGHT = 960;
const PHOTO_SIDE = 1600;

/** `mode` is "record" for a video, or "photo". */
export const canUse = (mode) => Boolean(navigator.mediaDevices?.getUserMedia && (mode === "photo" || window.MediaRecorder));

/** Photos get a sharper picture and don't need the microphone. */
export function openCamera(facing, mode) {
  const isPhoto = mode === "photo";
  const [width, height] = isPhoto ? [1920, 1440] : [1280, 720];
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30, max: 30 } },
    audio: isPhoto ? false : { echoCancellation: true, noiseSuppression: true },
  });
}

export const closeCamera = (stream) => stream?.getTracks().forEach((track) => track.stop());

/** Draws the part of `source` that starts at `left`, `top`. */
function draw(source, { left = 0, top = 0, width, height }, scale) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "white"; // Behind see-through pictures, which JPEG would turn black.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const posterScale = ({ width, height }) => Math.min(1, POSTER_WIDTH / width, POSTER_HEIGHT / height);

function takePoster(video) {
  const area = { width: video.videoWidth, height: video.videoHeight };
  return area.width ? draw(video, area, posterScale(area)).toDataURL("image/jpeg", 0.75) : null;
}

async function toPhoto(source, area) {
  const photo = draw(source, area, Math.min(1, PHOTO_SIDE / Math.max(area.width, area.height)));
  const blob = await new Promise((resolve) => photo.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("photo_unreadable");
  return { blob, duration: 0, poster: draw(source, area, posterScale(area)).toDataURL("image/jpeg", 0.75) };
}

/** Takes the picture that the guest sees: the preview fills its box, so its hidden edges are cut off here too. */
export function takePhoto(preview) {
  const { videoWidth, videoHeight, clientWidth, clientHeight } = preview;
  const scale = Math.max(clientWidth / videoWidth, clientHeight / videoHeight);
  const width = clientWidth / scale;
  const height = clientHeight / scale;
  return toPhoto(preview, { left: (videoWidth - width) / 2, top: (videoHeight - height) / 2, width, height });
}

const firstSupported = (formats) => formats.find((format) => MediaRecorder.isTypeSupported(format));

/** Some devices make MP4 with almost no picture in it, so this records a moment and checks its size. */
async function recordsWell(stream, mimeType) {
  try {
    const recorder = new MediaRecorder(new MediaStream(stream.getVideoTracks()), {
      mimeType,
      videoBitsPerSecond: VIDEO_BITS,
    });
    let bytes = 0;
    await new Promise((resolve, reject) => {
      recorder.ondataavailable = (e) => (bytes += e.data.size);
      recorder.onstop = resolve;
      recorder.onerror = reject;
      recorder.start();
      setTimeout(() => recorder.state !== "inactive" && recorder.stop(), TRIAL_MS);
    });
    return bytes >= TRIAL_MIN_BYTES;
  } catch {
    return false;
  }
}

let format; // Worked out once for each visit.

/** Picks the format that `record` will use. Call it with the open camera, before recording. */
export async function chooseFormat(stream) {
  if (format) return;
  const mp4 = firstSupported(MP4);
  const webm = firstSupported(WEBM);
  const chosen = mp4 && webm && !(await recordsWell(stream, mp4)) ? webm : (mp4 ?? webm);
  // A camera that was closed during the trial says nothing about the format.
  if (stream.active) format = chosen;
}

/** Records until stop() is called or the time is up. `preview` is the element showing the stream. */
export function record(stream, preview, onTick) {
  const recorder = new MediaRecorder(stream, {
    ...(format && { mimeType: format }),
    videoBitsPerSecond: VIDEO_BITS,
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
      const type = (recorder.mimeType || format || "video/mp4").split(";")[0];
      const video = { blob: new Blob(chunks, { type }), duration: elapsed(), poster: poster ?? takePoster(preview) };
      if (video.blob.size && video.poster) resolve(video);
      else reject(new Error("recording"));
    };
  }).finally(() => clearInterval(timer));

  recorder.start(1000);
  return { stop, done };
}

/** Shrinks a photo from the guest's phone. Redrawing it also drops hidden details, such as where it was taken. */
export async function readPhotoFile(file) {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    return await toPhoto(image, { width: image.naturalWidth, height: image.naturalHeight });
  } catch {
    throw new Error("photo_unreadable");
  } finally {
    URL.revokeObjectURL(image.src);
  }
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
