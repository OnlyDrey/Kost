# ADR 0003 — Join an existing financial transaction

Status: accepted for the remediation candidate; release verification pending.

Financial commands execute inside a serializable Prisma transaction, including reads that determine the write and mandatory audit events. Nested financial service operations share that transaction. For SQLite this also avoids reacquiring the only writable connection. Service entry points explicitly opt in; auth/session operations are not automatically wrapped. A fault rolls back the business writes and the idempotency receipt. Security denial evidence is preserved separately when a business transaction rolls back.

Record-version predicates remain on update contracts. Idempotent posting claims a receipt after authorization, keyed to the actor and household, and checks a canonical payload fingerprint. Replays read the authorized result rather than returning financial JSON stored in a generic receipt. No schema change is needed. The UI reuses a key for an unconfirmed repeat within the active workspace; durable browser recovery is not implied.

Loan metadata edits use dedicated PATCH routes. Changes to principal and terms retain their own financial operations and history. Do not use a nested transaction as a savepoint or swallow a failed mandatory write. Do not hold the transaction open for external network operations. Multi-connection contention, all scheduler paths and close-versus-mutation races remain release tests.

Database replacement uses a separate in-process admission barrier. The restore request reserves exclusive access and waits for admitted API requests and background jobs to finish; a drain timeout refuses replacement. The API verifies and stages incoming data before rename, keeps a safety backup, and invalidates restored sessions. A disconnected client is not an acknowledgement that its writes have stopped. This mechanism cannot coordinate another process mounting the same file: keep a single writer per deployment and use the documented stopped-instance restore for operator recovery.

Every expense payment, manual or scheduled, is written by `PaymentsService.postExpensePayment`. Callers authorize the actor and check expense and period state in the same transaction; no other service creates payment rows or changes installment status.
