CREATE TABLE `studio_template_history` (
	`revision` integer PRIMARY KEY NOT NULL,
	`digest` text,
	`action` text NOT NULL,
	`content_revision` text DEFAULT '' NOT NULL,
	`mapping_json` text DEFAULT '{}' NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` text NOT NULL,
	`mutation_key` text NOT NULL,
	`request_hash` text NOT NULL,
	CONSTRAINT "studio_template_action" CHECK("studio_template_history"."action" IN ('select','activate','rollback'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `studio_template_mutation` ON `studio_template_history` (`mutation_key`);--> statement-breakpoint
CREATE TABLE `studio_template_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`active_digest` text,
	`draft_digest` text,
	`draft_content_revision` text DEFAULT '' NOT NULL,
	`draft_mapping_json` text DEFAULT '{}' NOT NULL,
	`active_content_revision` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`last_mutation` text DEFAULT '' NOT NULL,
	CONSTRAINT "studio_template_singleton" CHECK("studio_template_state"."id"=1)
);
--> statement-breakpoint
CREATE TABLE `studio_templates` (
	`digest` text PRIMARY KEY NOT NULL,
	`manifest_json` text NOT NULL,
	`package_json` text DEFAULT '{}' NOT NULL,
	`layout_json` text DEFAULT '{}' NOT NULL,
	`manifest_sha256` text DEFAULT '' NOT NULL,
	`package_bytes` integer DEFAULT 0 NOT NULL,
	`template_id` text NOT NULL,
	`template_version` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);

--> statement-breakpoint
INSERT INTO studio_template_state (id,version,last_mutation) VALUES (1,0,'');

--> statement-breakpoint
CREATE UNIQUE INDEX `studio_template_identity` ON `studio_templates` (`template_id`,`template_version`);
--> statement-breakpoint
CREATE TABLE `studio_template_assets` (
 `digest` text NOT NULL REFERENCES `studio_templates` (`digest`) ON DELETE CASCADE,
 `path` text NOT NULL, `media_type` text NOT NULL, `bytes` integer NOT NULL,
 `sha256` text NOT NULL, `data_base64` text NOT NULL,
 PRIMARY KEY (`digest`,`path`)
);
--> statement-breakpoint
CREATE TABLE `studio_template_imports` (
 `id` text PRIMARY KEY NOT NULL, `actor_id` text NOT NULL, `state` text NOT NULL,
 `archive_sha256` text NOT NULL, `archive_base64` text DEFAULT '' NOT NULL, `bytes` integer NOT NULL,
 `digest` text, `error_code` text DEFAULT '' NOT NULL, `created_at` integer NOT NULL, `expires_at` integer NOT NULL,
 CONSTRAINT "studio_template_import_state" CHECK (`state` IN ('VALIDATING','READY','REJECTED','CANCELLED','FAILED'))
);
--> statement-breakpoint
CREATE INDEX `studio_template_import_expiry` ON `studio_template_imports` (`expires_at`);
