# YojanaAI — Live Indian Government Scheme Finder

Every scheme shown comes from the **live web**. There is no stored scheme list: each search, category
click, eligibility match and chat answer is produced by **Gemini with Google Search grounding**.

## How it works

1. The browser calls `/api/search` (or `/api/match` for the 4-step eligibility form).
2. The server starts **4 Gemini agents in parallel**, each with its own search angle
   (search: central ministries · state portals · myscheme.gov.in / india.gov.in · open & newly launched;
   match: central · state · occupation/category · income/social-category/age).
3. Every agent must use Google Search. An agent whose answer has **no web citations is discarded**.
4. Results are merged and de-duplicated; schemes found by more than one agent rank first.
   The page shows the schemes, the source links Google returned and "N/4 agents".
5. If a search fails (no key, quota, network) the page shows the real error. It never substitutes stored data.

## Run it

```bash
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                   # then put your GEMINI_API_KEY in .env
python -m uvicorn app.main:app --port 8000
```

Open <http://localhost:8000> in any browser. A search takes roughly 20–60 s because the agents are
searching the web.

## Config (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | – | required |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | model used by all agents |
| `PARALLEL_AGENTS` | `4` | agents per search (1–4) |
| `GEMINI_TIMEOUT_MS` | `90000` | per-request timeout |

Your key needs Google Search grounding available (quota / billing) or every search will fail with a clear message.

## Database (user accounts)

By default accounts are kept in a local SQLite file (`data/users.db`). To use a hosted database, set
`DATABASE_URL` in `.env` (or in your host's environment variables). Tables are created automatically.

- Supabase: Project Settings -> Database -> Connection string (use the *Session pooler* URI), e.g. `postgresql://postgres.xxxx:PASSWORD@aws-0-xx.pooler.supabase.com:5432/postgres`
- Neon / Render / Railway Postgres: paste the connection URL they give you.
- MySQL: `mysql://USER:PASSWORD@HOST:3306/DBNAME`

## Put it on GitHub

```bash
git init && git add . && git commit -m "YojanaAI live scheme finder"
git branch -M main
git remote add origin https://github.com/YOUR_USER/YOUR_REPO.git
git push -u origin main
```
`.env` is git-ignored, so your keys are never uploaded. Set `GEMINI_API_KEY` and `DATABASE_URL` as
environment variables on your host instead.

## API

- `GET /api/health` · `POST /api/search` · `POST /api/match` · `POST /api/chat`

## Tests

```bash
pip install -r requirements-dev.txt && python -m pytest
```
Tests use a mocked Gemini client (they check parallel execution, citation requirement, merge/dedupe, errors).

Always confirm eligibility and deadlines on the official portal before applying.
