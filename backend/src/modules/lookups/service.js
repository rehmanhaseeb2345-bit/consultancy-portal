const { findActiveCountries } = require('./repository');

async function listCountries(pool) {
  const rows = await findActiveCountries(pool);
  return rows.map(({ country_id, country_name }) => ({ country_id, country_name }));
}

module.exports = { listCountries };
