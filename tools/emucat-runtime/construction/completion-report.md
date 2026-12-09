# B4-R1-B2 completion report

## Scope and revisions

- **Starting commit:** `3f4b8fb08c8552256623b9ab93916beda1fa375c`. At intake, the fork's
  default branch, `master`, was also the EmuCat PCx86 release integration branch;
  `pcx86-emucat-b4` peeled to that same commit. There were no intervening changes to carry
  forward from the B4 release baseline.
- **Implementation commit verified in this report:** `732050507fc8efc75cae070d55a4cc1f1382bdad`.
  This is the source of the recorded build and tests, not a production qualification or
  the later documentation-only delivery commit.
- **Engine compatibility baseline:** PCx86 2.30 at the starting commit above. **Historical
  machine-inventory source:** `7461b71afee6af4ff997d65602ef33b9d9ad28f4` in PCjs, also
  the commit tagged `pcx86-emucat-b2`. Both revisions were accessible.
- **EmuCat contract:** `emucat.pcx86.machine-construction` v1, compiler `1.0.0`, at
  `300eec922d697211a11bba1c9d95b5ad1d08b948`. Read access to this exact revision and its
  handoff (`548cd7149b7563ada58633854aac7e1720a1c680`) and implementation
  (`0b6f69b262add657e9fbea3704a72638e8359bc7`) ancestors was verified. The
  [pinned B1 handoff](https://github.com/davidfriscia/emucat/tree/300eec922d697211a11bba1c9d95b5ad1d08b948/docs/browser-emulation/b4-r1)
  includes the normative limits, parity, projection, migration, offline compiler and
  [B1 completion report](https://github.com/davidfriscia/emucat/blob/300eec922d697211a11bba1c9d95b5ad1d08b948/docs/browser-emulation/b4-r1/completion-report.md).

B1 reported 470 contract tests, 24 targeted API tests, successful workspace type checking
and reproducibility for 109 XML roots: 88 fully projected definitions and 21 not fully
projected. Those results are not B2 test counts. The 88 definitions are not qualified
machines, and 109 XML roots is not the 130 normalized tuples in B3.

## Delivered workstreams and files

| Workstream | Deliverable |
| --- | --- |
| B2.1 Contract validation | [`definition.mjs`](definition.mjs), [`definition.test.mjs`](definition.test.mjs), [`fixtures/`](fixtures/) and [`verify-fixtures.mjs`](verify-fixtures.mjs): bounded independent schema and semantic validation, ordered canonical SHA-256, exact memory/video/reference/capability/topology rules, and differential tests against pinned EmuCat. The [interoperability notes](README.md#interoperability-and-provenance) record the compiler-order/deduplication distinction and first-error reporting. No v1 extension was required. |
| B2.2 Capabilities and B2.4 asset boundary | [`prepare.mjs`](prepare.mjs) and [`prepare.test.mjs`](prepare.test.mjs): fail-closed runtime parameters, exact asset-use and storage selection, fixed private buffer snapshots, verified decoded firmware, and geometry and media-byte checks before registration. Descriptor authorization and original file verification belong to the trusted caller. |
| B2.3 Registry and B2.5 base hardware | [`registry.js`](registry.js) and [`../build.mjs`](../build.mjs): closed native registry, suspended Computer and Bus, resource mapping and topology checks, readiness, lifecycle and teardown in an opt-in Closure bundle. The [B4 parity report](b4-parity.md) distinguishes native source definitions from the PC, XT and AT B4 realizations. |
| B2.6 Data-only variant | [`test-data.mjs`](test-data.mjs) and [`browser.test.mjs`](browser.test.mjs): exact inventory digest for the historical 64 KiB 5150 variant and compiled native initialization, power-on and disposal of its admitted realization alongside the 256 KiB realization. No selector or constructor was added for the variant. |
| B2.7 Stable capture | Compiled browser cases use the unchanged [`engine-hooks.js`](../engine-hooks.js) for stopped capture and volatile exchange. Coverage includes complete and aborted XT DMA, incomplete AT PIO, an actual FDC DMA write, refusal of invalid replacement, and successful exchange/ejection. Controller busy or unstable operations cannot return partial capture bytes. |
| B2.8 ABI proposal | [`abi-proposal.md`](abi-proposal.md): initialization envelope, authorized descriptors and transfers, explicit slot selections, ready/effective/error responses, ordered nonce-bound lifecycle and compatibility. No new production wire ABI. |
| B2.9 Extended capability preparation | [`extended-capabilities.md`](extended-capabilities.md): native integration points, prerequisites, tests and risks by capability. Both EGA XT and DeskPro 386 are structurally and semantically valid v1 definitions but fail the generic capability gate. |

The root and runtime READMEs index the new documentation. No PCx86 engine source, production
bridge, released archive, package lock, runtime pin, or EmuCat file changed.

The admitted profile is 20-bit 8088 PC/XT and 24-bit 80286 AT at reviewed clocks, native
switch or fixed conventional RAM and one optional contiguous AT extended region, mapped ROM
and aliases, CGA with supported font layouts, US83/84/101 keyboards, two floppy mechanisms,
and optional XT DMA or AT PIO hard disk with exact reviewed type/slot. The full
[parameter matrix](README.md#capability-profile) is narrower than v1 validity or engine
reach. The profile excludes speaker, serial/parallel/mouse, FPU selection, multi-video,
MDA/EGA/VGA/VDU, video option-ROM notifications, 32-bit/sparse/COMPAQ memory, other drive
tables/types, selecting a second HDD, and hard-disk exchange. Unmodified native fixtures
are not silently reduced to fit the profile.

## Verification

Run the first four commands from `tools/emucat-runtime`. `$EVIDENCE` is a private scratch
directory; the B2/B4 subdirectories contain their verified, extracted public archives plus
the `.tar` and `.sha256` files. For the historical B2 test, place its exact test and packer
at `7461b71a` alongside the extracted artifact and resolve `playwright` from the locked
runtime installation. The oracle is the exact B1 `pcx86-construction.ts` and
`pcx86-construction-validation.ts` with types stripped by Node's `stripTypeScriptTypes`;
only the generated validator's local module suffix is changed from `.js` to `.mjs`.
`zod@4.6.7` was installed beside that oracle in scratch space only.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build -- --construction-harness pcx86-emucat-construction-preview "$EVIDENCE/construction-verified"
PCJS_CONSTRUCTION_TEST_DIR="$EVIDENCE/construction-verified" \
PCJS_RUNTIME_TEST_DIR="$EVIDENCE/b4-release" \
PCJS_EMUCAT_ORACLE="$EVIDENCE/emucat-b1/packages/contracts/src/pcx86-construction-validation.mjs" \
PCJS_CHROMIUM_PATH=/usr/bin/google-chrome npm test
node construction/verify-fixtures.mjs

(cd "$EVIDENCE/b4-release" && sha256sum -c pcx86-emucat-b4.tar.sha256)
(cd "$EVIDENCE/b2-release" && sha256sum -c pcx86-emucat-b2.tar.sha256)
PCJS_RUNTIME_TEST_DIR="$EVIDENCE/b2-release" PCJS_CHROMIUM_PATH=/usr/bin/google-chrome \
  node --test "$EVIDENCE/b2-release/runtime.test.mjs"
npm run build -- --preview pcx86-emucat-b4-cloud-preview "$EVIDENCE/production-preview-unsupported"
```

| Gate | Result |
| --- | --- |
| Fixture sync | 10 of 10 files byte-identical to final B1. All five positive canonical digests match; three projection diagnostics are rejected as non-definitions. |
| Independent conformance, oracle and asset preparation | 187 passing Node test entries: 112 independent checks and 75 oracle entries including the parent. Tests compare acceptance and the fork's diagnostic against the B1 diagnostics, including final B1 disk tables, cardinalities, namespaces, VRAM/switch/IRQ/font/notification rules, memory/aliases/reset, and exact capability and firmware closure. |
| Compiled real components | 14 passing entries (13 browser cases and the parent). Runs the retained harness export with native PCx86 constructors in headless Chrome, not mocks. Checks registration order/IDs, bus/DIP/CMOS and memory, ROM mappings/fonts, geometry, peripheral actions and capture, isolated documents, cancellation and failure cleanup. |
| Published B4 ABI 2 | Both existing tests passed: canonical archive/integrity and compiled cross-origin bridge regression with synthetic bytes. SHA-256 `39b1be28e305199178adb2235ac1fb57685e37687153ebddc53d31ffc895c535`. |
| Combined `npm test` | **204 passed, 0 failed, 0 skipped**, including the 203 entries above and Node's discovery of the `test-data.mjs` helper. |
| Published B2 ABI 1 (separate historical command) | **2 passed, 0 failed, 0 skipped**: exact historical archive/integrity and compiled cross-origin AT reference regression with synthetic bytes. SHA-256 `55b2b662433ea7493ebee490b235663c4a657c04eaa5129414b1dd809b3d1bac`. |
| Production preview/release build | The standard preview correctly refused the unpinned Node `26.13.0` (requires `22.22.3`) before creating an artifact; the pinned Windows environment was unavailable. No release build or Windows reproduction is claimed. |

**Cloud build:** Linux x64, Node `26.13.0`, npm `11.20.0`, Java `27.0.1.1+4`, Chrome
`158.0.8127.88`, locked Gulp `5.0.1` / CLI `3.1.0` and Closure Compiler `20260128.0.0`,
Java `ADVANCED` backend. Closure emitted no source diagnostics; Java warned about reflective
final-field mutation in its compiler dependency. The unpackaged `pcx86.js` SHA-256 was
`8cd95f69f64ead508f5a1091a2cb7143279533142cab594d0daad767ec9feeca`. Browser tests
exercise the retained export and its property names, active build defines and native
registry entries. The standard Windows recipe pins Windows x64, Node `22.22.3`, npm
`10.9.8` and Java `21.0.11+9-LTS-211`. Neither cross-platform reproducibility nor
an ABI 3 release is claimed. Only the existing archives were used for legacy compiled tests.

The verified run had no failing or skipped tests. The refused production preview is a
toolchain constraint, not a skipped passing gate. The exact verified artifacts are development
evidence; none were deployed or added to a release.

## Qualification and B3 handoff

- **L1:** Contract/digest, capability, private-buffer and exact topology checks are exercised
  for the reviewed subset. Only synthetic assets entered the generic browser tests.
- **Synthetic compiled mechanics:** Native construction, firmware byte mapping, startup running
  a synthetic program, display/keyboard, storage, and disposal were exercised. This is separate
  from real firmware initialization. Readiness is not POST.
- **L2 and L3 not run:** No authorized exact firmware/guest media set or qualified production
  adapter was available. No real firmware milestone, PC-DOS 3.30 execution, install/cold restore,
  OS-level stable capture or operational eligibility is claimed. The owner workstation,
  inventory generator, original B3 import package, private credentials and MARS/MOON were not
  needed or used. No automatic downloads of guest assets or changes to licensing or eligibility.

For B4-R1-B3, start with the [capability backlog](extended-capabilities.md) and its EGA and
DeskPro vectors; add a narrow native capability at a time, with explicit rejection for the
remaining parameters. Re-run pinned contract, boundary, compiled browser and legacy ABI gates
before widening the profile. Review the [ABI proposal](abi-proposal.md) with EmuCat before any
wire integration. Run L2 with exact authorized firmware and an isolated agreed adapter; run L3
only with authorized guest media and separate capture/restore evidence. Do not replace the B4
release, update EmuCat's runtime pin, or infer launch eligibility from these tests.
