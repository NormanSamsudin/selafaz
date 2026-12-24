import { ApiError, getWish, listWishes, posterUrl, sendWish, videoUrl } from "./api.js";
import { canRecord, closeCamera, openCamera, readVideoFile, record } from "./camera.js";
import { coupleNames, firstLines, ideas, MAX_LETTERS, MAX_NAME, MAX_SECONDS } from "./config.js";
import { clearDraft, draft, loadDraft, saveVideo, saveWords, setQueued } from "./draft.js";
import { html, icons, raw } from "./html.js";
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
  const hasVideo = Boolean(draft.video);
  switch (screen) {
    case "wish":
      return showWish(id);
    case "record":
      return showRecord();
    case "review":
      return hasVideo ? showReview() : replace("/record");
    case "write":
      return hasVideo ? showWrite() : replace("/record");
    case "saved":
      return hasVideo && draft.queued ? showSaved() : replace("/");
    case "thanks":
      return sentWish ? showThanks() : replace("/");
    default:
      return showWall();
  }
}

// ---------- Shared pieces ----------

const names = html`<span class="names">${coupleNames}</span>`;
const brand = html`<p class="brand"><img src="${logo}" alt="">Selafaz</p>`;
const addButton = html`<a class="button" href="#/record">${icons.camera}Add your wish</a>`;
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

// Wishes loaded so far, newest first. `next` is where the following page starts, or null at the end.
const wall = { wishes: [], next: null, loaded: false };

const merge = (first, second) => {
  const seen = new Set(first.map((wish) => wish.id));
  return [...first, ...second.filter((wish) => !seen.has(wish.id))];
};

async function refreshWall() {
  const page = await listWishes();
  const ids = new Set(page.wishes.map((wish) => wish.id));
  if (page.next && wall.wishes.some((wish) => ids.has(wish.id))) {
    // Keep the older pages that this guest has already scrolled to, and where they had got to.
    const oldest = page.wishes.at(-1).postedAt;
    wall.wishes = merge(page.wishes, wall.wishes.filter((wish) => wish.postedAt <= oldest));
  } else {
    Object.assign(wall, page);
  }
  wall.loaded = true;
}

const card = (wish) => html`
  <li><a class="card" href="#/wish/${wish.id}">
    <span class="thumb"><img src="${posterUrl(wish.id)}" alt="" loading="lazy">
      <span class="length">${icons.play}<span class="hidden">Video, </span>${clock(wish.duration)}</span></span>
    <span class="words"><span class="excerpt">${wish.message}</span>
      <span class="from"><img src="${emblemOf(wish.emblem).src}" alt=""><span>${wish.name}</span></span></span>
  </a></li>`;

async function showWall() {
  const draw = () => {
    if (!wall.wishes.length) {
      show(
        "empty",
        html`${raw(art.empty())}
          <section class="foot"><h1>Be the first to wish ${names}</h1>
            <p>Record a short video, then write a few words to go with it. Your wish will show here for every guest.</p>
            ${addButton}${brand}</section>`,
      );
      return;
    }
    show(
      "wall",
      html`${raw(art.wall())}<h1>Wishes for ${names}</h1>
        <ul class="cards">${wall.wishes.map(card)}</ul><div class="more"></div>
        <div class="dock">${addButton}</div>`,
    );
    const more = $(".more");
    let loading = false;
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || !wall.next || loading) return;
      loading = true;
      try {
        const page = await listWishes(wall.next);
        const known = wall.wishes.length;
        wall.wishes = merge(wall.wishes, page.wishes);
        wall.next = page.next;
        $(".cards")?.insertAdjacentHTML("beforeend", html`${wall.wishes.slice(known).map(card)}`);
        // Observing again asks at once whether there is still room to fill.
        observer.unobserve(more);
        observer.observe(more);
      } catch {
        // The next scroll tries again.
      }
      loading = false;
    }, { rootMargin: "600px" });
    observer.observe(more);
    leave = () => observer.disconnect();
  };

  if (wall.loaded) draw();
  else show("loading", html`<p role="status">Opening the wishes…</p>`);

  const here = location.hash;
  const before = wall.wishes.map((wish) => wish.id).join();
  try {
    const first = !wall.loaded;
    await refreshWall();
    if (location.hash === here && (first || before !== wall.wishes.map((wish) => wish.id).join())) {
      const scroll = window.scrollY;
      draw();
      window.scrollTo(0, scroll);
    }
  } catch {
    if (location.hash !== here || wall.loaded) return;
    show(
      "loading",
      html`<h1>The wishes didn’t load</h1><p>Check your signal, then try again.</p>
        <button class="button" type="button">Try again</button>`,
    );
    $("button").addEventListener("click", route);
  }
}

// ---------- One wish ----------

async function showWish(id) {
  let wish = wall.wishes.find((w) => w.id === id);
  if (!wish) {
    show("loading", html`<p role="status">Opening the wish…</p>`);
    const here = location.hash;
    // The arrows need the other wishes, so load the wall too.
    const [found] = await Promise.allSettled([getWish(id), wall.loaded ? null : refreshWall()]);
    if (location.hash !== here) return;
    if (found.status === "rejected") {
      const gone = found.reason.code === "not_found";
      show(
        "loading",
        html`<h1>${gone ? "This wish isn’t here" : "The wish didn’t load"}</h1>
          <p>${gone ? "It may have been taken down." : "Check your signal, then try again."}</p>
          <a class="button" href="#/">See all wishes</a>`,
      );
      return;
    }
    wish = found.value;
  }

  const count = wall.wishes.length;
  const index = wall.wishes.findIndex((w) => w.id === id);
  const beside = (step) => wall.wishes[(index + step + count) % count]?.id;
  const arrow = (step, label, icon) =>
    index >= 0 && count > 1
      ? html`<a class="round soft" href="#/wish/${beside(step)}" aria-label="${label}">${icon}</a>`
      : html`<span></span>`;

  show(
    "wish",
    html`<div class="player">
        <video src="${videoUrl(id)}" poster="${posterUrl(id)}" preload="none" playsinline aria-label="Video from ${wish.name}"></video>
        <a class="round" href="#/" aria-label="Back to all wishes">${icons.back}</a>
        <button class="pill" type="button" aria-label="Play the video from ${wish.name}, ${clock(wish.duration)}">${icons.play}Play ${clock(wish.duration)}</button>
        <img class="emblem" src="${emblemOf(wish.emblem).src}" alt=""></div>
      <section class="message"><h1>${wish.name}</h1><p>${wish.message}</p><p class="error" role="alert"></p></section>
      <nav class="dock">${arrow(-1, "Previous wish", icons.back)}<a class="button" href="#/record">Add your wish</a>${arrow(1, "Next wish", icons.next)}</nav>`,
  );
  const video = $("video");
  wirePlayer(video, $(".pill"));
  video.addEventListener("error", () => {
    $(".error").textContent = "This video can’t play right now. Check your signal and open the wish again.";
  });
  leave = () => {
    video.removeAttribute("src");
    video.load();
  };
}

// ---------- Recording ----------

let facing = "user";

async function showRecord() {
  if (!canRecord()) return showBlocked();
  show(
    "record",
    html`<div class="stage"><video autoplay muted playsinline aria-label="Your camera"></video>${raw(art.camera())}
        <a class="round" href="#/" aria-label="Back">${icons.back}</a>
        <p class="timer" role="timer" hidden><span></span><time></time></p></div>
      <section class="panel"><div class="talk"><h1>Record your wish</h1>
          <p>You have up to 1 minute. Every guest will be able to watch it, and you’ll write a few words next.</p></div>
        <div class="controls"><span></span>
          <button class="shutter" type="button" aria-label="Start recording" disabled><span></span></button>
          <button class="round light flip" type="button" aria-label="Switch camera">${icons.flip}</button></div></section>`,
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
      stream = await openCamera(facing);
    } catch {
      if (!left) showBlocked();
      return;
    }
    if (left) return closeCamera(stream);
    preview.srcObject = stream;
    preview.classList.toggle("mirror", facing === "user");
    shutter.disabled = flip.disabled = false;
  }

  flip.addEventListener("click", () => {
    facing = facing === "user" ? "environment" : "user";
    start();
  });

  shutter.addEventListener("click", async () => {
    if (recording) return recording.stop();
    let idea = 0;
    const timer = $(".timer");
    const tick = (seconds) => ($("time").textContent = `${clock(seconds)} of ${clock(MAX_SECONDS)}`);
    try {
      recording = record(stream, preview, tick);
    } catch {
      return showBlocked();
    }
    tick(0);
    timer.hidden = false;
    app.classList.add("live");
    shutter.setAttribute("aria-label", "Stop recording");
    $(".stage .round").hidden = flip.hidden = true;
    $(".talk").innerHTML = html`<p class="idea" aria-live="polite">${ideas[idea]}</p><button class="link" type="button">Show another idea</button>`;
    $(".link").addEventListener("click", () => {
      idea = (idea + 1) % ideas.length;
      $(".idea").textContent = ideas[idea];
    });
    try {
      const video = await recording.done;
      if (left) return;
      keepVideo(video);
    } catch {
      if (!left) showBlocked("The recording didn’t work. Try again, or use a video you’ve already taken.");
    }
  });

  start();
}

function keepVideo(video) {
  // A new video is a new wish, so it gets its own id.
  saveVideo({ id: crypto.randomUUID(), ...video, duration: Math.round(video.duration) });
  setQueued(false);
  go("/review");
}

const fileProblems = {
  too_long: "That video is longer than 1 minute. Choose a shorter one.",
  too_big: "That video is too big to send. Choose a shorter one.",
  unreadable: "That video can’t be opened here. Try a different one.",
};

function showBlocked(problem = "") {
  show(
    "blocked",
    html`<a class="round plain" href="#/" aria-label="Back">${icons.back}</a>${raw(art.blocked())}
      <section class="foot">
        ${
          problem
            ? html`<h1>Let’s try that again</h1><p>${problem}</p>`
            : html`<h1>Your camera is turned off</h1>
              <p>To record, open this site’s settings in your browser, allow the camera and microphone, then try again.</p>
              <p>You can also use a video you’ve already taken.</p>`
        }
        <p class="error" role="alert"></p>
        <button class="button retry" type="button">Try the camera again</button>
        <label class="button outline"><input class="hidden" type="file" accept="video/*"><span>Choose a video</span></label></section>`,
  );
  $(".retry").addEventListener("click", showRecord);
  $("input").addEventListener("change", async ({ target }) => {
    const [file] = target.files;
    if (!file) return;
    const label = $("label span");
    label.textContent = "Opening your video…";
    $(".error").textContent = "";
    try {
      keepVideo(await readVideoFile(file));
    } catch (error) {
      if (!label.isConnected) return;
      label.textContent = "Choose a video";
      target.value = "";
      $(".error").textContent = fileProblems[error.message] ?? fileProblems.unreadable;
    }
  });
}

// ---------- Checking the video ----------

function showReview() {
  const { blob, duration, poster } = draft.video;
  const source = URL.createObjectURL(blob);
  show(
    "review",
    html`${header("Check your video", "/")}
      <div class="player"><video src="${source}" poster="${poster}" playsinline aria-label="Your video"></video>
        <button class="pill" type="button" aria-label="Play your video">${icons.play}Play${duration ? ` ${clock(duration)}` : ""}</button></div>
      <div class="pair"><a class="button outline" href="#/record">Record again</a><a class="button" href="#/write">Use this video</a></div>`,
  );
  wirePlayer($("video"), $(".pill"));
  leave = () => URL.revokeObjectURL(source);
}

// ---------- Writing and sending ----------

const sendProblems = {
  storage_full: "There’s no room left for more videos. Please tell the couple.",
  video_too_big: "This video is too big to send. Record a shorter one.",
  video_type: "This kind of video can’t be sent. Record a new one.",
};

function showWrite(problem = "") {
  const { duration, poster } = draft.video;
  const { words } = draft;
  show(
    "write",
    html`${header("Now add your words", "/review")}
      <div class="ready"><img src="${poster}" alt=""><p><b>Your video is ready</b>${duration ? html`<br>${duration} ${duration === 1 ? "second" : "seconds"}` : ""}</p><a href="#/review">Change</a></div>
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
  if (sending || !draft.queued || !draft.video) return;
  sending = true;
  const { video } = draft;
  const words = { ...draft.words };
  const onSendScreen = () => ["#/write", "#/saved"].includes(location.hash);
  try {
    await sendWish(draft, onProgress);
    sentWish = { ...words, id: video.id };
    // The guest may have started another wish while this one was going.
    if (draft.video?.id === video.id) await clearDraft();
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
