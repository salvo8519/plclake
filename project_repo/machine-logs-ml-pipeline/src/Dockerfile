FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app

COPY pyproject.toml requirements-lock.txt /app/
COPY simulator /app/simulator
COPY dataset_builder /app/dataset_builder
COPY edge_gateway /app/edge_gateway

# Exact, hash-verified versions from the lock; the package itself adds no extra resolution.
RUN pip install --no-cache-dir --require-hashes -r requirements-lock.txt \
    && pip install --no-cache-dir --no-deps .

# Run as an unprivileged user: the edge gateway sits on the OT network (often with host
# networking), so a compromise must not yield root. Writable paths are created here with the
# right owner; named volumes mounted on them inherit this ownership when first created.
RUN groupadd --system --gid 10001 plclake \
    && useradd --system --uid 10001 --gid plclake --no-create-home --shell /usr/sbin/nologin plclake \
    && mkdir -p /var/log/machines /var/spool/edge-gateway \
    && chown -R plclake:plclake /var/log/machines /var/spool/edge-gateway

USER 10001:10001

CMD ["python", "-m", "simulator.main"]
