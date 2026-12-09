\getenv dev_owner DEV_OWNER_PASSWORD
\getenv dev_fixture DEV_FIXTURE_PASSWORD
\getenv dev_runtime DEV_RUNTIME_PASSWORD
\getenv test_owner TEST_OWNER_PASSWORD
\getenv test_fixture TEST_FIXTURE_PASSWORD
\getenv test_runtime TEST_RUNTIME_PASSWORD

CREATE ROLE portal_runtime NOLOGIN;
CREATE ROLE portal_dev_owner LOGIN PASSWORD :'dev_owner';
CREATE ROLE portal_dev_fixture LOGIN PASSWORD :'dev_fixture';
CREATE ROLE portal_dev_runtime LOGIN PASSWORD :'dev_runtime' IN ROLE portal_runtime;
CREATE ROLE portal_test_owner LOGIN PASSWORD :'test_owner';
CREATE ROLE portal_test_fixture LOGIN PASSWORD :'test_fixture';
CREATE ROLE portal_test_runtime LOGIN PASSWORD :'test_runtime' IN ROLE portal_runtime;

CREATE DATABASE portal_dev OWNER portal_dev_owner TEMPLATE template0;
CREATE DATABASE portal_test OWNER portal_test_owner TEMPLATE template0;

REVOKE CONNECT, TEMP ON DATABASE postgres, template1 FROM PUBLIC;
REVOKE ALL ON DATABASE portal_dev, portal_test FROM PUBLIC;
GRANT CONNECT ON DATABASE portal_dev TO portal_dev_fixture, portal_dev_runtime;
GRANT CONNECT ON DATABASE portal_test TO portal_test_fixture, portal_test_runtime;

\connect portal_dev
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO portal_dev_runtime;

\connect portal_test
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO portal_test_runtime;
