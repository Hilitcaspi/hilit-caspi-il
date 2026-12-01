ALTER TABLE `singles` ADD `isPersonalMatchmaking` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `singles` ADD `personalMatchmakingStartedAt` bigint;--> statement-breakpoint
ALTER TABLE `singles` ADD `isVipWeekly` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `singles` ADD `vipWeeklyStartedAt` bigint;