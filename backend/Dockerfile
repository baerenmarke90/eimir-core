FROM python:3.15.2-slim@sha256:08a4c22c92b79ec821a7ad49768480039ee5b7accac3955228e75366e30abc8e AS core

ARG EIMIR_BUILD_REVISION=unverified-local-checkout

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0 \
    EIMIR_BUILD_REVISION="$EIMIR_BUILD_REVISION" \
    EIMIR_PLUGINS="" \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

RUN pip install --no-cache-dir "uv==0.12.15"

# The Core image (Decision 0019): the official images add the Pro plugin in a
# second stage that lives in the private repository.
#
# Install only the locked runtime dependencies first. This keeps the expensive
# layer independent of application code, and uv must not modify the lock state.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-install-project --no-editable

COPY src ./src
COPY demo_assets ./demo_assets
# Ship only the operational demo entrypoint, not the development/CI scripts.
COPY scripts/__init__.py scripts/demo_space.py ./scripts/
COPY alembic ./alembic
COPY alembic.ini ./

RUN uv sync --locked --no-editable
# Keep the deployment-time demo bootstrap contract covered by every production
# image build without creating data or requiring demo credentials.
RUN python -m scripts.demo_space --help >/dev/null
RUN python -m scripts.demo_space validate-assets >/dev/null

# Do not run as root: a process escape must not immediately own the container.
RUN useradd --system --uid 10001 eimir \
    && mkdir -p /var/lib/eimir/media /var/lib/eimir/deletion-journal \
    && chown -R eimir /var/lib/eimir
USER eimir

EXPOSE 8000

CMD ["uvicorn", "eimir.main:app", "--host", "0.0.0.0", "--port", "8000"]
