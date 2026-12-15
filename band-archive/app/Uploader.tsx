"use client";
import { useEffect, useState, useRef, FormEvent } from "react";
import { Upload, Plus, X, Link2, FileVideo, RefreshCw } from "lucide-react";
import {
  State,
  type Entry,
  sourceFor,
  today,
  seconds,
  youtubeId,
  timestamp,
} from "./model";
import { delay, resumable, loadGoogle, UncertainUpload } from "./youtube";
import {
  copyPair,
  mediaId,
  recall,
  remember,
  checkContainer,
  requireWorkerVersion,
  readWorkerKey,
  setWorkerKey,
  type Copies,
} from "./transfer";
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
  TOOL_UNAVAILABLE: "FFmpeg와 ffprobe 설치를 확인하세요.",
  METADATA_REVIEW:
    "영상의 360° 정보를 안전하게 보존할 수 없습니다. 내보내기 설정을 확인하세요.",
  INPUT_CHANGED: "기기에 저장한 원본이 변경됐습니다. 파일을 다시 선택하세요.",
  AUDIO_LEVEL: "외부 녹음의 음량을 확인하세요. 신호가 너무 작거나 없습니다.",
  INVALID_TIMING: "보정할 시차와 드리프트가 올바르지 않습니다.",
  NOT_READY: "출력 영상을 다시 검사하고 있습니다. 잠시 뒤 이어서 보내세요.",
  CHUNK_MISMATCH:
    "저장된 사본이 선택한 파일과 다릅니다. 새 작업으로 시작하세요.",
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
  copies?: Copies;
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
  copying: "로컬 파일 복사 중",
  pending: "대기 중",
  analyzing: "파형 분석 중",
  rendering: "외부 음원으로 교체 중",
  validating: "영상과 음성 검증 중",
  needs_review: "직접 확인 필요",
  analyzed: "동기화 완료 · 승인 대기",
  ready: "음성 교체 완료",
  failed: "처리 실패",
};
class WorkerError extends Error {
  code: string;
  constructor(code: string) {
    super(errors[code] || "로컬 워커 처리 실패 · " + code);
    this.code = code;
  }
}
async function local(
  route: string,
  id: string,
  body?: object,
  params = "",
  signal?: AbortSignal,
  attempt = 0,
): Promise<Response> {
  const token = readWorkerKey();
  if (!token)
    throw Error("이 기기의 밴드 설정에서 워커 연결 키를 입력해 주세요.");
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = window.setTimeout(abort, 90000);
  const r = await fetch(
    "http://127.0.0.1:43128/" + route + "?id=" + id + params,
    {
      method: "POST",
      signal: controller.signal,
      redirect: "error",
      headers: { Authorization: "Bearer " + token },
      body: body instanceof Blob ? body : JSON.stringify(body || {}),
    },
  )
    .catch(() => null)
    .finally(() => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    });
  signal?.throwIfAborted();
  // Worker chunk writes accept duplicate bytes at the same offset. Do not
  // retry an analysis or render request when its result is unknown.
  if (
    (!r || r.status >= 500) &&
    attempt < 3 &&
    ["chunk", "slice", "status"].includes(route)
  ) {
    await delay(400 * 2 ** attempt, signal);
    return local(route, id, body, params, signal, attempt + 1);
  }
  if (!r)
    throw Error(
      "이 컴퓨터에서 로컬 워커를 실행하고 브라우저의 로컬 네트워크 접근을 허용하세요.",
    );
  if (r.status === 403)
    throw Error("워커 연결 키 또는 사이트 주소가 일치하지 않습니다.");
  if (!r.ok) {
    const code = ((await r.json()) as { error: string }).error;
    throw new WorkerError(code);
  }
  return r;
}
export async function checkWorker(key: string) {
  if (!/^[\w-]{43}$/.test(key)) throw Error("pair.key 파일을 확인하세요.");
  const response = await fetch("http://127.0.0.1:43128/ping", {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  }).catch(() => null);
  if (!response?.ok)
    throw Error("로컬 워커를 실행하고 사이트 주소와 연결 키를 확인해 주세요.");
  requireWorkerVersion(await response.json());
}
export default function Uploader({
  edit,
  state,
  save,
  lock,
  done,
  drop,
  dropWav,
  account,
}: {
  edit?: Entry;
  state: State;
  save: (v: object) => Promise<State>;
  lock: (v: boolean) => void;
  done: (msg: string) => void;
  drop?: File;
  dropWav?: File;
  account: () => void;
}) {
  const [fileMode, mode] = useState(!!(drop || dropWav)),
    [video, setVideo] = useState(drop),
    [ext, external] = useState(!!dropWav),
    [wav, setWav] = useState<File | undefined>(dropWav),
    [surround, sphere] = useState(false);
  const [title, titleSet] = useState(
      edit?.title ?? drop?.name.replace(/\.mp4$/i, "").slice(0, 100) ?? "",
    ),
    [url, setURL] = useState(""),
    [busy, b] = useState(""),
    [error, err] = useState(""),
    [job, setJob] = useState<Job>(),
    [progress, pct] = useState(0),
    [offset, shift] = useState("0"),
    [drift, rate] = useState("0"),
    [preview, audio] = useState(""),
    [duration, dur] = useState(0);
  const [tracks, lines] = useState(
      edit?.chapters?.map((c) => ({
        title: c.title,
        time: timestamp(c.second),
      })) ?? [{ title: "", time: "00:00" }],
    ),
    [id, setId] = useState(""),
    [posted, post] = useState(""),
    [retry, retrySet] = useState(false);
  const [uncertain, setUncertain] = useState(false),
    [manual, manualUpload] = useState(false),
    [last, lastJob] = useState(() => recall("lastBandJob")),
    [canPause, setCanPause] = useState(false),
    [hashProgress, hashed] = useState(0),
    [hashError, hashFailure] = useState(""),
    [retryHash, hashAgain] = useState(0);
  const [mp4Id, mp4Key] = useState<{ file: File; key: string }>(),
    [wavId, wavKey] = useState<{ file: File; key: string }>();
  const ready = job?.status === "ready";
  const mp4KeyValue = mp4Id?.file === video ? mp4Id?.key : undefined;
  const wavKeyValue = wavId?.file === wav ? wavId?.key : undefined;
  const needsHash = !!(
    fileMode &&
    video &&
    !id &&
    (ext ? wav && state.owner : state.google) &&
    (!mp4KeyValue || (ext && !wavKeyValue))
  );
  const copied = useRef<{ key: string; id: string } | null>(null);
  const running = useRef(false);
  const uploader = useRef(resumable()),
    cancel = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => cancel.current?.abort();
  }, []);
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
  useEffect(() => {
    if (!needsHash || !video) return;
    const controller = new AbortController();
    const { signal } = controller;
    const total = video.size + (ext ? wav!.size : 0);
    const update = (n: number) => {
      if (!signal.aborted) hashed(Math.floor((n * 100) / total));
    };
    async function prepare(file: File) {
      sourceFor(file, ext, wav);
      await checkContainer(file, "mp4");
      if (ext && wav) await checkContainer(wav, "wav");
      const key = mp4KeyValue ?? (await mediaId(file, update, signal));
      if (ext && wav && !wavKeyValue) {
        const value = await mediaId(wav, (n) => update(file.size + n), signal);
        if (!signal.aborted) wavKey({ file: wav, key: value });
      }
      if (!signal.aborted) mp4Key({ file, key });
    }
    prepare(video).catch((e) => {
      if (!signal.aborted) hashFailure((e as Error).message);
    });
    return () => controller.abort();
  }, [video, wav, ext, needsHash, retryHash, mp4KeyValue, wavKeyValue]);
  useEffect(() => {
    if (!busy && !retry) return;
    const warn = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, retry]);
  function reset() {
    hashed(0);
    hashFailure("");
    setURL("");
    setId("");
    setJob(undefined);
    audio("");
    post("");
    err("");
    retrySet(false);
    manualUpload(false);
    setUncertain(false);
    uploader.current = resumable();
  }
  async function run(
    label: string,
    fn: (signal: AbortSignal) => Promise<void>,
    pausable = true,
  ) {
    if (running.current) return;
    running.current = true;
    const controller = new AbortController();
    cancel.current = pausable ? controller : null;
    setCanPause(pausable);
    err("");
    b(label);
    pct(0);
    lock(true);
    try {
      await fn(controller.signal);
    } catch (e) {
      if (e instanceof UncertainUpload) setUncertain(true);
      err(
        controller.signal.aborted
          ? label === "등록 중"
            ? "전송을 일시 중지했습니다. 이 창에서 이어서 보낼 수 있습니다."
            : label === "로컬 파일 연결 중"
              ? "연결을 멈췄습니다. 자동 동기화를 누르면 저장된 위치에서 이어집니다."
              : "화면에서 대기를 멈췄습니다. 워커에 요청한 처리는 계속됩니다."
          : (e as Error).message,
      );
    } finally {
      running.current = false;
      cancel.current = null;
      b("");
      lock(false);
    }
  }
  async function status(
    key: string,
    signal: AbortSignal,
    action = "status",
    data?: object,
    onUpdate?: (result: Job) => void,
  ) {
    let result: Job = await (await local(action, key, data, "", signal)).json();
    while (true) {
      onUpdate?.(result);
      if (result.status === "failed")
        throw new WorkerError(result.error || "PROCESSING_ERROR");
      if (
        !["pending", "analyzing", "rendering", "validating"].includes(
          result.status,
        )
      )
        return result;
      await delay(1000, signal);
      result = await (await local("status", key, undefined, "", signal)).json();
    }
  }
  async function poll(
    key: string,
    action: string,
    signal: AbortSignal,
    data?: object,
    restored = false,
  ) {
    if (action === "analyze") {
      audio("");
      retrySet(false);
      uploader.current = resumable();
    }
    const result = await status(key, signal, action, data, (item) => {
      setJob(item);
      pct(item.progress);
      b(labels[item.status] || "워커 상태 확인 중");
    });
    if (result.status === "copying") {
      setId("");
      setJob(undefined);
      throw Error(
        "복사 중이던 MP4와 WAV를 다시 선택하면 확인한 위치부터 이어서 복사합니다.",
      );
    }
    shift(String(result.offset ?? 0));
    rate(String(result.drift ?? 0));
    if (result.status === "ready") {
      if (!restored && video && !!result.surround !== surround) {
        setJob({ ...result, status: "analyzed", proof: undefined });
        err(
          "360° 설정이 달라졌습니다. 음원 교체를 다시 승인하여 영상을 검증하세요.",
        );
      } else sphere(!!result.surround);
    }
  }
  function analyze(restore = false) {
    run("로컬 파일 연결 중", async (signal) => {
      requireWorkerVersion(
        await (await local("ping", "", undefined, "", signal)).json(),
      );
      let key = id;
      if (restore) {
        key = last;
        reset();
        dur(0);
        setVideo(undefined);
        setWav(undefined);
        setId(key);
        return poll(key, "status", signal, undefined, true);
      }
      if (!key) {
        sourceFor(video, true, wav);
        if (!mp4KeyValue || !wavKeyValue)
          throw Error("파일 확인이 끝날 때까지 기다려 주세요.");
        const pairKey = "band-copy-" + mp4KeyValue + "-" + wavKeyValue;
        key =
          copied.current?.key === pairKey ? copied.current.id : recall(pairKey);
        let copies: Copies = {};
        if (key) {
          try {
            const saved: Job = await (
              await local("status", key, undefined, "", signal)
            ).json();
            copies = saved.copies || {};
            if (saved.status !== "copying" && saved.status) {
              setId(key);
              remember("lastBandJob", key);
              lastJob(key);
              if (saved.status !== "failed") return poll(key, "status", signal);
            }
          } catch (e) {
            if (!(e instanceof WorkerError && e.code === "MISSING_FILE"))
              throw e;
            key = "";
          }
        }
        if (!key) key = crypto.randomUUID();
        copied.current = { key: pairKey, id: key };
        remember(pairKey, key);
        remember("lastBandJob", key);
        lastJob(key);
        b("이 컴퓨터에 원본 복사 중");
        await copyPair(
          { mp4: video!, wav: wav! },
          copies,
          async (kind, part, start, total) => {
            await local(
              "chunk",
              key,
              part,
              "&start=" + start + "&total=" + total + "&kind=" + kind,
              signal,
            );
          },
          pct,
          signal,
        );
        setId(key);
      }
      await poll(key, "analyze", signal);
    });
  }
  function listen(where: number) {
    run("미리듣기 준비 중", async (signal) => {
      const r = await local(
        "preview",
        id,
        { offset: +offset, drift: +drift, where },
        "",
        signal,
      );
      audio(URL.createObjectURL(await r.blob()));
    });
  }
  function approve() {
    run("음원 교체 중", async (signal) => {
      await poll(id, "render", signal, {
        offset: +offset,
        drift: +drift,
        surround,
        approved: true,
      });
    });
  }
  function pick(kind: "mp4" | "wav", files: FileList | null) {
    if (!files?.length || busy || posted) return;
    const all = Array.from(files);
    const mp4 = all.find((f) => /\.mp4$/i.test(f.name)),
      sound = all.find((f) => /\.wav$/i.test(f.name));
    if (
      all.length > 2 ||
      (all.length === 2 && !(mp4 && sound)) ||
      (all.length === 1 && !(kind === "mp4" ? mp4 : sound))
    ) {
      err(
        "MP4 한 개와 별도 녹음용 WAV 한 개를 선택하거나, 해당 칸에 파일을 하나씩 넣어 주세요.",
      );
      return;
    }
    if (all.some((f) => !f.size)) {
      err("빈 파일은 선택할 수 없습니다.");
      return;
    }
    reset();
    if (mp4) {
      if (!title || title === video?.name.replace(/\.mp4$/i, "").slice(0, 100))
        titleSet(mp4.name.replace(/\.mp4$/i, "").slice(0, 100));
      dur(0);
      setVideo(mp4);
    }
    if (sound) {
      setWav(sound);
      external(true);
    }
  }
  function zone(kind: "mp4" | "wav", f?: File) {
    return (
      <label
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          pick(kind, e.dataTransfer.files);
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
              ? "Studio에서 내보낸 MP4 · WAV와 함께 놓아도 됩니다"
              : "같은 합주의 별도 녹음 · 48kHz 권장"}
        </small>
        <input
          type="file"
          hidden
          accept={kind === "mp4" ? ".mp4,.wav" : ".wav"}
          multiple={kind === "mp4"}
          onChange={(e) => {
            pick(kind, e.target.files);
            e.target.value = "";
          }}
        />
      </label>
    );
  }
  const manualResult = !!(
    fileMode &&
    ext &&
    ready &&
    (!state.google || manual)
  );
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const values = Object.fromEntries(new FormData(ev.currentTarget));
    const automatic = fileMode && !manualResult && !posted;
    run(
      "등록 중",
      async (signal) => {
        const chapters = tracks
          .filter((t) => t.title.trim())
          .map((t) => ({ title: t.title.trim(), second: seconds(t.time) }))
          .sort((a, b) => a.second - b.second);
        const length = fileMode
          ? Math.ceil(ext ? job?.duration || 0 : duration)
          : 0;
        if (!title.trim() || !String(values.venue || "").trim())
          throw Error("합주 제목과 장소를 입력하세요.");
        if (automatic && /[<>]/.test(title))
          throw Error("YouTube 영상 제목에 꺾쇠 기호를 사용할 수 없습니다.");
        if (
          chapters.some((c, i) => i > 0 && c.second === chapters[i - 1].second)
        )
          throw Error("세트리스트에서 겹치는 시작 시간을 수정하세요.");
        if (length && chapters.some((c) => c.second >= length))
          throw Error("영상 길이를 벗어난 곡이 있습니다.");
        if (edit) {
          if (edit.duration && chapters.some((c) => c.second >= edit.duration!))
            throw Error("영상 길이를 벗어난 곡이 있습니다.");
          await save({
            ...values,
            title: title.trim(),
            kind: "editSession",
            id: edit.id,
            chapters,
          });
          done("합주 정보를 수정했습니다.");
          return;
        }
        let videoId = posted || youtubeId(url);
        if (automatic) {
          if (!ext) sourceFor(video);
          if (ext && (!ready || !job.proof || !job.job || !job.size))
            throw Error("먼저 음원을 확인하고 교체하세요.");
          if (!state.google)
            throw Error("관리자 설정에서 Google OAuth를 연결하세요.");
          const hash = ext ? job!.job : mp4KeyValue;
          if (!hash) throw Error("영상 확인을 마친 뒤 다시 눌러 주세요.");
          const key =
            "band-uploaded-" +
            state.google +
            "-" +
            (ext ? "ext-" : "mp4-") +
            hash;
          const source = ext
            ? {
                fingerprint: hash,
                size: job!.size!,
                read: async (
                  start: number,
                  end: number,
                  abort: AbortSignal,
                ) => {
                  const slice = async () =>
                    local(
                      "slice",
                      id,
                      { start, end, job: hash },
                      "",
                      abort,
                    ).then((r) => r.blob());
                  try {
                    return await slice();
                  } catch (e) {
                    if (!(e instanceof WorkerError && e.code === "NOT_READY"))
                      throw e;
                    b("워커 출력 다시 확인 중");
                    const valid = await status(id, abort);
                    if (valid.status !== "ready" || valid.job !== hash)
                      throw Error(
                        "워커 결과가 변경됐습니다. 작업을 다시 확인하세요.",
                      );
                    b("YouTube 비공개 업로드");
                    return slice();
                  }
                },
              }
            : {
                fingerprint: hash,
                size: video!.size,
                read: async (a: number, b: number) => video!.slice(a, b),
              };
          videoId = youtubeId(recall(key));
          if (!videoId) {
            b("YouTube 비공개 업로드");
            retrySet(true);
            videoId = await uploader.current(
              state.google,
              title.trim(),
              source,
              pct,
              signal,
            );
            remember(key, videoId);
          }
          post(videoId);
          retrySet(false);
          cancel.current = null;
          setCanPause(false);
        }
        if (!videoId) throw Error("올바른 YouTube 링크를 입력하세요.");
        if (
          state.entries.some((e) => e.kind === "session" && e.video === videoId)
        )
          throw Error(
            "이미 등록된 합주 영상입니다. 합주 영상 목록에서 확인하세요.",
          );
        b("합주 기록 저장 중");
        await save({
          ...values,
          title: title.trim(),
          kind: "session",
          video: videoId,
          chapters,
          surround,
          image: 0,
          duration: length || undefined,
          proof: fileMode && ext ? job?.proof : undefined,
        });
        done(
          fileMode && !manualResult
            ? "비공개 영상 등록 완료 · YouTube 처리 후 재생을 확인하세요."
            : "합주 영상을 등록했습니다.",
        );
      },
      automatic,
    );
  }
  return (
    <form className="stack" onSubmit={submit}>
      <fieldset
        hidden={!!edit}
        disabled={!!edit || !!busy || !!posted}
        className="stack"
        style={edit ? { display: "none" } : undefined}
      >
        <div className="tabs">
          {["YouTube 링크", "영상 파일"].map((s, i) => (
            <button
              key={s}
              type="button"
              className={fileMode === !!i ? "on" : ""}
              onClick={() => {
                if (fileMode !== !!i) {
                  mode(!!i);
                  reset();
                }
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
            {needsHash &&
              (hashError ? (
                <>
                  <p className="error">{hashError}</p>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      hashed(0);
                      hashFailure("");
                      hashAgain((n) => n + 1);
                    }}
                  >
                    파일 다시 확인
                  </button>
                </>
              ) : (
                <>
                  <small>파일 중복 확인 중 · {hashProgress}%</small>
                  <progress value={hashProgress} max={100} />
                </>
              ))}
            <label className="check">
              <input
                type="checkbox"
                checked={surround}
                onChange={(e) => {
                  sphere(e.target.checked);
                  if (!ext) return;
                  setURL("");
                  audio("");
                  retrySet(false);
                  setUncertain(false);
                  manualUpload(false);
                  err("");
                  uploader.current = resumable();
                  if (ready)
                    setJob({ ...job, status: "analyzed", proof: undefined });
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
                    {!busy &&
                      typeof window !== "undefined" &&
                      !readWorkerKey() && (
                        <label>
                          이 탭에서 워커 연결
                          <input
                            type="file"
                            accept=".key"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              if (!file) return;
                              run(
                                "워커 연결 확인 중",
                                async () => {
                                  if (file.size > 128)
                                    throw Error("pair.key 파일을 확인하세요.");
                                  const key = (await file.text()).trim();
                                  await checkWorker(key);
                                  await save({
                                    kind: "settings",
                                    samples: state.samples,
                                    google: state.google,
                                    workerKey: await fingerprint(key),
                                  });
                                  setWorkerKey(key);
                                },
                                false,
                              );
                            }}
                          />
                          <small>
                            이 컴퓨터에서 워커를 실행하고 pair.key를 선택하세요.
                            기존 등록 키가 있으면 교체됩니다.
                          </small>
                        </label>
                      )}
                    <button
                      className="secondary"
                      type="button"
                      disabled={needsHash || (!id && (!video || !wav))}
                      onClick={() => analyze()}
                    >
                      <RefreshCw size={16} />
                      {job ? "분석 재시도" : "자동 동기화"}
                    </button>
                    {last && !job && !video && !wav && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => analyze(true)}
                      >
                        이 기기의 마지막 작업 복구
                      </button>
                    )}
                    {id &&
                      !ready &&
                      !["analyzed", "needs_review", "failed"].includes(
                        job?.status || "",
                      ) && (
                        <button
                          type="button"
                          className="link"
                          onClick={() =>
                            run("작업 상태 확인 중", (s) =>
                              poll(id, "status", s),
                            )
                          }
                        >
                          진행 중인 작업 다시 확인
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
                            {state.google && (
                              <label className="check">
                                <input
                                  type="checkbox"
                                  checked={manual}
                                  onChange={(e) =>
                                    manualUpload(e.target.checked)
                                  }
                                />
                                이미 YouTube에 올린 결과 영상 연결
                              </label>
                            )}
                            {manualResult && (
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
                                  disabled={
                                    !["analyzed", "needs_review"].includes(
                                      job.status,
                                    )
                                  }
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
                                  disabled={
                                    !["analyzed", "needs_review"].includes(
                                      job.status,
                                    )
                                  }
                                  onChange={(e) => {
                                    rate(e.target.value);
                                    audio("");
                                  }}
                                />
                              </label>
                            </div>
                            {["needs_review", "analyzed"].includes(
                              job.status,
                            ) && (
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
            {!state.owner && (
              <small>
                멤버는 YouTube에 직접 올린 영상의 링크를 등록할 수 있습니다.
                파일 자동 전송은 관리자만 사용할 수 있습니다.
              </small>
            )}
            {!state.google && state.owner && (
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
            <input
              type="date"
              name="date"
              required
              defaultValue={edit?.date ?? today()}
            />
          </label>
          <label>
            장소
            <input
              required
              name="venue"
              defaultValue={edit?.venue}
              maxLength={120}
              placeholder="합주실 이름"
            />
          </label>
        </div>
        <div className="secTitle">
          <b>세트리스트</b>
          <button
            type="button"
            className="link"
            disabled={tracks.length >= 100}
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
        {!edit && (
          <>
            <small>
              비공개 영상은 YouTube 시청 권한도 필요합니다. 일부 공개 링크는
              외부로 전달될 수 있습니다. 커버곡은 재생이 제한될 수 있습니다.
            </small>
            <label className="check">
              <input type="checkbox" required />
              멤버의 촬영·녹음·공유 동의와 권리를 확인했습니다.
            </label>
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {uncertain && !manualResult && (
        <>
          <a
            className="link"
            target="_blank"
            rel="noreferrer"
            href="https://studio.youtube.com"
          >
            YouTube Studio에서 확인
          </a>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setUncertain(false);
              retrySet(false);
              err("");
              uploader.current = resumable();
            }}
          >
            중복 영상이 없음을 확인하고 새 전송 준비
          </button>
        </>
      )}
      {retry && !busy && !uncertain && (
        <small>
          같은 창에서 이어서 전송할 수 있습니다. 다른 파일을 고르거나 창을
          닫으면 전송 위치를 잃습니다.
        </small>
      )}
      {posted && (
        <small>
          전송한 영상 ID · {posted}　다시 등록해도 영상을 재전송하지 않습니다.
        </small>
      )}
      {busy ? (
        <>
          <small>
            {busy} {progress}%
          </small>
          <progress value={progress} max={100} />
          {canPause && (
            <button
              type="button"
              className="secondary"
              onClick={() => cancel.current?.abort()}
            >
              {busy.includes("YouTube")
                ? "전송 일시 중지"
                : busy.includes("복사")
                  ? "복사 일시 중지"
                  : "대기 중지"}
            </button>
          )}
        </>
      ) : (
        <button
          className="primary full"
          disabled={
            fileMode &&
            !posted &&
            (needsHash ||
              (!state.google && !ready) ||
              (ext && !ready) ||
              (!ext && !video) ||
              (uncertain && !manualResult))
          }
        >
          {fileMode && state.google && !posted && !manualResult
            ? retry
              ? "전송 이어서 시도"
              : "YouTube 비공개 업로드 및 등록"
            : edit
              ? "변경 저장"
              : "영상 등록"}
        </button>
      )}
    </form>
  );
}
