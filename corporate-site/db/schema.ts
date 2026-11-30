import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, uniqueIndex, index, primaryKey, check } from "drizzle-orm/sqlite-core";

/** Immutable presentation packages; the site database is the authorization boundary. */
export const siteTemplates = sqliteTable('studio_templates', {
  digest:text('digest').primaryKey(), manifestJson:text('manifest_json').notNull(),
  packageJson:text('package_json').notNull().default('{}'),layoutJson:text('layout_json').notNull().default('{}'),
  manifestSha256:text('manifest_sha256').notNull().default(''),packageBytes:integer('package_bytes').notNull().default(0),
  templateId:text('template_id').notNull(),templateVersion:text('template_version').notNull(),
  createdBy:text('created_by').notNull(),createdAt:text('created_at').notNull(),
},t=>[uniqueIndex('studio_template_identity').on(t.templateId,t.templateVersion)]);
export const siteTemplateAssets = sqliteTable('studio_template_assets', {
  digest:text('digest').notNull().references(()=>siteTemplates.digest,{onDelete:'cascade'}),path:text('path').notNull(),
  mediaType:text('media_type').notNull(),bytes:integer('bytes').notNull(),sha256:text('sha256').notNull(),dataBase64:text('data_base64').notNull(),
},t=>[primaryKey({columns:[t.digest,t.path]})]);
export const siteTemplateImports = sqliteTable('studio_template_imports', {
  id:text('id').primaryKey(),actorId:text('actor_id').notNull(),state:text('state').notNull(),
  archiveSha256:text('archive_sha256').notNull(),archiveBase64:text('archive_base64').notNull().default(''),bytes:integer('bytes').notNull(),
  digest:text('digest'),errorCode:text('error_code').notNull().default(''),createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull(),
},t=>[index('studio_template_import_expiry').on(t.expiresAt),check('studio_template_import_state',sql`${t.state} IN ('VALIDATING','READY','REJECTED','CANCELLED','FAILED')`)]);
export const siteTemplateState = sqliteTable('studio_template_state', {
  id:integer('id').primaryKey(),activeDigest:text('active_digest'),draftDigest:text('draft_digest'),
  draftContentRevision:text('draft_content_revision').notNull().default(''),draftMappingJson:text('draft_mapping_json').notNull().default('{}'),
  activeContentRevision:text('active_content_revision').notNull().default(''),
  version:integer('version').notNull().default(0),lastMutation:text('last_mutation').notNull().default(''),
},t=>[check('studio_template_singleton',sql`${t.id}=1`)]);
export const siteTemplateHistory = sqliteTable('studio_template_history', {
  revision:integer('revision').primaryKey(),digest:text('digest'),action:text('action').notNull(),
  contentRevision:text('content_revision').notNull().default(''),mappingJson:text('mapping_json').notNull().default('{}'),
  actorId:text('actor_id').notNull(),createdAt:text('created_at').notNull(),
  mutationKey:text('mutation_key').notNull(),requestHash:text('request_hash').notNull(),
},t=>[uniqueIndex('studio_template_mutation').on(t.mutationKey),check('studio_template_action',sql`${t.action} IN ('select','activate','rollback')`)]);

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(), name: text("name").notNull(), email: text("email").notNull(),
  requestedRole: text("requested_role").notNull(), role: text("role"), status: text("status").notNull().default("pending"),
  privacyVersion: text("privacy_version").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
  version: integer("version").notNull().default(1), lastMutation: text("last_mutation").notNull(),
});
export const requests = sqliteTable("cleaning_requests", {
  id: text("id").primaryKey(), clientId: text("client_id").references(() => profiles.id),
  service: text("service").notNull(), objectType: text("object_type").notNull(), postcode: text("postcode").notNull(),
  area: text("area").notNull(), frequency: text("frequency").notNull(), message: text("message").notNull(),
  contactName: text("contact_name").notNull(), email: text("email").notNull(), phone: text("phone").notNull(), address: text("address").notNull(),
  status: text("status").notNull().default("new"), assignedWorkerId: text("assigned_worker_id").references(() => profiles.id),
  assignedBauleiterId: text("assigned_bauleiter_id").references(() => profiles.id),
  scheduledAt: text("scheduled_at"), checklist: text("checklist").notNull().default("[]"), workerNote: text("worker_note").notNull().default(""),
  customerFeedback: text("customer_feedback").notNull().default(""), adminReply: text("admin_reply").notNull().default(""),
  dedupeScope: text("dedupe_scope").notNull(), idempotencyKey: text("idempotency_key").notNull(), payloadHash: text("payload_hash").notNull(),
  privacyVersion: text("privacy_version").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
  version: integer("version").notNull().default(1), lastMutation: text("last_mutation").notNull(),
}, (t) => [uniqueIndex("request_idempotency").on(t.dedupeScope,t.idempotencyKey), index("request_client").on(t.clientId), index("request_worker").on(t.assignedWorkerId), index("request_bauleiter").on(t.assignedBauleiterId)]);
export const audit = sqliteTable("portal_audit", {
  id: text("id").primaryKey(), actorId: text("actor_id").notNull(), action: text("action").notNull(), entityId: text("entity_id").notNull(), createdAt: text("created_at").notNull(),
});
/** Reference-only intake queue. Delivery is an explicit operator action, never a form side effect. */
export const siteErpOutbox = sqliteTable('site_erp_outbox', {
  id:text('id').primaryKey(),requestId:text('request_id').notNull().references(()=>requests.id,{onDelete:'cascade'}),
  kind:text('kind').notNull().default('lead.upsert'),status:text('status').notNull().default('PENDING'),
  locale:text('locale').notNull().default('DE'),sourceJson:text('source_json').notNull().default('{}'),
  attempts:integer('attempts').notNull().default(0),nextAttemptAt:integer('next_attempt_at').notNull().default(0),
  leaseUntil:integer('lease_until').notNull().default(0),leaseToken:text('lease_token'),
  envelopeSha256:text('envelope_sha256'),deliveryScopeSha256:text('delivery_scope_sha256'),
  lastError:text('last_error').notNull().default(''),lastHttpStatus:integer('last_http_status'),erpEffectId:text('erp_effect_id'),
  createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull(),completedAt:text('completed_at'),
},t=>[
  uniqueIndex('site_erp_request').on(t.requestId),index('site_erp_outbox_due').on(t.status,t.nextAttemptAt,t.leaseUntil),
  check('site_erp_kind',sql`${t.kind}='lead.upsert'`),
  check('site_erp_status',sql`${t.status} IN ('PENDING','LEASED','APPLIED','REVIEW','BLOCKED','UNKNOWN')`),
  check('site_erp_locale',sql`${t.locale} IN ('DE','EN','PL','LT','RU','UK')`),
  check('site_erp_attempts',sql`${t.attempts} BETWEEN 0 AND 5`),
  check('site_erp_digest',sql`${t.envelopeSha256} IS NULL OR (length(${t.envelopeSha256})=64 AND ${t.envelopeSha256} NOT GLOB '*[^0-9a-f]*')`),
  check('site_erp_delivery_scope',sql`${t.deliveryScopeSha256} IS NULL OR (length(${t.deliveryScopeSha256})=64 AND ${t.deliveryScopeSha256} NOT GLOB '*[^0-9a-f]*')`),
]);
export const rateLimits = sqliteTable("portal_rate_limits", {
  key: text("key").primaryKey(), count: integer("count").notNull(), expiresAt: integer("expires_at").notNull(),
});

/** Each conversation has one approved customer/partner/worker and the management team. */
export const portalConversations = sqliteTable('portal_conversations', {
  id: text('id').primaryKey(),
  participantId: text('participant_id').notNull().references(() => profiles.id),
  participantRole: text('participant_role', {enum:['client','partner','worker']}).notNull(),
  requestId: text('request_id').references(() => requests.id),
  scopeKey: text('scope_key').notNull(),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
}, t => [
  uniqueIndex('portal_conversation_scope').on(t.participantId,t.participantRole,t.scopeKey),
  index('portal_conversation_updated').on(t.updatedAt,t.id),
  check('portal_conversation_role',sql`${t.participantRole} IN ('client','partner','worker')`),
  check('portal_conversation_scope_key',sql`(${t.requestId} IS NULL AND ${t.scopeKey}='direct') OR (${t.requestId} IS NOT NULL AND ${t.scopeKey}='request:' || ${t.requestId})`),
]);
export const portalMessages = sqliteTable('portal_messages', {
  sequence: integer('sequence').primaryKey({autoIncrement:true}),
  id: text('id').notNull(),
  conversationId: text('conversation_id').notNull().references(() => portalConversations.id),
  authorId: text('author_id').notNull(), authorName: text('author_name').notNull(),
  authorRole: text('author_role', {enum:['client','partner','worker','bauleiter','admin','owner']}).notNull(),
  body: text('body').notNull(), idempotencyKey: text('idempotency_key').notNull(),
  payloadHash: text('payload_hash').notNull(), createdAt: text('created_at').notNull(),
}, t => [
  uniqueIndex('portal_message_id').on(t.id),
  uniqueIndex('portal_message_retry').on(t.conversationId,t.authorId,t.idempotencyKey),
  index('portal_message_thread').on(t.conversationId,t.sequence),
  check('portal_message_role',sql`${t.authorRole} IN ('client','partner','worker','bauleiter','admin','owner')`),
  check('portal_message_length',sql`length(${t.body}) BETWEEN 1 AND 2000`),
]);

/** A visitor owns only conversations for which they hold a high-entropy secret. */
export const assistantConversations = sqliteTable("assistant_conversations", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  capabilityExpiresAt: text('capability_expires_at').notNull().default('1970-01-01T00:00:00.000Z'),
  capabilityRevokedAt: text('capability_revoked_at'), capabilityVersion: integer('capability_version').notNull().default(1),
  previousTokenHash: text('previous_token_hash'), rotationKey: text('rotation_key'),
  locale: text("locale").notNull(),
  status: text("status").notNull().default("assistant"),
  contactName: text("contact_name").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  contactPhone: text("contact_phone").notNull().default(""),
  privacyVersion: text("privacy_version").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, t => [index("assistant_conversations_updated").on(t.updatedAt)]);
export const assistantMessages = sqliteTable("assistant_messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => assistantConversations.id),
  sender: text("sender").notNull(),
  kind: text("kind").notNull().default("text"),
  content: text("content").notNull(),
  requestKey: text("request_key").notNull(),
  createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("assistant_message_retry").on(t.conversationId,t.requestKey),index("assistant_messages_thread").on(t.conversationId,t.createdAt)]);
export const assistantOffers = sqliteTable("assistant_offers", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => assistantConversations.id),
  content: text("content").notNull(),
  state: text("state").notNull().default("pending"),
  requestKey: text("request_key").notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
}, t => [uniqueIndex("assistant_offer_retry").on(t.conversationId,t.requestKey),index("assistant_offers_thread").on(t.conversationId,t.createdAt)]);

/** Minimal event metadata only; never copy message text or contact PII to the outbox. */
export const assistantNotifications = sqliteTable("assistant_notifications", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => assistantConversations.id),
  eventKey: text("event_key").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: integer("next_attempt_at").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  sentAt: text("sent_at"),
}, t => [uniqueIndex("assistant_notification_event").on(t.eventKey),index("assistant_notification_due").on(t.status,t.nextAttemptAt)]);


/** Published website copy is separate from CRM/ERP records and never stores credentials. */
export const studioPages = sqliteTable('studio_pages', {
  pagePath: text('page_path').primaryKey(),
  draftJson: text('draft_json').notNull().default('[]'),
  draftVersion: integer('draft_version').notNull().default(0),
  publishedJson: text('published_json').notNull().default('[]'),
  publishedVersion: integer('published_version').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
  updatedBy: text('updated_by').notNull(),
});
export const studioRevisions = sqliteTable('studio_revisions', {
  id: text('id').primaryKey(),
  pagePath: text('page_path').notNull().references(()=>studioPages.pagePath),
  version: integer('version').notNull(),
  action: text('action').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  actorId: text('actor_id').notNull(),
  createdAt: text('created_at').notNull(),
}, t=>[index('studio_revision_history').on(t.pagePath,t.createdAt)]);
/** Conservative maximum-cost reservations; never bill without fresh approval and caps. */
export const studioAiBudget = sqliteTable('studio_ai_budget',{
  day: text('day').notNull(),
  scope: text('scope').notNull(),
  reservedCents: integer('reserved_cents').notNull().default(0),
  requestCount: integer('request_count').notNull().default(0),
}, t=>[primaryKey({columns:[t.day,t.scope]})]);


/** Sales pipeline metadata lives in the corporate D1-style store; orders remain in the ERP. */
export const crmContactState = sqliteTable('crm_contact_state', {
  contactKey:text('contact_key').primaryKey(),
  stage:text('stage').notNull().default('new'),
  tagsJson:text('tags_json').notNull().default('[]'),
  version:integer('version').notNull().default(1),
  updatedBy:text('updated_by').notNull(),
  updatedAt:text('updated_at').notNull(),
  lastMutation:text('last_mutation').notNull(),
});
export const crmContactNotes = sqliteTable('crm_contact_notes',{
  id:text('id').primaryKey(),
  contactKey:text('contact_key').notNull(),
  body:text('body').notNull(),
  actorId:text('actor_id').notNull(),
  idempotencyKey:text('idempotency_key').notNull(),
  createdAt:text('created_at').notNull(),
},t=>[uniqueIndex('crm_note_idempotency').on(t.contactKey,t.actorId,t.idempotencyKey),
  index('crm_note_contact_recent').on(t.contactKey,t.createdAt)]);

/** Public testimonials require separate explicit consent; private order feedback is never copied. */
export const publicReviews = sqliteTable('public_reviews', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  email: text('email').notNull(),
  company: text('company').notNull().default(''),
  relationship: text('relationship', {enum:['client','partner']}).notNull(),
  reviewText: text('review_text').notNull(),
  status: text('status', {enum:['pending','published','hidden']}).notNull().default('pending'),
  consentAt: text('consent_at').notNull(),
  consentVersion: text('consent_version').notNull(),
  dedupeScope: text('dedupe_scope').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  payloadHash: text('payload_hash').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  publishedAt: text('published_at'),
  version: integer('version').notNull().default(1),
  lastMutation: text('last_mutation').notNull(),
}, t => [uniqueIndex('public_review_idempotency').on(t.dedupeScope,t.idempotencyKey),
  index('public_review_listing').on(t.status,t.publishedAt,t.id),
  check('public_review_relationship',sql`${t.relationship} IN ('client','partner')`),
  check('public_review_status',sql`${t.status} IN ('pending','published','hidden')`)]);

/** One-use VPS identity proofs; no password, raw token, email or role claim. */
export const siteIdentityProofs = sqliteTable('site_identity_proofs', {
  tokenHash:text('token_hash').primaryKey(),subjectId:text('subject_id').notNull(),
  sessionHash:text('session_hash').notNull(),purpose:text('purpose').notNull(),
  scopeHash:text('scope_hash').notNull(),createdAt:integer('created_at').notNull(),
  expiresAt:integer('expires_at').notNull(),consumedAt:integer('consumed_at'),
},t=>[
  index('site_identity_subject').on(t.subjectId,t.purpose),
  index('site_identity_expiry').on(t.expiresAt),
  check('site_identity_purpose',sql`${t.purpose} IN ('LINK','LOGIN')`),
  check('site_identity_ttl',sql`${t.expiresAt}>${t.createdAt} AND ${t.expiresAt}<=${t.createdAt}+300`),
  check('site_identity_hashes',sql`length(${t.tokenHash})=64 AND length(${t.sessionHash})=64 AND length(${t.scopeHash})=64`),
]);

/** Per-transaction assertion rows are deleted before commit; failure rolls back the batch. */
export const assistantTransactionGuards=sqliteTable('assistant_transaction_guards',{
  id:text('id').primaryKey(),valid:integer('valid').notNull(),
},t=>[check('assistant_guard_valid',sql`${t.valid}=1`)]);
export const assistantCursorKeys=sqliteTable('assistant_cursor_keys',{
  id:text('id').primaryKey(),secret:text('secret').notNull(),
});
/** Immutable first-inbox sequence preserves snapshot pagination while messages arrive. */
export const assistantInboxOrder=sqliteTable('assistant_inbox_order',{
  sequence:integer('sequence').primaryKey({autoIncrement:true}),
  conversationId:text('conversation_id').notNull().unique().references(()=>assistantConversations.id,{onDelete:'cascade'}),
  createdAt:text('created_at').notNull(),
},t=>[index('assistant_inbox_created').on(t.createdAt,t.conversationId)]);
export const assistantErpTransfers=sqliteTable('assistant_erp_transfers',{
  conversationId:text('conversation_id').primaryKey().references(()=>assistantConversations.id,{onDelete:'cascade'}),
  requestId:text('request_id').unique().references(()=>requests.id),
  draftJson:text('draft_json').notNull(),draftHash:text('draft_hash').notNull(),version:integer('version').notNull().default(1),
  state:text('state').notNull().default('DRAFT'),consentedAt:text('consented_at'),consentTokenVersion:integer('consent_token_version'),
  consentRevokedAt:text('consent_revoked_at'),consentVersion:text('consent_version').notNull().default('assistant-erp-v1'),
  createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull(),lastMutation:text('last_mutation').notNull(),requestHash:text('request_hash').notNull(),
},t=>[check('assistant_transfer_version',sql`${t.version}>0`),check('assistant_transfer_state',sql`${t.state} IN ('DRAFT','APPROVED','DECLINED','QUEUED','CANCELLED')`)]);
