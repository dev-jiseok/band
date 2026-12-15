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

import { CHUNK_SIZE, UncertainUpload, delay } from "../app/youtube.ts";
import { mediaId, copyPair, recall, remember } from "../app/transfer.ts";

function authMock() {
  Object.assign(globalThis, {
    window: {
      google: {
        accounts: {
          oauth2: {
            initTokenClient: (o: { callback: (data: object) => void }) => ({
              requestAccessToken: () =>
                o.callback({ access_token: "test-only" }),
            }),
          },
        },
      },
    },
  });
}
const init = () =>
  new Response(null, {
    headers: { Location: "https://www.googleapis.com/mock" },
  });
const incomplete = (position = 0) =>
  new Response(null, {
    status: 308,
    headers: position ? { Range: "bytes=0-" + (position - 1) } : {},
  });
const ok = () => Response.json({ id: "12345678901" });
const media = (size = 8, id = "a") => ({
  size,
  fingerprint: id,
  read: async (a: number, b: number) => new Blob([new Uint8Array(b - a)]),
});
const ignore = () => {};
test("status probes cannot reset retry budget while a chunk repeatedly fails", async () => {
  authMock();
  let attempts = 0,
    probes = 0,
    waitCount = 0;
  const send = resumable(async () => {
    if (++waitCount > 6) throw Error("unbounded backoff");
  });
  globalThis.fetch = async (_path, opt) => {
    if (opt?.method === "POST") return init();
    if (
      new Headers(opt?.headers).get("Content-Range")!.startsWith("bytes */")
    ) {
      probes++;
      return incomplete();
    }
    attempts++;
    return new Response(null, { status: attempts % 2 === 1 ? 429 : 503 });
  };
  await assert.rejects(
    send("client", "take", media(), ignore, new AbortController().signal),
    /네트워크/,
  );
  assert.equal(waitCount, 5);
  assert.equal(attempts, 6);
  assert.equal(probes, 6);
});
test("interrupted delivery resumes after the last confirmed byte with a bounded chunk size", async () => {
  authMock();
  const chunks: string[] = [],
    size = CHUNK_SIZE + 19;
  let writes = 0;
  globalThis.fetch = async (_path, opt) => {
    if (opt?.method === "POST") return init();
    const range = new Headers(opt?.headers).get("Content-Range")!;
    if (range.startsWith("bytes */"))
      return incomplete(writes > 0 ? CHUNK_SIZE : 0);
    chunks.push(range);
    if (writes++ === 0) throw Error("response lost");
    return ok();
  };
  const result = await resumable(async () => {})(
    "client",
    "take",
    media(size),
    ignore,
    new AbortController().signal,
  );
  assert.deepEqual(chunks, [
    "bytes 0-8388607/8388627",
    "bytes 8388608-8388626/8388627",
  ]);
  assert.equal(result, "12345678901");
});
test("last-chunk acknowledgment polls without sending empty byte ranges", async () => {
  authMock();
  const ranges: string[] = [];
  globalThis.fetch = async (_path, opt) => {
    if (opt?.method === "POST") return init();
    ranges.push(new Headers(opt?.headers).get("Content-Range")!);
    return ranges.length === 1
      ? incomplete()
      : ranges.length === 2
        ? incomplete(8)
        : ok();
  };
  await resumable(async () => {})(
    "client",
    "take",
    media(),
    ignore,
    new AbortController().signal,
  );
  assert.deepEqual(ranges, ["bytes */8", "bytes 0-7/8", "bytes */8"]);
});
test("expired or ambiguous sessions cannot accidentally trigger another upload", async () => {
  authMock();
  for (const reply of [
    () => new Response(null, { status: 404 }),
    () => new Response(null, { status: 410 }),
    () => Response.json({}),
  ]) {
    let opens = 0;
    const send = resumable();
    globalThis.fetch = async (_path, opt) => {
      if (opt?.method === "POST") {
        opens++;
        return init();
      }
      return reply();
    };
    const attempt = () =>
      send("client", "take", media(), ignore, new AbortController().signal);
    await assert.rejects(attempt(), UncertainUpload);
    await assert.rejects(attempt(), UncertainUpload);
    assert.equal(opens, 1);
  }
});
test("pausing interrupts sign-in and retry delays without starting a session", async () => {
  Object.assign(globalThis, {
    window: {
      google: {
        accounts: {
          oauth2: { initTokenClient: () => ({ requestAccessToken: () => {} }) },
        },
      },
    },
  });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return ok();
  };
  const c = new AbortController();
  const result = resumable()("client", "take", media(), ignore, c.signal);
  const retry = delay(60000, c.signal);
  c.abort();
  await Promise.all([
    assert.rejects(result, /멈췄/),
    assert.rejects(retry, /멈췄/),
  ]);
  assert.equal(calls, 0);
});
test("pause and retry keep the original upload, rejecting a different file", async () => {
  authMock();
  const c = new AbortController();
  let opens = 0,
    puts = 0;
  globalThis.fetch = async (_path, opt) => {
    if (opt?.method === "POST") {
      opens++;
      return init();
    }
    if (puts++ === 0) {
      c.abort();
      throw Error("cancel");
    }
    return ok();
  };
  const send = resumable();
  await assert.rejects(
    send("client", "take", media(), ignore, c.signal),
    /멈췄/,
  );
  const retry = new AbortController();
  await assert.rejects(
    send("client", "take", media(8, "other"), ignore, retry.signal),
    /변경/,
  );
  assert.equal(
    await send("client", "take", media(), ignore, retry.signal),
    "12345678901",
  );
  assert.equal(opens, 1);
});
test("refuse out-of-range offsets and short reads", async () => {
  authMock();
  for (const retry of [true, false]) {
    let reads = 0;
    globalThis.fetch = async (_path, opt) =>
      opt?.method === "POST" ? init() : incomplete(retry ? 99 : 0);
    await assert.rejects(
      resumable()(
        "client",
        "take",
        {
          size: 8,
          read: async () => {
            reads++;
            return new Blob();
          },
        },
        ignore,
        new AbortController().signal,
      ),
      retry ? /위치/ : /읽기/,
    );
    assert.equal(reads, retry ? 0 : 1);
  }
});
test("deduplication uses media content and bounded memory, not file name or timestamp", async () => {
  const size = CHUNK_SIZE + 120;
  const input = new Uint8Array(size);
  const file = () => new File([input], "take.mp4", { lastModified: 1200 });
  const progress: number[] = [];
  const fingerprint = (f: File) =>
    mediaId(f, (n) => progress.push(n), new AbortController().signal);
  const a = await fingerprint(file());
  assert.deepEqual(progress, [CHUNK_SIZE, size]);
  input[CHUNK_SIZE - 1] = 125;
  const b = await fingerprint(file());
  assert.notEqual(a, b);
  assert.equal(b, await fingerprint(new File([input], "renamed.mp4")));
});
test("local pair recovery skips verified copies, resumes partial WAV, rejects wrong lengths", async () => {
  const c = new AbortController();
  const pair = {
    mp4: new File(["1234"], "movie.mp4"),
    wav: new File(["sound"], "sound.wav"),
  };
  const parts: string[] = [];
  const saved = { mp4: { size: 4, total: 4 }, wav: { size: 2, total: 5 } };
  await copyPair(
    pair,
    saved,
    async (kind, part, start, total) => {
      parts.push([kind, await part.text(), start, total].join("/"));
    },
    ignore,
    c.signal,
  );
  assert.deepEqual(parts, ["wav/und/2/5"]);
  await assert.rejects(
    copyPair(
      pair,
      { wav: { size: 9, total: 5 } },
      async () => {},
      ignore,
      c.signal,
    ),
    /다릅니다/,
  );
  c.abort();
  await assert.rejects(
    copyPair(
      pair,
      {},
      async () => {
        throw Error("unexpected write");
      },
      ignore,
      c.signal,
    ),
    { name: "AbortError" },
  );
});
test("storage unavailable does not throw after a completed upload", () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  Object.defineProperty(globalThis, "localStorage", {
    get() {
      throw Error("disabled");
    },
    configurable: true,
  });
  try {
    assert.equal(remember("x", "id"), false);
    assert.equal(recall("x"), "");
  } finally {
    if (descriptor)
      Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

import {
  checkContainer,
  requireWorkerVersion,
  readWorkerKey,
  setWorkerKey,
} from "../app/transfer.ts";
test("worker key is usable without browser storage and clears on revocation", () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  Object.defineProperty(globalThis, "sessionStorage", {
    get() {
      throw Error("disabled");
    },
    configurable: true,
  });
  try {
    assert.equal(readWorkerKey(), "");
    setWorkerKey("temporary");
    assert.equal(readWorkerKey(), "temporary");
    setWorkerKey("");
    assert.equal(readWorkerKey(), "");
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
test("reject the old worker with incorrect stream timing before copying", () => {
  assert.throws(
    () => requireWorkerVersion({ version: "align-1.1" }),
    /업데이트/,
  );
  requireWorkerVersion({ version: "align-1.2" });
});
test("reject renamed or broken media before full hashing and permit RF64 WAV", async () => {
  await checkContainer(new Blob(["0000ftypisom"]), "mp4");
  await checkContainer(new Blob(["RF640000WAVE"]), "wav");
  await checkContainer(new Blob(["RIFF0000WAVE"]), "wav");
  await assert.rejects(
    checkContainer(new File(["not a video"], "bad.mp4"), "mp4"),
    /MP4/,
  );
  await assert.rejects(
    checkContainer(new File(["RIFF0000WEBP"], "bad.wav"), "wav"),
    /WAV/,
  );
});
