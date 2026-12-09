# SHRI CHIDAMBARA SOUHARADA PATTINA SAHAKARI NIYAMITA, BENGALURU
**Banking Management System** *(Powered by CoopSphere Core Banking Platform)*

*Together for a Prosperous Future*

## Project Structure

- `client/` — React + Vite + TypeScript frontend
- `server/` — Node.js + Express + TypeScript + PostgreSQL backend
- `db/` — PostgreSQL schema (`schema.sql`) and idempotent enterprise migration (`migrate_v2.sql`)
- `render.yaml` — Render Blueprint for Frontend Static Site, Backend Web Service, and PostgreSQL

## Local Development

1. Configure `server/.env` from `server/.env.example` and `client/.env` from `client/.env.example`.
2. Place the official bank logo at `client/public/assets/shri-chidambara-cooperative-bank-logo.png`.
3. Install dependencies and start servers from the project root:
   ```powershell
   npm.cmd run install:all
   npm.cmd run dev:server   # http://localhost:4000
   npm.cmd run dev:client   # http://localhost:5173
   ```

## Production Build & Verification

```powershell
# Backend build & tests
cd server
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd start

# Frontend build
cd ../client
npm.cmd run build
```

## Render Deployment & Safe Database Migration

1. Push the `main` branch to GitHub: `https://github.com/rsrtechec-source/SHRI-CHIDAMBARA-SOUHARADA-Bank`.
2. In Render Dashboard, create a **Blueprint** from the repository (uses `render.yaml`) or create the 3 resources manually (`shri-chidambara-bank-db`, `shri-chidambara-bank-api`, `shri-chidambara-bank-frontend`).
   - *Note*: Render Free PostgreSQL instances expire after 30 days; upgrade to a paid plan before storing real banking data.
3. Set `CORS_ORIGIN` on `shri-chidambara-bank-api` to your deployed frontend URL, and `VITE_API_BASE_URL` on `shri-chidambara-bank-frontend` to `https://<backend-service>.onrender.com/api` (then trigger a frontend rebuild).
   - The Blueprint enables TLS for the private PostgreSQL connection. Render's internal PostgreSQL certificate is self-signed, so certificate verification is disabled for that private endpoint; do not expose this database URL outside Render.
4. **Database Migration Procedure** (run once against the target Render PostgreSQL instance using its External Database URL from a secure shell):
   1. Verify the target database and take a backup if existing data is present.
   2. Apply base schema (only on a fresh database): `psql "$RENDER_EXTERNAL_DATABASE_URL" -f db/schema.sql`
   3. Apply idempotent v2 migration: `psql "$RENDER_EXTERNAL_DATABASE_URL" -f db/migrate_v2.sql`
   4. Verify schema tables and `GET https://<backend-service>.onrender.com/api/ready` returns HTTP `200`.
   5. Do **not** run `seed.ts` in production with demo credentials; create authorized staff accounts securely.
