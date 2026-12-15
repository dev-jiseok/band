import { test } from "node:test";
import assert from "node:assert/strict";
import { youtubeId, sourceFor, timestamp, seconds } from "../app/model.ts";
const mp4 = new File(["test"], "360.mp4"),
  wav = new File(["test"], "sound.wav");
test("Built-in audio never depends on a WAV or worker", () => {
  assert.equal(sourceFor(mp4), "embedded");
  assert.equal(sourceFor(mp4, false, wav), "embedded");
});
test("External requires an explicit pair", () => {
  assert.throws(() => sourceFor(mp4, true));
  assert.throws(() => sourceFor(mp4, true, mp4));
  assert.equal(sourceFor(mp4, true, wav), "external_recording");
});
test("Allowlisted video IDs and timestamp", () => {
  assert.equal(youtubeId("https://youtu.be/ab_-2345678?t=21"), "ab_-2345678");
  assert.equal(
    youtubeId("https://www.youtube.com/watch?v=ab_-2345678"),
    "ab_-2345678",
  );
  assert.equal(
    youtubeId("https://youtube.com.invalid/watch?v=ab_-2345678"),
    "",
  );
  assert.equal(seconds(timestamp(3712)), 3712);
  assert.throws(() => seconds("3:90"));
});

import { groupUpload, suggestAsset, hasStarted } from "../app/model.ts";
test("Drop order keeps the explicit recording paired, rejects ambiguous batches", () => {
  assert.equal(groupUpload([wav, mp4]).file, mp4);
  assert.equal(groupUpload([mp4, wav]).wav, wav);
  assert.equal(groupUpload([mp4]).wav, undefined);
  assert.equal(groupUpload([wav]).kind, "video");
  assert.throws(() => groupUpload([mp4, mp4]));
  assert.throws(() => groupUpload([new File([], "empty.pdf")]));
  assert.equal(groupUpload([new File(["x"], "abc.MP3")]).kind, "sound");
  assert.equal(groupUpload([new File(["x"], "abc.PDF")]).kind, "score");
});
test("Guess song, artist and instrument without breaking hyphenated titles", () => {
  assert.deepEqual(suggestAsset("Aimer - 잔향산가 (드럼).pdf"), {
    artist: "Aimer",
    title: "잔향산가",
    part: "드럼",
  });
  assert.deepEqual(suggestAsset("J-POP_기타.PNG"), {
    artist: "",
    title: "J-POP",
    part: "기타",
  });
});
test("Upcoming sessions respect Seoul local time on the same date", () => {
  const t = Date.parse("2026-12-15T10:00:30Z");
  assert.ok(hasStarted("2026-12-15", "18:00", t));
  assert.ok(!hasStarted("2026-12-15", "19:00", t));
  assert.ok(!hasStarted("2026-12-16", "01:00", t));
});
