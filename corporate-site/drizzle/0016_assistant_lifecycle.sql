-- Public conversation capabilities are credentials, not indefinite recovery links.
-- Existing capabilities expire immediately; history remains available to the owner.
ALTER TABLE assistant_conversations ADD COLUMN capability_expires_at text NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
--> statement-breakpoint
ALTER TABLE assistant_conversations ADD COLUMN capability_revoked_at text;
--> statement-breakpoint
ALTER TABLE assistant_conversations ADD COLUMN capability_version integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE assistant_conversations ADD COLUMN previous_token_hash text;
--> statement-breakpoint
ALTER TABLE assistant_conversations ADD COLUMN rotation_key text;
--> statement-breakpoint
CREATE TABLE assistant_transaction_guards (id text PRIMARY KEY NOT NULL, valid integer NOT NULL, CONSTRAINT assistant_guard_valid CHECK(valid=1));
--> statement-breakpoint
CREATE TABLE assistant_cursor_keys (id text PRIMARY KEY NOT NULL, secret text NOT NULL);
--> statement-breakpoint
CREATE TABLE assistant_inbox_order (
 sequence integer PRIMARY KEY AUTOINCREMENT NOT NULL,
 conversation_id text NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
 created_at text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX assistant_inbox_order_conversation_id_unique ON assistant_inbox_order(conversation_id);
--> statement-breakpoint
CREATE INDEX assistant_inbox_created ON assistant_inbox_order(created_at,conversation_id);
--> statement-breakpoint
INSERT INTO assistant_inbox_order(conversation_id,created_at) SELECT id,created_at FROM assistant_conversations WHERE status!='assistant' ORDER BY created_at,id;
--> statement-breakpoint
CREATE TRIGGER assistant_inbox_initial AFTER INSERT ON assistant_conversations WHEN NEW.status!='assistant'
BEGIN INSERT OR IGNORE INTO assistant_inbox_order(conversation_id,created_at) VALUES(NEW.id,NEW.created_at); END;
--> statement-breakpoint
CREATE TRIGGER assistant_inbox_handoff AFTER UPDATE OF status ON assistant_conversations WHEN NEW.status!='assistant'
BEGIN INSERT OR IGNORE INTO assistant_inbox_order(conversation_id,created_at) VALUES(NEW.id,NEW.created_at); END;
--> statement-breakpoint
CREATE TABLE assistant_erp_transfers (
 conversation_id text PRIMARY KEY NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
 request_id text REFERENCES cleaning_requests(id),
 draft_json text NOT NULL,draft_hash text NOT NULL,
 version integer NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'DRAFT',
 consented_at text,consent_token_version integer,consent_revoked_at text,
 consent_version text NOT NULL DEFAULT 'assistant-erp-v1',
 created_at text NOT NULL,updated_at text NOT NULL,
 last_mutation text NOT NULL,request_hash text NOT NULL,
 CONSTRAINT assistant_transfer_version CHECK(version>0),
 CONSTRAINT assistant_transfer_state CHECK(state IN ('DRAFT','APPROVED','DECLINED','QUEUED','CANCELLED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX assistant_erp_transfers_request_id_unique ON assistant_erp_transfers(request_id);
