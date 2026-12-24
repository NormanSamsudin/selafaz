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

async function recordVideo(page) {
  await page.getByRole("link", { name: "Add your wish" }).click();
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
  await other.waitForFunction(() => document.querySelector("video").currentTime > 0.3);
  assert.deepEqual([...page.problems, ...other.problems], []);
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
  await page.getByText("Error: video_storage upload 503").waitFor();
  site.b2.uploadsFail = false;
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByRole("heading", { name: "Thank you, Siti" }).waitFor();
});

test("a guest with the camera off can choose a video", async () => {
  const page = await openPhone({ camera: false });
  await page.getByRole("link", { name: "Add your wish" }).click();
  await page.getByRole("heading", { name: "Your camera is turned off" }).waitFor();
  await shot(page, "8-blocked");
  await page.locator("input[type=file]").setInputFiles({ name: "a.mp4", mimeType: "video/mp4", buffer: Buffer.from("no") });
  await page.getByText("That video can’t be opened here").waitFor();
  const [[name, { body, type }]] = site.b2.files;
  await page.locator("input[type=file]").setInputFiles({ name, mimeType: type, buffer: body });
  await page.getByRole("heading", { name: "Check your video" }).waitFor();
  assert.deepEqual(page.problems, []);
});

test("screens fit small phones", async () => {
  const { wishes } = await (await fetch(`${site.url}/api/wishes`)).json();
  const poster = Buffer.from(await (await fetch(`${site.url}/api/wishes/${wishes[0].id}/poster`)).arrayBuffer());
  for (const name of ["Nadia", "Uncle Raj bin Someone With A Rather Long Name Indeed"]) {
    const id = randomUUID();
    const body = { name, message: "Listen first, laugh often, and never go to bed hungry. ".repeat(6), emblem: "peony", duration: 51 };
    await fetch(`${site.url}/api/wishes/${id}`, {
      method: "PUT",
      body: JSON.stringify({ ...body, poster: `data:image/jpeg;base64,${poster.toString("base64")}` }),
    });
    await fetch(`${site.url}/api/wishes/${id}/video`, { method: "PUT", body: "x", headers: { "Content-Type": "video/mp4", "X-Video-Sha1": createHash("sha1").update("x").digest("hex") } });
  }
  for (const [width, height] of [[390, 844], [320, 568]]) {
    const page = await openPhone({ width, height });
    await page.locator(".card").first().waitFor();
    await shot(page, `9-wall-${width}`);
    await page.locator(".card").first().click();
    await page.locator(".pill").waitFor();
    await shot(page, `9-wish-${width}`);
    await page.getByRole("link", { name: "Next wish" }).click();
    await page.getByRole("heading", { name: "Nadia" }).waitFor();
    if (width === 320) {
      await recordVideo(page);
      await shot(page, "9-review-320");
      await page.getByRole("link", { name: "Use this video" }).click();
      await shot(page, "9-write-320");
    }
    assert.deepEqual(page.problems, []);
  }
});
