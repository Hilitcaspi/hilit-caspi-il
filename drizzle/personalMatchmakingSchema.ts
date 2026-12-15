import { bigint, boolean, index, int, mysqlEnum, mysqlTable, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

export const personalMatchmakingOrders = mysqlTable("personal_matchmaking_orders", {
  id: varchar("id", { length: 36 }).primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  fullName: varchar("full_name", { length: 200 }).notNull(),
  phone: varchar("phone", { length: 30 }).notNull(),
  policyVersion: varchar("policy_version", { length: 64 }).notNull(),
  identityHmac: varchar("identity_hmac", { length: 64 }).notNull(),
  // Nullable for pre-rollout orders; all new personal checkouts require it.
  trackingTokenHash: varchar("tracking_token_hash", { length: 64 }),
  verifiedSingleId: int("verified_single_id"),
  amountAgorot: int("amount_agorot").notNull(),
  baseAgorot: int("base_agorot").notNull(),
  databaseCreditAgorot: int("database_credit_agorot").notNull(),
  launchDiscountAgorot: int("launch_discount_agorot").notNull(),
  proposalTarget: int("proposal_target").notNull(),
  priorityMeeting: boolean("priority_meeting").notNull(),
  launchActive: boolean("launch_active").notNull(),
  processToken: varchar("process_token", { length: 255 }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, t => ({ processIdx: uniqueIndex("personal_orders_process_uq").on(t.processToken), emailIdx: index("personal_orders_email_idx").on(t.email) }));

/** Confirmed receipts only. An unquoted legacy receipt is tracked for review without granting bonuses. */
export const personalMatchmakingPurchases = mysqlTable("personal_matchmaking_purchases", {
  id: int("id").autoincrement().primaryKey(),
  orderId: varchar("order_id", { length: 36 }),
  transactionId: varchar("transaction_id", { length: 200 }).notNull(),
  processToken: varchar("process_token", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  fullName: varchar("full_name", { length: 200 }).notNull(),
  phone: varchar("phone", { length: 30 }).notNull(),
  singleId: int("single_id"),
  amountAgorot: int("amount_agorot").notNull(),
  baseAgorot: int("base_agorot").notNull(),
  databaseCreditAgorot: int("database_credit_agorot").notNull(),
  launchDiscountAgorot: int("launch_discount_agorot").notNull(),
  proposalTarget: int("proposal_target").notNull(),
  priorityMeeting: boolean("priority_meeting").notNull(),
  launchActive: boolean("launch_active").notNull(),
  status: mysqlEnum("status", ["pending_profile", "awaiting_meeting", "active", "continuing", "completed", "requires_review"]).notNull(),
  paidAt: bigint("paid_at", { mode: "number" }).notNull(),
  meetingAt: bigint("meeting_at", { mode: "number" }),
  serviceEndsAt: bigint("service_ends_at", { mode: "number" }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, t => ({
  transactionIdx: uniqueIndex("personal_purchases_transaction_uq").on(t.transactionId),
  processIdx: uniqueIndex("personal_purchases_process_uq").on(t.processToken),
  orderIdx: uniqueIndex("personal_purchases_order_uq").on(t.orderId),
  singleIdx: index("personal_purchases_single_idx").on(t.singleId),
  statusIdx: index("personal_purchases_status_idx").on(t.status),
}));
export type PersonalMatchmakingOrder = typeof personalMatchmakingOrders.$inferSelect;
export type PersonalMatchmakingPurchase = typeof personalMatchmakingPurchases.$inferSelect;

/** A recipient-specific draft assignment. Does not approve or dispatch a proposal. */
export const personalMatchmakingAssignments = mysqlTable("personal_matchmaking_assignments", {
  id: int("id").autoincrement().primaryKey(),
  purchaseId: int("purchase_id").notNull(),
  singleId: int("single_id").notNull(),
  candidateSingleId: int("candidate_single_id").notNull(),
  matchId: int("match_id").notNull(),
  assignedAt: bigint("assigned_at", { mode: "number" }).notNull(),
}, t => ({
  recipientMatchIdx: uniqueIndex("personal_assignment_recipient_match_uq").on(t.singleId, t.matchId),
  purchaseCandidateIdx: uniqueIndex("personal_assignment_purchase_candidate_uq").on(t.purchaseId, t.candidateSingleId),
  purchaseIdx: index("personal_assignment_purchase_idx").on(t.purchaseId),
}));
export type PersonalMatchmakingAssignment = typeof personalMatchmakingAssignments.$inferSelect;

/** Real external people, recorded manually by staff. No singles/matches linkage. */
export const personalMatchmakingExternalProposals = mysqlTable("personal_matchmaking_external_proposals", {
  id: varchar("id", { length: 36 }).primaryKey(),
  purchaseId: int("purchase_id").notNull(),
  candidateKey: varchar("candidate_key", { length: 64 }).notNull(),
  candidateName: varchar("candidate_name", { length: 200 }).notNull(),
  phone: varchar("phone", { length: 30 }).notNull(),
  matchDate: varchar("match_date", { length: 10 }).notNull(),
  compatibilityNotes: varchar("compatibility_notes", { length: 2000 }).notNull(),
  outcome: mysqlEnum("outcome", ["unknown", "successful", "unsuccessful"]).notNull(),
  notes: varchar("notes", { length: 4000 }).notNull(),
  status: mysqlEnum("status", ["draft", "proposed", "in_contact", "closed", "void"]).notNull(),
  followUpDate: varchar("follow_up_date", { length: 10 }),
  revision: int("revision").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  createdByActorType: mysqlEnum("created_by_actor_type", ["admin", "team"]),
  createdByActorId: int("created_by_actor_id"),
  updatedByActorType: mysqlEnum("updated_by_actor_type", ["admin", "team"]),
  updatedByActorId: int("updated_by_actor_id"),
}, t => ({
  purchaseIdx: index("personal_external_purchase_idx").on(t.purchaseId),
  candidateIdx: uniqueIndex("personal_external_purchase_candidate_uq").on(t.purchaseId, t.candidateKey),
}));
export type PersonalMatchmakingExternalProposal = typeof personalMatchmakingExternalProposals.$inferSelect;

/** Staff shortlist/manual declarations only; never dispatches or changes a match. */
export const personalMatchmakingSavedCandidates = mysqlTable("personal_matchmaking_saved_candidates", {
  id: varchar("id", { length: 36 }).primaryKey(),
  ownerSingleId: int("owner_single_id").notNull(),
  candidateSingleId: int("candidate_single_id").notNull(),
  status: mysqlEnum("status", ["potential", "offered", "archived"]).notNull(),
  purchaseId: int("purchase_id"),
  matchDate: varchar("match_date", { length: 10 }),
  notes: varchar("notes", { length: 2000 }).notNull(),
  revision: int("revision").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  createdByActorType: mysqlEnum("created_by_actor_type", ["admin", "team"]),
  createdByActorId: int("created_by_actor_id"),
  updatedByActorType: mysqlEnum("updated_by_actor_type", ["admin", "team"]),
  updatedByActorId: int("updated_by_actor_id"),
}, t => ({
  ownerCandidateIdx: uniqueIndex("personal_saved_owner_candidate_uq").on(t.ownerSingleId, t.candidateSingleId),
  ownerUpdatedIdx: index("personal_saved_owner_updated_idx").on(t.ownerSingleId, t.updatedAt),
  purchaseIdx: index("personal_saved_purchase_idx").on(t.purchaseId),
}));
export type PersonalMatchmakingSavedCandidate = typeof personalMatchmakingSavedCandidates.$inferSelect;
