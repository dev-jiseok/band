// Local QA uses a disposable loopback worker and only synthetic media.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
const dir = await mkdtemp(join(tmpdir(), "ba-local-"));
const origin = "http://127.0.0.1:5197",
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
const worker = spawn("python3", ["local/worker.py", "--origin", origin], {
  env: { ...process.env, BAND_WORKDIR: dir },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  await Promise.race([
    once(worker.stdout, "data"),
    once(worker, "exit").then(() => {
      throw Error("worker startup failed");
    }),
  ]);
  const key = (await readFile(join(dir, "pair.key"), "utf8")).trim();
  const workerKey = createHash("sha256").update(key).digest("hex");
  const send = async (route, body = {}, opts = "", useKey = true) => {
    const r = await fetch(
      "http://127.0.0.1:43128/" + route + "?id=" + task + opts,
      {
        method: "POST",
        headers: {
          Origin: origin,
          Authorization: "Bearer " + (useKey ? key : "wrong"),
        },
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
      },
    );
    return r;
  };
  assert.equal((await send("ping", {}, "", false)).status, 403);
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
    "python3",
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
    const r = await send(
      "chunk",
      bytes,
      "&kind=" + kind + "&start=0&total=" + bytes.length,
    );
    assert.ok(r.ok);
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
    (await (await send("slice", { start: 0, end: 80 })).arrayBuffer())
      .byteLength,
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
  const session = (await r.json()).entries[0];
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
  await api({
    kind: "settings",
    google: initial.google,
    samples: initial.samples,
    workerKey: null,
  });
  worker.kill();
  await rm(dir, { recursive: true, force: true });
}
