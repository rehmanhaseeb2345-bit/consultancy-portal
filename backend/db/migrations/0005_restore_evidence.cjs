exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE portal.restore_evidence (
      pool_id text NOT NULL,
      client_id text NOT NULL,
      evidence_id uuid NOT NULL UNIQUE,
      checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz NOT NULL,
      PRIMARY KEY (pool_id, client_id),
      CHECK (expires_at > checked_at AND expires_at <= checked_at + interval '1 hour')
    );
    REVOKE ALL ON portal.restore_evidence FROM PUBLIC, portal_runtime;
    GRANT SELECT ON portal.restore_evidence TO portal_runtime;
  `);
};

exports.down = async function down() {
  throw new Error('Preserve access controls with a forward migration.');
};
