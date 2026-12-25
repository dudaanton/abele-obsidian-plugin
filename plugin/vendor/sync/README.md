# Vendored sync SDK

The 0.3.18-burst.2 archive advances core from 5ee4498 to 5ec8ddb9188119e1c15f4ec78f48cac0563d4f90.
Recovery returns an edited, interrupted move to its tracked path before scanning.
A pending pull move also blocks the scanner from treating the missing tracked path as a local deletion.

Compared with burst.1, the extracted archive changes only these files:

- `dist/internal/core/pullRecovery.js`
- `dist/internal/core/scanner.js`
- `package.json` (version)

The archive carries the existing host patches. The plugin applies its placement transform separately.
