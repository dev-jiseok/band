import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  disposition,
  fileRange,
  mediaType,
  safeFilename,
} from "../app/api/archive/media.ts";

test("Partial downloads accept one bounded, open-ended or suffix range", () => {
  assert.deepEqual(fileRange("bytes=0-1", 10), { offset: 0, length: 2 });
  assert.deepEqual(fileRange("bytes=8-99999", 10), { offset: 8, length: 2 });
  assert.deepEqual(fileRange("bytes=1-", 10), { offset: 1, length: 9 });
  assert.deepEqual(fileRange("bytes=-4", 10), { offset: 6, length: 4 });
  assert.deepEqual(fileRange("bytes=-44", 10), { offset: 0, length: 10 });
  for (const invalid of [
    "bytes=-",
    "items=1-4",
    "bytes=5-4",
    "bytes=10-",
    "bytes=-0",
    "bytes=0-1,5-7",
  ]) {
    assert.equal(fileRange(invalid, 10), null);
  }
});

test("Filename truncation never splits a surrogate pair or alters response headers", () => {
  const original = "🎸".repeat(200) + " /'악보*\r\n.pdf";
  const name = safeFilename(original);
  assert.equal(safeFilename("\ud800음악🎸.png"), "음악🎸.png");
  assert.equal(Array.from(name).length, 160);
  assert.ok(!/[\/\r\n]/.test(name));
  const value = disposition(name, true);
  assert.ok(value.startsWith("attachment; filename*=UTF-8''"));
  assert.ok(value.endsWith("%27%EC%95%85%EB%B3%B4%2A.pdf"));
});

test("Music and score content must match their permitted file extensions", async () => {
  const png = new Blob([
    await readFile(new URL("../public/rhythm-1.png", import.meta.url)),
  ]);
  const mp3 = new Blob([
    await readFile(new URL("../public/study.mp3", import.meta.url)),
  ]);
  const aac = new Blob([Uint8Array.from([255, 241, 76, 128, 35, 159, 252, 0])]);
  assert.equal(await mediaType(png, "악보.PNG", false), "image/png");
  assert.equal(await mediaType(png, "악보.pdf", false), "");
  assert.equal(await mediaType(mp3, "클립.mp3", true), "audio/mpeg");
  assert.equal(await mediaType(aac, "클립.aac", true), "audio/aac");
  assert.equal(await mediaType(mp3, "클립.aac", true), "");
  assert.equal(
    await mediaType(new Blob(["ID3fake content"]), "broken.mp3", true),
    "",
  );
  assert.equal(
    await mediaType(new Blob(["%PDF-1.5"]), "partial.pdf", false),
    "",
  );
  assert.equal(
    await mediaType(new Blob(["%PDF-1.5\n%%EOF"]), "test.pdf", false),
    "application/pdf",
  );
});
