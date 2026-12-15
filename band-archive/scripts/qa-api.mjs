import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const port = Number(process.env.BAND_QA_PORT || 5197);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const base = "http://127.0.0.1:" + port;
const auth = await fetch(base + "/signin-with-chatgpt?return_to=/", {
  redirect: "manual",
});
const cookie = auth.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie);
const url = base + "/api/archive";
const get = (u = url, headers = {}) =>
  fetch(u, { headers: { cookie, ...headers } });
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
  return d;
};
const item = (d, title) => {
  const entry = d.entries.find((e) => e.title === title);
  assert.ok(entry, "Expected the newly created fixture");
  return entry;
};
assert.equal((await fetch(url)).status, 403);
const current = await (await get()).json();
assert.equal(current.owner, true);
assert.equal("workerKey" in current, false);
assert.equal(
  (await fetch(url, { method: "POST", headers: { cookie }, body: "{}" }))
    .status,
  403,
);
await post(null, null, 400);
const m = {
  kind: "score",
  artist: "test",
  title: randomUUID(),
  part: "기타",
  image: 2,
};
const png = await readFile("public/rhythm-1.png");
const mp3 = await readFile("public/study.mp3");
await post(m, new File(["wrong"], "fake.pdf"), 400);
await post(m, new File([png], "mismatched.pdf"), 400);
await post({ ...m, kind: "sound" }, new File(["ID3broken"], "fake.mp3"), 400);
const score = item(await post(m, new File([png], "기타🎸.png")), m.title);
const location = url + "?file=" + score.id;
try {
  assert.equal((await fetch(location)).status, 403);
  const response = await get(location + "&download=1");
  assert.match(response.headers.get("content-disposition"), /^attachment; /);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  console.log(
    "PASS authenticated upload, download, signatures and access controls",
  );
} finally {
  await post({ kind: "delete", id: score.id });
}
assert.equal((await get(location)).status, 404);

const sound = item(
  await post({ ...m, kind: "sound" }, new File([mp3], "practice.mp3")),
  m.title,
);
try {
  const u = url + "?file=" + sound.id;
  for (const [range, start, end] of [
    ["bytes=0-1", 0, 2],
    ["bytes=500-", 500, mp3.length],
    ["bytes=-9", mp3.length - 9, mp3.length],
  ]) {
    const r = await get(u, { Range: range });
    assert.equal(r.status, 206);
    assert.equal(
      r.headers.get("content-range"),
      "bytes " + start + "-" + (end - 1) + "/" + mp3.length,
    );
    assert.equal(r.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual(
      Buffer.from(await r.arrayBuffer()),
      mp3.subarray(start, end),
    );
  }
  assert.equal(
    (await get(u, { Range: "bytes=" + mp3.length + "-" })).status,
    416,
  );
  assert.equal(
    (await fetch(u, { headers: { Range: "bytes=0-1" } })).status,
    403,
  );
  console.log("PASS partial audio playback and invalid range handling");
} finally {
  await post({ kind: "delete", id: sound.id });
}

const s = {
  kind: "session",
  title: randomUUID(),
  venue: "seoul",
  date: "2026-01-05",
  image: 0,
  surround: true,
  duration: 120,
  video: randomUUID().slice(0, 11),
  chapters: [
    { title: "B", second: 60 },
    { title: "A", second: 0 },
  ],
};
await post(
  { ...s, chapters: [...s.chapters, { title: "dup", second: 0 }] },
  null,
  400,
);
await post({ ...s, chapters: [{ title: "late", second: 120 }] }, null, 400);
await post({ ...s, audioSource: "external_recording" }, null, 403);
const video = item(await post(s), s.title);
try {
  assert.equal(video.audioSource, "embedded");
  assert.equal(video.audioSyncStatus, "not_required");
  assert.deepEqual(
    video.chapters.map((c) => c.second),
    [0, 60],
  );
  await post(s, null, 409);
  const info = {
    kind: "comment",
    parent: video.id,
    part: "test",
    second: 2,
    title: randomUUID(),
  };
  await post({ ...info, second: 120 }, null, 400);
  const comment = item(await post(info), info.title);
  assert.equal(comment.parent, video.id);
  const change = {
    ...s,
    kind: "editSession",
    id: video.id,
    venue: "new room",
    video: "bad request",
    audioSource: "external_recording",
    verified: true,
  };
  await post(
    { ...change, chapters: [{ title: "invalid", second: 122 }] },
    null,
    400,
  );
  const update = await post(change);
  const edited = item(update, s.title);
  assert.equal(edited.venue, "new room");
  assert.equal(edited.video, s.video);
  assert.equal(edited.audioSource, "embedded");
  assert.notEqual(edited.verified, true);
  assert.equal(item(update, info.title).parent, video.id);
  console.log(
    "PASS edit session without overwriting verification, media or comments",
  );
  console.log(
    "PASS embedded video, replay protection, time validation, comments and unsigned worker rejection",
  );
} finally {
  const after = await post({ kind: "delete", id: video.id });
  assert.equal(
    after.entries.some((e) => e.id === video.id || e.parent === video.id),
    false,
  );
}
const eventData = {
  kind: "event",
  title: randomUUID(),
  date: "2026-12-31",
  time: "18:10",
  venue: "studio",
};
const event = item(await post(eventData), eventData.title);
try {
  const changes = await post({
    ...eventData,
    kind: "editEvent",
    id: event.id,
    time: "19:45",
  });
  assert.equal(item(changes, eventData.title).time, "19:45");
} finally {
  await post({ kind: "delete", id: event.id });
}
const email = randomUUID() + "@example.test";
try {
  const invited = await post({ kind: "invite", email });
  assert.equal(invited.members.filter((m) => m.email === email).length, 1);
  const again = await post({ kind: "invite", email: email.toUpperCase() });
  assert.equal(again.members.filter((m) => m.email === email).length, 1);
} finally {
  const after = await post({ kind: "revoke", email });
  assert.ok(!after.members.some((m) => m.email === email));
}
console.log("PASS schedule, invitation deduplication and revocation");
