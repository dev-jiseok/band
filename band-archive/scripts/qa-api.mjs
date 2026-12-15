import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const base = "http://127.0.0.1:5197";
const auth = await fetch(base + "/signin-with-chatgpt?return_to=/", {
  redirect: "manual",
});
const cookie = auth.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie);
const url = base + "/api/archive";
const get = (u = url) => fetch(u, { headers: { cookie } });
const post = async (data, asset, expected = 200) => {
  let body = JSON.stringify(data);
  const headers = { cookie, "X-Band": "1" };
  if (asset) {
    const fd = new FormData();
    fd.set("data", body);
    fd.set("file", asset);
    body = fd;
  } else headers["Content-Type"] = "application/json";
  const r = await fetch(url, { method: "POST", headers, body });
  const d = await r.json();
  assert.equal(r.status, expected, d.error);
  return d.entries?.[0];
};
assert.equal((await fetch(url)).status, 403);
assert.equal((await get()).status, 200);
const m = {
  kind: "score",
  artist: "test",
  title: randomUUID(),
  part: "기타",
  image: 2,
};
const png = await readFile("public/rhythm-1.png");
await post(m, new File(["wrong"], "fake.pdf"), 400);
const score = await post(m, new File([png], "test.png"));
try {
  const u = url + "?file=" + score.id;
  assert.equal((await fetch(u)).status, 403);
  assert.deepEqual(Buffer.from(await (await get(u)).arrayBuffer()), png);
  console.log(
    "PASS authenticated upload, download, signature and access guards",
  );
} finally {
  await post({ kind: "delete", id: score.id });
}
const s = {
  kind: "session",
  title: "QA",
  venue: "seoul",
  date: "2026-01-05",
  image: 0,
  surround: true,
  video: randomUUID().slice(0, 11),
  chapters: [{ title: "test", second: 0 }],
};
await post({ ...s, audioSource: "external_recording" }, null, 403);
const video = await post(s);
try {
  assert.equal(video.audioSource, "embedded");
  assert.equal(video.audioSyncStatus, "not_required");
  await post(s, null, 409);
  const comment = await post({
    kind: "comment",
    parent: video.id,
    part: "test",
    second: 2,
    title: "check",
  });
  assert.equal(comment.parent, video.id);
  console.log(
    "PASS embedded video + no WAV, replay protection, comments, unauthorised external rejection",
  );
} finally {
  await post({ kind: "delete", id: video.id });
}
const event = await post({
  kind: "event",
  title: "fixture",
  date: "2026-12-31",
  time: "18:10",
  venue: "studio",
});
await post({ kind: "delete", id: event.id });
console.log("PASS schedule");
