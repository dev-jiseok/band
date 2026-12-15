export type Chapter = { title: string; second: number };
export type Entry = {
  id: string;
  kind: "session" | "score" | "comment" | "event" | "sound";
  title: string;
  author: string;
  mine?: boolean;
  date: string;
  image: number;
  sample?: boolean;
  created: number;
  venue?: string;
  time?: string;
  duration?: number;
  video?: string;
  surround?: boolean;
  verified?: boolean;
  chapters?: Chapter[];
  artist?: string;
  part?: string;
  filename?: string;
  bytes?: number;
  parent?: string;
  second?: number;
  audioSource?: "embedded" | "external_recording";
  audioSyncStatus?: string;
  audioOffsetMs?: number;
  audioDriftPpm?: number;
  audioSyncConfidence?: number;
};
export type State = {
  user: string;
  owner: boolean;
  members: { name: string; email: string }[];
  google: string;
  entries: Entry[];
  samples: boolean;
  paired: boolean;
};
export type Result = {
  job: string;
  audioOffsetMs: number;
  audioDriftPpm: number;
  audioSyncConfidence: number;
  audioProcessedAt: number;
  digest: string;
};
export const parts = [
  "전체 합주",
  "기타",
  "베이스",
  "드럼",
  "보컬",
  "키보드",
  "기타 악기",
];
export function youtubeId(raw: string) {
  try {
    const s = raw.trim();
    if (/^[\w-]{11}$/.test(s)) return s;
    const u = new URL(s);
    if (!["https:", "http:"].includes(u.protocol)) return "";
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
    const v =
      host === "youtu.be"
        ? u.pathname.slice(1)
        : ["youtube.com", "youtube-nocookie.com"].includes(host)
          ? u.pathname === "/watch"
            ? u.searchParams.get("v")
            : /^\/(embed|shorts|live)\/([\w-]{11})$/.exec(u.pathname)?.[2]
          : "";
    return v && /^[\w-]{11}$/.test(v) ? v : "";
  } catch {
    return "";
  }
}
export function sourceFor(video?: File, external = false, wav?: File) {
  if (!video?.size || !/\.mp4$/i.test(video.name))
    throw Error("Studio에서 내보낸 MP4를 선택해 주세요.");
  if (external && (!wav?.size || !/[.]wav$/i.test(wav.name)))
    throw Error("같은 합주의 WAV 파일을 선택해 주세요.");
  return external ? "external_recording" : "embedded";
}
export function timestamp(s: number) {
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .slice(s >= 3600 ? 0 : 1)
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
export function seconds(t: string) {
  if (!/^([0-9]{1,2}:)?[0-5]?\d:[0-5]\d$/.test(t.trim()))
    throw Error("시간을 03:25 또는 01:03:25 형식으로 입력하세요.");
  return t
    .trim()
    .split(":")
    .reduce((a, b) => a * 60 + Number(b), 0);
}
export const today = (n = 0) =>
  new Date(Date.now() + 32400000 + n * 86400000).toISOString().slice(0, 10);
export const dateText = (s: string) =>
  s.replaceAll("-", ".") +
  " (" +
  "일월화수목금토"[new Date(s).getUTCDay()] +
  ")";
export function sampleData(): Entry[] {
  const songs = [
    ["밤을 달리다", "YOASOBI", "기타", 0],
    ["푸름이 사는 곳", "키타니 타츠야", "베이스", 1],
    ["잔향산가", "Aimer", "드럼", 2],
    ["Lemon", "요네즈 켄시", "키보드", 4],
    ["마리골드", "아이묭", "보컬", 5],
    ["Pretender", "Official髭男dism", "전체 합주", 10],
  ] as const;
  const sunday = -new Date(today()).getUTCDay(),
    base = { sample: true, author: "Band Archive" };
  const sessions = [
    "첫 번째 합주",
    "정기 합주",
    "라이브 리허설",
    "파트별 합주",
    "정기 합주",
  ].map((name, i) => {
    const date = today(sunday - i * 14),
      month = Number(date.slice(5, 7)),
      title =
        i === 0
          ? month + "월 " + (Number(date.slice(8)) > 14 ? "두 번째 합주" : name)
          : i === 2
            ? "연말 공연 리허설"
            : month + "월 " + name;
    return {
      ...base,
      id: "demo" + i,
      kind: "session" as const,
      title,
      date,
      created: Date.parse(date),
      image: i,
      venue: [
        "홍대 사운드홀릭",
        "합정 그루브 합주실",
        "홍대 라이브홀",
        "신촌 뮤직스튜디오",
        "합정 그루브 합주실",
      ][i],
      duration: [8124, 6845, 5632, 6242, 7616][i],
      surround: i !== 2,
      chapters: songs
        .slice(0, 4)
        .map(([title], k) => ({ title, second: k * 12 })),
    };
  });
  const scores = songs.map(([title, artist, part, image], i) => ({
    ...base,
    kind: "score" as const,
    title,
    artist,
    part,
    image,
    id: "sheet" + i,
    date: today(-i - 2),
    created: Date.parse(today(-i - 2)),
    filename: "rhythm-" + (i + 1) + ".png",
  }));
  return [
    ...sessions,
    ...scores,
    {
      ...base,
      kind: "event",
      id: "upcoming",
      date: today(sunday + 14),
      time: "16:00",
      venue: "홍대 사운드홀릭",
      title: "정기 합주",
      image: 1,
      created: 0,
    },
  ];
}
