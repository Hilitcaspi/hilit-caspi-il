-- Additive only. Dates are Unix milliseconds; only SHA-256 token hashes persist.
-- No foreign keys or changes to existing profile, purchase or matching tables.
CREATE TABLE IF NOT EXISTS `click_maps` (
  `id` int NOT NULL AUTO_INCREMENT,
  `single_id` int NOT NULL,
  `draft_json` mediumtext NOT NULL,
  `revision` int NOT NULL DEFAULT 0,
  `published_json` mediumtext NULL,
  `published_revision` int NULL,
  `published_at` bigint NULL,
  `share_token_hash` varchar(64) NULL,
  `expires_at` bigint NULL,
  `revoked_at` bigint NULL,
  `preparation_json` mediumtext NULL,
  `preparation_at` bigint NULL,
  `response_json` mediumtext NULL,
  `response_revision` int NULL,
  `response_at` bigint NULL,
  `created_at` bigint NOT NULL,
  `updated_at` bigint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `click_maps_single_uq` (`single_id`),
  UNIQUE KEY `click_maps_token_hash_uq` (`share_token_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
