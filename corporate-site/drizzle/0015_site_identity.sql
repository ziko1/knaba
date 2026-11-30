CREATE TABLE `site_identity_proofs` (
 `token_hash` text PRIMARY KEY NOT NULL,
 `subject_id` text NOT NULL,
 `session_hash` text NOT NULL,
 `purpose` text NOT NULL,
 `scope_hash` text NOT NULL,
 `created_at` integer NOT NULL,
 `expires_at` integer NOT NULL,
 `consumed_at` integer,
 CONSTRAINT `site_identity_purpose` CHECK (`purpose` IN ('LINK','LOGIN')),
 CONSTRAINT `site_identity_ttl` CHECK (`expires_at` > `created_at` AND `expires_at` <= `created_at` + 300),
 CONSTRAINT `site_identity_hashes` CHECK (length(`token_hash`)=64 AND length(`session_hash`)=64 AND length(`scope_hash`)=64)
);
--> statement-breakpoint
CREATE INDEX `site_identity_subject` ON `site_identity_proofs` (`subject_id`,`purpose`);
--> statement-breakpoint
CREATE INDEX `site_identity_expiry` ON `site_identity_proofs` (`expires_at`);
