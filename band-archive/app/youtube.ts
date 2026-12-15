export type Source = {
  size: number;
  read: (a: number, b: number) => Promise<Blob>;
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
export const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
export function resumable() {
  let session = "",
    token = "",
    complete = "",
    expired = false;
  return async function upload(
    client: string,
    title: string,
    file: Source,
    progress: (value: number) => void,
    signal: AbortSignal,
  ) {
    if (complete) return complete;
    if (expired)
      throw Error(
        "업로드 세션이 만료됐습니다. YouTube Studio에서 중복 여부를 확인한 뒤 다시 등록하세요.",
      );
    token = await auth(client);
    const authorization = "Bearer " + token;
    if (!session) {
      const init = await fetch(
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
          signal,
        },
      );
      if (!init.ok)
        throw Error(
          init.status === 403
            ? "YouTube 채널 권한과 업로드 할당량을 확인하세요."
            : "업로드를 시작하지 못했습니다. Google 설정을 확인하세요.",
        );
      const url = new URL(init.headers.get("location") || "about:blank");
      if (
        url.protocol !== "https:" ||
        !url.hostname.endsWith(".googleapis.com")
      )
        throw Error("업로드 주소를 확인할 수 없습니다.");
      session = url.href;
    }
    let offset = 0,
      retries = 0,
      check = true;
    while (!signal.aborted) {
      const end = Math.min(offset + 8 * 1024 * 1024, file.size);
      const blob = check ? new Blob() : await file.read(offset, end);
      if (!check && blob.size !== end - offset)
        throw Error("파일 읽기에 실패했습니다. 워커를 확인하세요.");
      const response = await fetch(session, {
        method: "PUT",
        headers: {
          Authorization: authorization,
          "Content-Type": "video/mp4",
          "Content-Range": check
            ? "bytes */" + file.size
            : "bytes " + offset + "-" + (end - 1) + "/" + file.size,
        },
        body: blob,
        signal,
      }).catch(() => null);
      if (!response || response.status === 429 || response.status >= 500) {
        if (signal.aborted) break;
        if (++retries > 5)
          throw Error(
            "네트워크가 불안정합니다. 이 창에서 전송을 재개할 수 있습니다.",
          );
        check = true;
        await delay(800 * 2 ** retries + Math.random() * 500);
        continue;
      }
      if (response.ok) {
        const value = (await response.json()) as { id: string };
        if (!value.id) throw Error("YouTube Studio에서 결과를 확인하세요.");
        complete = value.id;
        progress(100);
        return complete;
      }
      if (response.status === 308) {
        const range = response.headers.get("range"),
          n = range ? Number(range.split("-").pop()) + 1 : 0;
        if (!check && n <= offset)
          throw Error(
            "서버에서 전송 위치를 확인할 수 없습니다. 다시 시도하세요.",
          );
        offset = n;
        check = false;
        retries = 0;
        progress(Math.floor((offset * 100) / file.size));
        continue;
      }
      if ([404, 410].includes(response.status)) expired = true;
      throw Error(
        expired
          ? "세션 만료 · YouTube Studio에서 중복 여부를 확인하세요."
          : response.status === 401
            ? "Google에 다시 로그인해 전송을 재개하세요."
            : "전송이 중단되었습니다. 채널 권한과 할당량을 확인하세요.",
      );
    }
    throw Error("전송을 멈췄습니다. 같은 창에서 이어 올릴 수 있습니다.");
  };
}
