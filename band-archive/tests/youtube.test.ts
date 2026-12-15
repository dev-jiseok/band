import { test } from "node:test";
import assert from "node:assert/strict";
import { resumable } from "../app/youtube.ts";
test("YouTube mock · private only, fixed chunks, resume from confirmed offset, no duplicate", async () => {
  const calls: string[] = [];
  const authorize = (d: { callback: (a: object) => void }) => ({
    requestAccessToken() {
      d.callback({ access_token: "mock" });
    },
  });
  Object.assign(globalThis, {
    window: {
      google: { accounts: { oauth2: { initTokenClient: authorize } } },
    },
  });
  const size = 8 * 1024 * 1024 + 42;
  const send = resumable();
  const progress: number[] = [];
  let opens = 0,
    position = 0;
  globalThis.fetch = async (path, options) => {
    const h = new Headers(options.headers);
    assert.equal(h.get("Authorization"), "Bearer mock");
    if (options.method === "POST") {
      opens++;
      assert.equal(
        JSON.parse(options.body as string).status.privacyStatus,
        "private",
      );
      return new Response(null, {
        headers: { location: "https://www.googleapis.com/mock" },
      });
    }
    const range = h.get("Content-Range");
    calls.push(range!);
    if (range?.startsWith("bytes */"))
      return new Response(null, {
        status: 308,
        headers: { Range: "bytes=0-1023" },
      });
    if (position++ === 0) return new Response(null, { status: 401 });
    return Response.json({ id: "12345678901" });
  };
  const attempt = () =>
    send(
      "example",
      "sample",
      { size, read: async (a, b) => new Blob([new Uint8Array(b - a)]) },
      (n) => progress.push(n),
      new AbortController().signal,
    );
  await assert.rejects(attempt(), /로그인/);
  assert.equal(await attempt(), "12345678901");
  assert.equal(await attempt(), "12345678901");
  assert.equal(opens, 1);
  assert.deepEqual(calls, [
    "bytes */8388650",
    "bytes 1024-8388649/8388650",
    "bytes */8388650",
    "bytes 1024-8388649/8388650",
  ]);
  assert.equal(progress.at(-1), 100);
});
