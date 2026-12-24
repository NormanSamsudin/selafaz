// Backblaze B2 native API: https://www.backblaze.com/apidocs

export interface B2Env {
  B2_KEY_ID: string;
  B2_APPLICATION_KEY: string;
  B2_BUCKET: string;
  /** Only set by the tests, which run against a stand-in for B2. */
  B2_API_URL?: string;
}

interface Session {
  token: string;
  apiUrl: string;
  downloadUrl: string;
  bucketId: string;
  bucketName: string;
  expires: number;
}

interface AuthorizeResponse {
  accountId: string;
  authorizationToken: string;
  apiInfo: {
    storageApi: {
      apiUrl: string;
      downloadUrl: string;
      allowed: { buckets: { id: string; name: string | null }[] | null };
    };
  };
}

export class B2Error extends Error {
  constructor(readonly step: string, readonly status: number, reason = "") {
    super(`B2 ${step} failed with ${status}${reason && ` (${reason})`}`);
  }
}

/** Reads B2's own error code, such as "bad_auth_token", for the logs. */
async function failure(step: string, res: Response): Promise<B2Error> {
  const { code } = await res.json<{ code?: string }>().catch(() => ({ code: undefined }));
  return new B2Error(step, res.status, code);
}

const JSON_TYPE = { "Content-Type": "application/json" };

// B2 sessions last 24 hours, so each Worker instance reuses its own.
const SESSION_MS = 12 * 60 * 60 * 1000;
let cached: Session | undefined;

async function getSession(env: B2Env): Promise<Session> {
  if (cached && cached.expires > Date.now()) return cached;

  // Values pasted into the dashboard often bring a space or a line break with them.
  const secrets = ["B2_KEY_ID", "B2_APPLICATION_KEY", "B2_BUCKET"] as const;
  const missing = secrets.filter((secret) => !env[secret]?.trim());
  if (missing.length) throw new B2Error(`setup, missing ${missing.join(" and ")}`, 0);
  const [keyId, key, name] = secrets.map((secret) => env[secret].trim()) as [string, string, string];

  const res = await fetch(`${env.B2_API_URL ?? "https://api.backblazeb2.com"}/b2api/v4/b2_authorize_account`, {
    headers: { Authorization: `Basic ${btoa(`${keyId}:${key}`)}` },
  });
  if (!res.ok) throw await failure("sign-in", res);
  const auth = await res.json<AuthorizeResponse>();
  const { apiUrl, downloadUrl, allowed } = auth.apiInfo.storageApi;

  // A key made for one bucket says which one. Any other key needs the name looked up.
  const only = allowed.buckets?.length === 1 ? allowed.buckets[0] : allowed.buckets?.find((b) => b.name === name);
  let bucketId = only?.id;
  if (!bucketId) {
    const list = await fetch(`${apiUrl}/b2api/v4/b2_list_buckets`, {
      method: "POST",
      headers: { Authorization: auth.authorizationToken, ...JSON_TYPE },
      body: JSON.stringify({ accountId: auth.accountId, bucketName: name }),
    });
    if (!list.ok) throw await failure("bucket lookup", list);
    bucketId = (await list.json<{ buckets: { bucketId: string }[] }>()).buckets[0]?.bucketId;
    if (!bucketId) throw new B2Error("bucket lookup", 404);
  }

  cached = {
    token: auth.authorizationToken,
    apiUrl,
    downloadUrl,
    bucketId,
    bucketName: only?.name ?? name,
    expires: Date.now() + SESSION_MS,
  };
  return cached;
}

/** Runs a call, signing in again once if B2 has dropped the session. */
async function withSession(env: B2Env, call: (s: Session) => Promise<Response>): Promise<Response> {
  const res = await call(await getSession(env));
  if (res.status !== 401) return res;
  await res.body?.cancel();
  cached = undefined;
  return call(await getSession(env));
}

export interface Video {
  file: string;
  type: string;
  size: number;
  /** Worked out on the guest's phone, so B2 can tell if the video was damaged on the way. */
  sha1: string;
  body: ReadableStream;
}

export async function upload(env: B2Env, { file, type, size, sha1, body }: Video): Promise<void> {
  const target = await withSession(env, (s) =>
    fetch(`${s.apiUrl}/b2api/v4/b2_get_upload_url`, {
      method: "POST",
      headers: { Authorization: s.token, ...JSON_TYPE },
      body: JSON.stringify({ bucketId: s.bucketId }),
    }),
  );
  if (!target.ok) throw await failure("upload address", target);
  const { uploadUrl, authorizationToken } = await target.json<{ uploadUrl: string; authorizationToken: string }>();

  // The video streams straight through, so it never has to fit in the Worker's memory.
  const { readable, writable } = new FixedLengthStream(size);
  const piped = body.pipeTo(writable);
  piped.catch(() => {}); // A broken pipe also fails the fetch below, which reports it.
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: authorizationToken,
      "X-Bz-File-Name": file,
      "Content-Type": type,
      "X-Bz-Content-Sha1": sha1,
    },
    body: readable,
  });
  if (!res.ok) throw await failure("upload", res);
  await res.body?.cancel();
}

export function download(env: B2Env, file: string, range: string | null): Promise<Response> {
  return withSession(env, (s) => {
    const headers: Record<string, string> = { Authorization: s.token };
    if (range) headers.Range = range;
    return fetch(`${s.downloadUrl}/file/${encodeURIComponent(s.bucketName)}/${file}`, { headers });
  });
}
