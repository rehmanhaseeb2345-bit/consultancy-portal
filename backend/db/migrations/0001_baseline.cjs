const { readFileSync } = require('node:fs');
const path = require('node:path');

// Knex commits the DDL and its migration record together.
exports.up = async function up(db) {
  const sql = readFileSync(path.join(__dirname, '0001_baseline.sql'), 'utf8');
  await db.raw(sql);
};

exports.down = async function down() {
  throw new Error('The baseline holds client history. Use a forward migration.');
};
