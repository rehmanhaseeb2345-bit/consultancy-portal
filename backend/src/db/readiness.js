const expectedMigrations = ['0001_baseline.cjs'];

async function hasExpectedSchema(pool) {
  const { rows: [row] } = await pool.query(
    // The zero-row subquery verifies that the runtime can read the expected columns.
    `SELECT array_agg(name::text ORDER BY name) AS migrations,
            (SELECT ROW(country_id, country_name, retired_at)
             FROM portal.destination_country LIMIT 0) AS country_columns
     FROM public.knex_migrations`,
  );
  return Array.isArray(row.migrations) &&
    row.migrations.length === expectedMigrations.length &&
    expectedMigrations.every((name, index) => row.migrations[index] === name);
}

module.exports = { hasExpectedSchema };
