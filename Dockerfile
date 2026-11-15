FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SWIM_DATA_DIR=/var/lib/swim-kick-tracker
WORKDIR /app
COPY requirements.txt requirements.lock ./
ARG PIP_INDEX_URL=https://pypi.org/simple
RUN python -m pip install --no-cache-dir --index-url "$PIP_INDEX_URL" -r requirements.txt -c requirements.lock \
    && python -m pip check
COPY backend ./backend
COPY frontend ./frontend
COPY deploy/container_start.py ./
USER 10001:10001
CMD ["python", "/app/container_start.py"]
