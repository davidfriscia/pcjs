# B4-R1-B4.1 completion report

## Provenance and status

| Identity | Revision or value |
| --- | --- |
| Exact starting `master`, also the full B3 merge commit | `d364cc5e7da0d122d073b3761a104758244d92c2` |
| B3 implementation, verified ancestor | `131f64738765041bc06ac6a4cc3f695184678b27` |
| Final B3 documentation, verified ancestor | `ecf14c57f5c7593f0aea91883a347532e9f78c4b` |
| Exact implementation used to build the verified preview | `6703681b0525efed2bf039c8e61561466174b100` |
| Historical PCx86 compatibility baseline | `3f4b8fb08c8552256623b9ab93916beda1fa375c` |
| Historical inventory source | `7461b71afee6af4ff997d65602ef33b9d9ad28f4` |
| Read-only EmuCat baseline | `300eec922d697211a11bba1c9d95b5ad1d08b948` |
| Final ABI | Bridge 3 / adapter 3 / construction v1 / PCx86 2.30 |
| Capability profile | `pcx86-2.30-construction-abi3`, version 1 |
| Profile SHA-256 | `d93512f30266fdce4af71865965d63ad5b8f09251d9d79be9e8e26915575bbed` |
| Verified Linux artifact | `pcx86-emucat-abi3-b41-preview.tar`, 680,960 bytes |
| Archive SHA-256 | `39231e85fafef1c36678b8099bcd925e41055889e94146cb07e274dc6c2f9eb2` |
| Compiled engine and bridge SHA-256 | `4fd92d2ad82165ba737387adfc49a1d3d9f5c52598a040163b5bdaf462c69467` |
| Bootstrap SHA-256 | `1c299acf1b6877e6b5a48a38caab767c3f7f6cc0f0b8230a7035bed17dddb39e` |
| Manifest SHA-256 | `54949fdf5a2b7f4809beaeeb1530a5f502768c206e93bc62ed35fd2dad1230ab` |

There were no post-B3 changes on `master` at the start. The verified implementation commit is
the source recorded by both independently staged preview builds; the delivery documentation and
readiness-deadline test were updated afterward without changing the packaged implementation.
This is an implemented and browser-verified ABI 3 preview. It is not a qualified or published
production release. ABI 1/2 release archives, EmuCat, pins, private data, databases and qualification
records were not changed. No deployment, native capability expansion or B4.2 implementation occurred.

## Changes

| Workstreams | Source and deliverables |
| --- | --- |
| Wire and profile (4.1.1–2) | `abi3/contract.mjs`, `validate.mjs`, `export-schemas.mjs`, the three `*.schema.json` files, `fixtures.json`, and [wire specification](wire.md). Profile derives from the native gate in `construction/prepare.mjs`. |
| Bootstrap, lifecycle, preparation, display/input, media and cleanup (4.1.3–9) | `abi3/runtime.html`, `bridge.js`; shared `construction/definition.mjs`, `prepare.mjs`, `registry.js`. No change to v1 data, schema or digest semantics. |
| Build/packaging (4.1.10) | `build.mjs`, `package-runtime.mjs`, `abi3/package.mjs`, `verify.mjs`, [build instructions](build.md), [preview manifest](manifest.example.json) and [pin](preview-pin.example.json). |
| Cross-origin/inventory (4.1.11–12) and regression | `abi3/browser.test.mjs`, `contract.test.mjs`, [per-root sweep](inventory-evidence.json), [verification report](verification.md). |
| Interoperability and documentation | [Architecture](architecture.md), [B4.2 handoff](handoff.md), [effective topology example](effective.example.json), runtime/construction indexes and historical proposal pointer. |

## Reproduction and results

The build ran on Linux x64 with Node 26.13.0, npm 11.20.0, Temurin Java 27.0.1.1+4,
Gulp 5.0.1 / CLI 3.1.0 and Closure 20260128.0.0 ADVANCED using Java. The browser was
Chrome 158.0.8127.88, via pinned Playwright. EmuCat's read-only compiler used Node 22.22.3 and
pnpm 12.10.1 with a frozen dependency install. Build from the implementation revision above;
run the tests from the delivery revision, which adds the final fault-injection coverage:

```sh
npm --prefix tools/emucat-runtime ci
npm --prefix tools/emucat-runtime run build -- --abi3-integration-preview pcx86-emucat-abi3-b41-preview "$EVIDENCE/abi3-power-a"
npm --prefix tools/emucat-runtime run build -- --abi3-integration-preview pcx86-emucat-abi3-b41-preview "$EVIDENCE/abi3-power-b"
npm --prefix tools/emucat-runtime run build -- --construction-harness pcx86-emucat-construction-preview "$EVIDENCE/b3-power-regression"

PCJS_ABI3_TEST_DIR="$EVIDENCE/abi3-power-a" \
PCJS_ABI3_TOPOLOGY_EXAMPLE="$EVIDENCE/abi3-final-topology.json" \
PCJS_ABI3_EVIDENCE="$EVIDENCE/abi3-final-sweep.json" \
PCJS_CONSTRUCTION_INVENTORY="$EVIDENCE/b1-full.json" PCJS_CHROMIUM_PATH=/opt/google/chrome/chrome \
  node --test --test-reporter=tap --test-reporter-destination="$EVIDENCE/abi3-final.tap" \
  tools/emucat-runtime/abi3/*.test.mjs

PCJS_CONSTRUCTION_TEST_DIR="$EVIDENCE/b3-power-regression" PCJS_RUNTIME_TEST_DIR="$EVIDENCE/b4-release" \
PCJS_EMUCAT_ORACLE="$EMUCAT/packages/contracts/dist/pcx86-construction-validation.js" \
PCJS_CONSTRUCTION_INVENTORY="$EVIDENCE/b1-full.json" PCJS_CHROMIUM_PATH=/opt/google/chrome/chrome \
  node --test --test-reporter=tap --test-reporter-destination="$EVIDENCE/b3-power-regression.tap" \
  tools/emucat-runtime/construction/*.test.mjs tools/emucat-runtime/construction/test-data.mjs \
  tools/emucat-runtime/runtime.test.mjs

node tools/emucat-runtime/construction/verify-fixtures.mjs
node tools/emucat-runtime/abi3/verify.mjs "$EVIDENCE/abi3-power-a" \
  39231e85fafef1c36678b8099bcd925e41055889e94146cb07e274dc6c2f9eb2 680960
for tag in b2 b4; do
  (cd "$EVIDENCE/$tag-release" && sha256sum -c "pcx86-emucat-$tag.tar.sha256") || exit
  PCJS_RUNTIME_TEST_DIR="$EVIDENCE/$tag-release" PCJS_CHROMIUM_PATH=/opt/google/chrome/chrome \
    node --test "$EVIDENCE/$tag-release/runtime.test.mjs" || exit
done
```

The read-only [inventory procedure](../construction/b3-inventory-coverage.md#reproduction-and-machine-readable-output)
reproduces `b1-full.json`; `measure-coverage.mjs` confirmed normalized parity with the pinned
published EmuCat inventory. The B2/B4 tests used original runtime test/packer sources at
`7461b71a` and the starting revision respectively, extracted public release assets, and the
original checksum sidecars. The B3 harness build is an independent regression input, not the
ABI 3 preview artifact.

| Verification | Actual result |
| --- | --- |
| ABI 3 browser and contract | 111 TAP entries: 111 passed, 0 failed, 0 skipped, 0 cancelled. Includes 104 browser subtests, of which 88 are original inventory definitions. |
| Inventory | 88/88 canonical digests verified; 88/88 passed admission, handshake, initialization, effective topology, synthetic native start/stop and disposal. 21 unprojected XML roots had no definition to test. |
| B3 construction/oracle/ABI 2 | 326 passed, 0 failed, 0 skipped, 0 cancelled; 134 native browser subtests. The regression harness SHA-256 was `9cd96ce6b96f6546c6bdc0f7af38fab5635400c1cbd0dd43a07378194bb91107`. |
| Original published ABI 1 / 2 | 2/2 each. B2 SHA-256 `55b2b662433ea7493ebee490b235663c4a657c04eaa5129414b1dd809b3d1bac`; B4 SHA-256 `39b1be28e305199178adb2235ac1fb57685e37687153ebddc53d31ffc895c535`. B4 is included in the B3 count. |
| Independent contract checks | 10/10 shared fixtures byte-identical; the three generated schemas pass Draft 2020-12 validation with Python `jsonschema` 4.25.1, six pure-JSON envelope examples validate, and Python independently recomputed the profile digest. |
| Linux build comparison | Both compiled `pcx86.js` files (engine plus bridge), `runtime.html` bootstrap, stylesheet, manifest, code license/notice, normalized tar and sidecar were byte-identical. Java emitted a dependency reflective-access warning; Closure emitted no source diagnostics. |
| Artifact contents | Exact six-file normalized archive; no harness surface, development/test controls, source maps, proprietary firmware, guest media or credentials. The manifest and extracted files matched the outer pinned archive. |
| Guard | `--abi3-release` rejected this Linux/Node 26 environment at the Node 22.22.3 check before producing output. Windows was not available. |

Intermediate failures exposed a projection that retained definition-only slot keys, native error
category normalization, an off-screen rendering canvas used for presentation, a misplaced
synthetic disk marker in a test, and a native component power failure that did not propagate.
ABI 3 now rejects incomplete native power-on and presents the actual native screen; a pixel-level
PNG test checks the output. Cleanup tests cover `pagehide`, close-and-remove, and a trusted
browser deserialization error. No intermediate failed case was counted as passing.

## Limitations and next actions

The project's Windows production environment, private firmware/media, original B3 import
package, B0.3 generator, MARS/MOON data and local credentials were not used. No real firmware
POST, L2, guest OS execution, L3, launch eligibility or cross-platform reproducibility is claimed.
The separate native readiness failure path was exercised by inducing expiry at timer registration;
that does not measure an actual stalled native device for ten seconds. The original B3 capability
and inventory exclusions remain in force.

Next: review this PR and the [final wire contract](wire.md); implement the independently pinned
adapter using the [EmuCat handoff](handoff.md) in B4-R1-B4.2; then build and verify the exact Windows
artifact and perform approved integrated L2/L3 and eligibility review before any publication,
production pin or deployment.
