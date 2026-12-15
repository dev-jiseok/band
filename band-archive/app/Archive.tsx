"use client";
import { useState, useEffect, useRef, ReactNode, FormEvent } from "react";
import Image from "next/image";
import {
  AudioLines,
  Play,
  Pause,
  Plus,
  Search,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Home,
  Video,
  FileMusic,
  Download,
  X,
  Music2,
  Headphones,
  CalendarPlus,
  Upload,
  Trash2,
  ExternalLink,
  Check,
  Send,
  Share,
  SquarePlus,
  UserRoundPlus,
  ListMusic,
  Bookmark,
  BookmarkCheck,
} from "lucide-react";
import {
  type Entry,
  type State,
  parts,
  dateText,
  today,
  groupUpload,
  suggestAsset,
  hasStarted,
  timestamp,
  seconds,
} from "./model";
import Uploader, { fingerprint, checkWorker } from "./Uploader";
import { recall, remember, setWorkerKey } from "./transfer";

type Save = (item: object, file?: File) => Promise<State>;
type Panel =
  | "upload"
  | "video"
  | "score"
  | "event"
  | "sound"
  | "account"
  | "search"
  | "notifications"
  | "details"
  | "list"
  | "remove"
  | "editSession"
  | "editEvent"
  | "install";
const pages = ["홈", "합주 영상", "악보함", "일정"],
  icons = [Home, Video, FileMusic, CalendarDays];
const art = (e: Entry) => "/session" + e.image + ".webp";
const fileURL = (e: Entry, dl = false) =>
  e.sample
    ? "/" + e.filename
    : "/api/archive?file=" + e.id + (dl ? "&download=1" : "");
function Mark() {
  return (
    <span className="brand">
      <svg viewBox="0 0 40 36" aria-hidden="true">
        <path
          d="M5 14v9m7-15v19M20 3v30m8-23v18m7-15v9"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="4.6"
          transform="translate(3 0) skewX(-10)"
        />
      </svg>
      <b>BAND ARCHIVE</b>
    </span>
  );
}
function Meta({ e }: { e: Entry }) {
  return (
    <div className="meta">
      <span>
        <CalendarDays />
        {dateText(e.date)}
      </span>
      <i />
      <span>
        <MapPin />
        {e.venue}
      </span>
    </div>
  );
}
function Panorama() {
  return (
    <span className="pano">
      <svg
        width="22"
        height="17"
        viewBox="0 0 26 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M11 15C-5 14 0 5 13 5s18 9 3 10m-8-3 3 3-3 3" />
      </svg>
      360°
    </span>
  );
}
function Title({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <div className="secTitle">
      <h2>{children}</h2>
      {onClick && (
        <button className="more" onClick={onClick}>
          전체 보기
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  );
}
function Modal({
  title,
  close,
  wide = false,
  children,
}: {
  title: string;
  close: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = "";
    };
  }, []);
  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modalInner">
        <div className="modalTitle">
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label="닫기">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function Score({ e, open }: { e: Entry; open: () => void }) {
  return (
    <div className="score">
      <button className="scoreInfo" onClick={open}>
        <Image
          unoptimized
          width={49}
          height={49}
          alt=""
          src={"/cover" + e.image + ".webp"}
        />
        <span>
          <b>{e.title}</b>
          <small>{e.artist}</small>
        </span>
        <em>{e.part}</em>
      </button>
      <a
        href={fileURL(e, true)}
        download={e.filename}
        className="icon"
        aria-label={e.title + " 다운로드"}
      >
        <Download size={19} />
      </a>
    </div>
  );
}
function VideoCard({ e, open }: { e: Entry; open: () => void }) {
  return (
    <button className="videoCard" onClick={open}>
      <div className="thumb">
        <Image unoptimized width={900} height={504} src={art(e)} alt="" />
        {e.surround && <Panorama />}
        <span className="hoverPlay">
          <Play fill="currentColor" size={24} />
        </span>
        {e.duration ? (
          <span className="length">{timestamp(e.duration)}</span>
        ) : (
          <span className="length">YouTube</span>
        )}
      </div>
      <b>{e.title}</b>
      <span className="videoSub">
        {dateText(e.date)}
        <i />
        {e.chapters?.length || 0}곡
      </span>
    </button>
  );
}
function Query({
  value,
  change,
  placeholder,
}: {
  value: string;
  change: (s: string) => void;
  placeholder: string;
}) {
  return (
    <div className="query">
      <Search />
      <input
        aria-label="검색어"
        value={value}
        onChange={(ev) => change(ev.target.value)}
        placeholder={placeholder}
      />
      {!!value && (
        <button
          type="button"
          onClick={() => change("")}
          className="icon"
          aria-label="검색 초기화"
        >
          <X />
        </button>
      )}
    </div>
  );
}
function Details({
  e,
  entries,
  save,
  open,
  showList,
}: {
  e: Entry;
  entries: Entry[];
  save: Save;
  open: (e: Entry) => void;
  showList: boolean;
}) {
  const [tab, setTab] = useState(showList ? 0 : 1),
    [pos, setPos] = useState(0),
    [clip, setClip] = useState<number | null>(null),
    [time, setTime] = useState("00:00"),
    [error, setError] = useState(""),
    [playing, play] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const [verified, confirmPlayback] = useState(!!e.verified);
  const player = useRef<HTMLIFrameElement>(null);
  const clock = useRef(0);
  const [repeat, setRepeat] = useState(0);
  const [sending, setSending] = useState(false);
  const comments = entries.filter((x) => x.parent === e.id);
  const chapters = e.chapters || [],
    scores = entries.filter(
      (x) =>
        x.kind === "score" &&
        chapters.some(
          (c) => c.title.trim().toLowerCase() === x.title.toLowerCase().trim(),
        ),
    );
  useEffect(() => {
    if (e.sample) return;
    const chapters = e.chapters || [];
    const handle = (event: MessageEvent) => {
      if (
        event.origin !== "https://www.youtube.com" ||
        event.source !== player.current?.contentWindow
      )
        return;
      try {
        const data = JSON.parse(event.data);
        const t = data.info?.currentTime;
        if (typeof t === "number") {
          clock.current = Math.floor(t);
          const end =
            clip === null
              ? undefined
              : (chapters[clip + 1]?.second ?? e.duration);
          if (clip !== null && chapters[clip] && end && t >= end && t >= pos)
            player.current?.contentWindow?.postMessage(
              JSON.stringify({
                event: "command",
                func: "seekTo",
                args: [chapters[clip].second, true],
              }),
              "https://www.youtube.com",
            );
        }
      } catch {}
    };
    window.addEventListener("message", handle);
    return () => window.removeEventListener("message", handle);
  }, [pos, clip, e]);
  function seek(second: number) {
    clock.current = second;
    setRepeat((n) => n + 1);
    setPos(second);
    setTime(timestamp(second));
    if (audio.current) {
      audio.current.currentTime = second;
      audio.current.play().catch(() => {});
    }
  }
  async function comment(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (sending) return;
    const f = ev.currentTarget;
    setSending(true);
    try {
      await save({
        kind: "comment",
        second: seconds(time),
        ...Object.fromEntries(new FormData(f)),
        parent: e.id,
      });
      f.reset();
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="details stack">
      {e.sample ? (
        <div
          className="demoPlayer"
          style={{
            backgroundImage:
              "linear-gradient(transparent,rgba(0,0,0,.85)),url(" +
              art(e) +
              ")",
          }}
        >
          <audio
            src="/study.mp3"
            ref={audio}
            onPlay={() => play(true)}
            onPause={() => play(false)}
            onTimeUpdate={(ev) => {
              const a = ev.currentTarget;
              if (
                clip !== null &&
                a.currentTime >= (chapters[clip + 1]?.second || 47.95)
              ) {
                a.currentTime = chapters[clip].second;
              }
              setPos(Math.floor(a.currentTime));
            }}
          />
          <button
            className="playCircle"
            aria-label={playing ? "일시정지" : "예시 재생"}
            onClick={() =>
              playing ? audio.current?.pause() : seek(pos >= 48 ? 0 : pos)
            }
          >
            {playing ? <Pause /> : <Play fill="currentColor" />}
          </button>
          <div>
            예시 합주 · 연습용 오디오 <span>{timestamp(pos)} / 00:48</span>
          </div>
          <input
            type="range"
            min={0}
            max={47}
            aria-label="예시 구간 이동"
            value={pos}
            onChange={(ev) => seek(+ev.target.value)}
          />
        </div>
      ) : (
        <>
          <iframe
            ref={player}
            onLoad={() =>
              player.current?.contentWindow?.postMessage(
                JSON.stringify({ event: "listening", id: "band" }),
                "https://www.youtube.com",
              )
            }
            title={e.title}
            className="player"
            allowFullScreen
            allow="autoplay; encrypted-media; picture-in-picture; gyroscope; accelerometer; xr-spatial-tracking"
            key={repeat + "_" + pos + "_" + clip}
            src={
              "https://www.youtube.com/embed/" +
              e.video +
              "?enablejsapi=1&playsinline=1&autoplay=1&start=" +
              pos +
              (clip !== null ? "&loop=1&playlist=" + e.video : "")
            }
          />
          <a
            className="link"
            href={"https://www.youtube.com/watch?v=" + e.video + "&t=" + pos}
            target="_blank"
            rel="noreferrer"
          >
            YouTube에서 열기 <ExternalLink size={16} />
          </a>
          <small>
            비공개 영상은 시청 권한이 있는 Google 계정으로 열어 주세요.{" "}
            {e.audioSource === "external_recording"
              ? "외부 녹음 · " +
                e.audioOffsetMs +
                " ms · " +
                e.audioDriftPpm +
                " ppm"
              : "내장/직결 음성"}
          </small>
          {verified ? (
            <small className="accent">
              재생 확인 완료 ·{" "}
              {e.surround ? "360° 회전 및 음성" : "영상 및 음성"}
            </small>
          ) : e.mine ? (
            <button
              className="secondary"
              onClick={async () => {
                try {
                  await save({ kind: "verify", id: e.id });
                  confirmPlayback(true);
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              <Check size={16} />
              {e.surround
                ? "360° 회전과 음성을 확인했습니다"
                : "영상과 음성을 확인했습니다"}
            </button>
          ) : (
            <small>재생 확인 대기 중</small>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <Meta e={e} />
      <div className="tabs">
        {["세트리스트", "피드백 " + comments.length, "관련 악보"].map(
          (s, i) => (
            <button
              key={i}
              className={tab === i ? "on" : ""}
              onClick={() => setTab(i)}
            >
              {s}
            </button>
          ),
        )}
      </div>
      {tab === 0 && (
        <div>
          {chapters.map((c, i) => (
            <div key={i} className="line">
              <button
                className="grow"
                onClick={() => {
                  setClip(null);
                  seek(c.second);
                }}
              >
                <span className="accent">{timestamp(c.second)}</span>
                {c.title}
              </button>
              <button
                className="smallbtn"
                onClick={() => {
                  setClip(clip === i ? null : i);
                  seek(c.second);
                }}
              >
                {clip === i ? "반복 해제" : "구간 반복"}
              </button>
            </div>
          ))}
          {!chapters.length && <p>등록한 곡이 없습니다.</p>}
        </div>
      )}
      {tab === 1 && (
        <>
          <form className="stack" onSubmit={comment}>
            <div className="flex">
              <button
                className="smallbtn"
                type="button"
                onClick={() =>
                  setTime(timestamp(e.sample ? pos : clock.current))
                }
              >
                현재 시간
              </button>
              <input
                aria-label="피드백 시간"
                value={time}
                onChange={(ev) => setTime(ev.target.value)}
                required
              />
              <select name="part" aria-label="파트">
                {parts.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="flex">
              <input
                required
                name="title"
                placeholder="이 구간에 피드백 남기기"
                maxLength={1000}
              />
              <button className="primary" disabled={sending} aria-label="등록">
                <Send size={18} />
              </button>
            </div>
          </form>
          {comments.map((c) => (
            <div key={c.id} className="comment">
              <small>
                <button
                  className="accent"
                  onClick={() => {
                    setClip(null);
                    seek(c.second!);
                  }}
                >
                  {timestamp(c.second!)}
                </button>{" "}
                · {c.author} · {c.part}
              </small>
              <div>{c.title}</div>
              {c.mine && (
                <button
                  className="icon"
                  aria-label="댓글 삭제"
                  onClick={() => open(c)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {tab === 2 && (
        <div>
          {scores.map((x) => (
            <Score key={x.id} e={x} open={() => open(x)} />
          ))}
          {!scores.length && (
            <p>세트리스트와 곡명이 같은 악보가 여기에 표시됩니다.</p>
          )}
        </div>
      )}
    </div>
  );
}
export default function Archive({
  initial,
  samples,
}: {
  initial: State;
  samples: Entry[];
}) {
  const [state, set] = useState(initial),
    [page, setPage] = useState(0),
    [modal, show] = useState<Panel | null>(null),
    [active, select] = useState<Entry | null>(null),
    [index, slide] = useState(0);
  const [term, search] = useState(""),
    [filter, choose] = useState("전체"),
    [notice, tell] = useState(""),
    [error, err] = useState(""),
    [busy, wait] = useState(false),
    [seen, seenAt] = useState(0),
    [stars, star] = useState<string[]>([]),
    [working, lock] = useState(false);
  const [drop, dropped] = useState<File>(),
    [dropWav, setDropWav] = useState<File>(),
    [draft, setDraft] = useState(suggestAsset("")),
    [expired, deny] = useState(false),
    [now, tick] = useState(() => Date.now()),
    revision = useRef(0),
    touch = useRef(0);
  const entries = [...state.entries, ...(state.samples ? samples : [])];
  const sessions = entries.filter((e) => e.kind === "session"),
    scores = entries.filter((e) => e.kind === "score"),
    events = entries
      .filter((e) => e.kind === "event")
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const featured = sessions.slice(0, 3),
    hero = featured[index % featured.length];
  const recent = hero ? sessions.filter((e) => e !== hero).slice(0, 2) : [];
  const news = entries
    .filter((e) => e.kind !== "event" || !e.sample)
    .slice(0, 12);
  const match = (e: Entry) =>
    [
      e.title,
      e.artist,
      e.venue,
      e.part,
      e.date,
      e.chapters?.map((c) => c.title).join(" "),
    ]
      .join(" ")
      .toLowerCase()
      .includes(term.trim().toLowerCase());
  const results =
    page === 1
      ? sessions.filter(
          (x) =>
            match(x) &&
            (filter === "전체" ||
              (filter === "360°" && x.surround) ||
              (filter === "저장됨" && stars.includes(x.id))),
        )
      : page === 2
        ? entries.filter(
            (x) =>
              match(x) &&
              (filter === "음원"
                ? x.kind === "sound"
                : x.kind === "score" &&
                  (filter === "전체" || filter === x.part)),
          )
        : events.filter(match);
  useEffect(() => {
    const syncPreferences = () => {
      seenAt(Number(recall("seen") || 0));
      try {
        const saved = JSON.parse(recall("stars") || "[]");
        if (Array.isArray(saved))
          star(saved.filter((x) => typeof x === "string"));
      } catch {
        remember("stars");
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === "seen" || event.key === "stars")
        syncPreferences();
    };
    const frame = window.requestAnimationFrame(syncPreferences);
    window.addEventListener("storage", onStorage);
    const recheck = async () => {
      if (document.hidden) return;
      tick(Date.now());
      const sequence = ++revision.current;
      try {
        const r = await fetch("/api/archive", { cache: "no-store" });
        if (sequence !== revision.current) return;
        if (r.status === 401 || r.status === 403 || r.redirected) {
          deny(true);
          return;
        }
        if (!r.ok) return;
        const fresh = (await r.json()) as State;
        if (sequence !== revision.current) return;
        if (fresh.owner !== initial.owner || fresh.user !== initial.user) {
          deny(true);
          return;
        }
        set(fresh);
      } catch {
        /* Preserve unsaved changes when offline. */
      }
    };
    const timer = setInterval(recheck, 60000);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("online", recheck);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("storage", onStorage);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [initial.user, initial.owner]);
  useEffect(() => {
    if (expired) setWorkerKey("");
  }, [expired]);
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => tell(""), 3200);
      return () => clearTimeout(id);
    }
  }, [notice]);
  function chooseAsset(file: File | undefined, kind: "score" | "sound") {
    if (!file) return;
    try {
      if (groupUpload([file]).kind !== kind)
        throw Error(
          kind === "score"
            ? "PDF, PNG 또는 JPG 악보를 선택하세요."
            : "MP3 또는 AAC 음원을 선택하세요.",
        );
      if (file.size > (kind === "score" ? 20 : 50) * 1024 ** 2)
        throw Error(
          kind === "score"
            ? "악보는 20MB까지 올릴 수 있습니다."
            : "음원은 50MB까지 올릴 수 있습니다.",
        );
      const suggested = suggestAsset(file.name);
      const previous = suggestAsset(drop?.name || "");
      setDraft((current) => ({
        title:
          current.title === previous.title ? suggested.title : current.title,
        artist:
          current.artist === previous.artist
            ? suggested.artist
            : current.artist,
        part: current.part === previous.part ? suggested.part : current.part,
      }));
      dropped(file);
      err("");
    } catch (e) {
      err((e as Error).message);
    }
  }
  function clearFiles() {
    dropped(undefined);
    setDropWav(undefined);
    setDraft(suggestAsset(""));
  }
  function panel(p: Panel | null) {
    if (working) return;
    err("");
    show(p);
    if (!p) {
      clearFiles();
      if (modal === "search") search("");
    }
  }
  function go(i: number) {
    setPage(i);
    panel(null);
    search("");
    choose("전체");
    window.scrollTo(0, 0);
  }
  function open(e: Entry, list = false) {
    if (modal === "search") search("");
    if (e.kind === "comment" && !e.mine) {
      const session = sessions.find((s) => s.id === e.parent);
      if (session) open(session);
      return;
    }
    select(e);
    panel(e.kind === "comment" ? "remove" : list ? "list" : "details");
  }
  function cycle(n: number) {
    slide((index + n + featured.length) % featured.length);
  }
  async function save(data: object, file?: File): Promise<State> {
    revision.current++;
    const fd = new FormData();
    if (file) {
      fd.append("data", JSON.stringify(data));
      fd.append("file", file);
    }
    const r = await fetch("/api/archive", {
      method: "POST",
      body: file ? fd : JSON.stringify(data),
      headers: file
        ? { "X-Band": "1" }
        : { "X-Band": "1", "Content-Type": "application/json" },
    });
    revision.current++;
    if (r.status === 401 || r.redirected) {
      deny(true);
      throw Error("다시 로그인하세요.");
    }
    const value = (await r.json().catch(() => ({
      error:
        "서버 응답을 확인하지 못했습니다. 목록을 확인한 뒤 다시 시도하세요.",
    }))) as State & { error?: string };
    if (r.status === 403 && value.error === "밴드에 접근할 수 없습니다.")
      deny(true);
    if (!r.ok || !Array.isArray(value.entries))
      throw Error(value.error || "저장에 실패했습니다.");
    set(value);
    return value;
  }
  function done(msg = "등록했습니다") {
    lock(false);
    show(null);
    clearFiles();
    slide(0);
    tell(msg);
    if (modal === "sound") {
      setPage(2);
      choose("음원");
      window.scrollTo(0, 0);
    } else choose("전체");
    search("");
  }
  async function run(
    f: () => Promise<unknown>,
    msg = "저장했습니다",
    keep = false,
  ) {
    if (busy) return;
    wait(true);
    err("");
    try {
      await f();
      if (keep) tell(msg);
      else done(msg);
    } catch (e) {
      err((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = new FormData(ev.currentTarget),
      v = Object.fromEntries(form),
      file = form.get("file") as File;
    if (modal === "account") {
      run(async () => {
        const chosen = form.get("pair") as File;
        if (chosen?.size > 128) throw Error("pair.key 파일을 확인하세요.");
        const key = (
          chosen?.size ? await chosen.text() : String(form.get("key") || "")
        ).trim();
        if (key && !/^[\w-]{43}$/.test(key))
          throw Error("pair.key 파일을 확인하세요.");
        if (key) await checkWorker(key);
        const workerKey = key ? await fingerprint(key) : undefined;
        await save({
          kind: "settings",
          google: String(v.google).trim(),
          samples: !!v.samples,
          workerKey,
        });
        if (key) setWorkerKey(key);
      });
    } else if (modal === "editEvent" && active) {
      run(() => save({ ...v, kind: modal, id: active.id }));
    } else if (modal === "event") {
      run(() => save({ ...v, kind: "event" }));
    } else {
      const data = { ...v };
      delete data.file;
      run(() =>
        save({ ...data, kind: modal, image: Number(v.image) }, drop || file),
      );
    }
  }
  const labels = {
    upload: "업로드",
    video: "합주 영상 등록",
    score: "악보 올리기",
    sound: "음원 공유",
    event: "새 일정",
    editEvent: "일정 수정",
    editSession: "합주 정보 수정",
    account: "밴드 설정",
    notifications: "알림",
    search: "통합 검색",
    details: active?.title || "",
    list: active?.title || "",
    remove: "기록 삭제",
    install: "홈 화면에 추가",
  };
  const eventRow = (e: Entry) => (
    <button className="event" key={e.id} onClick={() => open(e)}>
      <span className="day">
        {+e.date.slice(5, 7)}월<strong>{e.date.slice(8)}</strong>
      </span>
      <span>
        <b>{e.title}</b>
        <small>
          {dateText(e.date)}　{e.time}
        </small>
        <small>{e.venue}</small>
      </span>
      <ChevronRight />
    </button>
  );
  const starButton = (e: Entry) => (
    <button
      className="icon save"
      aria-label={stars.includes(e.id) ? "저장 취소" : "내 기기에 저장"}
      onClick={() => {
        const a = stars.includes(e.id)
          ? stars.filter((s) => s !== e.id)
          : [...stars, e.id];
        remember("stars", JSON.stringify(a));
        star(a);
        tell(
          a.includes(e.id)
            ? "이 기기의 저장됨에 추가했습니다."
            : "저장됨에서 뺐습니다.",
        );
      }}
    >
      {stars.includes(e.id) ? <BookmarkCheck /> : <Bookmark />}
    </button>
  );
  if (expired)
    return (
      <main className="wrap empty stack">
        <h2>접근 권한을 다시 확인해 주세요</h2>
        <p>계정이 바뀌었거나 밴드 접근이 종료되었습니다.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="primary"
        >
          다시 확인
        </button>
      </main>
    );
  const past = (e: Entry) => hasStarted(e.date, e.time || "00:00", now);
  return (
    <div
      className="app"
      onDragOver={(ev) => {
        if (ev.dataTransfer.types.includes("Files")) ev.preventDefault();
      }}
      onDrop={(ev) => {
        ev.preventDefault();
        if (modal || !ev.dataTransfer.files.length) return;
        try {
          const result = groupUpload(Array.from(ev.dataTransfer.files));
          panel(result.kind);
          if (result.kind === "video") {
            dropped(result.file);
            setDropWav(result.wav);
          } else chooseAsset(result.file, result.kind);
        } catch (e) {
          tell((e as Error).message);
        }
      }}
    >
      <header>
        <div className="wrap top">
          <button aria-label="Band Archive 홈" onClick={() => go(0)}>
            <Mark />
          </button>
          <nav>
            {pages.map((s, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={s}
                  className={i === page ? "current" : ""}
                  onClick={() => go(i)}
                >
                  <Icon />
                  {s}
                </button>
              );
            })}
            <button
              className="mobileAdd"
              aria-label="자료 올리기"
              onClick={() => panel("upload")}
            >
              <Plus />
            </button>
          </nav>
          <div className="tools">
            <button
              className="icon"
              aria-label="검색"
              onClick={() => {
                search("");
                panel("search");
              }}
            >
              <Search />
            </button>
            <button
              className="icon bell"
              aria-label="알림"
              onClick={() => {
                panel("notifications");
                remember("seen", String(Date.now()));
                seenAt(Date.now());
              }}
            >
              <Bell />
              {news.some((n) => n.created > seen) && <i />}
            </button>
            <button className="primary add" onClick={() => panel("upload")}>
              <Plus size={19} />
              업로드
            </button>
            <button
              className="profile"
              aria-label="내 계정과 설정"
              onClick={() => panel("account")}
            >
              <Image
                unoptimized
                width={38}
                height={38}
                alt=""
                src="/cover3.webp"
              />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {page === 0 ? (
          <>
            {hero ? (
              <section
                className="hero"
                onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
                onTouchEnd={(e) => {
                  const dx = e.changedTouches[0].clientX - touch.current;
                  if (Math.abs(dx) > 70) cycle(dx < 0 ? 1 : -1);
                }}
              >
                <Image
                  unoptimized
                  width={2100}
                  height={697}
                  loading="eager"
                  fetchPriority="high"
                  className="heroArt"
                  key={hero.id}
                  src={art(hero)}
                  alt=""
                />
                <div className="shade" />
                <div className="heroBody">
                  <div className="kicker">
                    <AudioLines size={20} />
                    {hero === sessions[0] ? "최신 합주" : "지난 합주"}
                  </div>
                  <h1>{hero.title}</h1>
                  <Meta e={hero} />
                  <div className="actions">
                    <button className="white" onClick={() => open(hero)}>
                      <Play size={18} fill="currentColor" />
                      영상 보기
                    </button>
                    <button className="glass" onClick={() => open(hero, true)}>
                      <ListMusic size={20} />
                      세트리스트
                    </button>
                  </div>
                </div>
                {featured.length > 1 && (
                  <div className="carousel">
                    <div className="indicators">
                      {featured.map((x, i) => (
                        <button
                          className={x === hero ? "active" : ""}
                          onClick={() => slide(i)}
                          key={x.id}
                          aria-label={"합주 " + (i + 1)}
                        />
                      ))}
                    </div>
                    <button
                      className="circle"
                      onClick={() => cycle(-1)}
                      aria-label="이전 합주"
                    >
                      <ChevronLeft />
                    </button>
                    <button
                      className="circle"
                      onClick={() => cycle(1)}
                      aria-label="다음 합주"
                    >
                      <ChevronRight />
                    </button>
                  </div>
                )}
              </section>
            ) : (
              <div className="empty newHero">
                <h1>첫 합주를 기록해 보세요</h1>
                <button className="primary" onClick={() => panel("video")}>
                  <Plus />
                  영상 등록
                </button>
              </div>
            )}
            <div className="dashboard">
              <div>
                <Title onClick={() => go(1)}>최근 합주 영상</Title>
                <div className="cards">
                  {recent.map((e) => (
                    <VideoCard key={e.id} e={e} open={() => open(e)} />
                  ))}
                </div>
                {!recent.length && (
                  <button className="empty" onClick={() => panel("video")}>
                    <Plus />
                    합주 영상 추가
                  </button>
                )}
              </div>
              <div>
                <Title onClick={() => go(2)}>최근 악보</Title>
                <div className="sheetList">
                  {scores.slice(0, 4).map((e) => (
                    <Score key={e.id} e={e} open={() => open(e)} />
                  ))}
                  {!scores.length && (
                    <button className="empty" onClick={() => panel("score")}>
                      <Plus />첫 악보 올리기
                    </button>
                  )}
                </div>
              </div>
            </div>
            <section className="upcoming">
              <Title onClick={() => go(3)}>다가오는 일정</Title>
              {events
                .filter((e) => !past(e))
                .slice(0, 2)
                .map(eventRow)}
              {!events.some((e) => !past(e)) && (
                <button className="empty" onClick={() => panel("event")}>
                  <Plus />
                  합주 일정 추가
                </button>
              )}
            </section>
          </>
        ) : (
          <section className="library">
            <div className="secTitle">
              <h1>{pages[page]}</h1>
              <button
                className="primary"
                onClick={() =>
                  panel(
                    page === 1
                      ? "video"
                      : page === 2
                        ? filter === "음원"
                          ? "sound"
                          : "score"
                        : "event",
                  )
                }
              >
                <Plus size={18} />
                {page === 1
                  ? "영상 등록"
                  : page === 2
                    ? filter === "음원"
                      ? "음원 공유"
                      : "악보 올리기"
                    : "일정 추가"}
              </button>
            </div>
            <Query
              value={term}
              change={search}
              placeholder={
                [
                  "",
                  "제목, 장소 또는 곡 검색",
                  "곡명, 아티스트 또는 파트 검색",
                  "일정 또는 장소 검색",
                ][page]
              }
            />
            {page !== 3 && (
              <div className="chips">
                {(page === 1
                  ? ["전체", "360°", "저장됨"]
                  : ["전체", ...parts, "음원"]
                ).map((s) => (
                  <button
                    key={s}
                    className={s === filter ? "on" : ""}
                    onClick={() => choose(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {page === 1 ? (
              <div className="cards libraryCards">
                {results.map((e) => (
                  <div key={e.id}>
                    <VideoCard e={e} open={() => open(e)} />
                    {starButton(e)}
                  </div>
                ))}
              </div>
            ) : page === 2 ? (
              <div className="libraryScores">
                {results.map((e) => (
                  <Score key={e.id} e={e} open={() => open(e)} />
                ))}
              </div>
            ) : (
              <>
                {["예정된 일정", "지난 일정"].map((s, i) => (
                  <div className="upcoming" key={s}>
                    <Title>{s}</Title>
                    {results.filter((e) => past(e) === !!i).map(eventRow)}
                    {!results.some((e) => past(e) === !!i) && (
                      <p>해당 일정이 없습니다.</p>
                    )}
                  </div>
                ))}
              </>
            )}
            {!results.length && page !== 3 && (
              <div className="empty">표시할 자료가 없습니다.</div>
            )}
          </section>
        )}
        {state.samples && (
          <div className="sampleNote">
            예시 자료가 포함되어 있습니다.{" "}
            {state.owner && (
              <button onClick={() => panel("account")}>설정에서 숨기기</button>
            )}
          </div>
        )}
      </main>
      {modal && (
        <Modal
          key={modal}
          title={labels[modal]}
          wide={
            !!active &&
            ["details", "list"].includes(modal) &&
            active.kind !== "event"
          }
          close={() => {
            if (!busy) panel(null);
          }}
        >
          {modal === "upload" && (
            <div className="options">
              {(
                [
                  [
                    "video",
                    "합주 영상",
                    "YouTube 링크 또는 MP4 · 별도 녹음 선택 가능",
                    Video,
                  ],
                  ["score", "악보", "PDF, JPG, PNG · 파트별 공유", FileMusic],
                  [
                    "sound",
                    "음원",
                    "MP3, AAC · 선택한 녹음만 공유",
                    Headphones,
                  ],
                  ["event", "일정", "다음 합주 날짜와 장소", CalendarPlus],
                ] as const
              ).map(([id, t, desc, Icon]) => (
                <button key={id} onClick={() => panel(id)}>
                  <Icon />
                  <span>
                    <b>{t}</b>
                    <small>{desc}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {(modal === "video" || modal === "editSession") && (
            <Uploader
              state={state}
              save={save}
              lock={lock}
              done={done}
              edit={modal === "editSession" ? (active ?? undefined) : undefined}
              drop={drop}
              dropWav={dropWav}
              account={() => panel("account")}
            />
          )}
          {["score", "sound", "event", "editEvent"].includes(modal) && (
            <form className="stack" onSubmit={submit}>
              {modal === "event" || modal === "editEvent" ? (
                <>
                  <label>
                    일정 이름
                    <input
                      name="title"
                      required
                      maxLength={100}
                      defaultValue={modal === "editEvent" ? active?.title : ""}
                      placeholder="정기 합주"
                    />
                  </label>
                  <div className="flex">
                    <label>
                      날짜
                      <input
                        type="date"
                        name="date"
                        required
                        defaultValue={
                          modal === "editEvent" ? active?.date : today()
                        }
                      />
                    </label>
                    <label>
                      시작 시간
                      <input
                        type="time"
                        name="time"
                        required
                        defaultValue={
                          modal === "editEvent" ? active?.time : "16:00"
                        }
                      />
                    </label>
                  </div>
                  <label>
                    장소
                    <input
                      required
                      name="venue"
                      defaultValue={modal === "editEvent" ? active?.venue : ""}
                      placeholder="합주실 이름"
                    />
                  </label>
                </>
              ) : (
                <>
                  <label
                    className="dropzone"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.dataTransfer.files.length !== 1) {
                        err("파일은 한 번에 한 개씩 올려 주세요.");
                        return;
                      }
                      chooseAsset(
                        e.dataTransfer.files[0],
                        modal === "sound" ? "sound" : "score",
                      );
                    }}
                  >
                    <Upload />
                    {drop?.name || "파일을 선택하거나 여기로 끌어오세요"}
                    <small>
                      {modal === "score"
                        ? "PDF, JPG, PNG · 최대 20MB"
                        : "MP3, AAC · 최대 50MB"}
                    </small>
                    <input
                      type="file"
                      name="file"
                      hidden
                      accept={
                        modal === "score" ? ".pdf,.png,.jpg,.jpeg" : ".mp3,.aac"
                      }
                      onChange={(e) => {
                        chooseAsset(
                          e.target.files?.[0],
                          modal === "sound" ? "sound" : "score",
                        );
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <label>
                    곡명
                    <input
                      required
                      name="title"
                      placeholder="곡명 입력"
                      value={draft.title}
                      onChange={(e) =>
                        setDraft({ ...draft, title: e.target.value })
                      }
                      maxLength={100}
                    />
                  </label>
                  <div className="flex">
                    <label>
                      아티스트
                      <input
                        required
                        name="artist"
                        placeholder="아티스트 입력"
                        maxLength={120}
                        value={draft.artist}
                        onChange={(e) =>
                          setDraft({ ...draft, artist: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      파트
                      <select
                        name="part"
                        value={draft.part}
                        onChange={(e) =>
                          setDraft({ ...draft, part: e.target.value })
                        }
                      >
                        {parts.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>표지</label>
                  <div className="covers">
                    {[0, 1, 2, 4, 5, 8, 10, 11].map((n) => (
                      <label key={n}>
                        <input
                          type="radio"
                          name="image"
                          value={n}
                          defaultChecked={n === 0}
                          aria-label={"표지 " + n}
                        />
                        <Image
                          unoptimized
                          width={64}
                          height={64}
                          alt=""
                          src={"/cover" + n + ".webp"}
                        />
                      </label>
                    ))}
                  </div>
                  <small>
                    공유 권한이 있는 자료만 올려 주세요. 같은 곡과 파트의 이전
                    파일도 보존됩니다.
                  </small>
                </>
              )}
              <button
                className="primary full"
                disabled={
                  busy || (!drop && (modal === "score" || modal === "sound"))
                }
              >
                {busy
                  ? "저장 중…"
                  : modal === "event"
                    ? "일정 추가"
                    : modal === "editEvent"
                      ? "변경 저장"
                      : "업로드"}
              </button>
            </form>
          )}
          {modal === "account" && (
            <div className="stack">
              <div className="accountName">
                <Image
                  unoptimized
                  width={38}
                  height={38}
                  src="/cover3.webp"
                  alt=""
                />
                <b>{state.user}</b>
                <em>{state.owner ? "관리자" : "멤버"}</em>
              </div>
              <button className="secondary" onClick={() => panel("install")}>
                <SquarePlus size={18} />
                아이폰 홈 화면에 추가
              </button>
              {state.owner && (
                <>
                  <form className="stack" onSubmit={submit}>
                    <label className="check">
                      <input
                        type="checkbox"
                        defaultChecked={state.samples}
                        name="samples"
                      />
                      예시 자료 표시
                    </label>
                    <label>
                      Google OAuth 웹 클라이언트 ID
                      <input
                        name="google"
                        defaultValue={state.google}
                        placeholder="…apps.googleusercontent.com"
                      />
                    </label>
                    <small>
                      YouTube Data API를 켜고 이 사이트 주소를 승인된 JavaScript
                      원본으로 등록하세요. 링크 등록에는 필요 없습니다.
                    </small>
                    <label>
                      외부 녹음 워커 연결 키 {state.paired ? "· 등록됨" : ""}
                      <input
                        name="key"
                        type="password"
                        autoComplete="off"
                        placeholder="로컬 pair.key 내용 · 선택 사항"
                      />
                    </label>
                    <label>
                      연결 키 파일로 입력
                      <input name="pair" type="file" accept=".key" />
                    </label>
                    <small>
                      컴퓨터에서 local/worker.py를 실행한 뒤 홈 폴더의
                      .band-worker/pair.key를 선택하세요. 키는 현재 탭에서만
                      사용합니다. 사이트에는 검증용 해시만 저장합니다.
                    </small>
                    <button className="primary full" disabled={busy}>
                      설정 저장
                    </button>
                  </form>
                  <hr />
                  <h3>멤버 관리</h3>
                  <small>
                    로그인할 이메일을 허용 목록에 추가합니다. 메일은 발송되지
                    않습니다. 현재 사이트의 접근 권한도 별도로 필요합니다.
                  </small>
                  <form
                    className="flex"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      const f = ev.currentTarget;
                      run(
                        async () => {
                          await save({
                            kind: "invite",
                            email: new FormData(f).get("email"),
                          });
                          f.reset();
                        },
                        "멤버 이메일을 추가했습니다.",
                        true,
                      );
                    }}
                  >
                    <input
                      name="email"
                      required
                      type="email"
                      placeholder="멤버 이메일"
                    />
                    <button className="secondary" aria-label="멤버 추가">
                      <UserRoundPlus size={18} />
                    </button>
                  </form>
                  {state.members.map((m) => (
                    <div key={m.email} className="line">
                      <span>
                        {m.name}
                        <small>{m.email}</small>
                      </span>
                      <button
                        className="smallbtn"
                        onClick={() =>
                          run(
                            () => save({ kind: "revoke", email: m.email }),
                            "접근 권한을 회수했습니다.",
                            true,
                          )
                        }
                      >
                        권한 회수
                      </button>
                    </div>
                  ))}
                </>
              )}
              <a
                className="link"
                href="/signout-with-chatgpt?return_to=/"
                target="_top"
              >
                로그아웃
              </a>
            </div>
          )}
          {modal === "install" && (
            <div className="stack instructions">
              <Image
                unoptimized
                src="/icon-180.png"
                width={80}
                height={80}
                alt=""
              />
              <h3>Band Archive</h3>
              <p>
                아이폰의 Safari에서 이 사이트를 열고 <Share size={18} /> 공유
                메뉴를 누르세요.
              </p>
              <p>
                <SquarePlus size={18} /> 홈 화면에 추가를 선택하고 ‘웹 앱으로
                열기’가 보이면 켠 뒤 추가하세요.
              </p>
            </div>
          )}
          {(modal === "search" || modal === "notifications") && (
            <div className="stack">
              {modal === "search" && (
                <Query
                  value={term}
                  change={search}
                  placeholder="곡명, 합주, 악보, 일정 검색"
                />
              )}
              <div className="options">
                {(modal === "search" ? entries.filter(match) : news).map(
                  (e) => (
                    <button
                      key={e.id}
                      onClick={() => {
                        if (e.kind === "comment") {
                          const p = sessions.find((s) => s.id === e.parent);
                          if (p) open(p);
                        } else open(e);
                      }}
                    >
                      {e.kind === "session" ? (
                        <Video />
                      ) : e.kind === "event" ? (
                        <CalendarDays />
                      ) : (
                        <Music2 />
                      )}
                      <span>
                        <b>{e.title}</b>
                        <small>
                          {
                            {
                              session: "합주 영상",
                              event: "일정",
                              comment: "피드백",
                              score: "악보",
                              sound: "음원",
                            }[e.kind]
                          }{" "}
                          · {e.date} · {e.author}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  ),
                )}
                {!(modal === "search" ? entries.filter(match) : news)
                  .length && <p>표시할 항목이 없습니다.</p>}
              </div>
            </div>
          )}
          {active && (modal === "details" || modal === "list") && (
            <div className="stack">
              {active.kind === "session" ? (
                <Details
                  key={active.id}
                  e={active}
                  entries={entries}
                  save={save}
                  open={open}
                  showList={modal === "list"}
                />
              ) : active.kind === "event" ? (
                <>
                  <Meta e={active} />
                  <p>시작 시간　{active.time}</p>
                  {active.sample && <small>일정 예시</small>}
                </>
              ) : (
                <>
                  <small>
                    {active.artist} · {active.part} · {active.date} ·{" "}
                    {active.author}
                  </small>
                  {active.sample && (
                    <p>
                      미리보기용 창작 리듬 연습지입니다. 해당 곡의 실제 악보는
                      포함되지 않습니다.
                    </p>
                  )}
                  {active.kind === "sound" ? (
                    <audio src={fileURL(active)} controls />
                  ) : active.filename?.toLowerCase().endsWith(".pdf") ? (
                    <iframe
                      title="악보"
                      src={fileURL(active)}
                      className="pdf"
                    />
                  ) : (
                    <div className="sheetImg">
                      <Image
                        fill
                        unoptimized
                        style={{ objectFit: "contain" }}
                        src={fileURL(active)}
                        alt={active.title}
                      />
                    </div>
                  )}
                  <div className="flex">
                    <a
                      target="_blank"
                      rel="noreferrer"
                      className="secondary"
                      href={fileURL(active)}
                    >
                      크게 보기
                    </a>
                    <a
                      className="primary"
                      download={active.filename}
                      href={fileURL(active, true)}
                    >
                      <Download size={17} />
                      다운로드
                    </a>
                  </div>
                  {entries
                    .filter(
                      (e) =>
                        e.kind === active.kind &&
                        e.id !== active.id &&
                        e.part === active.part &&
                        e.title === active.title &&
                        e.artist === active.artist,
                    )
                    .map((e) => (
                      <button
                        className="line"
                        onClick={() => open(e)}
                        key={e.id}
                      >
                        다른 버전 · {e.date} · {e.filename}
                      </button>
                    ))}
                </>
              )}
              {active.mine &&
                (active.kind === "session" || active.kind === "event") && (
                  <button
                    className="secondary"
                    onClick={() =>
                      panel(
                        active.kind === "session" ? "editSession" : "editEvent",
                      )
                    }
                  >
                    {active.kind === "session"
                      ? "합주 정보 및 세트리스트 수정"
                      : "일정 수정"}
                  </button>
                )}
              {active.mine && (
                <button className="link danger" onClick={() => panel("remove")}>
                  <Trash2 size={16} />
                  삭제
                </button>
              )}
            </div>
          )}
          {modal === "remove" && active && (
            <div className="stack">
              <p>
                ‘{active.title}’ 기록을 삭제할까요?{" "}
                {active.kind === "session"
                  ? "피드백도 삭제됩니다. YouTube 원본은 유지됩니다."
                  : "삭제한 자료는 복구할 수 없습니다."}
              </p>
              <button
                className="primary full"
                disabled={busy}
                onClick={() =>
                  run(
                    () => save({ kind: "delete", id: active.id }),
                    "삭제했습니다.",
                  )
                }
              >
                삭제
              </button>
            </div>
          )}
          {notice && (
            <p className="accent" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
      {notice && !modal && (
        <div className="toast" role="status">
          <Check size={17} />
          {notice}
        </div>
      )}
    </div>
  );
}
