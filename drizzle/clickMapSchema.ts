import {
  bigint,
  int,
  mediumtext,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/** Independent private documents. No questionnaire, purchase or matching fields. */
export const clickMaps = mysqlTable(
  "click_maps",
  {
    id: int("id").autoincrement().primaryKey(),
    singleId: int("single_id").notNull(),
    // MEDIUMTEXT accommodates the complete bounded Unicode document. JSON is
    // validated by the shared contract before every write and projection.
    draftJson: mediumtext("draft_json").notNull(),
    revision: int("revision").notNull().default(0),
    publishedJson: mediumtext("published_json"),
    publishedRevision: int("published_revision"),
    publishedAt: bigint("published_at", { mode: "number" }),
    shareTokenHash: varchar("share_token_hash", { length: 64 }),
    expiresAt: bigint("expires_at", { mode: "number" }),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    preparationJson: mediumtext("preparation_json"),
    preparationAt: bigint("preparation_at", { mode: "number" }),
    responseJson: mediumtext("response_json"),
    responseRevision: int("response_revision"),
    responseAt: bigint("response_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  table => [
    uniqueIndex("click_maps_single_uq").on(table.singleId),
    uniqueIndex("click_maps_token_hash_uq").on(table.shareTokenHash),
  ]
);

export type ClickMapRow = typeof clickMaps.$inferSelect;
export type InsertClickMapRow = typeof clickMaps.$inferInsert;
