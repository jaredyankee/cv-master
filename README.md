# CV Master

Build tailored resumes from a single "resume dump" of everything you've done.

You write about yourself once, freely and in whatever shape you like. CV Master uses Claude to organize that into a structured profile, asks you to confirm any edits it suggests, and raises questions where it thinks information is missing. From then on, each job application is *assembled* from pieces of that profile rather than generated from scratch, so nothing on the resume is something you didn't actually say.

## How it works

1. **Dump.** Paste your professional story (structured or not, existing resumes welcome) along with your own Anthropic API key.
2. **Ingest.** A background function sends the text to Claude with a forced tool call, so the output always matches the profile schema. The model may reorganize and lightly reword for clarity, but it is instructed never to invent content.
3. **Review.** Suggested edits appear Word-style: the original text highlighted and uneditable, the model's note, and an editable suggestion you can accept or ignore. Missing information comes back as questions with a text box.
4. **Dashboard.** Your profile sits on the left. On the right you add job applications: a job description, optional notes, and any extra questions the posting asks.
5. **Apply.** For each application the model returns a fit rating, a resume built from your profile, a cover-letter outline (mission, culture, points of overlap, gaps), answers to any questions the posting asks, and a warning if the posting hides an instruction meant to catch automated applicants.
6. **Hiring manager's read.** Right after the analysis, a second call reads the built resume against the posting alone, as the person hiring for the role would: a verdict, what works, and what doesn't, each tied to a requirement, with concerns phrased as questions for you rather than rewrites. Skipped for long shots unless you ask; re-run it after editing the resume.
7. **Cover letter.** You keep a bank of paragraphs about yourself, in your own voice, tagged with the kinds of role each suits. On request, a letter is built from them for one application: paragraphs picked and ordered for the posting, with verb tense the only wording that may change. Gaps come back as marked slots for you to fill, never as written text. The bank can be proofread for typos, run-ons and structure, and suggests facets you could write about next.

## Bring your own key

There is no shared API key. You enter your own on the first screen. It is sent to the background function once, used for that request, and stored encrypted (AES-256-GCM) in Postgres so you don't have to re-enter it. The key is never logged.

## Stack

- **Front end:** React 19 + Vite. No UI framework; plain CSS with light/dark theming.
- **Functions:** Netlify Functions. The ingestion step is a background function so it isn't bound by the 10-second synchronous limit; the UI polls a small GET function until the result is stored.
- **Database:** Neon (Postgres) via `@neondatabase/serverless`.
- **Auth:** Neon Auth (managed Better Auth). The browser signs in against Neon directly; functions verify the resulting JWT against the project's JWKS and take the user id from it.
- **AI:** Anthropic SDK with tool-forced structured output.

```
src/                      React app
  auth.js                 Neon Auth client + token helper
  components/Auth/        sign in / sign up
  components/Onboarding/  dump form + review step
  components/Dashboard/   profile panel, applications, new-application form
  schemas/                JSDoc types and mock data for the two AI payloads
netlify/functions/        HTTP entry points (thin; delegate to private/)
private/
  objects/                business logic (createResumeDump, load, poll)
  db/                     SQL for users, dumps, review diffs
  lib/auth.js             bearer JWT verification (jose + Neon JWKS)
  lib/crypto.js           encrypt / decrypt for stored API keys
  registry/               system prompt, tool schema, function registry
  cors/                   origin allow-list
```

## Running locally

```bash
npm install
cp .env.example .env      # then fill it in (see below)
npx netlify dev           # serves the Vite app and the functions together
```

`npm run dev` runs the Vite app alone, which is fine for UI work but has no functions behind it.

`npm run demo` runs the app on fictional data (a health information specialist, with made-up employers, applications, listings and cover-letter paragraphs) with no sign-in, database or model calls. It is for screenshots and walkthroughs; edits last until you reload. The data lives in `src/demo/` and is left out of production builds.

### Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | functions | Neon connection string |
| `ENCRYPTION_KEY` | functions | 64-char hex key for encrypting stored API keys. Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SEYONA_KEY` | functions | Shared secret used by the CORS layer |
| `ANTHROPIC_API_KEY` | functions, optional | Fallback when no key is sent from the form and none is stored. Anthropic only; useful for a single-user deployment |
| `ANTHROPIC_MODEL_REASONING` / `ANTHROPIC_MODEL_EXTRACTION` | functions, optional | Override the default models. Same pattern for `OPENAI_*` and `GEMINI_*` |
| `NEON_AUTH_BASE_URL` | functions | Neon Auth base URL, from Neon console → Auth → Configuration. Used as the JWT issuer |
| `NEON_AUTH_JWKS_URL` | functions, optional | Defaults to `<NEON_AUTH_BASE_URL>/.well-known/jwks.json` |
| `ALLOWED_EMAILS` | functions, optional | Limits who may use the deployment. Unset means anyone who can sign in. See [Limiting access](#limiting-access) |
| `RENDER_SERVICE_URL` / `RENDER_SERVICE_TOKEN` | functions, optional | The RenderCV service behind **Download PDF**, and the shared secret it checks. Unset means the button reports that PDFs aren't set up. See [`render-service/`](render-service/README.md) |
| `VITE_NEON_AUTH_URL` | front end | Same value as `NEON_AUTH_BASE_URL`, baked into the browser build |
| `VITE_CURRENT_ENVIRONMENT` | front end | Set to `localenvironment` to point the app at `netlify dev` |

`.env` is only read locally. For a deployed site, add the same variables under **Site configuration → Environment variables** in Netlify (Functions scope, all deploy contexts) and redeploy.

### Auth

Enable Auth on the Neon project (console → Auth). Copy the Base URL into both `NEON_AUTH_BASE_URL` and `VITE_NEON_AUTH_URL`, and add the app's origins (your `localhost` dev port and the deployed site) to Neon Auth's trusted origins. Users are stored by Neon in the `neon_auth` schema of the same database; this app's own `users` table is keyed by the same id, which is the `sub` claim of the JWT.

### Limiting access

Users bring their own Anthropic key, so the model bill is theirs. The Neon compute and the Netlify invocations are not — they belong to whoever deployed the site. On a public URL, anyone who can sign up can spend both.

`ALLOWED_EMAILS` limits who may *use* a deployment, separately from who may sign in to it. Leave it unset and the app is open to anyone with an account. Set it and every function returns 403 to everyone else, before any database work:

```
ALLOWED_EMAILS=you@example.com, afriend@example.com
```

Environment variables are strings, so the list is delimited rather than an array. Commas, semicolons, spaces and newlines all separate, so a value pasted across several lines works too. Entries are matched case-insensitively against the token's email claim **or** its user id — so if a deployment's tokens carry no email claim, a user id still works and you can't lock yourself out. Changing the list is an environment change and a redeploy; no code changes.

Someone signed in but not on the list sees a short screen saying so, with a link to this repo, rather than a broken app.

Neither this nor the 256 KB request-body cap in `private/lib/limits.js` stops an unauthenticated request from costing one function invocation. Only a rate limit in front of the functions can do that, and that is a platform setting.

### Database

Run every file in `private/db/migrations/` (each is safe to re-run); `cover-letter.sql` adds the paragraph bank and built-letter columns; `hiring-review.sql` adds the review column. Four tables are expected: `users`, `resume_dumps` (one per user), `resume_dump_diffs` (one row per review pass), and `job_applications`, plus the enums `fit_level` and `job_application_status`. The column names can be read off the queries in `private/db/`. Migrations are hand-run SQL in `private/db/migrations/`.

## Status

Working today: sign in / sign up, onboarding, AI ingestion, review, dashboard, returning-user detection, job applications (fit, built resume, cover-letter outline), built cover letters from your own paragraph bank, and editing — every section of your profile, each built resume and each letter can be corrected, reordered, or extended by hand.

Not yet: a confirmation step before spending tokens on a Mismatch or Out of Reach role.

## License

[AGPL-3.0](LICENSE)
