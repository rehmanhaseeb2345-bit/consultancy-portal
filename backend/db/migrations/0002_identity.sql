-- Knex applies the schema, data repair, grants and ledger change together.
ALTER TABLE portal.account_invitation ADD COLUMN proof_digest bytea;

UPDATE portal.account_invitation
SET revoked_at = greatest(issued_at, clock_timestamp())
WHERE redeemed_at IS NULL AND revoked_at IS NULL;

ALTER TABLE portal.account_invitation
    ADD CONSTRAINT ck_invitation_proof_length CHECK (octet_length(proof_digest) = 32),
    ADD CONSTRAINT uq_invitation_proof UNIQUE (proof_digest);

CREATE UNIQUE INDEX uq_open_invitation
    ON portal.account_invitation (invitee_account_id)
    WHERE redeemed_at IS NULL AND revoked_at IS NULL;

CREATE FUNCTION portal.guard_invitation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.proof_digest IS NULL THEN
            RAISE EXCEPTION 'New invitations require proof'
                USING ERRCODE = '23514', CONSTRAINT = 'guard_invitation_history';
        END IF;
    ELSIF (OLD.redeemed_at IS NOT NULL OR OLD.revoked_at IS NOT NULL)
        AND (NEW.redeemed_at, NEW.revoked_at) IS DISTINCT FROM (OLD.redeemed_at, OLD.revoked_at) THEN
        RAISE EXCEPTION 'Terminal invitations cannot be changed'
            USING ERRCODE = '23514', CONSTRAINT = 'guard_invitation_history';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER guard_invitation_history BEFORE INSERT OR UPDATE OF redeemed_at, revoked_at
    ON portal.account_invitation FOR EACH ROW EXECUTE FUNCTION portal.guard_invitation_history();
REVOKE EXECUTE ON FUNCTION portal.guard_invitation_history() FROM PUBLIC;

CREATE TABLE portal.identity_operation (
    operation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_account_id uuid NOT NULL REFERENCES portal.account ON UPDATE RESTRICT ON DELETE RESTRICT,
    request_key uuid NOT NULL,
    operation_kind text NOT NULL DEFAULT 'provision'
        CHECK (operation_kind IN ('provision', 'disable', 'restore', 'owner_recovery')),
    target_key text NOT NULL,
    request_fingerprint bytea NOT NULL CHECK (octet_length(request_fingerprint) = 32),
    email_fingerprint bytea CHECK (octet_length(email_fingerprint) = 32),
    state text NOT NULL DEFAULT 'reserved'
        CHECK (state IN ('reserved', 'in_progress', 'provider_confirmed', 'review_required', 'complete')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    provider_username text,
    provider_sub text,
    account_id uuid REFERENCES portal.account ON UPDATE RESTRICT ON DELETE RESTRICT,
    invitation_id uuid REFERENCES portal.account_invitation ON UPDATE RESTRICT ON DELETE RESTRICT,
    delivery_state text CHECK (delivery_state IN ('accepted', 'unknown')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (actor_account_id, request_key),
    CHECK ((provider_username IS NULL) = (provider_sub IS NULL)),
    CHECK (operation_kind <> 'provision' OR email_fingerprint IS NOT NULL),
    CHECK (operation_kind <> 'provision' OR state NOT IN ('provider_confirmed', 'complete')
        OR provider_sub IS NOT NULL),
    CHECK (operation_kind <> 'provision' OR (account_id IS NULL) = (invitation_id IS NULL)),
    CHECK (state <> 'complete' OR account_id IS NOT NULL),
    CHECK (invitation_id IS NULL OR (operation_kind = 'provision' AND state = 'complete'))
);

CREATE UNIQUE INDEX uq_pending_identity_target ON portal.identity_operation (target_key)
    WHERE state <> 'complete';
CREATE UNIQUE INDEX uq_pending_identity_email ON portal.identity_operation (email_fingerprint)
    WHERE state <> 'complete' AND email_fingerprint IS NOT NULL;

REVOKE ALL ON portal.identity_operation FROM PUBLIC, portal_runtime;
GRANT SELECT ON portal.account, portal.client, portal.account_invitation,
    portal.audit_event, portal.identity_operation TO portal_runtime;

GRANT INSERT (auth_subject, display_name, role, access_state),
    UPDATE (access_state, activated_at) ON portal.account TO portal_runtime;
GRANT INSERT (client_reference, full_name, contact_phone, contact_email, preferred_language,
    registered_by_account_id), UPDATE (account_id) ON portal.client TO portal_runtime;
GRANT INSERT (invitation_id, invitee_account_id, issued_by_account_id, issued_at, expires_at, proof_digest),
    UPDATE (redeemed_at, revoked_at) ON portal.account_invitation TO portal_runtime;
GRANT INSERT (actor_account_id, actor_kind, action, target_kind, target_key, occurred_at, change_detail)
    ON portal.audit_event TO portal_runtime;
GRANT INSERT (actor_account_id, request_key, operation_kind, target_key, request_fingerprint, email_fingerprint),
    UPDATE (state, attempts, provider_username, provider_sub, account_id, invitation_id, delivery_state)
    ON portal.identity_operation TO portal_runtime;
