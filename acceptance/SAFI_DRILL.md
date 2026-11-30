# SOW 032 — SAFI Hands-On Acceptance Drill (§11)

- **Tester:** _Pending SAFI assignment_
- **Observer:** _Pending SAFI assignment_
- **Environment / Endpoint:** _Pending live deployment_
- **Git SHA:** _Pending freeze_

## Drill Steps
1. Bootstrap Root Template (and confirm second bootstrap is rejected).
2. Register sample Template and two Instances in Explorer / MCP chat.
3. Inspect canonical JSON, GUID bit fields, and S3 provenance / version IDs.
4. Verify S3 Object Lock copies directly in AWS S3.
5. Attempt at least 5 rule-breaking operations (invalid payload, missing parent, unauthorized user, conflicting idempotency key, direct SQL write).
6. Simulate interrupted publication, retry idempotently, and rebuild a separate empty index.
7. Compare manifests and confirm DynamoDB GUID counter continues without reuse.
