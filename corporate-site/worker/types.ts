export interface D1Result<T = Record<string, unknown>> { success: boolean; results?: T[]; meta?: { changes?: number } }
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface D1Database { prepare(sql: string): D1Statement; batch<T = Record<string, unknown>>(statements: D1Statement[]): Promise<D1Result<T>[]> }
export interface WorkerEnv {
  DB?: D1Database;
  OWNER_EMAIL?: string;
  /** Trusted Node VPS only: never sourced from a browser/header. */
  DELEGATED_OWNER_ID?: string;
  DEVELOPER_EMAIL?: string;
  /** Cloudflare Turnstile: public site key and confidential server-only secret. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Mandatory on public VPS, independent of widget availability. */
  TURNSTILE_REQUIRED?: string;
  /** Native static responses default to staging; only this explicit runtime value permits public indexing. */
  KNABA_RELEASE_MODE?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Trusted VPS request binding: recheck current session/authority inside the publication transaction. */
  /** Trusted in-process current session check for preview and template work. */
  VERIFY_STUDIO_SESSION?: () => boolean;
  STUDIO_PUBLICATION_BATCH?: (statements:D1Statement[])=>Promise<D1Result[]|null>;
  ASSISTANT_OWNER_BATCH?: (statements:D1Statement[])=>Promise<D1Result[]|null>;
  VERIFY_ASSISTANT_OWNER?: ()=>boolean;
  /** All notification credentials and approval flags are server-only runtime bindings. */
  ASSISTANT_NOTIFICATIONS_ENABLED?: string;
  ASSISTANT_NOTIFY_FROM?: string;
  ASSISTANT_NOTIFY_TO?: string;
  ASSISTANT_PUBLIC_ORIGIN?: string;
  ASSISTANT_EMAIL_DAILY_LIMIT?: string;
  RESEND_API_KEY?: string;
  STUDIO_AI_ENABLED?: string;
  STUDIO_AI_APPROVED?: string;
  STUDIO_AI_API_KEY?: string;
  STUDIO_AI_MODEL?: string;
  STUDIO_AI_QUOTA_CHECKED_AT?: string;
  STUDIO_AI_DAILY_BUDGET_CENTS?: string;
  STUDIO_AI_REQUEST_COST_CAP_CENTS?: string;
}


export interface WorkerContext { waitUntil(promise:Promise<unknown>):void }
