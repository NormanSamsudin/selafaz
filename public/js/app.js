import { ApiError, checkMedia, getWish, listWishes, mediaUrl, posterUrl, sendWish } from "./api.js";
import { canUse, chooseFormat, closeCamera, openCamera, readPhotoFile, readVideoFile, record, takePhoto } from "./camera.js";
import { coupleNames, firstLines, ideas, MAX_LETTERS, MAX_NAME, MAX_SECONDS } from "./config.js";
import { clearDraft, draft, loadDraft, saveMedia, saveWords, setQueued } from "./draft.js";
import { html, icons, raw } from "./html.js";
import { deal, dropPetals, gather, lift, makeRoom, putBack } from "./scatter.js";
import { art, emblemHeading, emblemOf, emblems, logo } from "/theme/theme.js";

const app = document.querySelector("#app");
const $ = (selector) => app.querySelector(selector);
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// ---------- Moving between screens ----------

// Each screen can leave one function here to turn off its camera, timers or video.
let leave = () => {};

function show(name, content) {
  leave();
  leave = () => {};
  app.className = `screen ${name}`;
  app.innerHTML = content;
  window.scrollTo(0, 0);
}

const go = (path) => (location.hash === `#${path}` ? route() : (location.hash = path));
const replace = (path) => {
  history.replaceState(null, "", `#${path}`);
  route();
};

function route() {
  const [, screen = "", id] = location.hash.slice(1).split("/");
  const hasMedia = Boolean(draft.media);
  switch (screen) {
    case "wish":
      return showWish(id);
    case "add":
      return showChoice();
    case "record":
    case "photo":
      return showCamera(screen);
    case "review":
      return hasMedia ? showReview() : replace("/add");
    case "write":
      return hasMedia ? showWrite() : replace("/add");
    case "saved":
      return hasMedia && draft.queued ? showSaved() : replace("/");
    case "thanks":
      return sentWish ? showThanks() : replace("/");
    default:
      return showWall();
  }
}

// ---------- Shared pieces ----------

const names = html`<span class="names">${coupleNames}</span>`;
const brand = html`<p class="brand"><img src="${logo}" alt="">Selafaz</p>`;
const addButton = html`<a class="button" href="#/add">${icons.camera}Add your wish</a>`;
const header = (title, back) => html`
  <header class="bar"><a class="round plain" href="#${back}" aria-label="Back">${icons.back}</a><h1>${title}</h1></header>`;

/** A video with its own Play button over it. A tap on the picture pauses it. */
function wirePlayer(video, button) {
  const update = () => (button.hidden = !video.paused && !video.ended);
  const play = () => video.play().catch(() => update());
  button.addEventListener("click", play);
  video.addEventListener("click", () => (video.paused ? play() : video.pause()));
  for (const event of ["play", "pause", "ended"]) video.addEventListener(event, update);
}

// ---------- The wall ----------

const BATCH = 24;

// Every wish loaded so far, in the order it is shown: newest first until someone shuffles.
// `shown` is how many are on the page. `next` is where the server continues, or null at the end.
const wall = { wishes: [], shown: BATCH, next: null, loaded: false };
let hasDealt = false;

const isKnown = (wish) => wall.wishes.some((known) => known.id === wish.id);

async function loadMore() {
  const page = await listWishes(wall.next);
  wall.wishes.push(...page.wishes.filter((wish) => !isKnown(wish)));
  wall.next = page.next;
}

/** Puts new wishes on top and removes hidden ones, without disturbing the order of the rest. */
async function refreshWall() {
  const page = await listWishes();
  const isOverlapping = page.wishes.some(isKnown);
  if (page.next && !isOverlapping) {
    Object.assign(wall, { wishes: page.wishes, next: page.next, shown: BATCH });
  } else {
    const current = new Set(page.wishes.map((wish) => wish.id));
    const oldest = page.next ? page.wishes.at(-1).postedAt : 0;
    const kept = wall.wishes.filter((wish) => current.has(wish.id) || wish.postedAt < oldest);
    wall.wishes = [...page.wishes.filter((wish) => !isKnown(wish)), ...kept];
  }
  wall.loaded = true;
}

const card = (wish) => html`
  <li data-id="${wish.id}" class="${wall.shown > BATCH ? "late" : ""}"><a class="card" href="#/wish/${wish.id}" aria-label="Open the wish from ${wish.name}">
    <span class="thumb"><img src="${posterUrl(wish.id)}" alt="" loading="lazy">
      ${!wish.isPhoto && html`<span class="length">${icons.play}${clock(wish.duration)}</span>`}</span>
    <img class="emblem" src="${emblemOf(wish.emblem).src}" alt="">
    <span class="name">${wish.name}</span><span class="excerpt">${wish.message}</span>
  </a></li>`;

const isWall = () => app.classList.contains("wall");
const cardOf = (id) => $(`.cards [data-id="${CSS.escape(id)}"]`);

function drawWall() {
  if (!wall.wishes.length) {
    show(
      "empty",
      html`${raw(art.empty())}
        <section class="foot"><h1>Be the first to wish ${names}</h1>
          <p>Record a short video or take a photo, then write a few words to go with it. Your wish will show here for every guest.</p>
          ${addButton}${brand}</section>`,
    );
    return;
  }
  show(
    "wall",
    html`${raw(art.wall())}<h1>Wishes for<br>${names}</h1>
      <ul class="cards">${wall.wishes.slice(0, wall.shown).map(card)}</ul><div class="more"></div>
      <div class="petals" aria-hidden="true">${hasDealt ? "" : raw(art.petals())}</div>
      <div class="dock"><button class="round light shuffle" type="button" aria-label="Shuffle the cards">${icons.shuffle}</button>${addButton}</div>`,
  );
  const list = $(".cards");
  const more = $(".more");
  let busy = false;

  const observer = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting || busy || (wall.shown >= wall.wishes.length && !wall.next)) return;
    busy = true;
    try {
      if (wall.shown >= wall.wishes.length) await loadMore();
      const from = wall.shown;
      wall.shown += BATCH;
      list.insertAdjacentHTML("beforeend", html`${wall.wishes.slice(from, wall.shown).map(card)}`);
      // Observing again asks at once whether there is still room to fill.
      observer.unobserve(more);
      observer.observe(more);
    } catch {
      // The next scroll tries again.
    }
    busy = false;
  }, { rootMargin: "600px" });
  observer.observe(more);

  $(".shuffle").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    const gathered = gather(list);
    try {
      // Everyone gets a turn at the top, not only the latest guests.
      while (wall.next) await loadMore();
    } catch {
      // Without a signal, shuffle the wishes that are here.
    }
    await gathered;
    if (list.isConnected) {
      shuffle(wall.wishes);
      wall.shown = BATCH;
      list.innerHTML = html`${wall.wishes.slice(0, BATCH).map(card)}`;
      window.scrollTo(0, 0);
      deal(list);
    }
    busy = false;
  });

  leave = () => observer.disconnect();
  if (!hasDealt) {
    hasDealt = true;
    deal(list);
    dropPetals($(".petals"));
  }
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

async function showWall() {
  // Closing a wish leaves the wall as it was.
  if (isWall() && opened) return closeWish();

  const first = !wall.loaded;
  if (first) show("loading", html`<p role="status">Opening the wishes…</p>`);
  else drawWall();

  const here = location.hash;
  const ids = () => wall.wishes.map((wish) => wish.id).join();
  const before = ids();
  try {
    await refreshWall();
    if (location.hash !== here || (!first && before === ids())) return;
    const scroll = window.scrollY;
    drawWall();
    window.scrollTo(0, scroll);
  } catch {
    if (location.hash !== here || !first) return;
    show(
      "loading",
      html`<h1>The wishes didn’t load</h1><p>Check your signal, then try again.</p>
        <button class="button" type="button">Try again</button>`,
    );
    $("button").addEventListener("click", route);
  }
}

// ---------- One wish, opened over the wall ----------

let opened = null; // { id, sheet, dialog } while a wish is open.
let cameFromWall = false;

async function showWish(id) {
  cameFromWall = isWall();
  let wish = wall.wishes.find((known) => known.id === id);
  if (!isWall()) {
    // The guest came by a link or reloaded, so lay out the wall first.
    show("loading", html`<p role="status">Opening the wish…</p>`);
    const here = location.hash;
    const [found] = await Promise.allSettled([wish ?? getWish(id), wall.loaded ? null : refreshWall()]);
    if (location.hash !== here) return;
    if (found.status === "rejected" || !wall.wishes.length) {
      const isGone = found.reason?.code === "not_found";
      show(
        "loading",
        html`<h1>${isGone ? "This wish isn’t here" : "The wish didn’t load"}</h1>
          <p>${isGone ? "It may have been taken down." : "Check your signal, then try again."}</p>
          <a class="button" href="#/">See all wishes</a>`,
      );
      return;
    }
    wish = found.value;
    hasDealt = true;
    drawWall();
  }
  if (wish) openWish(wish);
  else replace("/");
}

function openWish(wish) {
  opened?.dialog.remove();
  const { id } = wish;
  const time = clock(wish.duration);
  app.insertAdjacentHTML(
    "beforeend",
    html`<dialog class="opened" aria-label="Wish from ${wish.name}">
      <div class="scrim"></div>
      <article class="sheet" tabindex="-1" autofocus>
        <div class="player">
          ${
            wish.isPhoto
              ? html`<img class="photo" src="${mediaUrl(id)}" style="background-image: url(${posterUrl(id)})" alt="Photo from ${wish.name}">`
              : html`<video src="${mediaUrl(id)}" poster="${posterUrl(id)}" preload="none" playsinline aria-label="Video from ${wish.name}"></video>
                <button class="pill" type="button" aria-label="Play the video from ${wish.name}, ${time}">${icons.play}Play ${time}</button>`
          }
          <button class="round close" type="button" aria-label="Close">${icons.close}</button>
          <img class="emblem" src="${emblemOf(wish.emblem).src}" alt=""></div>
        <h2>${wish.name}</h2><p class="message">${wish.message}</p><p class="error" role="alert"></p><p class="fine"></p>
      </article></dialog>`,
  );
  const dialog = $("dialog");
  const sheet = $(".sheet");
  const media = $(".sheet video, .sheet .photo");
  if (!wish.isPhoto) wirePlayer(media, $(".sheet .pill"));
  media.addEventListener("error", async () => {
    const [problem, cause] = await findProblem(wish, media.error);
    sheet.querySelector(".error").textContent = problem;
    sheet.querySelector(".fine").textContent = cause;
  });
  // Closing goes through the address, so the phone's Back button does the same thing.
  const close = () => (cameFromWall ? history.back() : replace("/"));
  $(".close").addEventListener("click", close);
  $(".scrim").addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.showModal();
  opened = { id, sheet, dialog };
  makeRoom($(".cards"), cardOf(id));
  lift(sheet, $(".scrim"), cardOf(id));

  const leaveWall = leave;
  leave = () => {
    leaveWall();
    media.pause?.();
    opened = null;
  };
}

/** Works out why a wish won't open: the signal, the storage, or the file. The second text is for finding the cause. */
async function findProblem({ id, isPhoto }, error) {
  const kind = isPhoto ? "photo" : "video";
  try {
    await checkMedia(id);
  } catch ({ code, detail }) {
    if (code === "network") return [`This ${kind} can’t load right now. Check your signal and open the wish again.`, ""];
    return [`This ${kind} can’t load right now. Try again in a few minutes.`, `Error: ${code} ${detail}`];
  }
  const cause = error ? `Error: media ${error.code} ${error.message}`.trim() : "";
  return [`This ${kind} can’t be shown on this phone or browser. The file may be damaged.`, cause];
}

async function closeWish() {
  const { id, sheet, dialog } = opened;
  opened = null;
  sheet.querySelector("video")?.pause();
  makeRoom($(".cards"), null);
  await putBack(sheet, dialog.querySelector(".scrim"), cardOf(id));
  dialog.close();
  dialog.remove();
  cardOf(id)?.querySelector("a").focus({ preventScroll: true });
}

// ---------- Choosing how to send ----------

function showChoice() {
  const option = (icon, title, note) => html`<span class="round">${icon}</span><span><b>${title}</b>${note}</span>`;
  show(
    "choose",
    html`${raw(art.empty())}<a class="round back" href="#/" aria-label="Back">${icons.back}</a>
      <section class="foot"><h1>How do you want to send your wish?</h1>
        <a class="option" href="#/record">${option(icons.camera, "Record a video", "Up to 1 minute")}</a>
        <a class="option" href="#/photo">${option(icons.photo, "Take a photo", "With your phone’s camera")}</a>
        <label class="option"><input class="hidden" type="file" accept="image/*,video/*">${option(icons.upload, "Choose from your gallery", "A photo or video you already have")}</label>
        <p class="error" role="alert"></p></section>`,
  );
  wireFile($("input"), (problem) => ($(".error").textContent = problem));
}

// ---------- The camera ----------

let facing = "user";
const cameras = {
  record: {
    title: "Record your wish",
    text: "You have up to 1 minute. Every guest will see it, and you’ll write a few words next.",
    action: "Start recording",
  },
  photo: {
    title: "Take a photo",
    text: "Get everyone at your table in. Every guest will see it, and you’ll write a few words next.",
    action: "Take the photo",
  },
};

/** The camera. `mode` is "record" for a video or "photo". */
function showCamera(mode) {
  if (!canUse(mode)) return showBlocked(mode);
  const { title, text, action } = cameras[mode];
  show(
    `record ${mode}-mode`,
    html`<div class="stage"><video autoplay muted playsinline aria-label="Your camera"></video>${raw(art.camera())}
        <a class="round" href="#/add" aria-label="Back">${icons.back}</a>
        <p class="timer" role="timer" hidden><span></span><time></time></p>
        <div class="flash"></div></div>
      <section class="panel"><div class="talk"><h1>${title}</h1><p>${text}</p></div>
        <p class="error" role="alert"></p>
        <div class="controls">
          <button class="shutter" type="button" aria-label="${action}" disabled><span></span></button>
          <button class="choice flip" type="button" aria-label="Switch camera"><span class="round light">${icons.flip}</span>Flip</button></div></section>`,
  );
  const preview = $("video");
  const shutter = $(".shutter");
  const flip = $(".flip");
  let stream;
  let recording;
  let left = false;
  const stopIfHidden = () => document.hidden && recording?.stop();
  document.addEventListener("visibilitychange", stopIfHidden);
  leave = () => {
    left = true;
    document.removeEventListener("visibilitychange", stopIfHidden);
    recording?.stop();
    closeCamera(stream);
  };

  async function start() {
    shutter.disabled = flip.disabled = true;
    closeCamera(stream);
    try {
      stream = await openCamera(facing, mode);
    } catch {
      if (!left) showBlocked(mode);
      return;
    }
    if (left) return closeCamera(stream);
    preview.srcObject = stream;
    preview.classList.toggle("mirror", facing === "user");
    if (mode === "record") await chooseFormat(stream);
    if (left) return;
    shutter.disabled = flip.disabled = false;
  }

  async function snap() {
    shutter.disabled = flip.disabled = true;
    preview.pause(); // Holds the picture still, so the guest sees what was taken.
    app.classList.add("snapped");
    try {
      const [photo] = await Promise.all([takePhoto(preview), new Promise((resolve) => setTimeout(resolve, 250))]);
      if (!left) keepMedia(photo, mode);
    } catch {
      if (left) return;
      app.classList.remove("snapped");
      $(".panel .error").textContent = "The photo didn’t work. Try again.";
      start();
    }
  }

  flip.addEventListener("click", () => {
    facing = facing === "user" ? "environment" : "user";
    start();
  });

  shutter.addEventListener("click", async () => {
    if (mode === "photo") return snap();
    if (recording) return recording.stop();
    let idea = 0;
    const timer = $(".timer");
    const tick = (seconds) => ($("time").textContent = `${clock(seconds)} of ${clock(MAX_SECONDS)}`);
    try {
      recording = record(stream, preview, tick);
    } catch {
      return showBlocked(mode);
    }
    tick(0);
    timer.hidden = false;
    app.classList.add("live");
    shutter.setAttribute("aria-label", "Stop recording");
    $(".stage .round").hidden = flip.hidden = true;
    $(".panel .error").textContent = "";
    $(".talk").innerHTML = html`<p class="idea" aria-live="polite">${ideas[idea]}</p><button class="link" type="button">Show another idea</button>`;
    $(".link").addEventListener("click", () => {
      idea = (idea + 1) % ideas.length;
      $(".idea").textContent = ideas[idea];
    });
    try {
      const video = await recording.done;
      if (left) return;
      keepMedia({ ...video, duration: Math.max(1, Math.round(video.duration)) }, mode);
    } catch {
      if (!left) showBlocked(mode, "The recording didn’t work. Try again, or use a photo or video you’ve already taken.");
    }
  });

  start();
}

const isPhoto = (media) => media.blob.type.startsWith("image/");

/** `from` is the screen that a guest returns to if they want a different one. */
function keepMedia(media, from) {
  // A new video or photo is a new wish, so it gets its own id.
  saveMedia({ id: crypto.randomUUID(), from, ...media });
  setQueued(false);
  go("/review");
}

const fileProblems = {
  too_long: "That video is longer than 1 minute. Choose a shorter one.",
  too_big: "That video is too big to send. Choose a shorter one.",
  unreadable: "That video can’t be opened here. Try a different one.",
  photo_unreadable: "That photo can’t be opened here. Try a different one.",
};

/** Takes the photo or video that the guest picks from their phone. */
function wireFile(input, onProblem) {
  input.addEventListener("change", async () => {
    const [file] = input.files;
    if (!file) return;
    onProblem("");
    input.disabled = true;
    try {
      const media = await (file.type.startsWith("image/") ? readPhotoFile(file) : readVideoFile(file));
      if (input.isConnected) keepMedia({ ...media, duration: Math.round(media.duration) }, "add");
    } catch (error) {
      if (input.isConnected) onProblem(fileProblems[error.message] ?? fileProblems.unreadable);
    }
    input.disabled = false;
    input.value = "";
  });
}

function showBlocked(mode, problem = "") {
  show(
    "blocked",
    html`<a class="round plain" href="#/add" aria-label="Back">${icons.back}</a>${raw(art.blocked())}
      <section class="foot">
        ${
          problem
            ? html`<h1>Let’s try that again</h1><p>${problem}</p>`
            : html`<h1>Your camera is turned off</h1>
              <p>Open this site’s settings in your browser, allow the camera${mode === "record" && " and microphone"}, then try again.</p>
              <p>You can also use a photo or video you’ve already taken.</p>`
        }
        <p class="error" role="alert"></p>
        <button class="button retry" type="button">Try the camera again</button>
        <label class="button outline"><input class="hidden" type="file" accept="image/*,video/*">Choose a photo or video</label></section>`,
  );
  $(".retry").addEventListener("click", () => showCamera(mode));
  wireFile($("input"), (problem) => ($(".error").textContent = problem));
}

// ---------- Checking the video or photo ----------

function showReview() {
  const { blob, duration, poster, from = "add" } = draft.media;
  const source = URL.createObjectURL(blob);
  const photo = isPhoto(draft.media);
  show(
    "review",
    html`${header(photo ? "Check your photo" : "Check your video", "/add")}
      <div class="player">${
        photo
          ? html`<img class="photo" src="${source}" alt="Your photo">`
          : html`<video src="${source}" poster="${poster}" playsinline aria-label="Your video"></video>
            <button class="pill" type="button" aria-label="Play your video">${icons.play}Play${duration ? ` ${clock(duration)}` : ""}</button>`
      }</div>
      <p class="error" role="alert"></p>
      <div class="pair"><a class="button outline" href="#/${from}">${{ add: "Choose again", photo: "Take another", record: "Record again" }[from]}</a><a class="button" href="#/write">${photo ? "Use this photo" : "Use this video"}</a></div>`,
  );
  if (!photo) {
    wirePlayer($("video"), $(".pill"));
    // Better to find out now than after every guest has tried to open it.
    $("video").addEventListener("error", () => {
      $(".error").textContent = "This video didn’t come out properly. Please try again.";
      $(".pair").lastElementChild.remove();
    });
  }
  leave = () => URL.revokeObjectURL(source);
}

// ---------- Writing and sending ----------

const sendProblems = {
  storage_full: "There’s no room left for more wishes. Please tell the couple.",
  too_big: "Your video or photo is too big to send. Choose a smaller one.",
  media_type: "This kind of file can’t be sent. Record or choose another one.",
};

function showWrite(problem = "") {
  const { duration, poster } = draft.media;
  const { words } = draft;
  show(
    "write",
    html`${header("Now add your words", "/review")}
      <div class="ready"><img src="${poster}" alt=""><p><b>Your ${isPhoto(draft.media) ? "photo" : "video"} is ready</b>${duration ? html`<br>${duration} ${duration === 1 ? "second" : "seconds"}` : ""}</p><a href="#/review">Change</a></div>
      <form novalidate>
        <div class="letter"><label for="message">Dear ${names},</label>
          <textarea id="message" maxlength="${MAX_LETTERS}" placeholder="Write your wish here">${words.message}</textarea>
          <span class="count"></span><img alt=""></div>
        <fieldset><legend>Need a first line?</legend><div class="lines">
          ${firstLines.map(([label], i) => html`<button type="button" data-line="${i}">${label}</button>`)}</div></fieldset>
        <div class="field"><label for="name">Your name</label>
          <input id="name" autocomplete="name" maxlength="${MAX_NAME}" value="${words.name}" placeholder="So they know it’s from you"></div>
        <fieldset><legend>${emblemHeading}</legend><div class="emblems">
          ${Object.entries(emblems).map(([key, { label, src }]) => html`<label><input class="hidden" type="radio" name="emblem" value="${key}" ${emblemOf(words.emblem) === emblems[key] && raw("checked")}><img src="${src}" alt="${label}"></label>`)}</div></fieldset>
        <p class="error" role="alert">${problem}</p>
        <button class="button" type="submit"></button>
      </form>`,
  );
  const message = $("#message");
  const name = $("#name");
  const update = () => {
    const hasText = Boolean(message.value.trim());
    const hasName = Boolean(name.value.trim());
    const submit = $("[type=submit]");
    submit.disabled = !(hasText && hasName);
    submit.textContent = !hasText ? "Write a few words to send" : !hasName ? "Add your name to send" : "Send wish";
    $(".count").textContent = `${message.value.length} of ${MAX_LETTERS} letters`;
    $(".letter img").src = emblemOf(draft.words.emblem).src;
  };
  $("form").addEventListener("input", () => {
    saveWords({ message: message.value, name: name.value, emblem: $("[name=emblem]:checked").value });
    update();
  });
  $(".lines").addEventListener("click", ({ target }) => {
    const line = firstLines[target.dataset.line]?.[1];
    if (!line) return;
    // Never throw away what the guest has already written.
    const written = message.value.trim();
    const isUntouched = !written || firstLines.some(([, start]) => start.trim() === written);
    message.value = (isUntouched ? line : `${message.value.trimEnd()} ${line}`).slice(0, MAX_LETTERS);
    saveWords({ message: message.value });
    update();
    message.focus();
    message.setSelectionRange(message.value.length, message.value.length);
  });
  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = $("[type=submit]");
    if (submit.disabled) return;
    for (const control of $("form").elements) control.disabled = true;
    submit.textContent = "Sending…";
    await setQueued(true);
    send((part) => submit.isConnected && (submit.textContent = `Sending ${Math.floor(part * 100)}%`));
  });
  update();
}

let sending = false;
let sentWish = null;
let lastProblem = ""; // Shown small on the saved screen, so a photo of it is enough to find the cause.

/** Sends the queued wish, then moves the guest to the screen that fits the result. */
async function send(onProgress) {
  if (sending || !draft.queued || !draft.media) return;
  sending = true;
  const { media } = draft;
  const words = { ...draft.words };
  const onSendScreen = () => ["#/write", "#/saved"].includes(location.hash);
  try {
    await sendWish(draft, onProgress);
    sentWish = { ...words, id: media.id };
    // The guest may have started another wish while this one was going.
    if (draft.media?.id === media.id) await clearDraft();
    if (onSendScreen()) replace("/thanks");
  } catch (error) {
    const problem = error instanceof ApiError && sendProblems[error.code];
    lastProblem = error.code === "network" ? "" : `Error: ${error.code ?? "unknown"} ${error.detail ?? ""}`.trim();
    if (problem) {
      await setQueued(false);
      if (onSendScreen()) {
        history.replaceState(null, "", "#/write");
        showWrite(problem);
      }
    } else if (location.hash === "#/write") {
      replace("/saved");
    }
  } finally {
    sending = false;
  }
}

function showSaved() {
  const offline = !navigator.onLine;
  show(
    "saved",
    html`${raw(art.offline())}<section class="foot"><h1>Your wish is saved on this phone</h1>
      <p>${offline ? "There’s no signal right now. Keep this page open and it will send when you’re back online." : "It hasn’t been sent yet. Keep this page open and it will keep trying."}</p>
      <button class="button" type="button">Send now</button>
      <a class="button light" href="#/write">Edit my wish</a>
      <p class="fine">${lastProblem}</p></section>`,
  );
  const button = $("button");
  const attempt = async () => {
    if (sending) return;
    button.textContent = "Sending…";
    await send((part) => (button.textContent = `Sending ${Math.floor(part * 100)}%`));
    if (!button.isConnected) return;
    button.textContent = "Send now";
    $(".fine").textContent = lastProblem;
  };
  button.addEventListener("click", attempt);
  $("a").addEventListener("click", () => setQueued(false));
  const retry = setInterval(attempt, 20_000);
  window.addEventListener("online", attempt);
  leave = () => {
    clearInterval(retry);
    window.removeEventListener("online", attempt);
  };
}

function showThanks() {
  show(
    "thanks",
    html`${raw(art.thanks(sentWish.emblem))}<section class="foot"><h1>Thank you, ${sentWish.name}</h1>
      <p>Your ${emblemOf(sentWish.emblem).label.toLowerCase()} is in ${coupleNames}’s bouquet, and every guest can see your wish.</p>
      <a class="button" href="#/">See all wishes</a>${brand}</section>`,
  );
}

// ---------- Start ----------

await loadDraft();
window.addEventListener("hashchange", route);
if (draft.queued) replace("/saved");
else route();
send();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
