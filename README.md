# Archive API

The NestJS API behind Archive, a read-it-later library. It stores saved links, extracts readable content from them, and serves the Nuxt web app.

## Requirements

- Node.js 24 and pnpm
- Docker, for PostgreSQL

## Setup

```bash
pnpm install
cp .env.example .env            # then set the two JWT secrets
docker compose up -d            # PostgreSQL
pnpm exec prisma migrate deploy
pnpm exec prisma generate
pnpm start:dev
```

The API listens on `PORT` (8000 in `.env.example`) under `/api/v1`. The web app is expected at `FRONTEND_URL`.

## Tests

```bash
pnpm test          # unit tests
pnpm test:e2e      # end-to-end; uses the database in DATABASE_URL
```

## Background work

- **Extraction.** The queue lives in the `saved_items` table, so pending work survives a restart. A failed page is retried after 30 seconds and again after 2 minutes, then marked `FAILED`. A manual retry makes one attempt.
- **Trash retention.** Items that have been in the trash for 30 days are permanently deleted, along with their archived files. The check runs at startup and every hour.

## Files

Reader copies and binary snapshots are written under `STORAGE_ROOT`. Back it up together with the database.
