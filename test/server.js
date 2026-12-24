// Runs the real Worker locally, with a small stand-in for Backblaze B2 so that no keys are needed.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const KEY = `Basic ${btoa("test-id:test-key")}`;

export async function startB2() {
  const files = new Map();
  const state = { files, token: "session-1", uploadsFail: false };
  const server = http.createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const json = (status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    const { authorization } = req.headers;

    if (req.url === "/b2api/v4/b2_authorize_account") {
      if (authorization !== KEY) return json(401, { code: "bad_auth_token" });
      const allowed = { buckets: [{ id: "bucket-1", name: "wishes" }] };
      return json(200, {
        accountId: "account",
        authorizationToken: state.token,
        apiInfo: { storageApi: { apiUrl: base, downloadUrl: base, allowed } },
      });
    }
    if (req.url === "/upload") {
      if (state.uploadsFail) return json(503, {});
      if (authorization !== "upload-token") return json(401, {});
      const body = Buffer.concat(chunks);
      if (createHash("sha1").update(body).digest("hex") !== req.headers["x-bz-content-sha1"]) return json(400, {});
      if (Number(req.headers["content-length"]) !== body.length) return json(400, {});
      files.set(req.headers["x-bz-file-name"], { body, type: req.headers["content-type"] });
      return json(200, {});
    }
    if (chunks.length && req.headers["content-type"] !== "application/json") return json(400, { code: "bad_request" });
    if (authorization !== state.token) return json(401, { code: "expired_auth_token" });
    if (req.url === "/b2api/v4/b2_get_upload_url") {
      return json(200, { uploadUrl: `${base}/upload`, authorizationToken: "upload-token" });
    }
    const file = files.get(req.url.replace("/file/wishes/", ""));
    if (!file) return json(404, {});
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    if (!range) return res.writeHead(200, { "Content-Length": file.body.length }).end(file.body);
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : Infinity, file.body.length - 1);
    if (start > end) return res.writeHead(416).end();
    res
      .writeHead(206, { "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${file.body.length}` })
      .end(file.body.subarray(start, end + 1));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return Object.assign(state, { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() });
}

const run = (args) =>
  spawn(join(ROOT, "node_modules/.bin/wrangler"), args, {
    cwd: ROOT,
    detached: true,
    env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
  });

export async function startSite(port = 8799) {
  const b2 = await startB2();
  const data = mkdtempSync(join(tmpdir(), "selafaz-"));

  const migrate = run(["d1", "migrations", "apply", "selafaz", "--local", "--persist-to", data]);
  const code = await new Promise((resolve) => migrate.on("exit", resolve));
  if (code !== 0) throw new Error("The database couldn't be set up");

  const vars = { B2_KEY_ID: " test-id ", B2_APPLICATION_KEY: "test-key", B2_BUCKET: "wishes", B2_API_URL: b2.url };
  const flags = Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]);
  const site = run(["dev", "--port", String(port), "--inspector-port", "0", "--persist-to", data, ...flags]);
  let log = "";
  site.stdout.on("data", (text) => (log += text));
  site.stderr.on("data", (text) => (log += text));

  const url = `http://localhost:${port}`;
  const stop = () => {
    process.kill(-site.pid, "SIGTERM");
    b2.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  };
  for (let tries = 0; ; tries++) {
    if (await fetch(`${url}/api/wishes`).then((res) => res.ok, () => false)) break;
    if (tries > 120 || site.exitCode !== null) {
      stop();
      throw new Error(`The site didn't start:\n${log}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { url, b2, stop, log: () => log };
}
