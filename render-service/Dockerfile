FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    # Typst keeps downloaded packages here. Set before the warm-up so the
    # cache lands in the image, readable by the unprivileged user below.
    XDG_CACHE_HOME=/app/cache

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Download the Typst packages every theme imports, at build time. Without
# this each fresh instance would fetch them on its first render: slower, and
# a dependency on a third-party host at request time.
COPY warm.yaml .
RUN for theme in classic ember engineeringclassic engineeringresumes harvard ink moderncv opal sb2nov; do \
        mkdir -p /tmp/warm && cd /tmp/warm && \
        { printf 'design:\n  theme: %s\n' "$theme"; cat /app/warm.yaml; } > cv.yaml && \
        rendercv render cv.yaml --dont-generate-markdown --dont-generate-html --dont-generate-png --quiet || exit 1; \
    done && rm -rf /tmp/warm

COPY app.py .
RUN useradd --uid 10001 --no-create-home render && chown -R render /app/cache
USER render

# Cloud Run, Fly and Railway all pass PORT; 8080 is the fallback.
EXPOSE 8080
CMD ["python", "app.py"]
