import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { startSite } from "./server.js";

let site;
before(async () => (site = await startSite()));
after(() => site?.stop());

const POSTER = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64")}`;
const words = { message: "Be happy", name: "Mei", emblem: "daisy", duration: 12, poster: POSTER };

const call = (path, init) => fetch(`${site.url}/api/wishes${path}`, init);
const putWords = (id, changes = {}) => call(`/${id}`, { method: "PUT", body: JSON.stringify({ ...words, ...changes }) });
const putVideo = (id, body = randomBytes(5000), type = "video/mp4") =>
  call(`/${id}/media`, { method: "PUT", body, headers: { "Content-Type": type, "X-Media-Sha1": createHash("sha1").update(body).digest("hex") } });
const wallIds = async () => (await (await call("")).json()).wishes.map((wish) => wish.id);

test("a wish shows on the wall only once its video is stored", async () => {
  const id = randomUUID();
  const video = randomBytes(300_000);
  assert.equal((await putWords(id)).status, 200);
  assert.ok(!(await wallIds()).includes(id));
  assert.equal((await call(`/${id}`)).status, 404);

  assert.equal((await putVideo(id, video)).status, 200);
  assert.equal((await wallIds())[0], id);
  const wish = await (await call(`/${id}`)).json();
  assert.equal(wish.message, "Be happy");
  assert.equal(wish.duration, 12);

  const full = await call(`/${id}/media`);
  assert.equal(full.headers.get("content-type"), "video/mp4");
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), video);
  const poster = await call(`/${id}/poster`);
  assert.equal(poster.headers.get("content-type"), "image/jpeg");
  assert.equal((await poster.arrayBuffer()).byteLength, 7);
});

test("part of a video can be asked for", async () => {
  const id = randomUUID();
  const video = randomBytes(5000);
  await putWords(id);
  await putVideo(id, video);
  const part = await call(`/${id}/media`, { headers: { Range: "bytes=100-199" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 100-199/5000");
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), video.subarray(100, 200));
});

test("a wish can have a photo instead of a video", async () => {
  const id = randomUUID();
  const photo = randomBytes(2000);
  await putWords(id, { duration: 0 });
  assert.equal((await putVideo(id, randomBytes(5_000_001), "image/jpeg")).status, 413);
  assert.equal((await putVideo(id, photo, "image/jpeg")).status, 200);
  assert.equal((await (await call(`/${id}`)).json()).isPhoto, true);
  const saved = await call(`/${id}/media`);
  assert.equal(saved.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()), photo);
});

test("both words and a video are required", async () => {
  const id = randomUUID();
  assert.equal((await putVideo(id)).status, 404);
  assert.deepEqual(await (await putWords(id, { message: "  " })).json(), { error: "message_required" });
  assert.deepEqual(await (await putWords(id, { name: "" })).json(), { error: "name_required" });
  assert.equal((await putWords(id, { message: "a".repeat(501) })).status, 400);
  assert.equal((await putWords(id, { duration: 90 })).status, 400);
  assert.equal((await putWords(id, { poster: "data:text/html;base64,AAAA" })).status, 400);
  await putWords(id);
  assert.equal((await putVideo(id, "<script>", "text/html")).status, 415);
  assert.ok(!(await wallIds()).includes(id));
});

test("sending again after a failure makes one wish, and a posted wish can't be changed", async () => {
  const id = randomUUID();
  await putWords(id);
  site.b2.uploadsFail = true;
  const failed = await putVideo(id);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "storage", detail: "upload 503" });
  site.b2.uploadsFail = false;
  assert.ok(!(await wallIds()).includes(id));

  await putWords(id, { message: "Second try" });
  assert.equal((await putVideo(id)).status, 200);
  await putWords(id, { message: "Changed by someone else" });
  assert.equal((await putVideo(id, randomBytes(10))).status, 200);
  assert.equal((await (await call(`/${id}`)).json()).message, "Second try");
  assert.equal(site.b2.files.get(`wishes/${id}.mp4`).body.length, 5000);
  assert.equal((await wallIds()).filter((other) => other === id).length, 1);
});

test("an expired B2 session is renewed", async () => {
  const id = randomUUID();
  await putWords(id);
  site.b2.token = "session-2";
  assert.equal((await putVideo(id)).status, 200);
});

test("the wall comes in pages without gaps or repeats", async () => {
  for (let i = 0; i < 26; i++) {
    const id = randomUUID();
    await putWords(id);
    await putVideo(id, randomBytes(10));
  }
  const first = await (await call("")).json();
  const second = await (await call(`?before=${first.next}`)).json();
  assert.equal(first.wishes.length, 24);
  assert.equal(second.next, null);
  const ids = [...first.wishes, ...second.wishes].map((wish) => wish.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 31);
});
