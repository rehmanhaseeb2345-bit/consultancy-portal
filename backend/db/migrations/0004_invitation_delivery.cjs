exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE portal.invitation_delivery (
      invitation_id uuid PRIMARY KEY REFERENCES portal.account_invitation ON DELETE RESTRICT,
      activation_state text NOT NULL DEFAULT 'unknown' CHECK (activation_state IN ('accepted','unknown')),
      welcome_state text CHECK (welcome_state IN ('requested','accepted','review_required'))
    );
    INSERT INTO portal.invitation_delivery (invitation_id, activation_state)
      SELECT invitation_id, coalesce(delivery_state, 'unknown') FROM portal.identity_operation
      WHERE invitation_id IS NOT NULL;
    REVOKE ALL ON portal.invitation_delivery FROM PUBLIC, portal_runtime;
    GRANT SELECT, INSERT (invitation_id, welcome_state), UPDATE (activation_state, welcome_state)
      ON portal.invitation_delivery TO portal_runtime;
  `);
};

exports.down = async function down() {
  throw new Error('Preserve invitation history with a forward migration.');
};
