FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
# Run without root privileges (Semgrep dockerfile.missing-user).
RUN useradd --system --uid 10001 --home-dir /app ssms-agent
USER ssms-agent
EXPOSE 8010
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8010"]
