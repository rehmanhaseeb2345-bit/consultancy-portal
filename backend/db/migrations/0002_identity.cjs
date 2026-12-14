const { readFileSync } = require('node:fs');
const path = require('node:path');

exports.up = async function up(db) {
  await db.raw(readFileSync(path.join(__dirname, '0002_identity.sql'), 'utf8'));
};

exports.down = async function down() {
  throw new Error('Identity history must be preserved. Use a forward migration.');
};
