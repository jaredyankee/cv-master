# render-service

Turns RenderCV YAML into a PDF for cv-master's **Download PDF** button.
A container running the `rendercv` CLI behind a small stdlib HTTP server
(`app.py`). Every theme's Typst packages are downloaded into the image when it
is built, so a render makes no outside requests.

```
POST /render    Authorization: Bearer $RENDER_TOKEN    body: RenderCV YAML
                → 200 application/pdf | 401 | 413 | 422 "field: problem" lines
GET  /healthz   → 200 ok
```

It refuses every `/render` request until `RENDER_TOKEN` is set.

## Deploy (Google Cloud Run)

Any container host works (Fly, Railway, a VM). Cloud Run scales to zero, so
an idle service costs nothing.

1. Make a token:

   ```bash
   openssl rand -hex 32
   ```

2. Deploy from this folder. `--source` builds the Dockerfile with Cloud Build:

   ```bash
   gcloud run deploy cv-render --source . --region us-central1 --allow-unauthenticated --set-env-vars RENDER_TOKEN=<the token> --memory 512Mi --cpu 1 --concurrency 4 --timeout 30
   ```

   `--allow-unauthenticated` only opens the URL to the internet. Every render
   still needs the token. To keep the token out of the service config, store it
   in Secret Manager and pass `--set-secrets RENDER_TOKEN=<secret>:latest`.

3. In Netlify, set `RENDER_SERVICE_URL` (the URL the deploy printed) and
   `RENDER_SERVICE_TOKEN` (the same token) for Functions, then redeploy.

To avoid the occasional cold-start retry, add `--min-instances 1`. You then
pay for one idle instance.

## Run locally

```bash
docker build -t cv-render .
```

```bash
docker run --rm -p 8080:8080 -e RENDER_TOKEN=dev cv-render
```

Then set `RENDER_SERVICE_URL=http://localhost:8080` and
`RENDER_SERVICE_TOKEN=dev` for `netlify dev`.

## Upgrading RenderCV

Change the pin in `requirements.txt`, rebuild, and render a sample in every
theme. If RenderCV adds or drops a theme, update both the Dockerfile's list
and `RENDERCV_THEMES` in `src/lib/resumeYaml.js`.
