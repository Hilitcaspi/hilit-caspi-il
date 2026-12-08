CREATE TABLE `personal_matchmaking_assignments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`purchase_id` int NOT NULL,
	`single_id` int NOT NULL,
	`candidate_single_id` int NOT NULL,
	`match_id` int NOT NULL,
	`assigned_at` bigint NOT NULL,
	CONSTRAINT `personal_matchmaking_assignments_id` PRIMARY KEY(`id`),
	CONSTRAINT `personal_assignment_recipient_match_uq` UNIQUE(`single_id`,`match_id`),
	CONSTRAINT `personal_assignment_purchase_candidate_uq` UNIQUE(`purchase_id`,`candidate_single_id`)
);
--> statement-breakpoint
CREATE TABLE `personal_matchmaking_orders` (
	`id` varchar(36) NOT NULL,
	`email` varchar(320) NOT NULL,
	`full_name` varchar(200) NOT NULL,
	`phone` varchar(30) NOT NULL,
	`policy_version` varchar(64) NOT NULL,
	`identity_hmac` varchar(64) NOT NULL,
	`verified_single_id` int,
	`amount_agorot` int NOT NULL,
	`base_agorot` int NOT NULL,
	`database_credit_agorot` int NOT NULL,
	`launch_discount_agorot` int NOT NULL,
	`proposal_target` int NOT NULL,
	`priority_meeting` boolean NOT NULL,
	`launch_active` boolean NOT NULL,
	`process_token` varchar(255),
	`created_at` bigint NOT NULL,
	CONSTRAINT `personal_matchmaking_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `personal_orders_process_uq` UNIQUE(`process_token`)
);
--> statement-breakpoint
CREATE TABLE `personal_matchmaking_purchases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`order_id` varchar(36),
	`transaction_id` varchar(200) NOT NULL,
	`process_token` varchar(255) NOT NULL,
	`email` varchar(320) NOT NULL,
	`full_name` varchar(200) NOT NULL,
	`phone` varchar(30) NOT NULL,
	`single_id` int,
	`amount_agorot` int NOT NULL,
	`base_agorot` int NOT NULL,
	`database_credit_agorot` int NOT NULL,
	`launch_discount_agorot` int NOT NULL,
	`proposal_target` int NOT NULL,
	`priority_meeting` boolean NOT NULL,
	`launch_active` boolean NOT NULL,
	`status` enum('pending_profile','awaiting_meeting','active','continuing','completed','requires_review') NOT NULL,
	`paid_at` bigint NOT NULL,
	`meeting_at` bigint,
	`service_ends_at` bigint,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `personal_matchmaking_purchases_id` PRIMARY KEY(`id`),
	CONSTRAINT `personal_purchases_transaction_uq` UNIQUE(`transaction_id`),
	CONSTRAINT `personal_purchases_process_uq` UNIQUE(`process_token`),
	CONSTRAINT `personal_purchases_order_uq` UNIQUE(`order_id`)
);
--> statement-breakpoint
CREATE INDEX `personal_assignment_purchase_idx` ON `personal_matchmaking_assignments` (`purchase_id`);--> statement-breakpoint
CREATE INDEX `personal_orders_email_idx` ON `personal_matchmaking_orders` (`email`);--> statement-breakpoint
CREATE INDEX `personal_purchases_single_idx` ON `personal_matchmaking_purchases` (`single_id`);--> statement-breakpoint
CREATE INDEX `personal_purchases_status_idx` ON `personal_matchmaking_purchases` (`status`);