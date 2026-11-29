# Generic CPU image (x86_64 / aarch64) for testing and non-Jetson hosts.
# On Jetson build FROM an L4T JetPack base (e.g. nvcr.io/nvidia/l4t-jetpack:r36.x)
# and install the JetPack onnxruntime-gpu wheel instead of `onnxruntime`.
FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN useradd --system --uid 10001 --home-dir /app ssms-edge
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY ssms_edge ./ssms_edge

# Mount at runtime: /etc/ssms-edge/config.json (ro), /app/models (ro), /var/lib/ssms-edge (rw spool).
# Pass SSMS_DEVICE_SECRET via --env-file or a secret, never bake it into the image.
RUN mkdir -p /var/lib/ssms-edge && chown ssms-edge /var/lib/ssms-edge
USER ssms-edge
ENTRYPOINT ["python", "-m", "ssms_edge"]
CMD ["--config", "/etc/ssms-edge/config.json"]
