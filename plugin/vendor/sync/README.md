# Vendored sync SDK

The 0.3.18-burst.3 archive advances core from 5ee4498 to c14ab7f.
Recovery requires evidence that a pull moved the file before returning an edited
destination to its tracked path. A held in-place update still permits a local deletion.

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
