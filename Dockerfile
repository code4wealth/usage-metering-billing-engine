FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN python -m pip install --no-cache-dir --disable-pip-version-check -r requirements.txt

COPY alembic.ini .
COPY migrations migrations
COPY app app
COPY scripts scripts
USER 65534:65534
EXPOSE 8000
CMD ["python", "-m", "scripts.start_api"]
