# Vendored sync SDK

The 0.3.18-burst.5 archive advances core from 23e305a5 to 7c59c655.
Recovery settles interrupted pulls before scanning can mistake a missing move
source for a local deletion. It checks the recovered destination, retains edits
when installing incoming bytes, and releases effects whose ownership cannot be
proved.

Compared with burst.4, the extracted archive changes only these files:

- `dist/internal/core/conflictCopy.d.ts`
- `dist/internal/core/conflictCopy.js`
- `dist/internal/core/cycle.js`
- `dist/internal/core/departureMarks.d.ts`
- `dist/internal/core/departureMarks.js`
- `dist/internal/core/fileRetry.d.ts`
- `dist/internal/core/fileRetry.js`
- `dist/internal/core/localPaths.d.ts`
- `dist/internal/core/localPaths.js`
- `dist/internal/core/pullPlace.d.ts`
- `dist/internal/core/pullPlace.js`
- `dist/internal/core/pullRecovery.d.ts`
- `dist/internal/core/pullRecovery.js`
- `dist/internal/core/pullRun.js`
- `dist/internal/core/pullWrite.d.ts`
- `dist/internal/core/pullWrite.js`
- `dist/internal/core/reconciliation.d.ts`
- `dist/internal/core/reconciliation.js`
- `dist/internal/core/scanner.d.ts`
- `dist/internal/core/scanner.js`
- `dist/internal/core/stageRecovery.d.ts`
- `dist/internal/core/stageRecovery.js`
- `dist/internal/core/v2Client.js`
- `package.json`

The existing scan and deletion guard patch is rebased onto the new core.
The node host patches apply to the same files as before. The plugin applies its
placement transform separately.

## Plugin placement adaptations for move recovery

- Placement coordination leases both names around filesystem effects and recovery settlement. Keep this in the plugin, which owns its path coordinator and guarded vault adapter.

- Publication adoption and the eager-read limit use the host receipts and bounded read capability. Keep the receipt adapters and bound in the plugin. The SDK should continue to choose the receipt-first recovery order.

- Recovery retains excluded stages. Core now classifies recreated sources and
  ambiguous destinations. The plugin keeps the host journal and leases the paths
  involved in recovery publication. On portable storage, an acknowledged move and a
  sealed, still-private stage show that the incoming bytes have yet to publish.

- Recovery records rollback evidence in the pull intent. A second restart verifies the desktop object identity, or the phone move acknowledgement, size, time and content. This case and the same-stat edit invalidation should move into the SDK, with evidence supplied by the host. The plugin consumes the old recheck records into their matching ledger rows so they cannot accumulate independently.

- The plugin removes the SDK branch in `recoverPendingPullWrites` that retires a completed move intent when both names are absent. Normal pull placement then restores the remote version at its new name. The SDK should remove that early retirement at the source. Its ordinary deletion review and journal need no special handling.

- A private stage can drop its old replacement base when recovery confirms both move paths are absent. The host still checks destination absence during conditional installation, so a save during recovery wins that path. The SDK should keep the move intent live and pass the absence expectation to the host. The conditional installation and stage journal belong to the plugin.
