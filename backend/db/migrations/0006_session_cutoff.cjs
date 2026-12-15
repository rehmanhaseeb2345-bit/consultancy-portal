exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE portal.account ADD COLUMN reauth_after timestamptz;
    GRANT UPDATE (reauth_after) ON portal.account TO portal_runtime;

    -- Only the database clock can advance the cutoff. Runtime cannot clear it or backdate it.
    CREATE FUNCTION portal.advance_session_cutoff() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      NEW.reauth_after := greatest(OLD.reauth_after, clock_timestamp());
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER session_cutoff BEFORE UPDATE OF reauth_after ON portal.account
      FOR EACH ROW EXECUTE FUNCTION portal.advance_session_cutoff();
    CREATE TRIGGER restored_session_cutoff BEFORE UPDATE OF access_state ON portal.account
      FOR EACH ROW WHEN (OLD.access_state = 'disabled' AND NEW.access_state = 'enabled')
      EXECUTE FUNCTION portal.advance_session_cutoff();
  `);
};

exports.down = async function down() {
  throw new Error('Preserve session cutoffs with a forward migration.');
};
