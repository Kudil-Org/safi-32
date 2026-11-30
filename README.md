# SAFI SOW 032 — Root Template Registry and GUID Generation

Domain-independent, authenticated Registry for immutable Root Template, Template, and Instance registrations with SOW 022 UUIDv8 GUIDs, S3 Object Lock archival master, Supabase operational index, Explorer UI, and MCP Streamable HTTP server.

## B: Drive Isolation
All project files, `.npmrc` cache/tmp (`B:\Safi Sow_32\.npm-cache`, `B:\Safi Sow_32\.tmp`), dependencies, builds, and outputs are scoped to `B:\Safi Sow_32`.

## Setup & Operator Commands
```powershell
# 1. Configure environment (copy .env.example to .env and fill SAFI-approved values; never commit .env)
Copy-Item .env.example .env

# 2. Install dependencies
npm ci

# 3. Run unit tests (no live AWS/Supabase required)
npm test

# 4. Build backend + Explorer UI
npm run build

# 5. Start server
npm run start

# 6. Run live acceptance suite (requires live AWS, Supabase, and running server)
$env:RUN_LIVE_TESTS="1"; npm run test:live

# 7. Deploy & collect evidence
npm run deploy
npm run evidence
```

## Endpoints
- `GET /health` — S3 health check + DynamoDB GUID counter high-water mark
- `POST /api/bootstrap` — Once-only Root Template bootstrap
- `GET/POST /api/templates`, `GET /api/templates/:guid`
- `GET/POST /api/instances`, `GET /api/instances/:guid`
- `GET /api/history/:targetGuid`
- `POST /api/audit` — Verify Supabase index against S3 archive
- `POST /api/rebuild` — Reconstruct empty index from S3 archive
- `POST /mcp` — Authenticated MCP Streamable HTTP endpoint

## Rollback
1. Stop the running Node 22 process.
2. Check out the previous frozen Git SHA (`git checkout <previous-sha>`), run `npm ci && npm run build`, and restart `npm run start`.
3. Do **not** reset or roll back the DynamoDB GUID counter or delete S3 Object Lock objects. If index state diverged, run `POST /api/rebuild` against an empty Supabase index.
