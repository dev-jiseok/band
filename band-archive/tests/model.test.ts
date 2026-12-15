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
