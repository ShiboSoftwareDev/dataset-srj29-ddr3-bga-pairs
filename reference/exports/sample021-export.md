# sample021 differential-pair export

The source is `@tsci/0hmX.am62l-lpddr4-breakout-repro@1.0.5`, registry release
`ae4b14af-1e3c-42b9-992a-f96b59a8890f`. Its source files and component releases
remain unchanged. The source release pins Core `0.0.1685`; an unmodified render
fails before emitting any `autorouting:start` SRJ:

```text
Subcircuit connectivity map key "AM62L_LPDDR4_BREAKOUT_REPRO_connectivity_net18" matches multiple SRJ connections for differential pair "DQS0_PAIR"
```

This matches the release's own `RESULTS.md`. Following the requested upgrade,
the authoritative capture uses Core **0.0.2395** (npm gitHead
`985f26701eb6998f107a58575d847ae22146a7e0`) with `tscircuit@0.0.3199`,
`@tscircuit/props@0.0.732`, and Bun `1.4.3`. Core and tscircuit were the latest
npm releases when checked on 2026-11-16. The reproduction runtime is now locked
to those exact versions. TI `1.0.100` and the Micron footprint `1.0.2` match the
original release, including their tarball integrity hashes.

The capture listens to the real `autorouting:start` event and exits before the
first routing algorithm runs. The complete, unmodified SRJ event payload is
[`sample021-core-0.0.2395.srj.json`](sample021-core-0.0.2395.srj.json).
[`sample021-provenance.json`](sample021-provenance.json) records its SHA-256,
the source fingerprints, versions, and historical failure.

| Source pair | Native SRJ lane identifiers | lengthTolerance (mm) | traceGap | maxUncoupledLength |
| --- | --- | ---: | --- | --- |
| DQS0 / DQS0_n | breakout:pcb_breakout_point_21 / breakout:pcb_breakout_point_20 | 0.1 | omitted | omitted |
| DQS1 / DQS1_n | breakout:pcb_breakout_point_15 / breakout:pcb_breakout_point_16 | 0.1 | omitted | omitted |
| CK0 / CK0_n | breakout:pcb_breakout_point_3 / breakout:pcb_breakout_point_4 | 0.1 | omitted | omitted |

The TSX declares no `maxLengthSkew`, `pcbTraceGap`, or `maxUncoupledLength` on
these pairs. Core maps `maxLengthSkew` to SRJ `lengthTolerance`, applying its
`0.1` mm default. The optional limits remain absent. The importer resolves
native lane identifiers through `source_trace_id` to the reference map's named
connections and copies the emitted constraints without adding defaults.
Only the pair constraints enter the existing dataset. Its 573 pad obstacles,
33 connections, board bounds, eight layers, buses, placement, and other rules
are preserved; native breakout geometry is retained only as export evidence.

Reproduce from a fresh directory with Node, Bun `1.4.3`, and curl available:

```sh
node scripts/reproduce-sample021-export.mjs /tmp/sample021-core-export
node scripts/import-sample021-pairs.mjs /tmp/sample021-core-export/captured-core-input.srj.json
npm run build
npm test
```

The reproduction downloads source by exact registry release ID, verifies source
hashes, installs the committed runtime lockfile, and captures a native event.
Import requires all three pairs and validates every limit. The dataset's normal
build uses the checked-in reference map and does not need network access.

Autorouter preflight verification uses PR #3822 head
`f3740dcf2e06e0133fc396d97f25fb566a602c3d`. Both its classic and Pipeline9
preprocessors accept the regenerated dataset sample and preserve the pair
constraints. The original malformed fixture in that PR still fails with the
missing-lengthTolerance diagnostic. This is a preflight check; no complete
routing or length-matching success is claimed.
