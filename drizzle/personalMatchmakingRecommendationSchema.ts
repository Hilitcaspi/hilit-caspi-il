import { bigint, index, int, mysqlEnum, mysqlTable, text, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/** Private staff recommendation drafts. Never a delivery/count declaration. */
export const personalMatchmakingRecommendations = mysqlTable("personal_matchmaking_recommendations", {
  id: varchar("id", { length: 36 }).primaryKey(),
  ownerSingleId: int("owner_single_id").notNull(),
  candidateSingleId: int("candidate_single_id").notNull(),
  rank: int("rank").notNull(),
  status: mysqlEnum("status", ["recommended", "archived"]).notNull(),
  revision: int("revision").notNull(),
  staffRationale: text("staff_rationale").notNull(),
  clickNarrative: text("click_narrative").notNull(),
  otherNarrative: text("other_narrative").notNull(),
  concernsJson: text("concerns_json").notNull(),
  sourcesJson: text("sources_json").notNull(),
  mapRevision: int("map_revision").notNull(),
  // A frozen association for recipient-specific reminders. Not delivery evidence.
  sentMatchId: int("sent_match_id"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  createdByActorType: mysqlEnum("created_by_actor_type", ["admin", "team"]),
  createdByActorId: int("created_by_actor_id"),
  updatedByActorType: mysqlEnum("updated_by_actor_type", ["admin", "team"]),
  updatedByActorId: int("updated_by_actor_id"),
}, t => ({
  ownerCandidateIdx: uniqueIndex("personal_recommendation_owner_candidate_uq").on(t.ownerSingleId, t.candidateSingleId),
  ownerRankIdx: index("personal_recommendation_owner_rank_idx").on(t.ownerSingleId, t.status, t.rank),
  sentMatchIdx: uniqueIndex("personal_recommendation_sent_match_uq").on(t.sentMatchId),
}));
export type PersonalMatchmakingRecommendation = typeof personalMatchmakingRecommendations.$inferSelect;
