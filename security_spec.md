# LernOS Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
- All user records live under `/users/{userId}` and belong exclusively to `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
- PII (`email`) exists only in `/users/{userId}` and is never listable across users.
- A `MappeNote` under `/users/{userId}/mappen/{mappeId}/notes/{noteId}` cannot exist without its parent `/users/{userId}/mappen/{mappeId}` belonging to `request.auth.uid`.
- All IDs must match `^[a-zA-Z0-9_\\-]+$` (`1..128` chars), and every string field enforces strict `.size()` bounds.
- `createdAt` and `updatedAt` are strictly validated against `request.time`; `createdAt`, `ownerId`, and `id` are immutable after creation.

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Unauthenticated Read/Write**: `{}` on `/users/u1/homeworks/hw1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: valid payload with `auth.token.email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Owner Spoof**: `userA` writes `/users/userB/homeworks/hw1` with `ownerId: "userA"` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: valid homework + `{ "isAdmin": true }` -> `PERMISSION_DENIED` (`hasOnly` blocks shadow key).
5. **ID Poisoning**: creating `/users/userA/homeworks/` with 1500-char ID or invalid chars (`../bad`) -> `PERMISSION_DENIED`.
6. **Value Poisoning**: updating `ScheduleEntry.subject` to a boolean or 500-char string -> `PERMISSION_DENIED`.
7. **Orphaned Note Write**: creating `/users/userA/mappen/nonexistent/notes/n1` -> `PERMISSION_DENIED` (Master Gate `exists()` check).
8. **Immutable Field Mutation**: updating `HomeworkItem.createdAt` or `ownerId` -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: creating `ScannedDoc` with client-picked `updatedAt` != `request.time` -> `PERMISSION_DENIED`.
10. **PII Collection Scrape**: `list` on `/users` by any signed-in user -> `PERMISSION_DENIED`.
11. **Oversized Content DoS**: `ScannedDoc.content` > `100000` bytes -> `PERMISSION_DENIED`.
12. **Blanket List Query**: querying `/users/userB/scannedDocs` as `userA` -> `PERMISSION_DENIED`.
