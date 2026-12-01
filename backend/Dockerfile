FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=Asia/Taipei \
    PORT=7860

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
RUN mkdir -p /app/data/backups && chmod -R 777 /app/data

EXPOSE 7860

# Single worker ensures singleton APScheduler + ExecutionLock without duplicate cron triggers.
# Supports Hugging Face Spaces (default PORT=7860) as well as Render/Railway ($PORT).
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860} --workers 1"]
