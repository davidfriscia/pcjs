# Generic PCx86 construction harness

This is an internal PCx86 2.30 constructor and test artifact, not an EmuCat adapter or a runtime release.
The ABI 2 bridge and its three selectors still use the existing engine hooks. No ABI 1 rollback path,
production archive member, runtime origin, or release pin is changed.

- [B4 parity and data-driven variant](b4-parity.md)
- [B3 runtime capability matrix](b3-capability-matrix.md)
- [B3 inventory coverage](b3-inventory-coverage.md)
- [Historical ABI 3 proposal](abi-proposal.md) and [B3 EmuCat handoff](b3-emucat-handoff.md)
- [Implemented ABI 3 wire protocol](../abi3/wire.md), [verification](../abi3/verification.md)
  and [B4.2 EmuCat handoff](../abi3/handoff.md)
- [B3 completion report](b3-completion-report.md)
- Historical B2 [completion and verification](completion-report.md) and [handoff backlog](extended-capabilities.md)

## Interoperability and provenance

The independent validator implements `emucat.pcx86.machine-construction` v1, PCx86 `2.30`, engine
compatibility baseline `3f4b8fb08c8552256623b9ab93916beda1fa375c` and compiler `1.0.0`.
The engine baseline identifies the native code semantics reviewed for the contract. The definition's
source revision identifies its offline XML input, commonly `7461b71afee6af4ff997d65602ef33b9d9ad28f4`
in these vectors. The new fork implementation revision is a separate identifier.

[`fixtures/`](fixtures/) is a byte-for-byte copy of the published, data-only EmuCat schema and test
vectors at the [final B1 source revision](https://github.com/davidfriscia/emucat/tree/300eec922d697211a11bba1c9d95b5ad1d08b948/packages/contracts/fixtures/pcx86-construction).
The reference implementation is `packages/contracts/src/pcx86-construction*.ts` at that same revision.
The harness embeds the checked-in schema; there is no runtime link to EmuCat, Zod, the fork checkout,
GitHub or an XML parser. `node construction/verify-fixtures.mjs` independently compares all ten
byte streams to the immutable upstream revision. It is an explicit development-time network check.
No firmware, disks or guest software are part of these vectors.

[`definition.mjs`](definition.mjs) bounds and snapshots the input before interpreting the pinned schema,
then validates relationships, provenance, memory and video mappings, exact disk tables, use IDs and the
complete sorted capability set. It sorts only object keys; all array order contributes to the compact
UTF-8 serialization. The 128 KiB canonical limit includes the top-level digest field; only that field is
excluded from SHA-256. The four definition identities, bounds, and case-sensitive component and
firmware-use namespaces are checked independently of runtime support.

The fork reports the first actionable error; EmuCat may return multiple errors for the same input.
Differential tests compare acceptance and ensure the fork's tested code is present in EmuCat's diagnostics.
The schema alone does not encode the semantic rules or the complete preflight. The B1 prose describes
deduplicated exclusions and firmware discovery order as compiler output invariants; the normative validator
does not reject repeated exclusions or demand a particular firmware vector order. This runtime preserves
the input array order and does not add either restriction. The JS entry accepts omitted optional properties
as in B1; on the wire the envelope should use JSON-compatible plain data with no explicit `undefined`.
No v1 extension is required for the implemented subset.

## Construction stages

1. **Definition, capabilities, assets.** [`prepare.mjs`](prepare.mjs) verifies the definition digest,
   rejects unavailable tokens and unreviewed parameter combinations, and checks authorized firmware
   descriptors and exact per-slot media. It snapshots fixed `ArrayBuffer` bytes and verifies decoded
   SHA-256. It rejects missing, extra, aliased-use, shared, detached and resizable buffers, mismatched
   CHS even at equal capacity, and incompatible PCjs RAW headers. This runs before any registration.
   The caller authenticates the descriptor and verifies original bytes; the constructor has neither
   original bytes nor a callback with which to retrieve them.
2. **Native registration.** [`registry.js`](registry.js) maps a closed set of component types to
   native constructors. Each session gets a random machine prefix; definition IDs are case-sensitive,
   stable suffixes, separate from the internal Computer, Bus and FPU IDs. Only the typed COMPAQ
   high-memory role receives native `ramCPQ`. Register CPU then ChipSet:
   native Computer powers and resets by registration order, and ChipSet resets CMOS totals before RAM
   adds them. Preserve relative definition order for all other devices, and preserve the input order
   in the effective definition report. This is a fixed native lifecycle dependency, not a graph
   supplied by the caller. Switch-allocated RAM passes native `size: 0`.
3. **Native bus.** A suspended `Computer` constructs the Bus at the exact width and calls `initBus`
   for ports, timers and device wiring. No initial state, automatic mount, presentation directive or
   user-selected native constructor name is passed. Development and production both use the
   resource/range/storage/navigation restrictions in [`engine-hooks.js`](../engine-hooks.js).
4. **Firmware and media.** `ROMx86.copyROM` installs private bytes and ordered aliases; the constructor
   checks native ROM blocks and alias identity. `Videox86.setFontData` takes exact standalone offsets;
   typed video option ROM routes call native `onROMLoad` after mapping and alias verification.
   The existing raw disk loader compares effective geometry and mounts only explicit selections.
   An absent HDD controller is distinct from an empty controller, and an empty controller creates
   no HDD media. AT verifies CMOS drive types and checks actual memory totals on Start and Reset.
5. **Readiness.** Native `Computer.wait` has a ten-second timer. Initialization reports effective CPU,
   clocks, bus, DIP/CMOS values, native local identities/order, ROMs, RAM, display, keyboard and storage
   before the CPU is started. Native RAM allocation and power-time display initialization occur on
   Start; the readiness response does not pretend those resources are already powered.
6. **Lifecycle and cleanup.** The handle supports explicit start, pause, resume, stop (powered,
   resumable stop), reset, Set-1 input/release, supported serial mouse input, per-display framebuffer
   and PNG, floppy exchange, stable capture and
   dispose. One operation may run at a time. One machine is admitted per document; distinct documents
   can run independently. Disposal cancels readiness and CPU timers, releases native callbacks and
   registrations, and drops drive/ROM references. Initialization failure follows the same cleanup
   path. The harness also cancels on `pagehide`.

Stable capture uses the same disk and DMA intercepts as B4. A new capture requires the CPU to be
stopped after power-on, refuses busy, aborted or unstable I/O, verifies geometry, and returns either
the complete set of volatile results and disposes, or no bytes. Floppy exchange prepares the replacement
and exports the outgoing medium before changing the bay. No persistence, guest filesystem consistency,
or new hardware qualification is implied.

## Capability profile

The compiled `profile()` is an inspection mechanism for the harness, not an authorization claim.
The actual build defines are `COMPILED`, `DEBUGGER`, `I386`, `PAGEBLOCKS`, `DESKPRO386` and `TYPEDARRAYS` enabled,
`DEBUG`, `MAXDEBUG`, and `BACKTRACK` disabled. A compiled constant or native source class alone
does not expose a generic capability.

See the [exact B3 profile](b3-capability-matrix.md) for combinations, operations, and ceilings. The
unchanged EGA and DeskPro vectors now construct with authorized synthetic bytes, including their
original peripherals. This does not qualify real firmware or guest execution, change EmuCat eligibility,
or publish a production runtime.

## Run the compiled harness

Run from `tools/emucat-runtime` with locked dependencies installed:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build -- --construction-harness pcx86-emucat-construction-preview /path/to/new/harness
PCJS_CONSTRUCTION_TEST_DIR=/path/to/new/harness PCJS_CHROMIUM_PATH=/path/to/chrome \
  node --test construction/definition.test.mjs construction/prepare.test.mjs construction/browser.test.mjs
```

The opt-in mode uses the existing ordered PCx86 2.30 Gulp/Closure ADVANCED pipeline and pinned
compiler. It accepts local Linux or Windows toolchains, logs their actual versions and emits only
`pcx86.js`: no package, archive, manifest, release compatibility claim or production bridge.
The test serves that artifact on loopback under a no-network CSP; it synthesizes firmware and media
in memory. Do not serve the harness on a runtime origin. The standard Windows preview/release
toolchain checks remain unchanged.
