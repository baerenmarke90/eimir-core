# Local development

How to run and test eimir. from a checkout. The contribution process, the CI tiers and the browser
test selection are in [CONTRIBUTING.md](../CONTRIBUTING.md). Operating an installation is described
in [SELF-HOSTING.md](SELF-HOSTING.md).

## Prerequisites

- **Docker** for the development database
- **Python** in the version named in `backend/.python-version`, and `uv` for the backend and its tests
- **Node 26 and npm** for the Web client

PostgreSQL is required. There is deliberately no SQLite fallback: the data model uses PostgreSQL
properties, and a second test dialect would create a false sense of confidence rather than
equivalent coverage.

## Backend

The development database uses the `dev-db` profile of the canonical `compose.yaml`:

```bash
docker compose --profile dev-db up -d dev-postgres
python -m pip install uv==0.12.15
cd backend && uv sync --frozen
uv run alembic upgrade head
uv run uvicorn eimir.main:app --reload
```

`backend/uv.lock` is the binding cross-platform dependency state. After an intentional API change,
update the versioned contract with `uv run python scripts/openapi_contract.py write`; CI compares
it with the schema of the actual application.

## Web

```bash
cd web && npm ci
npm run dev
```

The Web client is tested with `cd web && npm test`.

## Backend tests

Integration tests run against a dedicated `eimir_test` database created by
`deploy/postgres-init/10-testdatenbank.sql` when the `dev-db` profile starts with an empty volume.
The test fixture creates its own schema there and removes it again at the end. Running that
lifecycle against the development database would be data loss, not a test run.

```bash
export EIMIR_TEST_DATABASE_URL=postgresql+psycopg://eimir:eimir@localhost:5432/eimir_test
cd backend && uv run pytest                         # everything
cd backend && uv run pytest -m "not integration"   # without database
```

**Without `EIMIR_TEST_DATABASE_URL`, all integration tests are skipped**, even when the development
database is running and reachable. `pytest` can still report the run as green, for example
`353 passed, 1141 skipped`. That is not a complete run: without the variable, only the unit level
is tested.

If the database volume predates the initialization script, `eimir_test` is missing. The Postgres
image runs `deploy/postgres-init/` only for an empty data directory. Create it once manually:

```bash
docker compose --profile dev-db exec dev-postgres \
  createdb -U eimir eimir_test
```
