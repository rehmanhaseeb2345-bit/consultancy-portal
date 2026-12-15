const expectedMigrations = ['0001_baseline.cjs', '0002_identity.cjs', '0003_client_registration.cjs',
  '0004_invitation_delivery.cjs', '0005_restore_evidence.cjs', '0006_session_cutoff.cjs', '0007_owner_recovery.cjs'];

async function hasExpectedSchema(pool) {
  const { rows: [row] } = await pool.query(
    // The zero-row subqueries check name resolution and permissions without reading private data.
    `SELECT array_agg(name::text ORDER BY name) AS migrations,
            EXISTS (SELECT FROM pg_trigger WHERE tgrelid='portal.account'::regclass
                    AND tgname='protect_owner' AND tgenabled IN ('O','A')) AS owner_guard,
            (SELECT ROW(country_id, country_name, retired_at)
             FROM portal.destination_country LIMIT 0) AS country_columns,
            (SELECT ROW(account_id, auth_subject, display_name, role, access_state, activated_at, reauth_after)
             FROM portal.account LIMIT 0) AS account_columns,
            (SELECT ROW(client_id, client_reference, account_id, full_name, contact_phone, contact_email,
                        preferred_language, registered_by_account_id, registered_at)
             FROM portal.client LIMIT 0) AS client_columns,
            (SELECT ROW(invitation_id, invitee_account_id, issued_by_account_id, issued_at, expires_at,
                        redeemed_at, revoked_at, proof_digest)
             FROM portal.account_invitation LIMIT 0) AS invitation_columns,
            (SELECT ROW(pool_id, client_id, evidence_id, checked_at, expires_at)
             FROM portal.restore_evidence LIMIT 0) AS evidence_columns,
            (SELECT ROW(invitation_id, activation_state, welcome_state)
             FROM portal.invitation_delivery LIMIT 0) AS delivery_columns,
            (SELECT ROW(audit_event_id, actor_account_id, actor_kind, action, target_kind, target_key, occurred_at)
             FROM portal.audit_event LIMIT 0) AS audit_columns,
            (SELECT ROW(operation_id, actor_account_id, request_key, operation_kind, target_key, request_fingerprint,
                        email_fingerprint, state, attempts, provider_username, provider_sub, account_id,
                        invitation_id, delivery_state)
             FROM portal.identity_operation LIMIT 0) AS operation_columns,
            (SELECT ROW(actor_account_id, request_key, request_fingerprint, client_id)
             FROM portal.client_registration_request LIMIT 0) AS client_request_columns
     FROM public.knex_migrations`,
  );
  return row.owner_guard === true && Array.isArray(row.migrations) &&
    row.migrations.length === expectedMigrations.length &&
    expectedMigrations.every((name, index) => row.migrations[index] === name);
}

module.exports = { hasExpectedSchema };
