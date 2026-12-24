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
  constructor(step: string, readonly status: number) {
    super(`B2 ${step} failed with ${status}`);
  }
}

// B2 sessions last 24 hours, so each Worker instance reuses its own.
const SESSION_MS = 12 * 60 * 60 * 1000;
let cached: Session | undefined;

async function getSession(env: B2Env): Promise<Session> {
  if (cached && cached.expires > Date.now()) return cached;

  const res = await fetch(`${env.B2_API_URL ?? "https://api.backblazeb2.com"}/b2api/v4/b2_authorize_account`, {
    headers: { Authorization: `Basic ${btoa(`${env.B2_KEY_ID}:${env.B2_APPLICATION_KEY}`)}` },
  });
  if (!res.ok) throw new B2Error("sign-in", res.status);
  const auth = await res.json<AuthorizeResponse>();
  const { apiUrl, downloadUrl, allowed } = auth.apiInfo.storageApi;

  let bucketId = allowed.buckets?.find((b) => b.name === env.B2_BUCKET)?.id;
  if (!bucketId) {
    const list = await fetch(`${apiUrl}/b2api/v4/b2_list_buckets`, {
      method: "POST",
      headers: { Authorization: auth.authorizationToken },
      body: JSON.stringify({ accountId: auth.accountId, bucketName: env.B2_BUCKET }),
    });
    if (!list.ok) throw new B2Error("bucket lookup", list.status);
    bucketId = (await list.json<{ buckets: { bucketId: string }[] }>()).buckets[0]?.bucketId;
    if (!bucketId) throw new B2Error("bucket lookup", 404);
  }

  cached = { token: auth.authorizationToken, apiUrl, downloadUrl, bucketId, expires: Date.now() + SESSION_MS };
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

export async function upload(env: B2Env, file: string, type: string, size: number, body: ReadableStream): Promise<void> {
  const target = await withSession(env, (s) =>
    fetch(`${s.apiUrl}/b2api/v4/b2_get_upload_url`, {
      method: "POST",
      headers: { Authorization: s.token },
      body: JSON.stringify({ bucketId: s.bucketId }),
    }),
  );
  if (!target.ok) throw new B2Error("upload address", target.status);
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
      "X-Bz-Content-Sha1": "do_not_verify",
    },
    body: readable,
  });
  if (!res.ok) throw new B2Error("upload", res.status);
  await res.body?.cancel();
}

export function download(env: B2Env, file: string, range: string | null): Promise<Response> {
  return withSession(env, (s) => {
    const headers: Record<string, string> = { Authorization: s.token };
    if (range) headers.Range = range;
    return fetch(`${s.downloadUrl}/file/${env.B2_BUCKET}/${file}`, { headers });
  });
}
