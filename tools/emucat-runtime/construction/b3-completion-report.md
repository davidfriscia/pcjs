# B4-R1-B3 completion and verification report

**Verified development increment, with remaining work.** The generic PCx86 2.30 harness admits
and constructs all 88 complete definitions reproduced from the pinned B1 inventory, versus zero
admitted by B2. Construction, synthetic execution and qualification remain separate. US62,
advanced dual-video combinations, and second fixed-disk selection and capture were not delivered.

## Provenance

| Identity | Revision |
| --- | --- |
| Starting `master`, also the complete B2 merge commit | `2228199691cf6efe6225c40ecc30cac17dda5264` |
| B2 implementation (ancestor of starting `master`) | `732050507fc8efc75cae070d55a4cc1f1382bdad` |
| B2 verification documentation (ancestor of starting `master`) | `52e07127132d1811872021848d947ca18c1a6ed0` |
| Verified B3 implementation | `131f64738765041bc06ac6a4cc3f695184678b27` |
| PCx86 compatibility baseline | `3f4b8fb08c8552256623b9ab93916beda1fa375c` |
| Historical hardware source tree | `7461b71afee6af4ff997d65602ef33b9d9ad28f4` |
| EmuCat v1 contract, compiler, oracle, assessment and shared fixture baseline | `300eec922d697211a11bba1c9d95b5ad1d08b948` |

There were no post-B2 changes on `master` at the start. Comparing the engine compatibility baseline
to the starting commit yields only the two B2 commits and their merge. The implementation does not
change `definition.mjs`, the synchronized fixtures, upstream PCx86 source blobs, or EmuCat. There is
no selection by machine name, path, or definition digest. A new definition using the same native
capabilities does not need its own runtime constructor.

## Implemented workstreams and compiled evidence

| Workstream | Changes and verified native behavior |
| --- | --- |
| B3.1 Video | `prepare.mjs`, `registry.js`: native MDA and both VDU variants, EGA at 64/128/256 KiB, VGA at 256 KiB, exact standalone/option ROM offsets, typed notifications, and reviewed switches and IRQs. The unchanged IBM XT EGA and DeskPro VGA digests construct, including their original peripherals. Synthetic guest probes read adapter I/O, switch EGA aperture, and check effective mode/VRAM/ROM mappings and per-display PNG. Native failure and disposal are exercised. |
| B3.2 CPU and RAM | `prepare.mjs`, `registry.js`: 80386 at 16 MHz, 32-bit bus, exact ROM alias blocks and separate sparse allocation. A program starting at `0xfffffff0` checks unmapped gaps and both ends of a sparse block; another uses native 386 page tables to reach high physical RAM. The browser test also starts with 32 MiB physical RAM, and an over-limit plan is refused before any private media validation. Additional native 20-bit paths cover 8086/8 MHz and the engine's 80188 instruction variant, AT&T DIP ports, Columbia PPI and the Zenith upper RAM window. |
| B3.3 COMPAQ | `build.mjs`, `registry.js`: `DESKPRO386`, typed `ramCPQ`, exact `0xfa0000/0x60000` area, controller at `0x80c00000`, CMOS exclusions, and native read/write, read-only and cold-reset shadow mappings. Synthetic guest writes observe the `0xfe0000` to `0xe0000` transition, not an initial overlap. |
| B3.4 Fixed disk | `build.mjs`, `prepare.mjs`, `registry.js`, `../engine-hooks.js`: additional XT/AT/COMPAQ types, mechanically exact CHS, distinct COMPAQ table, CMOS and explicit media. The construction-only staging preserves the native decoder while preventing byte-length inference from replacing an authorized shape. All exposed types were mounted and captured with synthetic RAW selections across retained and new tests. The AT/COMPAQ type-4 distinction, equal-size AT type 2/10, and COMPAQ 35 (34 sectors/track) are covered. The largest supported HDD (134,529,024 bytes) was selected and captured with both 1,440 KiB floppies also selected. |
| B3.5 Peripherals | `prepare.mjs`, `registry.js`: native US83/84/101 relationships, Set-1 input and release; closed UART/LPT registration and exact serial mouse binding; native boolean speaker. Synthetic guest code verifies LPT I/O, UART identification and exact mouse displacement; the test exercises input backpressure and observes native audio context closure. No remote serial, host audio input or browser security exceptions. Raw Set-1 input is not a model-specific virtual keyboard presentation. |
| B3.6 Floppy | `prepare.mjs`, `registry.js`, `../engine-hooks.js`: physical early A–D, AT A/B and mixed capacities, exact 360/1,200/1,440 KiB media and empty slots. Guest DMA tests write drive D and 1,440 KiB A. Motor status, busy refusal, read-only selections, exchange/ejection, stale-disk cleanup and stopped capture are distinct. |
| B3.7 Dual display | `prepare.mjs`, `registry.js`: ordered CGA+MDA in both orders, with exact per-display identity and PNG selection. The guest independently probes the two CRT index ports; an omitted display ID on a dual configuration fails. No automatic adapter or port arbitration. |
| B3.8 Stable capture | Primary HDD only. The harness still refuses busy, incomplete or aborted native operations before returning bytes. Tests cover complete and aborted XT DMA, in-progress AT PIO, and one atomic stopped capture containing a changed floppy and the primary HDD. Position 1 remains visible as empty; it has no selection or capture capability. |
| B3.9 Inventory | `measure-coverage.mjs`, `b3-inventory-coverage.json`: pinned compiler reproduction, independently recomputed digests and B2/B3 gates, exact compiled per-root evidence, and projection-gap classifications. See the [coverage report](b3-inventory-coverage.md) for commands and grouping. |
| B3.10 ABI | [ABI 3 proposal](abi-proposal.md) and [EmuCat handoff](b3-emucat-handoff.md) define pairing, profile identity, assets, topology, lifecycle and budgets. No production transport, package or adapter was activated. |

Paths above without a directory qualifier are relative to this report except `build.mjs`, which
is in `tools/emucat-runtime/`. Regression and synthetic probes are in `browser.test.mjs`,
`prepare.test.mjs` and `test-data.mjs`; the unchanged contract tests are in `definition.test.mjs`.
The [capability matrix](b3-capability-matrix.md) specifies the precise supported parameter values,
combinations and restrictions. Sibling documentation indexes point here; the B2 report remains
separate historical evidence.

## Commands and results

Building used Linux x64, Node 26.13.0, npm 11.20.0, Java 27.0.1.1+4, Gulp 5.0.1
and Google Closure Compiler 20260128.0.0 ADVANCED (Java backend). Browser tests used Chrome
158.0.8127.88 at `/opt/google/chrome/chrome`. The read-only EmuCat compiler reproduction used
Node 22.22.3, pnpm 12.10.1 and a frozen dependency install. No original inventory generator,
library import, workstation, MariaDB data, private media or guest software was required.

Run the build and tests below at the verified implementation commit, from the PCjs repository root.
`EVIDENCE` names a private scratch directory with the reproduced B1 inputs and verified, extracted
release archives. `EMUCAT` points at the pinned read-only checkout with the contracts built. The
[B2 report](completion-report.md#verification) records historical archive and exact test provenance.

```sh
npm --prefix tools/emucat-runtime ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/emucat-runtime run build -- \
  --construction-harness pcx86-emucat-construction-preview "$EVIDENCE/b3-harness-commit"
PCJS_CONSTRUCTION_TEST_DIR="$EVIDENCE/b3-harness-commit" \
PCJS_RUNTIME_TEST_DIR="$EVIDENCE/b4-release" \
PCJS_EMUCAT_ORACLE="$EMUCAT/packages/contracts/dist/pcx86-construction-validation.js" \
PCJS_CONSTRUCTION_INVENTORY="$EVIDENCE/b1-full.json" \
PCJS_CHROMIUM_PATH=/opt/google/chrome/chrome \
  npm --prefix tools/emucat-runtime test -- --test-reporter=tap --test-reporter-destination="$EVIDENCE/b3-tests-commit.tap"
node tools/emucat-runtime/construction/verify-fixtures.mjs
(cd "$EVIDENCE/b4-release" && sha256sum -c pcx86-emucat-b4.tar.sha256)
(cd "$EVIDENCE/b2-release" && sha256sum -c pcx86-emucat-b2.tar.sha256)
PCJS_RUNTIME_TEST_DIR="$EVIDENCE/b2-release" PCJS_CHROMIUM_PATH=/opt/google/chrome/chrome \
  node --test "$EVIDENCE/b2-release/runtime.test.mjs"
```

| Verification | Actual result |
| --- | --- |
| Closure ADVANCED development harness | Built and executed in Chrome. `pcx86.js` SHA-256 `cadddb6fd3128eec19b38cd78ee961764a5019e86d7edcb5c0672a77b262abfb`; byte-identical across two Linux builds. Java emitted a reflective-access warning in the compiler dependency, not a source diagnostic. |
| B3 combined Node TAP run | **326 passed, 0 failed, 0 skipped, 0 cancelled.** These are TAP entries, including parent tests. Includes 134 compiled construction browser subtests (46 targeted cases and 88 inventory roots), independent/oracle contract tests, negative definitions, asset/resource bounds and the 2 published ABI 2 tests. |
| Shared fixtures and digests | **10/10** files byte-identical; **5/5** shared positive digests match, and **88/88** complete inventory digests independently match their published values. |
| Unchanged B2 baseline | **204 passed, 0 failed, 0 skipped** on an unchanged B2 harness matching its documented SHA-256 `8cd95f69f64ead508f5a1091a2cb7143279533142cab594d0daad767ec9feeca`. Synthetic B4 PC/XT/AT realizations and the historical 64 KiB variant also pass on B3. |
| Published B4 ABI 2 | Verified SHA-256 `39b1be28e305199178adb2235ac1fb57685e37687153ebddc53d31ffc895c535`; **2 passing tests** from the original archive are included in the combined B3 count. |
| Published B2 ABI 1 | Verified SHA-256 `55b2b662433ea7493ebee490b235663c4a657c04eaa5129414b1dd809b3d1bac`; **2 passed, 0 failed, 0 skipped** via the exact historical test. |
| Standard production toolchain guard | A `--preview` invocation refused Node 26.13.0 (requires 22.22.3); no archive was produced. The required Windows production toolchain was not available. |

Intermediate development runs exposed an incorrect native adapter enum assumption, a real-mode
high-address probe that needed a flat protected data segment, and mouse deltas collapsing to one
unit when the native scale was omitted. The final build uses the actual enums, guest paging/segment
setup and unit mouse scale. None of these intermediate failures were skipped or accepted.

## Coverage, limits and follow-up

The comparison covers **109 XML roots**, **88 fully projected and contract-valid**, **B2 0/88
admitted**, and **B3 88/88 admitted and constructed with synthetic firmware**. The 21 projection
gaps have no complete definition to construct. No catalog tuple mapping or import was inferred.
Runtime ceilings are 32 MiB native RAM, 137,478,144 bytes aggregate selected/captured RAW and
143,785,984 bytes initialization binary payload. These are bounded logical quantities, not a
browser heap peak measurement. Multiple initializations, disposal, interrupted writes, oversized
inputs and partial construction/cancellation were exercised. No cross-platform qualification is claimed.

- **US62/PCjr:** PCx86 2.30 `Keyboardx86.MODELS` has no US62 implementation, and the pinned PCjr
  root lacks its BIOS source identity. Review the native PCjr controller and US62 make/break and
  modifier behavior with authorized input before adding a gate token. Do not alias it to US83.
- **Advanced dual video:** EGA/VGA and MDA contend for I/O and can reprogram overlapping apertures.
  Require an explicit, reviewed port-ownership and aperture transition model, with tests for
  conflicting programming, IRQ routing and screenshots from both adapters. Do not silently drop
  one display.
- **Second HDD:** The native controller multiplexes positions; the shared capture hooks currently
  track a single active disk and generation. Introduce position-keyed mounted media, PIO/DMA
  transfer accounting, uncertain-write state, and atomic multi-media export before admitting
  position 1. Verify secondary-only and both-populated selections, drive-switch aborts, incomplete
  writes on each slot, shared busy refusal, aggregate budgets and disposal. Empty is not evidence
  of a usable second slot. Preserve published ABI 1/2 behavior independently.
- **Production and qualification:** real firmware POST, guest OS execution, L2, L3 and launch
  eligibility were **not evaluated**. No production build, EmuCat change, runtime pin, release,
  deployment or persistence was made. Review projection gaps in EmuCat separately; then implement
  the new ABI 3 bridge and adapter, qualify the exact pair with authorized firmware and media, and
  review operational eligibility before any pin or rollout.
