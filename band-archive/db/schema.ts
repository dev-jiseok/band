import {
  sqliteTable,
  text,
  integer,
  index,
  real,
} from "drizzle-orm/sqlite-core";

export const band = sqliteTable("band", {
  id: integer("id").primaryKey(),
  owner: text("owner").notNull(),
  workerKey: text("worker_key"),
  google: text("google").notNull().default(""),
  samples: integer("samples").notNull().default(1),
});
export const members = sqliteTable("members", {
  email: text("email").primaryKey(),
  uid: text("uid").unique(),
  name: text("name").notNull(),
});
export const records = sqliteTable(
  "records",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    uid: text("uid").notNull(),
    author: text("author").notNull(),
    parent: text("parent"),
    video: text("video").unique(),
    audioSource: text("audio_source").notNull().default("embedded"),
    audioSyncStatus: text("audio_sync_status")
      .notNull()
      .default("not_required"),
    audioOffsetMs: real("audio_offset_ms"),
    audioDriftPpm: real("audio_drift_ppm"),
    audioSyncConfidence: real("audio_sync_confidence"),
    audioErrorCode: text("audio_error_code"),
    audioProcessedAt: integer("audio_processed_at"),
    audioAssetId: text("audio_asset_id"),
    job: text("job").unique(),
    data: text("data").notNull(),
    created: integer("created").notNull(),
  },
  (table) => [
    index("records_created").on(table.created),
    index("records_parent").on(table.parent),
  ],
);
