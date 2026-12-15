const block = 8 * 1024 * 1024;

// Keep the raw key in this tab only, even when Safari blocks storage.
let tabKey: string | undefined;
export function readWorkerKey() {
  if (tabKey !== undefined) return tabKey;
  try {
    return sessionStorage.getItem("bandToken") ?? "";
  } catch {
    return "";
  }
}
export function setWorkerKey(key: string) {
  tabKey = key;
  try {
    if (key) sessionStorage.setItem("bandToken", key);
    else sessionStorage.removeItem("bandToken");
  } catch {
    // This tab can still talk to the worker until it reloads.
  }
}
export function requireWorkerVersion(info: { version?: string }) {
  if (info?.version !== "align-1.2")
    throw Error("녹음 워커를 최신 버전으로 업데이트한 뒤 다시 실행해 주세요.");
}

// Sanity check before reading a multi-hour recording. Codec and projection
// checks for the optional external mix still belong to ffprobe.
export async function checkContainer(file: Blob, kind: "mp4" | "wav") {
  const header = new TextDecoder("latin1").decode(
    await file.slice(0, 12).arrayBuffer(),
  );
  if (kind === "mp4") {
    if (
      header.length < 12 ||
      !["ftyp", "moov", "mdat", "free", "skip", "wide"].includes(
        header.slice(4, 8),
      )
    )
      throw Error(
        "MP4 파일 내용을 확인하세요. Studio에서 내보낸 영상을 선택해 주세요.",
      );
  } else if (
    !["RIFF", "RF64", "BW64"].includes(header.slice(0, 4)) ||
    header.slice(8, 12) !== "WAVE"
  )
    throw Error(
      "WAV 파일 내용을 확인하세요. 별도로 녹음한 원본을 선택해 주세요.",
    );
}
export function toHex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

// Hash fixed-size blocks and hash their concatenated digests. This is a browser
// deduplication key only. The worker separately hashes the original streams.
export async function mediaId(
  file: Blob,
  progress: (bytes: number) => void,
  signal: AbortSignal,
) {
  if (!file.size) throw Error("빈 파일은 올릴 수 없습니다.");
  const digests = new Uint8Array(Math.ceil(file.size / block) * 32);
  for (let i = 0; i < file.size; i += block) {
    signal.throwIfAborted();
    const bytes = await file.slice(i, i + block).arrayBuffer();
    if (bytes.byteLength !== Math.min(block, file.size - i))
      throw Error("기기에서 원본을 읽지 못했습니다. 파일을 다시 선택하세요.");
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    digests.set(new Uint8Array(hash), (i / block) * 32);
    progress(i + bytes.byteLength);
  }
  signal.throwIfAborted();
  return toHex(await crypto.subtle.digest("SHA-256", digests));
}
export type Copies = Partial<
  Record<"mp4" | "wav", { size: number; total: number }>
>;
export async function copyPair(
  files: { mp4: File; wav: File },
  copies: Copies,
  write: (
    kind: "mp4" | "wav",
    part: Blob,
    start: number,
    total: number,
  ) => Promise<void>,
  progress: (percent: number) => void,
  signal: AbortSignal,
) {
  const total = files.mp4.size + files.wav.size;
  let transferred = 0;
  const notify = () => progress(Math.floor((transferred / total) * 100));
  for (const kind of ["mp4", "wav"] as const) {
    const file = files[kind];
    const checkpoint = copies[kind];
    if (
      checkpoint &&
      (checkpoint.total !== file.size ||
        !Number.isSafeInteger(checkpoint.size) ||
        checkpoint.size < 0 ||
        checkpoint.size > file.size)
    )
      throw Error("이전 사본이 원본과 다릅니다. 새 작업으로 시작하세요.");
    const offset = checkpoint?.size ?? 0;
    transferred += offset;
    notify();
    for (let pos = offset; pos < file.size; pos += block) {
      signal.throwIfAborted();
      const part = file.slice(pos, pos + block);
      await write(kind, part, pos, file.size);
      transferred += part.size;
      notify();
    }
  }
  signal.throwIfAborted();
}

// Storage can be disabled by the browser or full. Never let it turn a
// successful YouTube upload into a failed transfer.
export function remember(key: string, value?: string) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    return false;
  }
  return true;
}
export function recall(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
