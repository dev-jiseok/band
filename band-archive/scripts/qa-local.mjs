// Local QA uses a disposable loopback worker and only synthetic media.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { requireWorkerVersion } from "../app/transfer.ts";
const dir = await mkdtemp(join(tmpdir(), "ba-local-"));
const port = Number(process.env.BAND_QA_PORT || 5197);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = "http://127.0.0.1:" + port,
  server = origin + "/api/archive";
const auth = await fetch(origin + "/signin-with-chatgpt?return_to=/", {
  redirect: "manual",
});
const cookie = auth.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie);
const initial = await (await fetch(server, { headers: { cookie } })).json();
assert.ok(
  initial.owner && !initial.paired,
  "Run only with an unpaired local test owner",
);
const task = randomUUID();
const api = async (data) =>
  fetch(server, {
    method: "POST",
    headers: { cookie, "X-Band": "1", "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const worker = spawn(
  process.env.BAND_PYTHON || "python3",
  ["local/worker.py", "--origin", origin, "--port", "0"],
  {
    env: { ...process.env, BAND_WORKDIR: dir },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
try {
  const [greeting] = await Promise.race([
    once(worker.stdout, "data"),
    once(worker, "exit").then(() => {
      throw Error("worker startup failed");
    }),
  ]);
  // The first address on this line is the allowed web origin, not the worker.
  const match = String(greeting).match(/· 127\.0\.0\.1:([0-9]+)/);
  assert.ok(match, "No loopback worker address");
  const workerBase = "http://127.0.0.1:" + match[1];
  const key = (await readFile(join(dir, "pair.key"), "utf8")).trim();
  const workerKey = createHash("sha256").update(key).digest("hex");
  const send = async (route, body = {}, opts = "", useKey = true) => {
    const r = await fetch(workerBase + "/" + route + "?id=" + task + opts, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + (useKey ? key : "wrong"),
      },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    return r;
  };
  assert.equal((await send("ping", {}, "", false)).status, 403);
  requireWorkerVersion(await (await send("ping")).json());
  assert.equal(
    (
      await api({
        kind: "settings",
        google: initial.google,
        samples: initial.samples,
        workerKey,
      })
    ).status,
    200,
  );
  execFileSync(
    process.env.BAND_PYTHON || "python3",
    [
      "-c",
      "from test_worker import sphere_fixture; import pathlib,sys; sphere_fixture(pathlib.Path(sys.argv[1]))",
      join(dir, "test.mp4"),
    ],
    { cwd: "local" },
  );
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-i",
    join(dir, "test.mp4"),
    "-vn",
    "-c:a",
    "pcm_s16le",
    join(dir, "test.wav"),
  ]);
  for (const kind of ["mp4", "wav"]) {
    const bytes = await readFile(join(dir, "test." + kind));
    const part = bytes.subarray(0, 2048);
    const sendChunk = (piece, start) =>
      send(
        "chunk",
        piece,
        "&kind=" + kind + "&start=" + start + "&total=" + bytes.length,
      );
    assert.ok((await sendChunk(part, 0)).ok);
    assert.ok((await sendChunk(part, 0)).ok);
    assert.equal((await (await send("status")).json()).copies[kind].size, 2048);
    assert.ok((await sendChunk(bytes.subarray(2048), 2048)).ok);
  }
  async function poll(route, params) {
    let s = await (await send(route, params)).json();
    for (
      let i = 0;
      i < 150 &&
      ["pending", "analyzing", "validating", "rendering"].includes(s.status);
      i++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      s = await (await send("status")).json();
    }
    return s;
  }
  const a = await poll("analyze");
  assert.equal(a.status, "analyzed");
  assert.equal(
    (
      await send("preview", { offset: a.offset, drift: a.drift, where: 0.5 })
    ).headers.get("content-type"),
    "audio/wav",
  );
  assert.equal((await send("render", { approved: false })).status, 422);
  const d = await poll("render", {
    approved: true,
    surround: true,
    offset: a.offset,
    drift: a.drift,
  });
  assert.equal(d.status, "ready");
  assert.equal(
    (await send("slice", { start: 0, end: 80, job: "wrong" })).status,
    422,
  );
  assert.equal(
    (
      await (
        await send("slice", { start: 0, end: 80, job: d.job })
      ).arrayBuffer()
    ).byteLength,
    80,
  );
  const data = {
    kind: "session",
    title: "Mock processed take",
    image: 0,
    venue: "Lab",
    date: "2026-01-01",
    video: randomUUID().slice(0, 11),
    surround: true,
    chapters: [],
    proof: d.proof,
  };
  const bad = await api({
    ...data,
    proof: { ...d.proof, signature: "0".repeat(64) },
  });
  assert.equal(bad.status, 403);
  const r = await api(data);
  assert.equal(r.status, 200);
  const session = (await r.json()).entries.find((e) => e.video === data.video);
  assert.ok(session);
  try {
    assert.equal(session.audioSource, "external_recording");
    assert.equal(session.audioSyncStatus, "ready");
    assert.equal(
      (await api({ ...data, video: randomUUID().slice(0, 11) })).status,
      409,
    );
    assert.equal((await api({ kind: "verify", id: session.id })).status, 200);
  } finally {
    await api({ kind: "delete", id: session.id });
  }
  console.log(
    "PASS loopback auth, explicit file pairing, preview, approval, validated 360 copy, signed record, replay rejection, verification",
  );
} finally {
  try {
    await api({
      kind: "settings",
      google: initial.google,
      samples: initial.samples,
      workerKey: null,
    });
  } finally {
    if (worker.exitCode === null && worker.signalCode === null && worker.pid) {
      const closed = once(worker, "exit");
      worker.kill();
      await closed;
    }
    await rm(dir, { recursive: true, force: true });
  }
}
