"use client";
import { useEffect, useState, useRef, FormEvent } from "react";
import { Upload, Plus, X, Link2, FileVideo, RefreshCw } from "lucide-react";
import {
  State,
  sourceFor,
  today,
  seconds,
  youtubeId,
  timestamp,
} from "./model";
import { delay, resumable, loadGoogle } from "./youtube";
export async function fingerprint(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  )
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("");
}
const errors: Record<string, string> = {
  NO_REFERENCE: "기준 음성 없음 · 수동으로 시차를 맞춰 주세요.",
  TOO_SHORT: "녹음이 너무 짧아 검토가 필요합니다.",
  DISCONTINUITY: "시간 오차가 일정하지 않습니다. 원본을 확인해 주세요.",
  PARTIAL_RECORDING: "일부 구간의 녹음이 없습니다.",
  LOW_CONFIDENCE: "파형 일치도가 낮습니다. 같은 합주인지 확인하세요.",
  INVALID_WAV: "16/24비트 PCM 또는 32비트 float WAV를 선택하세요.",
  DISK_FULL: "로컬 디스크 공간이 부족합니다.",
  NO_360_METADATA: "360° 정보가 없습니다. Studio 내보내기 설정을 확인하세요.",
  METADATA_CHANGED: "360° 정보가 바뀌어 업로드를 중지했습니다.",
  CLIPPING: "출력 음량이 너무 큽니다.",
  INVALID_FILE: "파일이 손상되었거나 인식되지 않습니다.",
  INTERRUPTED: "이전 작업이 중단되었습니다. 다시 시도하세요.",
  FFMPEG_ERROR: "FFmpeg 처리 실패",
  INVALID_VIDEO: "영상 스트림을 확인하세요.",
  MISSING_FILE: "기기에 파일이 없습니다.",
  VALIDATION_FAILED: "변환본의 영상 또는 음성 검사에 실패했습니다.",
};
type Job = {
  status: string;
  progress: number;
  surround?: boolean;
  proof?: object;
  size?: number;
  confidence?: number;
  reason?: string;
  error?: string;
  offset?: number;
  drift?: number;
  duration?: number;
  job?: string;
};
const labels: Record<string, string> = {
  pending: "대기 중",
  analyzing: "파형 분석 중",
  rendering: "외부 음원으로 교체 중",
  validating: "영상과 음성 검증 중",
  needs_review: "직접 확인 필요",
  analyzed: "동기화 완료 · 승인 대기",
  ready: "음성 교체 완료",
  failed: "처리 실패",
};
async function local(route: string, id: string, body?: object, params = "") {
  const token = sessionStorage.bandToken;
  if (!token)
    throw Error("이 기기의 밴드 설정에서 워커 연결 키를 입력해 주세요.");
  const r = await fetch(
    "http://127.0.0.1:43128/" + route + "?id=" + id + params,
    {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: body instanceof Blob ? body : JSON.stringify(body || {}),
    },
  ).catch(() => null);
  if (!r)
    throw Error(
      "이 컴퓨터에서 로컬 워커를 실행하고 브라우저의 로컬 네트워크 접근을 허용하세요.",
    );
  if (r.status === 403)
    throw Error("워커 연결 키 또는 사이트 주소가 일치하지 않습니다.");
  if (!r.ok) {
    const code = ((await r.json()) as { error: string }).error;
    throw Error(errors[code] || code);
  }
  return r;
}
export default function Uploader({
  state,
  save,
  lock,
  done,
  drop,
  account,
}: {
  state: State;
  save: (v: object) => Promise<State>;
  lock: (v: boolean) => void;
  done: (msg: string) => void;
  drop?: File;
  account: () => void;
}) {
  const [fileMode, mode] = useState(!!drop),
    [video, setVideo] = useState(drop),
    [ext, external] = useState(false),
    [wav, setWav] = useState<File>(),
    [surround, sphere] = useState(false);
  const [title, titleSet] = useState(drop?.name.replace(/\.mp4$/i, "") || ""),
    [url, setURL] = useState(""),
    [busy, b] = useState(""),
    [error, err] = useState(""),
    [job, setJob] = useState<Job>(),
    [progress, pct] = useState(0),
    [offset, shift] = useState("0"),
    [drift, rate] = useState("0"),
    [preview, audio] = useState(""),
    [duration, dur] = useState(0);
  const [tracks, lines] = useState([{ title: "", time: "00:00" }]),
    [id, setId] = useState(""),
    [posted, post] = useState(""),
    [retry, retrySet] = useState(false);
  const uploader = useRef(resumable()),
    cancel = useRef<AbortController | null>(null);
  useEffect(() => {
    if (state.google && fileMode) loadGoogle();
  }, [state.google, fileMode]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  useEffect(() => {
    dur(0);
    if (!video) return;
    const v = document.createElement("video"),
      u = URL.createObjectURL(video);
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) dur(Math.ceil(v.duration));
    };
    v.src = u;
    return () => {
      v.onloadedmetadata = null;
      URL.revokeObjectURL(u);
    };
  }, [video]);
  function reset() {
    setURL("");
    setId("");
    setJob(undefined);
    audio("");
    post("");
    err("");
    retrySet(false);
    uploader.current = resumable();
  }
  async function run(label: string, fn: () => Promise<void>) {
    err("");
    b(label);
    pct(0);
    lock(true);
    try {
      await fn();
    } catch (e) {
      err((e as Error).message);
    } finally {
      b("");
      lock(false);
    }
  }
  async function poll(key: string, action: string, data?: object) {
    if (action === "analyze") {
      audio("");
      retrySet(false);
      uploader.current = resumable();
    }
    let result: Job = await (await local(action, key, data)).json();
    while (true) {
      setJob(result);
      pct(result.progress);
      b(labels[result.status]);
      if (result.status === "failed")
        throw Error(errors[result.error!] || result.error);
      if (
        !["pending", "analyzing", "rendering", "validating"].includes(
          result.status,
        )
      )
        break;
      await delay(1000);
      result = await (await local("status", key)).json();
    }
    shift(String(result.offset ?? 0));
    rate(String(result.drift ?? 0));
    if (result.status === "ready") sphere(!!result.surround);
  }
  function analyze(restore = false) {
    run("로컬 파일 연결 중", async () => {
      let key = id;
      if (restore) {
        key = localStorage.lastBandJob;
        setVideo(undefined);
        setWav(undefined);
        setId(key);
        return poll(key, "status");
      }
      if (!key) {
        sourceFor(video, true, wav);
        await local("ping", "");
        key = crypto.randomUUID();
        let sum = 0;
        for (const [kind, file] of [
          ["mp4", video!],
          ["wav", wav!],
        ] as const) {
          for (let i = 0; i < file.size; i += 8388608) {
            const part = file.slice(i, i + 8388608);
            await local(
              "chunk",
              key,
              part,
              "&start=" + i + "&total=" + file.size + "&kind=" + kind,
            );
            sum += part.size;
            pct(Math.round((100 * sum) / (video!.size + wav!.size)));
          }
        }
        localStorage.lastBandJob = key;
        setId(key);
      }
      await poll(key, "analyze");
    });
  }
  function listen(where: number) {
    run("미리듣기 준비 중", async () => {
      const r = await local("preview", id, {
        offset: +offset,
        drift: +drift,
        where,
      });
      audio(URL.createObjectURL(await r.blob()));
    });
  }
  function approve() {
    run("음원 교체 중", async () => {
      await poll(id, "render", {
        offset: +offset,
        drift: +drift,
        surround,
        approved: true,
      });
    });
  }
  function pick(type: string, f?: File) {
    reset();
    if (type === "mp4") {
      setVideo(f);
      if (f && !title) titleSet(f.name.replace(/\.mp4$/i, ""));
    } else setWav(f);
  }
  function zone(kind: "mp4" | "wav", f?: File) {
    return (
      <label
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) pick(kind, e.dataTransfer.files[0]);
        }}
      >
        <Upload />
        {f?.name || kind.toUpperCase() + " 파일 선택 또는 끌어놓기"}
        <small>
          {f
            ? Math.ceil(f.size / 1048576) +
              " MB" +
              (kind === "mp4" && duration ? " · " + timestamp(duration) : "")
            : kind === "mp4"
              ? "Insta360 Studio에서 내보낸 영상"
              : "같은 합주의 별도 녹음 · 48kHz 권장"}
        </small>
        <input
          type="file"
          hidden
          accept={"." + kind}
          onChange={(e) => pick(kind, e.target.files?.[0])}
        />
      </label>
    );
  }
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const values = Object.fromEntries(new FormData(ev.currentTarget));
    run("등록 중", async () => {
      const chapters = tracks
        .filter((t) => t.title.trim())
        .map((t) => ({ title: t.title, second: seconds(t.time) }))
        .sort((a, b) => a.second - b.second);
      const length = fileMode
        ? Math.ceil(ext ? job?.duration || 0 : duration)
        : 0;
      if (length && chapters.some((c) => c.second >= length))
        throw Error("영상 길이를 벗어난 곡이 있습니다.");
      let videoId = posted || youtubeId(url);
      if (fileMode && !posted && !(ext && job?.proof && !state.google)) {
        if (!ext) sourceFor(video);
        if (ext && !job?.proof) throw Error("먼저 음원을 확인하고 교체하세요.");
        if (!state.google)
          throw Error("관리자 설정에서 Google OAuth를 연결하세요.");
        const source = ext
          ? {
              size: job!.size!,
              read: async (start: number, end: number) =>
                local("slice", id, { start, end }).then((r) => r.blob()),
            }
          : {
              size: video!.size,
              read: async (a: number, b: number) => video!.slice(a, b),
            };
        const c = new AbortController();
        cancel.current = c;
        const key =
          "uploaded-" +
          (await fingerprint(
            ext ? job!.job! : video!.name + video!.lastModified + video!.size,
          ));
        videoId = localStorage.getItem(key) || "";
        if (!videoId) {
          b("YouTube 비공개 업로드");
          retrySet(true);
          videoId = await uploader.current(
            state.google,
            title,
            source,
            pct,
            c.signal,
          );
          localStorage.setItem(key, videoId);
        }
        post(videoId);
        cancel.current = null;
      }
      if (!videoId) throw Error("올바른 YouTube 링크를 입력하세요.");
      await save({
        ...values,
        title,
        kind: "session",
        video: videoId,
        chapters,
        surround,
        image: 0,
        duration: length || undefined,
        proof: fileMode && ext ? job?.proof : undefined,
      });
      done(
        fileMode
          ? "비공개 영상 등록 완료 · YouTube 처리 후 재생을 확인하세요."
          : "합주 영상을 등록했습니다.",
      );
    });
  }
  const ready = job?.status === "ready";
  return (
    <form className="stack" onSubmit={submit}>
      <fieldset disabled={!!busy || !!posted} className="stack">
        <div className="tabs">
          {["YouTube 링크", "영상 파일"].map((s, i) => (
            <button
              key={s}
              type="button"
              className={fileMode === !!i ? "on" : ""}
              onClick={() => {
                mode(!!i);
                reset();
              }}
            >
              {i ? <FileVideo size={17} /> : <Link2 size={17} />}
              {s}
            </button>
          ))}
        </div>
        {fileMode ? (
          <>
            {zone("mp4", video)}
            <label className="check">
              <input
                type="checkbox"
                checked={surround}
                onChange={(e) => {
                  sphere(e.target.checked);
                  reset();
                }}
              />
              360° 영상
            </label>
            <label>
              녹음 방식
              <select
                value={ext ? "external" : "embedded"}
                onChange={(e) => {
                  external(e.target.value === "external");
                  reset();
                }}
              >
                <option value="embedded">내장/직결 음성 사용</option>
                <option value="external">별도 녹음 파일 사용</option>
              </select>
            </label>
            {ext && (
              <div className="stack sync">
                {zone("wav", wav)}
                <small>
                  이 컴퓨터의 로컬 워커에서만 처리합니다. MP4와 WAV 원본은
                  사이트로 보내지 않습니다.
                </small>
                {!state.owner ? (
                  <p>외부 음원 교체는 관리자 컴퓨터에서 가능합니다.</p>
                ) : (
                  <>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => analyze()}
                    >
                      <RefreshCw size={16} />
                      {job ? "분석 재시도" : "자동 동기화"}
                    </button>
                    {typeof window !== "undefined" &&
                      localStorage.lastBandJob &&
                      !job && (
                        <button
                          type="button"
                          className="link"
                          onClick={() => analyze(true)}
                        >
                          이 기기의 마지막 작업 복구
                        </button>
                      )}
                    {job && (
                      <>
                        <b>{labels[job.status]}</b>
                        {ready && (
                          <>
                            <small>
                              결과 파일은 이 컴퓨터의 .band-worker 폴더에
                              저장됩니다. {job.job}.mp4
                            </small>
                            {!state.google && (
                              <label>
                                직접 올린 결과 영상의 YouTube 링크
                                <input
                                  required
                                  value={url}
                                  onChange={(e) => setURL(e.target.value)}
                                  placeholder="https://youtu.be/…"
                                />
                              </label>
                            )}
                          </>
                        )}
                        {job.reason && (
                          <p>{errors[job.reason] || job.reason}</p>
                        )}
                        {job.confidence !== undefined && (
                          <>
                            <small>
                              신뢰도 {Math.round(100 * job.confidence)}% ·{" "}
                              {timestamp(Math.floor(job.duration || 0))}
                            </small>
                            <div className="flex">
                              <label>
                                시차 (ms)
                                <input
                                  type="number"
                                  step="any"
                                  value={offset}
                                  disabled={ready}
                                  onChange={(e) => {
                                    shift(e.target.value);
                                    audio("");
                                  }}
                                />
                              </label>
                              <label>
                                드리프트 (ppm)
                                <input
                                  type="number"
                                  step="any"
                                  value={drift}
                                  disabled={ready}
                                  onChange={(e) => {
                                    rate(e.target.value);
                                    audio("");
                                  }}
                                />
                              </label>
                            </div>
                            {!ready && (
                              <>
                                <small>
                                  양수는 외부 음성을 늦춥니다. 왼쪽은 기준 음성,
                                  오른쪽은 외부 녹음입니다. 기준 음성이 없으면
                                  외부 녹음만 재생합니다.
                                </small>
                                <div className="flex">
                                  {["시작", "중간", "끝"].map((s, i) => (
                                    <button
                                      className="smallbtn"
                                      type="button"
                                      key={s}
                                      onClick={() => listen(i / 2)}
                                    >
                                      {s} 듣기
                                    </button>
                                  ))}
                                </div>
                                {preview && (
                                  <audio src={preview} controls autoPlay />
                                )}
                                <button
                                  className="secondary"
                                  type="button"
                                  onClick={approve}
                                  disabled={
                                    !offset ||
                                    !drift ||
                                    (!!job.reason && !preview)
                                  }
                                >
                                  확인 후 음원 교체
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            )}
            {!state.google && (
              <div className="hint">
                자동 전송에는 관리자 채널 연결이 필요합니다.{" "}
                <button type="button" className="link" onClick={account}>
                  밴드 설정
                </button>
                에서 연결하거나{" "}
                <a
                  className="link"
                  href="https://studio.youtube.com"
                  target="_blank"
                  rel="noreferrer"
                >
                  YouTube Studio
                </a>
                에 직접 올린 뒤 링크를 등록하세요.
              </div>
            )}
          </>
        ) : (
          <>
            <label>
              YouTube 링크
              <input
                type="text"
                inputMode="url"
                required
                value={url}
                onChange={(e) => setURL(e.target.value)}
                placeholder="https://youtu.be/…"
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={surround}
                onChange={(e) => sphere(e.target.checked)}
              />
              360° 영상
            </label>
          </>
        )}
      </fieldset>
      <fieldset className="stack" disabled={!!busy}>
        <label>
          합주 제목
          <input
            required
            value={title}
            maxLength={100}
            onChange={(e) => titleSet(e.target.value)}
            placeholder="12월 정기 합주"
          />
        </label>
        <div className="flex">
          <label>
            날짜
            <input type="date" name="date" required defaultValue={today()} />
          </label>
          <label>
            장소
            <input
              required
              name="venue"
              placeholder="합주실 이름"
              maxLength={100}
            />
          </label>
        </div>
        <div className="secTitle">
          <b>세트리스트</b>
          <button
            type="button"
            className="link"
            onClick={() => lines([...tracks, { time: "", title: "" }])}
          >
            <Plus size={16} />곡 추가
          </button>
        </div>
        {tracks.map((c, i) => (
          <div key={i} className="flex track">
            <input
              placeholder="00:00"
              aria-label="시작 시간"
              value={c.time}
              onChange={(e) =>
                lines(
                  tracks.map((x, j) =>
                    j === i ? { ...x, time: e.target.value } : x,
                  ),
                )
              }
            />
            <input
              placeholder="곡명"
              aria-label="곡명"
              maxLength={100}
              value={c.title}
              onChange={(e) =>
                lines(
                  tracks.map((x, j) =>
                    j === i ? { ...x, title: e.target.value } : x,
                  ),
                )
              }
            />
            <button
              type="button"
              className="icon"
              aria-label="곡 삭제"
              onClick={() => lines(tracks.filter((_, j) => i !== j))}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <small>
          비공개 영상은 YouTube 시청 권한도 필요합니다. 일부 공개 링크는 외부로
          전달될 수 있습니다. 커버곡은 재생이 제한될 수 있습니다.
        </small>
        <label className="check">
          <input type="checkbox" required />
          멤버의 촬영·녹음·공유 동의와 권리를 확인했습니다.
        </label>
      </fieldset>
      {error && <p className="error">{error}</p>}
      {posted && <small>전송한 영상 ID · {posted}</small>}
      {busy ? (
        <>
          <small>
            {busy} {progress}%
          </small>
          <progress value={progress} max={100} />
          {cancel.current && (
            <button
              type="button"
              className="secondary"
              onClick={() => cancel.current?.abort()}
            >
              전송 일시 중지
            </button>
          )}
        </>
      ) : (
        <button
          className="primary full"
          disabled={fileMode && ((!state.google && !ready) || (ext && !ready))}
        >
          {fileMode && state.google && !posted
            ? retry
              ? "전송 재시도"
              : "YouTube 비공개 업로드 및 등록"
            : "영상 등록"}
        </button>
      )}
    </form>
  );
}
