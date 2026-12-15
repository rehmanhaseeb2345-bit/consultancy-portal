exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE portal.client_registration_request (
      actor_account_id uuid NOT NULL REFERENCES portal.account ON UPDATE RESTRICT ON DELETE RESTRICT,
      request_key uuid NOT NULL,
      request_fingerprint bytea NOT NULL CHECK (octet_length(request_fingerprint) = 32),
      client_id uuid NOT NULL UNIQUE REFERENCES portal.client ON UPDATE RESTRICT ON DELETE RESTRICT,
      PRIMARY KEY (actor_account_id, request_key)
    );

    REVOKE ALL ON portal.client_registration_request FROM PUBLIC, portal_runtime;
    GRANT SELECT, INSERT ON portal.client_registration_request TO portal_runtime;
  `);
};

exports.down = async function down() {
  throw new Error('Client registration history must be preserved. Use a forward migration.');
};
