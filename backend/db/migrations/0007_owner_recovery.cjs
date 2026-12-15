exports.up = async function up(db) {
  await db.raw(`
    CREATE UNIQUE INDEX sole_owner ON portal.account(role) WHERE role='owner';
    CREATE TABLE portal.owner_recovery (
      reference_id uuid PRIMARY KEY,
      operator_id uuid NOT NULL,
      account_id uuid NOT NULL REFERENCES portal.account(account_id) ON DELETE RESTRICT,
      original_subject text NOT NULL,
      candidate_subject text,
      binding bytea NOT NULL CHECK (octet_length(binding)=32),
      kind text NOT NULL CHECK (kind IN ('lost_device','missing_identity')),
      stage text NOT NULL CHECK (stage IN ('suspended','requested','ready','proved','complete')),
      started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      ready_at timestamptz,
      proved_at timestamptz,
      completed_at timestamptz,
      CHECK (stage IN ('suspended','requested') OR (ready_at IS NOT NULL AND candidate_subject IS NOT NULL)),
      CHECK (stage NOT IN ('proved','complete') OR proved_at IS NOT NULL),
      CHECK ((stage='complete') = (completed_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX one_open_owner_recovery ON portal.owner_recovery(account_id) WHERE stage <> 'complete';
    REVOKE ALL ON portal.owner_recovery FROM PUBLIC, portal_runtime;

    CREATE FUNCTION portal.protect_owner() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      IF NEW.role='owner' AND pg_has_role(current_user,'portal_runtime','MEMBER') THEN
        RAISE EXCEPTION 'Owner changes require an operator' USING ERRCODE='42501';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER protect_owner BEFORE INSERT OR UPDATE OF access_state, activated_at, auth_subject
      ON portal.account FOR EACH ROW EXECUTE FUNCTION portal.protect_owner();
    REVOKE EXECUTE ON FUNCTION portal.protect_owner() FROM PUBLIC;
  `);
};

exports.down = async function down() {
  throw new Error('Preserve owner recovery history with a forward migration.');
};
