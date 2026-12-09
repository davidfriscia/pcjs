# Generic PCx86 construction harness

This is an internal PCx86 2.30 constructor and test artifact, not an EmuCat adapter or a runtime release.
The ABI 2 bridge and its three selectors still use the existing engine hooks. No ABI 1 rollback path,
production archive member, runtime origin, or release pin is changed.

- [B4 parity and data-driven variant](b4-parity.md)
- [Proposed wire protocol](abi-proposal.md)
- [B4-R1-B3 capability backlog](extended-capabilities.md)
- [Completion and verification report](completion-report.md)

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
   stable suffixes, separate from the internal Computer, Bus and FPU IDs. Register CPU then ChipSet:
   native Computer powers and resets by registration order, and ChipSet resets CMOS totals before RAM
   adds them. Preserve relative definition order for all other devices, and preserve the input order
   in the effective definition report. This is a fixed native lifecycle dependency, not a graph
   supplied by the caller. Switch-allocated RAM passes native `size: 0`.
3. **Native bus.** A suspended `Computer` constructs the Bus at the exact width and calls `initBus`
   for ports, timers and device wiring. No initial state, automatic mount, presentation directive or
   user-selected native constructor name is passed. Development and production both use the
   resource/range/storage/navigation restrictions in [`engine-hooks.js`](../engine-hooks.js).
4. **Firmware and media.** `ROMx86.copyROM` installs private bytes and ordered aliases; the constructor
   checks native ROM blocks and alias identity. `Videox86.setFontData` takes exact CGA offsets.
   The existing raw disk loader compares effective geometry and mounts only explicit selections.
   An absent HDD controller is distinct from an empty controller, and an empty controller creates
   no HDD media. AT verifies CMOS drive types and checks actual memory totals on Start and Reset.
5. **Readiness.** Native `Computer.wait` has a ten-second timer. Initialization reports effective CPU,
   clocks, bus, DIP/CMOS values, native local identities/order, ROMs, RAM, display, keyboard and storage
   before the CPU is started. Native RAM allocation and power-time display initialization occur on
   Start; the readiness response does not pretend those resources are already powered.
6. **Lifecycle and cleanup.** The handle supports explicit start, pause, resume, stop (powered,
   resumable stop), reset, Set-1 input/release, framebuffer, PNG, floppy exchange, stable capture and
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
The actual build defines are `COMPILED`, `DEBUGGER`, `I386`, `PAGEBLOCKS` and `TYPEDARRAYS` enabled,
`DEBUG`, `MAXDEBUG`, and `BACKTRACK` disabled. A compiled constant or native source class alone
does not expose a generic capability.

| Area | Supported construction parameters |
| --- | --- |
| CPU / bus | 8088 at 4,772,727 Hz / 20 bits; 80286 at 6 or 8 MHz / 24 bits. |
| Board | 5150 or 5160 with explicit SW1, optional valid SW2, and coprocessor switch off; 5170 with native derived switches. Color monitor; speaker off. |
| Memory | Contract-valid conventional fixed or switch-derived RAM; one optional contiguous AT extended region from 1 MiB; 4 KiB aligned runtime mappings. Mapped BIOS/BASIC/disk-option/expansion ROM, and ordered disjoint native aliases. |
| Video | Single CGA, 16 KiB VRAM, at most 1,228,800 canvas pixels; 8 KiB IBM or 2 KiB CGA character ROMs. |
| Keyboard | US83 on 20-bit boards; US84 or US101 on the AT. |
| Floppy | A/B, dual native 360 KiB on early boards, dual native 1200 KiB on AT. Explicitly selected 360 KiB media and, on AT only, 1200 KiB media. No hard-disk exchange. |
| Hard disk | Optional XT DMA/XT table on 5160, AT PIO/AT table on 5170. Select only slot 0, XT type 3 or AT type 2, with exact CHS. Both controller positions remain visible; slot 1 has no selection. |
| Other | No generic speaker, serial, parallel, mouse, FPU selection, multi-video, option-ROM video notifications, 32-bit, sparse or COMPAQ high memory. |

Engine representability, compiled support, readiness and guest qualification are separate gates.
The two extended positive vectors validate but are rejected at the capability gate. Nothing here
changes EmuCat eligibility or claims guest POST, writing with a real OS, or a production release.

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
