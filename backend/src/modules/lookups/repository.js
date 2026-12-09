async function findActiveCountries(pool) {
  const { rows } = await pool.query(
    `SELECT country_id, country_name
     FROM portal.destination_country
     WHERE retired_at IS NULL
     ORDER BY country_name, country_id`,
  );
  return rows;
}

module.exports = { findActiveCountries };
