const { inTransaction } = require('../../db/transaction');
const { lockActiveActor, missing } = require('./access');
const { uuid } = require('./invitations');

async function readClient(pool, identity, id) {
  const clientId = uuid(id);
  return inTransaction(pool, async db => {
    const actor = await lockActiveActor(db, identity);
    const { rows: [client] } = await db.query(
      `SELECT client_id, client_reference, full_name, contact_phone, contact_email, preferred_language
       FROM portal.client WHERE client_id = $1
       AND ($2 = 'owner' OR ($2 = 'employee' AND registered_by_account_id = $3)
                         OR ($2 = 'client' AND account_id = $3)) FOR SHARE`,
      [clientId, actor.role, actor.account_id]);
    if (!client) throw missing();
    return client;
  });
}

module.exports = { readClient };
