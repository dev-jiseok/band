export type Source = {
  size: number;
  read: (a: number, b: number, signal: AbortSignal) => Promise<Blob>;
  fingerprint?: string;
};
type GoogleWindow = Window & {
  google?: {
    accounts: {
      oauth2: {
        initTokenClient: (o: Record<string, unknown>) => {
          requestAccessToken: () => void;
        };
      };
    };
  };
};
export function loadGoogle() {
  if (document.getElementById("googleauth")) return;
  const s = document.createElement("script");
  s.id = "googleauth";
  s.src = "https://accounts.google.com/gsi/client";
  s.async = true;
  s.onerror = () => s.remove();
  document.head.appendChild(s);
}
function auth(client_id: string) {
  return new Promise<string>((resolve, reject) => {
    const google = (window as GoogleWindow).google;
    if (!google) {
      loadGoogle();
      return reject(
        Error("Google 인증을 불러오는 중입니다. 잠시 뒤 다시 눌러 주세요."),
      );
    }
    google.accounts.oauth2
      .initTokenClient({
        client_id,
        scope: "https://www.googleapis.com/auth/youtube.upload",
        callback: (d: { access_token?: string }) =>
          d.access_token
            ? resolve(d.access_token)
            : reject(Error("채널 인증이 필요합니다.")),
        error_callback: () =>
          reject(
            Error(
              "Google 로그인 창이 닫혔습니다. 팝업을 허용한 후 다시 시도하세요.",
            ),
          ),
      })
      .requestAccessToken();
  });
}
const paused = () =>
  Error("전송을 멈췄습니다. 같은 창에서 이어 올릴 수 있습니다.");
export const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(paused());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    if (signal?.aborted) cancel();
    else signal?.addEventListener("abort", cancel, { once: true });
  });
function interruptible<T>(task: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(paused());
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    task
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel));
  });
}
export const CHUNK_SIZE = 8 * 1024 * 1024;
export class UncertainUpload extends Error {}
const expiredMessage =
  "세션이 만료되었습니다. YouTube Studio에 영상이 있으면 링크로 등록하세요.";
function nextOffset(range: string | null, total: number) {
  if (!range) return 0;
  const match = /^bytes=0-(\d+)$/i.exec(range);
  const offset = match ? Number(match[1]) + 1 : NaN;
  if (!Number.isSafeInteger(offset) || offset < 1 || offset > total)
    throw Error("YouTube가 보낸 전송 위치를 확인할 수 없습니다.");
  return offset;
}
async function request(url: string, options: RequestInit, signal: AbortSignal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  const timer = setTimeout(onAbort, 180_000);
  if (signal.aborted) onAbort();
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      redirect: "error",
    });
  } catch {
    if (signal.aborted) throw paused();
    return null;
  } finally {
    signal.removeEventListener("abort", onAbort);
    clearTimeout(timer);
  }
}
export function resumable(wait = delay) {
  // The session URL is a secret. Keep it only in this window, including on pause.
  let session = "",
    complete = "",
    identity = "",
    running = false;
  let uncertain: UncertainUpload | undefined;
  return async function upload(
    client: string,
    title: string,
    file: Source,
    progress: (value: number) => void,
    signal: AbortSignal,
  ) {
    if (!Number.isSafeInteger(file.size) || file.size <= 0)
      throw Error("영상 용량을 확인하세요.");
    const fingerprint = JSON.stringify([client, file.fingerprint, file.size]);
    if (identity && identity !== fingerprint)
      throw Error("전송하던 영상이 변경되었습니다. 파일을 다시 선택하세요.");
    if (complete) return complete;
    if (uncertain) throw uncertain;
    if (running) throw Error("이 영상은 이미 전송 중입니다.");
    if (signal.aborted) throw paused();
    running = true;
    try {
      const token = await interruptible(auth(client), signal);
      const authorization = "Bearer " + token;
      if (!session) {
        const init = await request(
          "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
          {
            method: "POST",
            headers: {
              Authorization: authorization,
              "Content-Type": "application/json; charset=utf-8",
              "X-Upload-Content-Length": String(file.size),
              "X-Upload-Content-Type": "video/mp4",
            },
            body: JSON.stringify({
              snippet: { title, categoryId: "10" },
              status: { privacyStatus: "private" },
            }),
          },
          signal,
        );
        if (!init?.ok)
          throw Error(
            init?.status === 403
              ? "YouTube 채널 권한과 업로드 할당량을 확인하세요."
              : "업로드를 시작하지 못했습니다. 네트워크와 Google 설정을 확인하세요.",
          );
        const url = new URL(init.headers.get("location") || "about:blank");
        if (
          url.protocol !== "https:" ||
          !url.hostname.endsWith(".googleapis.com") ||
          url.username ||
          url.password
        )
          throw Error("업로드 주소를 확인할 수 없습니다.");
        session = url.href;
        identity = fingerprint;
      }
      let offset = 0,
        retries = 0,
        check = true;
      while (!signal.aborted) {
        const end = Math.min(offset + CHUNK_SIZE, file.size);
        const blob = check
          ? new Blob()
          : await interruptible(file.read(offset, end, signal), signal);
        if (!check && blob.size !== end - offset)
          throw Error("파일 읽기에 실패했습니다. 워커를 확인하세요.");
        const response = await request(
          session,
          {
            method: "PUT",
            headers: {
              Authorization: authorization,
              "Content-Type": "video/mp4",
              "Content-Range": check
                ? "bytes */" + file.size
                : "bytes " + offset + "-" + (end - 1) + "/" + file.size,
            },
            body: blob,
          },
          signal,
        );
        if (!response || response.status === 429 || response.status >= 500) {
          if (signal.aborted) break;
          if (++retries > 5)
            throw Error(
              "네트워크가 불안정합니다. 이 창에서 전송을 재개할 수 있습니다.",
            );
          check = true;
          const seconds = Number(response?.headers.get("retry-after"));
          const jitter = 800 * 2 ** retries + Math.random() * 500;
          await wait(
            Number.isFinite(seconds)
              ? Math.max(jitter, Math.min(seconds, 120) * 1000)
              : jitter,
            signal,
          );
          continue;
        }
        if (response.ok) {
          const value = (await response.json().catch(() => null)) as {
            id?: string;
          } | null;
          if (!value?.id || !/^[\w-]{11}$/.test(value.id)) {
            uncertain = new UncertainUpload(
              "전송이 완료됐을 수 있습니다. YouTube Studio에서 영상을 확인하세요.",
            );
            throw uncertain;
          }
          complete = value.id;
          progress(100);
          return complete;
        }
        if (response.status === 308) {
          const n = nextOffset(response.headers.get("range"), file.size);
          if (n === file.size) {
            // The last chunk has arrived but the result is not available yet.
            if (++retries > 5)
              throw Error(
                "YouTube가 전송 결과를 확인 중입니다. 잠시 후 다시 시도하세요.",
              );
            await wait(1200, signal);
            check = true;
            continue;
          }
          if ((!check && (n <= offset || n > end)) || n < offset)
            throw Error(
              "서버에서 전송 위치를 확인할 수 없습니다. 다시 시도하세요.",
            );
          // A status query returning the same offset isn't successful delivery.
          if (n > offset) retries = 0;
          offset = n;
          check = false;
          progress(Math.floor((offset * 100) / file.size));
          continue;
        }
        if ([404, 410].includes(response.status)) {
          uncertain = new UncertainUpload(expiredMessage);
          throw uncertain;
        }
        throw Error(
          response.status === 401
            ? "Google에 다시 로그인해 전송을 재개하세요."
            : "전송이 중단되었습니다. 채널 권한과 할당량을 확인하세요.",
        );
      }
      throw paused();
    } finally {
      running = false;
    }
  };
}
