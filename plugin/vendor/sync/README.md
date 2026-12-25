# Vendored sync SDK

The 0.3.18-burst.4 archive advances core from 5ee4498 to 23e305a.
Recovery requires evidence that a pull moved the file before returning an edited
destination to its tracked path. When both names are absent, recovery finishes the
incoming move. A later local deletion follows the ordinary guard.

Compared with burst.1, the extracted archive changes only these files:

- `dist/internal/core/conflictCopy.js`
- `dist/internal/core/fileRetry.d.ts`
- `dist/internal/core/fileRetry.js`
- `dist/internal/core/fs.d.ts`
- `dist/internal/core/fs.js`
- `dist/internal/core/pullPlace.d.ts`
- `dist/internal/core/pullPlace.js`
- `dist/internal/core/pullRecovery.d.ts`
- `dist/internal/core/pullRecovery.js`
- `dist/internal/core/pullRun.js`
- `dist/internal/core/pullWrite.d.ts`
- `dist/internal/core/pullWrite.js`
- `dist/internal/core/pushRecord.js`
- `dist/internal/core/reconciliation.js`
- `dist/internal/core/scanner.js`
- `package.json`

The archive carries the existing host patches. The plugin applies its placement transform separately.

## Plugin placement adaptations for move recovery

- Placement coordination leases both names around filesystem effects and recovery settlement. Keep this in the plugin, which owns its path coordinator and guarded vault adapter.

- Publication adoption and the eager-read limit use the host receipts and bounded read capability. Keep the receipt adapters and bound in the plugin. The SDK should continue to choose the receipt-first recovery order.

- Recovery retains excluded stages, distinguishes recreated move sources, and holds occupied destinations. The plugin supplies exclusion and host path rules. The SDK should own the resulting recovery decisions and stage lifecycle once it can express those host rules.

- Recovery records rollback evidence in the pull intent. A second restart verifies the desktop object identity, or the phone move acknowledgement, size, time and content. This case and the same-stat edit invalidation should move into the SDK, with evidence supplied by the host. The plugin consumes the old recheck records into their matching ledger rows so they cannot accumulate independently.

- The plugin removes the SDK branch in `recoverPendingPullWrites` that retires a completed move intent when both names are absent. Normal pull placement then restores the remote version at its new name. The SDK should remove that early retirement at the source. Its ordinary deletion review and journal need no special handling.

- A private stage can drop its old replacement base when recovery confirms both move paths are absent. The host still checks destination absence during conditional installation, so a save during recovery wins that path. The SDK should keep the move intent live and pass the absence expectation to the host. The conditional installation and stage journal belong to the plugin.
