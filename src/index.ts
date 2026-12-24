import { B2Error, type B2Env, download, upload } from "./b2";

/** The database comes from wrangler.jsonc. The B2 details are secrets, set in Cloudflare. */
type Env = Cloudflare.Env & B2Env;

const MAX_MESSAGE = 500;
const MAX_NAME = 60;
const MAX_SECONDS = 60;
const MAX_POSTER_BYTES = 300_000;
const MAX_PHOTO_BYTES = 5_000_000; // Phones shrink photos before sending, so this is generous.
const MAX_VIDEO_BYTES = 95_000_000; // Cloudflare's free plan refuses uploads over 100 MB.
const MAX_TOTAL_BYTES = 9_500_000_000; // B2 is free up to 10 GB.
const PAGE_SIZE = 24;

const MEDIA_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

const CACHED = "public, max-age=3600";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface WishRow {
  id: string;
  name: string;
  message: string;
  emblem: string;
  duration: number;
  video_type: string;
  posted_at: number;
}

const LISTED = "posted_at IS NOT NULL AND hidden = 0";
const COLUMNS = "id, name, message, emblem, duration, video_type, posted_at";

/** `code` is what the page uses to pick the wording that a guest sees. */
function fail(status: number, code: string, detail?: string): Response {
  return Response.json({ error: code, detail }, { status, headers: { "Cache-Control": "no-store" } });
}

function ok(body: unknown): Response {
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

// A wish has one video or one photo. The video_ columns hold whichever it is, and a photo has no duration.
const isPhoto = (type: string) => type.startsWith("image/");

function toWish(row: WishRow) {
  return {
    id: row.id,
    name: row.name,
    message: row.message,
    emblem: row.emblem,
    isPhoto: isPhoto(row.video_type),
    duration: row.duration,
    postedAt: row.posted_at,
  };
}

async function listWishes(env: Env, url: URL): Promise<Response> {
  const [at, id] = (url.searchParams.get("before") ?? "").split("_");
  const before = Number(at);
  const query =
    before && id
      ? env.DB.prepare(
          `SELECT ${COLUMNS} FROM wishes WHERE ${LISTED} AND (posted_at, id) < (?, ?) ORDER BY posted_at DESC, id DESC LIMIT ?`,
        ).bind(before, id, PAGE_SIZE + 1)
      : env.DB.prepare(`SELECT ${COLUMNS} FROM wishes WHERE ${LISTED} ORDER BY posted_at DESC, id DESC LIMIT ?`).bind(
          PAGE_SIZE + 1,
        );
  const { results } = await query.all<WishRow>();
  const page = results.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return ok({
    wishes: page.map(toWish),
    next: results.length > PAGE_SIZE && last ? `${last.posted_at}_${last.id}` : null,
  });
}

async function getWish(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM wishes WHERE id = ? AND ${LISTED}`).bind(id).first<WishRow>();
  return row ? ok(toWish(row)) : fail(404, "not_found");
}

function decodePoster(value: unknown): Uint8Array | null {
  const prefix = "data:image/jpeg;base64,";
  if (typeof value !== "string" || !value.startsWith(prefix) || value.length > MAX_POSTER_BYTES * 1.4) return null;
  try {
    const bytes = Uint8Array.from(atob(value.slice(prefix.length)), (c) => c.charCodeAt(0));
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    return isJpeg && bytes.length <= MAX_POSTER_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/** Step 1 of sending: the words. The guest's phone picks the id, so a retry never makes a second wish. */
async function saveWords(env: Env, id: string, request: Request): Promise<Response> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_POSTER_BYTES * 2) return fail(413, "invalid");
  const body = await request.json<Record<string, unknown>>().catch(() => null);
  if (!body) return fail(400, "invalid");

  const message = typeof body.message === "string" ? body.message.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const { emblem, duration } = body;
  const poster = decodePoster(body.poster);
  if (!message) return fail(400, "message_required");
  if (!name) return fail(400, "name_required");
  if (
    message.length > MAX_MESSAGE ||
    name.length > MAX_NAME ||
    typeof emblem !== "string" ||
    !/^[a-z-]{1,24}$/.test(emblem) ||
    typeof duration !== "number" ||
    !(duration >= 0 && duration <= MAX_SECONDS + 1) ||
    !poster
  ) {
    return fail(400, "invalid");
  }

  await env.DB.prepare(
    `INSERT INTO wishes (id, name, message, emblem, duration, poster) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (id) DO UPDATE SET name = ?2, message = ?3, emblem = ?4, duration = ?5, poster = ?6
     WHERE posted_at IS NULL`,
  )
    .bind(id, name, message, emblem, Math.min(MAX_SECONDS, Math.round(duration)), poster)
    .run();
  return ok({ id });
}

/** Step 2 of sending: the video or photo. The wish joins the wall only when this succeeds. */
async function saveMedia(env: Env, id: string, request: Request): Promise<Response> {
  const wish = await env.DB.prepare("SELECT posted_at FROM wishes WHERE id = ?")
    .bind(id)
    .first<{ posted_at: number | null }>();
  if (!wish) return fail(404, "not_found");
  if (wish.posted_at) return ok({ id });

  const type = (request.headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
  const extension = MEDIA_TYPES[type];
  if (!extension) return fail(415, "media_type");
  const size = Number(request.headers.get("Content-Length") ?? 0);
  if (!request.body || !(size > 0)) return fail(411, "invalid");
  const sha1 = request.headers.get("X-Media-Sha1") ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha1)) return fail(400, "invalid");
  if (size > (isPhoto(type) ? MAX_PHOTO_BYTES : MAX_VIDEO_BYTES)) return fail(413, "too_big");

  const used = await env.DB.prepare("SELECT COALESCE(SUM(video_bytes), 0) AS bytes FROM wishes").first<{ bytes: number }>();
  if ((used?.bytes ?? 0) + size > MAX_TOTAL_BYTES) return fail(507, "storage_full");

  const file = `wishes/${id}.${extension}`;
  await upload(env, { file, type, size, sha1, body: request.body });
  await env.DB.prepare(
    "UPDATE wishes SET video_file = ?, video_type = ?, video_bytes = ?, posted_at = ? WHERE id = ? AND posted_at IS NULL",
  )
    .bind(file, type, size, Date.now(), id)
    .run();
  return ok({ id });
}

async function getPoster(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare(`SELECT poster FROM wishes WHERE id = ? AND ${LISTED}`)
    .bind(id)
    .first<{ poster: number[] }>();
  if (!row) return fail(404, "not_found");
  return new Response(new Uint8Array(row.poster), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": CACHED, "X-Content-Type-Options": "nosniff" },
  });
}

async function getMedia(env: Env, id: string, request: Request): Promise<Response> {
  const row = await env.DB.prepare(`SELECT video_file, video_type FROM wishes WHERE id = ? AND ${LISTED}`)
    .bind(id)
    .first<{ video_file: string; video_type: string }>();
  if (!row) return fail(404, "not_found");

  // With Workers Caching on, Cloudflare removes Range and cuts the ranges itself. This covers it being off.
  const res = await download(env, row.video_file, request.headers.get("Range"));
  if (res.status === 416) return new Response(null, { status: 416 });
  if (!res.ok) throw new B2Error("download", res.status);

  const headers = new Headers({
    "Content-Type": row.video_type,
    "Cache-Control": CACHED,
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  });
  for (const name of ["Content-Length", "Content-Range"]) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { status: res.status, headers });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const [, , collection, id, part, ...rest] = url.pathname.split("/");
  const { method } = request;
  if (collection !== "wishes" || rest.length) return fail(404, "not_found");
  if (id === undefined) return method === "GET" ? listWishes(env, url) : fail(405, "method");
  if (!UUID.test(id)) return fail(404, "not_found");

  switch (`${method} ${part ?? ""}`) {
    case "GET ":
      return getWish(env, id);
    case "PUT ":
      return saveWords(env, id, request);
    case "PUT media":
      return saveMedia(env, id, request);
    case "GET media":
      return getMedia(env, id, request);
    case "GET poster":
      return getPoster(env, id);
    default:
      return fail(405, "method");
  }
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Unknown error");
      return error instanceof B2Error
        ? fail(502, "storage", `${error.step} ${error.status}`)
        : fail(500, "server");
    }
  },
} satisfies ExportedHandler<Env>;
