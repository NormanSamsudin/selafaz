// Goes through the site as a guest would, in Chrome with a pretend camera.
// Set CHROME to the browser's path if it isn't in the usual place, and SHOTS to a folder to keep screenshots.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startSite } from "./server.js";

let site;
let browser;
before(async () => {
  site = await startSite(8798);
  browser = await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
});
after(async () => {
  await browser?.close();
  site?.stop();
});

async function openPhone({ width = 390, height = 844, camera = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.problems = [];
  page.on("pageerror", (error) => page.problems.push(error.message));
  if (!camera) {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("No", "NotAllowedError"));
    });
  }
  await page.goto(site.url);
  return page;
}

async function shot(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${name} is ${wide}px wider than the screen`);
  if (process.env.SHOTS) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  }
}

async function choose(page, option) {
  await page.getByRole("link", { name: "Add your wish" }).click();
  await page.getByRole("link", { name: option }).click();
}

async function recordVideo(page) {
  await choose(page, "Record a video");
  await page.locator(".shutter:enabled").click();
  await page.getByText("0:02 of 1:00").waitFor();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await page.getByRole("heading", { name: "Check your video" }).waitFor();
}

test("a guest records, writes and sends, and everyone sees the wish", async () => {
  const page = await openPhone();
  await page.getByRole("heading", { name: "Be the first to wish" }).waitFor();
  await shot(page, "1-empty");

  await page.getByRole("link", { name: "Add your wish" }).click();
  await page.getByRole("heading", { name: "How do you want to send" }).waitFor();
  await shot(page, "2-choose");
  await page.getByRole("link", { name: "Record a video" }).click();
  await page.locator(".shutter:enabled").waitFor();
  await shot(page, "2-record");
  await page.locator(".shutter").click();
  await page.getByText("0:02 of 1:00").waitFor();
  await shot(page, "3-recording");
  await page.getByRole("button", { name: "Stop recording" }).click();
  await page.getByRole("heading", { name: "Check your video" }).waitFor();
  await shot(page, "4-review");
  await page.getByRole("button", { name: "Play your video" }).click();
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.3);

  await page.getByRole("link", { name: "Use this video" }).click();
  const submit = page.locator("[type=submit]");
  assert.equal(await submit.textContent(), "Write a few words to send");
  assert.ok(await submit.isDisabled());
  await page.getByRole("button", { name: "A wish", exact: true }).click();
  await page.getByLabel("Dear").pressSequentially("<b>joy</b> & laughter");
  assert.equal(await submit.textContent(), "Add your name to send");
  await page.getByLabel("Your name").fill("Aina");
  await page.locator(".emblems label", { has: page.getByAltText("Daisy") }).click();
  await shot(page, "5-write");
  await submit.click();
  await page.getByRole("heading", { name: "Thank you, Aina" }).waitFor();
  await page.waitForTimeout(1000);
  await shot(page, "6-thanks");
  await page.getByRole("link", { name: "See all wishes" }).click();
  await page.getByText("My wish for you both is <b>joy</b> & laughter").waitFor();

  const other = await openPhone();
  await other.locator(".card").click();
  await other.getByRole("heading", { name: "Aina" }).waitFor();
  await other.getByRole("button", { name: /Play the video from Aina/ }).click();
  await other.waitForFunction(() => document.querySelector(".sheet video").currentTime > 0.3);
  await other.goBack();
  await other.locator("dialog").waitFor({ state: "detached" });
  await other.goForward();
  await other.reload();
  await other.getByRole("heading", { name: "Aina" }).waitFor();
  await other.getByRole("button", { name: "Close" }).click();
  await other.locator("dialog").waitFor({ state: "detached" });
  assert.equal(await other.locator(".card").count(), 1);
  assert.deepEqual([...page.problems, ...other.problems], []);
});

test("a device that records poor MP4 uses WebM instead", async () => {
  const page = await openPhone();
  await page.addInitScript(() => {
    const Real = MediaRecorder;
    window.MediaRecorder = class extends Real {
      constructor(stream, options) {
        // Stands in for a broken encoder: next to no picture.
        super(stream, options?.mimeType?.startsWith("video/mp4") ? { ...options, videoBitsPerSecond: 1000 } : options);
        if (options?.mimeType?.startsWith("video/mp4")) {
          Object.defineProperty(this, "ondataavailable", { set: (f) => this.addEventListener("dataavailable", () => f({ data: new Blob(["x"]) })) });
        }
      }
    };
  });
  await page.reload();
  await recordVideo(page);
  const type = () => page.evaluate(async () => (await import("/js/draft.js")).draft.media.blob.type);
  assert.equal(await type(), "video/webm");
  await page.getByRole("link", { name: "Record again" }).click();
  await page.locator(".shutter:enabled").waitFor();
  assert.deepEqual(page.problems, []);

  const healthy = await openPhone();
  await recordVideo(healthy);
  assert.equal(await healthy.evaluate(async () => (await import("/js/draft.js")).draft.media.blob.type), "video/mp4");
});

test("a wish that won't open says why", async () => {
  const page = await openPhone();
  await recordVideo(page);
  await page.getByRole("link", { name: "Use this video" }).click();
  await page.getByLabel("Dear").fill("Hello");
  await page.getByLabel("Your name").fill("Mei");
  await page.locator("[type=submit]").click();
  await page.getByRole("heading", { name: "Thank you, Mei" }).waitFor();
  const { wishes } = await (await fetch(`${site.url}/api/wishes`)).json();
  const file = [...site.b2.files.keys()].find((name) => name.includes(wishes[0].id));
  const good = site.b2.files.get(file);

  const reasons = [
    [() => site.b2.files.set(file, { ...good, body: Buffer.alloc(5000, "x") }), "The file may be damaged", "e1-damaged"],
    [() => site.b2.files.delete(file), "Error: storage download 404", "e2-missing"],
  ];
  for (const [breakIt, text, name] of reasons) {
    breakIt();
    const other = await openPhone();
    await other.getByRole("link", { name: "Open the wish from Mei" }).click();
    await other.getByRole("button", { name: /Play the video from Mei/ }).click();
    await other.getByText(text).waitFor();
    await shot(other, name);
    assert.deepEqual(other.problems, []);
  }
  site.b2.files.set(file, good);
});

test("without a signal, the wish waits on the phone and then sends itself", async () => {
  const page = await openPhone();
  await recordVideo(page);
  await page.getByRole("link", { name: "Use this video" }).click();
  await page.getByLabel("Dear").fill("From table nine");
  await page.getByLabel("Your name").fill("Farid");
  await page.context().setOffline(true);
  await page.locator("[type=submit]").click();
  await page.getByRole("heading", { name: "Your wish is saved on this phone" }).waitFor();
  await shot(page, "7-saved");

  await page.reload();
  await page.getByRole("heading", { name: "Your wish is saved on this phone" }).waitFor();
  await page.context().setOffline(false);
  await page.getByRole("heading", { name: "Thank you, Farid" }).waitFor();
  assert.deepEqual(page.problems, []);
});

test("a storage problem is named on the screen, and the wish sends once it is fixed", async () => {
  const page = await openPhone();
  await recordVideo(page);
  await page.getByRole("link", { name: "Use this video" }).click();
  await page.getByLabel("Dear").fill("Try again");
  await page.getByLabel("Your name").fill("Siti");
  site.b2.uploadsFail = true;
  await page.locator("[type=submit]").click();
  await page.getByText("Error: storage upload 503").waitFor();
  site.b2.uploadsFail = false;
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByRole("heading", { name: "Thank you, Siti" }).waitFor();
});

test("a guest with the camera off can choose a video", async () => {
  const page = await openPhone({ camera: false });
  await choose(page, "Record a video");
  await page.getByRole("heading", { name: "Your camera is turned off" }).waitFor();
  await shot(page, "8-blocked");
  await page.locator("input[type=file]").setInputFiles({ name: "a.mp4", mimeType: "video/mp4", buffer: Buffer.from("no") });
  await page.getByText("That video can’t be opened here").waitFor();
  const [[name, { body, type }]] = site.b2.files;
  await page.locator("input[type=file]").setInputFiles({ name, mimeType: type, buffer: body });
  await page.getByRole("heading", { name: "Check your video" }).waitFor();
  assert.deepEqual(page.problems, []);
});

test("a guest takes a photo with the camera", async () => {
  const page = await openPhone();
  await choose(page, "Take a photo");
  await page.getByRole("heading", { name: "Take a photo" }).waitFor();
  await page.locator(".shutter:enabled").waitFor();
  await page.waitForFunction(() => document.querySelector("video").videoWidth > 0);
  const tracks = await page.evaluate(() => document.querySelector("video").srcObject.getTracks().map((track) => track.kind));
  assert.deepEqual(tracks, ["video"]);
  await shot(page, "c1-photo");
  const box = await page.locator(".stage video").boundingBox();
  await page.getByRole("button", { name: "Take the photo" }).click();
  await page.getByRole("heading", { name: "Check your photo" }).waitFor();
  const shape = await page.locator(".photo").evaluate((image) => image.decode().then(() => image.naturalWidth / image.naturalHeight));
  assert.ok(Math.abs(shape - box.width / box.height) < 0.01, "the photo should match what the preview showed");
  await shot(page, "c2-review");
  await page.getByRole("link", { name: "Take another" }).click();
  await page.getByRole("heading", { name: "Take a photo" }).waitFor();
  await page.locator(".shutter:enabled").waitFor();
  await page.waitForFunction(() => document.querySelector("video").videoWidth > 0);
  await page.getByRole("button", { name: "Take the photo" }).click();
  await page.getByRole("link", { name: "Use this photo" }).click();
  await page.getByLabel("Dear").fill("Smile!");
  await page.getByLabel("Your name").fill("Lina");
  await page.locator("[type=submit]").click();
  await page.getByRole("heading", { name: "Thank you, Lina" }).waitFor();
  assert.deepEqual(page.problems, []);
});

test("a guest sends a photo from their gallery", async () => {
  const page = await openPhone();
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 2000 });
    const context = canvas.getContext("2d");
    context.fillStyle = "teal";
    context.fillRect(0, 0, 3000, 2000);
    context.fillStyle = "gold";
    context.fillRect(1000, 500, 1000, 1000);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.getByRole("link", { name: "Add your wish" }).click();
  const input = page.getByLabel("Choose from your gallery");
  await input.setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("no") });
  await page.getByText("That photo can’t be opened here").waitFor();
  await shot(page, "p1-choose");
  await input.setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
  await page.getByRole("heading", { name: "Check your photo" }).waitFor();
  await shot(page, "p2-review");
  assert.equal(await page.getByRole("link", { name: "Choose again" }).getAttribute("href"), "#/add");
  await page.getByRole("link", { name: "Use this photo" }).click();
  await page.getByText("Your photo is ready").waitFor();
  await page.getByLabel("Dear").fill("A picture from table four");
  await page.getByLabel("Your name").fill("Hana");
  await page.locator("[type=submit]").click();
  await page.getByRole("heading", { name: "Thank you, Hana" }).waitFor();
  await page.getByRole("link", { name: "See all wishes" }).click();
  await page.waitForTimeout(1500);
  await shot(page, "p3-wall");
  await page.getByRole("link", { name: "Open the wish from Hana" }).click();
  await page.waitForFunction(() => document.querySelector(".sheet .photo")?.naturalWidth === 1600);
  await page.waitForTimeout(600);
  await shot(page, "p4-open");
  assert.equal(await page.locator(".sheet .pill").count(), 0);
  assert.deepEqual(page.problems, []);
});

test("the wall loads in groups, shuffles everyone, and fits small phones", async () => {
  const { wishes } = await (await fetch(`${site.url}/api/wishes`)).json();
  const poster = Buffer.from(await (await fetch(`${site.url}/api/wishes/${wishes[0].id}/poster`)).arrayBuffer());
  const emblems = ["peony", "marigold", "cosmos", "daisy", "hibiscus"];
  for (let i = 0; i < 60; i++) {
    const id = randomUUID();
    const body = {
      name: i === 58 ? "Uncle Raj bin Someone With A Rather Long Name Indeed" : `Guest ${i}`,
      message: "Listen first, laugh often, and never go to bed hungry. ".repeat(i % 2 ? 1 : 8),
      emblem: emblems[i % 5],
      duration: 51,
      poster: `data:image/jpeg;base64,${poster.toString("base64")}`,
    };
    await fetch(`${site.url}/api/wishes/${id}`, { method: "PUT", body: JSON.stringify(body) });
    const headers = { "Content-Type": "video/mp4", "X-Media-Sha1": createHash("sha1").update("x").digest("hex") };
    await fetch(`${site.url}/api/wishes/${id}/media`, { method: "PUT", body: "x", headers });
  }
  for (const [width, height] of [[390, 844], [320, 568]]) {
    const page = await openPhone({ width, height });
    await page.locator(".card").first().waitFor();
    if (width === 390) await shot(page, "9-dealing");
    await page.waitForTimeout(2000);
    await shot(page, `9-wall-${width}`);
    await page.getByRole("link", { name: "Open the wish from Uncle Raj" }).click();
    await page.waitForTimeout(150);
    if (width === 390) await shot(page, "9-opening");
    await page.waitForTimeout(600);
    await shot(page, `9-wish-${width}`);
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });

    const names = () => page.locator(".card .name").allTextContents();
    const before = await names();
    await page.getByRole("button", { name: "Shuffle the cards" }).click();
    await page.waitForFunction((first) => document.querySelector(".card .name").textContent !== first, before[0]);
    await page.waitForTimeout(1000);
    await shot(page, `9-shuffled-${width}`);
    const total = 60 + wishes.length;
    await page.waitForFunction((count) => {
      scrollTo(0, document.body.scrollHeight);
      return document.querySelectorAll(".card").length === count;
    }, total);
    const ids = await page.locator(".cards li").evaluateAll((cards) => cards.map((card) => card.dataset.id));
    assert.equal(new Set(ids).size, total);
    await shot(page, `9-end-${width}`);
    if (width === 320) {
      await page.getByRole("link", { name: "Add your wish" }).click();
      await shot(page, "9-choose-320");
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), "every option should fit");
      await page.getByRole("link", { name: "Take a photo" }).click();
      await page.locator(".shutter:enabled").waitFor();
      await shot(page, "9-photo-320");
      await page.goBack();
      await page.goBack();
      await recordVideo(page);
      await shot(page, "9-review-320");
      await page.getByRole("link", { name: "Use this video" }).click();
      await shot(page, "9-write-320");
    }
    assert.deepEqual(page.problems, []);
  }
});

test("guests who ask for less motion get none", async () => {
  const page = await openPhone();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await page.locator(".card").first().waitFor();
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  await page.locator(".card").first().click();
  await page.locator(".sheet").waitFor();
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  await page.getByRole("button", { name: "Close" }).click();
  await page.locator("dialog").waitFor({ state: "detached" });
});
