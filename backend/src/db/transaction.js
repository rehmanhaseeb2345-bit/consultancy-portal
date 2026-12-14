async function inTransaction(pool, run) {
  const db = await pool.connect();
  let discard;
  try {
    await db.query('BEGIN');
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch (rollbackError) {
      discard = rollbackError;
    }
    throw error;
  } finally {
    db.release(discard);
  }
}

module.exports = { inTransaction };
