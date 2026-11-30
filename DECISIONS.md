# SOW 032 Architectural & Working Decisions

## 6.1 Decided by SAFI
- Supabase Postgres/Auth/RLS as the rebuildable operational index.
- AWS S3 private encrypted versioned Object Lock bucket as the archival master.
- SAFI SOW 022 §5.1 UUIDv8 GUID generation via single DynamoDB atomic counter authority.
- Immutable Root Template bootstrap, Template, and Instance registrations (no product instantiation).
- Explorer UI + `assistant-ui` Registry Expert invoking backend-validated MCP Streamable HTTP tools.

## 6.2 Working Decisions (Proposed for Freezing)
- **Counter separation:** DynamoDB counter authority remains strictly separate from the rebuildable Supabase index; `rebuild()` never resets or modifies the counter.
- **Archive-first durability:** Pending journal write → conditional S3 `PutObject` (`IfNoneMatch: "*"`) + read-back SHA-256 verification + `VersionId` capture → SQL publication.
- **Root bootstrap schema:** Fixed in `templates/root-template.json` and validated against `schemas/root-meta.schema.json`.
- **Single Region & Retention:** Configured via `AWS_REGION`, `S3_OBJECT_LOCK_MODE`, and `S3_OBJECT_LOCK_DAYS` in `.env`.
