INSERT INTO portal.destination_country (country_id, country_name, retired_at)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'Testland A', NULL),
  ('00000000-0000-4000-8000-000000000002', 'Testland B', NULL),
  ('00000000-0000-4000-8000-000000000003', 'Retired Testland', '2026-01-01T00:00:00Z')
ON CONFLICT (country_id) DO UPDATE
SET country_name = EXCLUDED.country_name, retired_at = EXCLUDED.retired_at
WHERE (destination_country.country_name, destination_country.retired_at)
    IS DISTINCT FROM (EXCLUDED.country_name, EXCLUDED.retired_at);
