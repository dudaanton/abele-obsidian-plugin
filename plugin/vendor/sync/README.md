# Vendored sync SDK

The 0.3.18-peer.22 archive uses core, protocol, and node sources from
`150febb4`. The SDK entry points and notes package come from burst.5.
The installed archive is verified before the plugin applies its placement
transform. The archive includes the node snapshot, safety metadata and reader
patches, applied in that order. The scan patch documents equivalent changes
made by the plugin's placement transform.

## Peer.22 host boundaries

Recovery can settle a moved file at its current path when another server file
owns its former path. Unverified intermediate bytes remain visible.

## Peer.21 host boundaries

Recovery keeps its owner until artifact cleanup is flushed.

## Peer.20 host boundaries

Recovery settles superseded receipts and stages before the current pull returns.

## Peer.19 host boundaries

Pull intent refreshes retain or durably retire their installation receipts.

## Peer.18 host boundaries

Core settles a stopped peer departure when capture recovery recorded the
absence at a later manifest head.

## Peer.17 host boundaries

Core reuses explicit negative manifest peer answers for eligible overlapping
files and keeps the fresh permission check under the effect turn. The host
forwards the page peer evidence through its extracted placement loop. The
reference patches still apply.

## Peer.16 host boundaries

Core returns declined point settlements through the placement lease before
retrying. The host transform preserves the retry call. An unchanged saved
directory document with no refusals can use the point snapshot.

## Peer.15 host boundaries

Core can settle an equal portable file from a single host ledger snapshot.
The host adds the exact prior peer publication key for the generation
observed under the effect turn. The placement wrappers forward core
eligibility to the ordinary adoption path and preserve the key planner
when the pull runner wraps peer reconciliation.

## Peer.14 host boundaries

Core rechecks manifest adoption eligibility before probing local files and
fetching file bodies. Core no longer passes page-level missing-path hints
to prefetch, so the host placement transform no longer forwards them.

## Peer.13 host boundaries

Core keeps eligible files in batch adoption on mixed manifest pages. It
skips unsuitable files before probing host capability and preserves ordinary
placement after an incomplete presence inventory.
The host placement transform forwards missing-path hints through the
extracted placement loop and keeps live destination checks for staged
transfers.

## Peer.12 host boundaries

Core carries portable spelling evidence across manifest pages and retains
ambiguous sources and removals with mismatched ownership.

## Peer.11 host boundaries

Core bounds manifest adoption spelling probes and completes ordinary
placement after incomplete host probes. The reference scan patch and three
node safety patches still apply.

## Peer.10 host boundaries

Core requires exact bytes for shared-host move review without file identity.
Equal-file adoption leaves tracked IDs, unreadable files, and ambiguous
spellings to ordinary placement while readable, unambiguous members can
still commit together. The placement transform preloads host ledger data
before the revised settlement loop. The other transforms, reference scan
patch, and three node safety patches still apply unchanged.

## Peer.9 host boundaries

The core defers a delete while a held move accounts for its bytes, publishes
departures already settled by capture recovery, and preserves equal-byte
recreations during sequenced sealed-move recovery. The host placement
transforms, reference scan patch, and three node safety patches still apply
unchanged.

## Peer.8 host boundaries

The core can pair a desktop rename during recovery review when a peer proves
that the old path is absent. The scan transform and its reference patch
preserve that evidence check while deferring pairing if host discovery is
incomplete. Core also settles interrupted retained removals against the
current manifest and records the applied removal with the ledger update.
The host still supplies the private stage journal, conditional filesystem
effects and path leases. The three node safety patches apply unchanged.

## Peer.7 host boundaries

The core batches reconciliation reads and can settle an eligible manifest
page of verified equal files atomically. The host supplies ordered publication
and reconciliation pages from committed overlapping ledgers, with the same
path placement, revision and unavailable checks as point lookup. A page with
existing peer publications still uses the per-file settlement lane.
The `peerPublications` transform routes the host's scan cohorts through the
core's page classifier. The `pullPlace` transform preloads entry and metadata
checks through the host's scoped transaction before the core adopts a page.

The core also settles peer move and current-head recovery using the durable
evidence from its crash scenarios. The plugin still supplies portable stage
and rollback receipts, host path leases, guarded inventory and conditional
publication hooks. Every placement module listed below still applies. The
local scan patch still supplies deferred inventory and the host delete gate.
The node snapshot, safety metadata and safety reader patches also still apply
in order and retain the host's config, bounded queries and SQLite handles.

The peer core counts directory-driven file deletions against explicit owner
approval and owns prepared-commit filtering and peer effect sequencing. The
plugin resumes prepared uploads outside that recovery turn. The host still
provides bounded recovery reads, conditional publication receipts and path
leases. The scan patch keeps incomplete discovery from settling a queued
deletion decision.

Core recovery now validates its own rollback evidence, retains excluded
intents, and classifies retriable conflicts. The plugin keeps the portable
stage journal and supplies it to the core when reopening an interrupted pull.

## Peer.6 host boundaries

The core now corroborates current-head and case-alias moves, retains guarded
deletes while a pull is held, and recovers orphaned departure captures. Pass
the held-pull set through the delete gate alongside the plugin's own scan
completeness flag. The latter preserves outstanding delete decisions when the
host defers content reads. The node reader patch preserves the core's new
current-head handoff parameter while providing a reusable SQLite reader.

| Placement module | Host integration retained |
| --- | --- |
| `engine`, `watchReports` | Run reservation, timer coalescing, idle drain and fresh watcher fingerprints. |
| `scope`, `cycle`, `scanSnapshot` | Host operation passes, revision-tagged inventories, cancellation, bounded scans, restore decisions and queued work. |
| `pullWrite`, `pathOccupant`, `deleteGate` | Retirement in the active host transaction, portable spelling candidates and guarded restore bookkeeping. |
| `pullRun`, `pullPlace`, `pullRecovery` | Path leases, portable publication evidence, read budgets, placement batches, private stages and rollback proof at the filesystem boundary. |
| `removalRetention`, `reconciliation` | Host-private retention paths and inventory, progress and cancellation hooks. |
| `scanner`, `localPaths` | Host hint batches, deferred discovery, index candidates and physical spelling fallback. |
| `pushSources`, `pusher`, `pushRefusal` | Host read budgets, publication leases, upload scheduling and refusal handling. |
| `v2Directories`, `departureMarks`, `departureSettlement` | Directory leases and host-ledger prefix reads and metadata prefetch. |
| `v2Client`, `fileRetry`, `stateTransaction` | Host transport, cancellation and transaction boundaries. |

The scan patch retains hint batching, deferred discovery and incomplete-scan
delete protection. The node snapshot patch retains the fresh config snapshot,
sparse corruption index and inode checks. The node metadata patch retains the
bounded safety query. The node reader patch reuses SQLite handles and prepared
statements while reading fresh evidence on each guard.

The core's staged case-alias handoff requires a client that can resolve the
current head. A receipt-only recovery client keeps using the existing recovery
path. The core can also release an untouched attachment move after verifying
its source. The plugin applies that shortcut only when the source fits in one
chunk or the host can read it in ranges.

## Burst.5 baseline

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

## Recovery paths carried forward from burst.4

| Path | Current owner | Regression coverage |
| --- | --- | --- |
| Unstarted move | The placement transform retires the matching stage-less, receipt-less intent when the original size and mtime match the ledger and the destination is absent. Case aliases use the names in the disk listing. Ordinary pull receives the change again. | The first-intent matrix covers both hosts, both sizes, both rename kinds, and both content cases. The phone cut sweep also crosses the first intent. |
| Identifying the original staged source | Core recovery checks `sourceIdentity` and the source fingerprint before binding a stage to that source. An identity-less stage supplies no object proof. The phone can prove a completed move with an intact unpublished stage through its journal. | The phone move and case sweeps exercise pre- and post-move stages through the real portable file operations. |
| Separating a recreated source | Core marks an unproven source with `recreatedSource` and rebinds against the absent destination. `PullPlacer` leaves the independent source in place and the placement transform takes both paths' lease. | Edited and untouched phone move cuts plus the recreated-source scenarios. |
| Stage-less create and replacement | The placement transform sends a matching non-move intent to `PullPlacer.place`. The plugin journal supplies the receipt and stage recovery through `recoverPublishedPull`. Conditional receipt cleanup retires pre-publication scratch and completed rollbacks. | The new and replacement phone sweeps include receipt publication, disk capture, installation, and ledger settlement. |

The same portable-host sweep on the burst.4 plugin and this version ran 552
restart trials on each. Each durable cut was exercised with and without a
local edit.

| Received effect | Cuts | Burst.4 failing trials | Burst.5 failing trials |
| --- | ---: | ---: | ---: |
| New attachment | 30 | 0 | 0 |
| Replacement | 44 | 17 | 0 |
| Move | 36 | 13 | 0 |
| Move with new bytes | 65 | 41 | 0 |
| Case-only move | 36 | 0 | 0 |
| Case-only move with new bytes | 65 | 0 | 0 |

The burst.4 failures left a pull or an installation receipt held. Every trial
that passed there passed on burst.5.
