import { getDb } from "@/db";
import { band, records, members } from "@/db/schema";
import { eq, desc, and, isNull } from "drizzle-orm";
import { getChatGPTUser } from "./chatgpt-auth";
import type { State } from "./model";
export async function access() {
  const who = await getChatGPTUser();
  if (!who) return null;
  const { userId: uid, displayName: name } = who,
    email = who.email.toLowerCase();
  const db = getDb();
  let group = await db.select().from(band).where(eq(band.id, 1)).get();
  // First visit is made while Sites access is owner-only.
  if (!group) {
    await db.insert(band).values({ id: 1, owner: uid }).onConflictDoNothing();
    group = await db.select().from(band).where(eq(band.id, 1)).get();
  }
  if (!group) return null;
  const owner = uid === group.owner;
  if (!owner) {
    // Bind a pending invitation once. Existing members are identified by the
    // stable site user ID, even if their account email subsequently changes.
    const member = () =>
      db
        .select({ uid: members.uid })
        .from(members)
        .where(eq(members.uid, uid))
        .get();
    if (!(await member())) {
      const claimed = await db
        .update(members)
        .set({ uid, name })
        .where(and(eq(members.email, email), isNull(members.uid)))
        .returning({ uid: members.uid })
        .get();
      if (!claimed && !(await member())) return null;
    }
  }
  return { db, group, owner, uid, name, email };
}
export type Account = NonNullable<Awaited<ReturnType<typeof access>>>;
export async function snapshot({
  db,
  group,
  owner,
  uid,
  name,
}: Account): Promise<State> {
  // Only expose fields used by the archive. Keep worker job IDs and errors local to the server.
  const rows = await db
    .select({
      id: records.id,
      kind: records.kind,
      uid: records.uid,
      author: records.author,
      parent: records.parent,
      video: records.video,
      audioSource: records.audioSource,
      audioSyncStatus: records.audioSyncStatus,
      audioOffsetMs: records.audioOffsetMs,
      audioDriftPpm: records.audioDriftPpm,
      audioSyncConfidence: records.audioSyncConfidence,
      audioProcessedAt: records.audioProcessedAt,
      data: records.data,
      created: records.created,
    })
    .from(records)
    .orderBy(desc(records.created));
  return {
    user: name,
    owner,
    google: owner ? group.google : "",
    paired: !!group.workerKey,
    samples: !!group.samples,
    members: owner
      ? await db
          .select({ name: members.name, email: members.email })
          .from(members)
      : [],
    entries: rows
      .filter(
        ({ parent }) => group.samples || !parent || !/^demo[0-4]$/.test(parent),
      )
      .map(({ data, uid: who, ...meta }) => ({
        ...JSON.parse(data),
        ...meta,
        mine: uid === who || owner,
      })),
  };
}
