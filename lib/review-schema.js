export async function ensureReviewConsents(sql){
  await sql.query("CREATE TABLE IF NOT EXISTS review_email_consents (id BIGSERIAL PRIMARY KEY,scope TEXT NOT NULL CHECK(scope IN ('preview','production')),invoice_ref TEXT NOT NULL,consent_version TEXT NOT NULL,consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),due_at TIMESTAMPTZ NOT NULL,state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','sent','withdrawn','skipped','failed')),sent_at TIMESTAMPTZ,provider_message_id TEXT,failure_reason TEXT,UNIQUE(scope,invoice_ref))");
}
export async function ensureReviewTable(sql) {
  await sql.query("CREATE TABLE IF NOT EXISTS shop_reviews (id BIGSERIAL PRIMARY KEY, scope TEXT NOT NULL CHECK (scope IN ('production','preview')), invoice_ref TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL, rating SMALLINT CHECK (rating BETWEEN 1 AND 5), display_name TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','pending','published','rejected')), moderation_reason TEXT, submitted_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(scope,invoice_ref))");
}
