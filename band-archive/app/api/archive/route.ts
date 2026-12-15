import { env } from "cloudflare:workers";
import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { access, snapshot } from "../../store";
import { members, band, records } from "@/db/schema";
import { today, youtubeId } from "../../model";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status, headers });
const str = z.string().trim().min(1).max(120),
  num = z.number().finite(),
  sec = num.int().min(0).max(359999);
const date = z.string().date();
const videoSchema = z.object({
  title: str,
  venue: str,
  date,
  video: z.string().regex(/^[\w-]{11}$/),
  duration: sec.optional(),
  surround: z.boolean(),
  image: num.int().min(0).max(4),
  chapters: z.array(z.object({ title: str, second: sec })).max(100),
});
const asset = z.object({
  title: str,
  artist: str,
  part: str,
  image: num.int().min(0).max(15),
});
const result = z.object({
  job: z.string().regex(/^[a-f0-9]{64}$/),
  audioOffsetMs: num,
  audioDriftPpm: num,
  audioSyncConfidence: num.min(0).max(1),
  audioProcessedAt: num.int(),
  surround: z.boolean(),
});
export async function GET(req: Request) {
  const a = await access();
  if (!a) return fail("밴드에 접근할 수 없습니다.", 403);
  const p = new URL(req.url).searchParams,
    id = p.get("file");
  if (!id) return Response.json(await snapshot(a), { headers });
  const r = await a.db.select().from(records).where(eq(records.id, id)).get();
  if (!r || !["score", "sound"].includes(r.kind))
    return fail("파일이 없습니다.", 404);
  const object = await env.BUCKET!.get(id);
  if (!object) return fail("파일이 없습니다.", 404);
  return new Response(object.body as unknown as BodyInit, {
    headers: {
      ...headers,
      "Content-Type":
        object.httpMetadata?.contentType || "application/octet-stream",
      "Content-Length": String(object.size),
      "Content-Disposition":
        (p.has("download") ? "attachment" : "inline") +
        "; filename*=UTF-8''" +
        encodeURIComponent(JSON.parse(r.data).filename),
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
function typeOf(b: Uint8Array, sound: boolean) {
  const hex = Array.from(b.slice(0, 8))
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
  if (sound)
    return hex.startsWith("494433") || (b[0] === 255 && (b[1] & 254) === 250)
      ? "audio/mpeg"
      : b[0] === 255 && (b[1] & 246) === 240
        ? "audio/aac"
        : "";
  return hex.startsWith("255044462d")
    ? "application/pdf"
    : hex.startsWith("89504e470d0a1a0a")
      ? "image/png"
      : hex.startsWith("ffd8ff")
        ? "image/jpeg"
        : "";
}
export async function POST(req: Request) {
  if (
    req.headers.get("x-band") !== "1" ||
    req.headers.get("sec-fetch-site") === "cross-site"
  )
    return fail("다른 사이트의 요청입니다.", 403);
  const a = await access();
  if (!a) return fail("밴드에 접근할 수 없습니다.", 403);
  const { db, owner, uid, name, group } = a;
  try {
    const multi = req.headers
      .get("Content-Type")
      ?.startsWith("multipart/form-data");
    if (
      Number(req.headers.get("Content-Length")) >
      (multi ? 51 * 1024 * 1024 : 64000)
    )
      return fail("파일이 너무 큽니다.");
    const form = multi ? await req.formData() : null;
    const d = form ? JSON.parse(String(form.get("data"))) : await req.json();
    const { kind } = d;
    const row = {
      id: crypto.randomUUID(),
      uid,
      kind,
      author: name,
      created: Date.now(),
    };
    if (kind === "settings" || kind === "invite" || kind === "revoke") {
      if (!owner) return fail("관리자만 변경할 수 있습니다.", 403);
      if (kind === "settings") {
        const settings = z
          .object({
            samples: z.boolean(),
            google: z
              .string()
              .regex(/^$|^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/),
            workerKey: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .nullable()
              .optional(),
          })
          .parse(d);
        await db
          .update(band)
          .set({ ...settings, samples: Number(settings.samples) })
          .where(eq(band.id, 1));
      } else {
        const email = z
          .string()
          .trim()
          .email()
          .max(250)
          .parse(d.email)
          .toLowerCase();
        if (email === a.email) return fail("본인은 이미 관리자입니다.");
        if (kind === "invite")
          await db
            .insert(members)
            .values({ email, name: "가입 대기" })
            .onConflictDoNothing();
        else await db.delete(members).where(eq(members.email, email));
      }
    } else if (kind === "session") {
      const v = videoSchema.parse({ ...d, video: youtubeId(d.video || "") });
      if (v.duration && v.chapters.some((c) => c.second >= v.duration!))
        return fail("곡 시작 시간이 영상을 벗어났습니다.");
      let audio = {};
      if (d.proof || d.audioSource === "external_recording") {
        if (!owner || !group.workerKey || !d.proof)
          return fail("연결된 워커의 승인이 필요합니다.", 403);
        const { message, signature } = z
          .object({
            message: z.string().max(2048),
            signature: z.string().regex(/^[0-9a-f]{64}$/),
          })
          .parse(d.proof);
        const bytes = (s: string) =>
          Uint8Array.from(s.match(/../g)!, (x) => parseInt(x, 16));
        const key = await crypto.subtle.importKey(
          "raw",
          bytes(group.workerKey),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["verify"],
        );
        if (
          !(await crypto.subtle.verify(
            "HMAC",
            key,
            bytes(signature),
            new TextEncoder().encode(message),
          ))
        )
          return fail("워커 서명 오류", 403);
        const { surround, ...data } = result.parse(JSON.parse(message));
        if (v.surround !== surround)
          return fail("360° 옵션을 바꾼 후에는 다시 검증하세요.");
        audio = {
          ...data,
          audioSource: "external_recording",
          audioSyncStatus: "ready",
        };
      }
      await db
        .insert(records)
        .values({ ...row, ...audio, video: v.video, data: JSON.stringify(v) });
    } else if (kind === "score" || kind === "sound") {
      const meta = asset.parse(d),
        file = form?.get("file");
      const sound = kind === "sound";
      if (
        !file ||
        typeof file === "string" ||
        !file.size ||
        file.size > (sound ? 50 : 20) * 1024 * 1024
      )
        return fail("파일 용량을 확인하세요.");
      const type = typeOf(
        new Uint8Array(await file.slice(0, 16).arrayBuffer()),
        sound,
      );
      if (!type)
        return fail(
          sound
            ? "MP3 또는 AAC 파일을 확인하세요."
            : "PDF, JPG 또는 PNG 파일만 올릴 수 있습니다.",
        );
      const filename = file.name.replace(/[\\/\u0000-\u001f]/g, "").slice(-160);
      const data = JSON.stringify({
        ...meta,
        filename,
        bytes: file.size,
        date: today(),
      });
      await env.BUCKET!.put(
        row.id,
        file.stream() as unknown as ReadableStream,
        { httpMetadata: { contentType: type } },
      );
      try {
        await db
          .insert(records)
          .values({ ...row, audioAssetId: sound ? row.id : null, data });
      } catch (e) {
        await env.BUCKET!.delete(row.id);
        throw e;
      }
    } else if (kind === "comment") {
      const item = z
        .object({
          title: z.string().trim().min(1).max(1000),
          part: str,
          parent: str,
          second: sec,
        })
        .parse(d);
      const parent = await db
        .select()
        .from(records)
        .where(eq(records.id, item.parent))
        .get();
      if (
        parent?.kind !== "session" &&
        !(group.samples && /^demo[0-4]$/.test(item.parent))
      )
        return fail("합주를 찾지 못했습니다.");
      const len = parent ? JSON.parse(parent.data).duration : 48;
      if (len && item.second >= len)
        return fail("영상 길이 안의 시간을 입력하세요.");
      await db
        .insert(records)
        .values({
          ...row,
          parent: item.parent,
          data: JSON.stringify({ ...item, date: today() }),
        });
    } else if (kind === "event") {
      const info = z
        .object({
          title: str,
          venue: str,
          date,
          time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        })
        .parse(d);
      await db.insert(records).values({ ...row, data: JSON.stringify(info) });
    } else if (kind === "verify") {
      const id = str.parse(d.id);
      const r = await db.select().from(records).where(eq(records.id, id)).get();
      if (!r || r.kind !== "session" || (!owner && r.uid !== uid))
        return fail("확인 권한이 없습니다.", 403);
      await db
        .update(records)
        .set({
          data: JSON.stringify({
            ...JSON.parse(r.data),
            verified: true,
            verifiedAt: Date.now(),
          }),
        })
        .where(eq(records.id, id));
    } else if (kind === "delete") {
      const id = str.parse(d.id);
      const r = await db.select().from(records).where(eq(records.id, id)).get();
      if (!r || (!owner && uid !== r.uid))
        return fail("삭제 권한이 없습니다.", 403);
      if (["score", "sound"].includes(r.kind)) await env.BUCKET!.delete(id);
      await db
        .delete(records)
        .where(or(eq(records.id, id), eq(records.parent, id)));
    } else return fail("지원하지 않는 요청입니다.");
    return Response.json(await snapshot((await access())!), { headers });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return fail("입력값과 파일 형식을 확인해 주세요.");
    if (
      String(e).includes("UNIQUE") ||
      String((e as Error).cause).includes("UNIQUE")
    )
      return fail("이미 등록된 영상 또는 작업입니다.", 409);
    return fail("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.", 500);
  }
}
