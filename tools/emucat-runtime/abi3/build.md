# ABI 3 build and artifact verification

Build with Git, Node/npm, Java and the runtime dependency lock. Use a clean committed tree and
fresh output directories outside the checkout. The source revision in the manifest is the exact
build commit; the engine baseline is the separate historical PCx86 2.30 input pin. Dependencies
use locked integrity values; Gulp 5.0.1 / CLI 3.1.0 and Closure 20260128.0.0 ADVANCED (Java backend)
are required. Builds use independent staging trees and compare engine input blobs to the pin.

## Linux integration preview

```sh
cd "$PCJS"
npm --prefix tools/emucat-runtime ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/emucat-runtime run build -- \
  --abi3-integration-preview pcx86-emucat-abi3-b41-preview "$EVIDENCE/abi3-a"
npm --prefix tools/emucat-runtime run build -- \
  --abi3-integration-preview pcx86-emucat-abi3-b41-preview "$EVIDENCE/abi3-b"
for file in pcx86.js runtime.html runtime.css manifest.json pcx86-emucat-abi3-b41-preview.tar; do
  cmp "$EVIDENCE/abi3-a/$file" "$EVIDENCE/abi3-b/$file" || exit
done
node tools/emucat-runtime/abi3/verify.mjs "$EVIDENCE/abi3-a" "$PINNED_SHA256" "$PINNED_BYTES"
PCJS_ABI3_TEST_DIR="$EVIDENCE/abi3-a" PCJS_CHROMIUM_PATH=/path/to/chrome \
  node --test tools/emucat-runtime/abi3/*.test.mjs
```

For the 88-definition run, set `PCJS_CONSTRUCTION_INVENTORY` to `b1-full.json` reproduced with the
[pinned compiler procedure](../construction/b3-inventory-coverage.md#reproduction-and-machine-readable-output).
Set `PCJS_ABI3_EVIDENCE` to a writable report path. Without the inventory, the browser suite runs
five original positive fixture definitions plus targeted scenarios. Set the Chromium path or
install Playwright Chromium from the locked dependency.

`verify.mjs` checks the caller-supplied outer length and digest, strict directory allowlist,
manifest/profile identity and per-file length/hash, archive normalization and checksum sidecar.
Supply the pin from a trusted source, not from an untrusted archive or its checksum sidecar.
The [preview pin example](preview-pin.example.json) and [matching manifest](manifest.example.json)
record the verified build from this increment. The example origin is reserved for documentation;
the pair is not a production deployment pin. To reproduce the exact pinned archive, build from
the pin's `sourceCommit`, not the later test and documentation commit. The manifest records
the checked-out commit even when the compiled bytes are identical.
Archive entries are regular USTAR files, sorted by name, with mode `0644`, zero uid/gid/time,
zero-filled padding and two zero end blocks. Only `LICENSE.txt`, `NOTICE.txt`, `manifest.json`,
`pcx86.js`, `runtime.css` and `runtime.html` are shipped; `.tar.sha256` is external. Engine and
bridge bytes are the single `pcx86.js`; HTML is the bootstrap. No fixtures, private data,
source maps, harness, guest content or engine control exports are in the archive.

## Windows production mode

Use Windows x64, Git, `tar.exe`, Node **22.22.3**, npm **10.9.8**, and Java
**21.0.11+9-LTS-211** with the same locked Closure backend. In the approved environment:

```powershell
fnm exec --using=22.22.3 npm.cmd --prefix tools\emucat-runtime ci --ignore-scripts --no-audit --no-fund
fnm exec --using=22.22.3 npm.cmd --prefix tools\emucat-runtime run build -- --abi3-release pcx86-emucat-abi3-b5c2 $env:EVIDENCE\abi3-release-a
fnm exec --using=22.22.3 npm.cmd --prefix tools\emucat-runtime run build -- --abi3-release pcx86-emucat-abi3-b5c2 $env:EVIDENCE\abi3-release-b
fnm exec --using=22.22.3 node tools\emucat-runtime\abi3\verify.mjs $env:EVIDENCE\abi3-release-a $env:PINNED_SHA256 $env:PINNED_BYTES
```

Verify both independently built archives byte-for-byte, run compiled isolation, media, resource
and legacy tests, and qualify the exact production artifact with a separately implemented EmuCat
adapter and authorized assets. Only after review can EmuCat acquire/pin a published production
artifact. Preview mode always produces a `-preview` release identity and `buildMode:integration-preview`;
production mode retains all toolchain guards and emits `buildMode:production`. Neither flag
asserts qualification. Do not reuse preview digests as production pins or claim cross-platform
reproducibility.

For a dual-version candidate, use a fresh release identifier and output directories in the
same Windows build and verification commands above. Confirm the new pin and manifest agree on
`constructionVersions: [1,2]`, and run the compiled tests with
`PCJS_ABI3_TEST_DIR` pointing at the verified candidate. The same cross-origin Chromium test
boots v1 and v2 synthetic guests and checks CGA display output, while a separate wire test
refuses v1 firmware descriptors sent with v2. These checks are not guest qualification.

Synchronize `abi3/protocol.schema.json`, `abi3/manifest.schema.json` and
`construction/fixtures/schema-v2.json` with the adapter. The v1 schema, profile and historical
manifest examples remain unchanged. A new archive identity requires exact requalification of
any historical scopes carried forward; do not copy the existing 44 scope reviews or their
status to a new archive or v2 definition.

The B5c.2 browser suite exercises native 720 KiB initialize, exchange and last-sector I/O on synthetic
DeskPro CGA/EGA/VGA guests. These cases do not replace qualification with the authorized firmware,
media and independent adapter from the intended deployment.
## Unpackaged raw CMOS guest tests

The local guest recipe compiles the ABI 3 bridge and a test-only first-instruction observer
with the same Closure pipeline. It explicitly admits only the supplied test bindings. Its
output has `guest-test.json`, no release manifest or archive, and is not accepted by the
release verifier. The release recipe never reads test bindings or includes the observer.

On Windows, with locked dependencies, Java and Edge available, use a private directory
outside the checkout. The two optional Diagnostics fixtures are prepared as described in
[the B5c.1 handover](b5c1-handover.md); for the real cold-boot checks also supply the
authorized bootable 360 KiB PC DOS 3.30 image. Neither input is copied into the runtime.

```powershell
# Optional, to include real Setup and DOS:
$env:PCJS_ABI3_NVRAM_FIXTURES = $PrivateDiagnostics
$env:PCJS_ABI3_RAW_GUEST_DOS = $PrivateDos
$env:PCJS_ABI3_GUEST_TEST_BINDINGS = Join-Path $Evidence 'guest-bindings.json'
$bindings = node tools\emucat-runtime\abi3\guest-test-fixtures.mjs
if ($LASTEXITCODE -ne 0) { throw 'Guest fixture preparation failed' }
[IO.File]::WriteAllText($env:PCJS_ABI3_GUEST_TEST_BINDINGS, $bindings)
$env:PCJS_ABI3_GUEST_TEST_DIR = Join-Path $Evidence 'guest-test'
$env:PCJS_CHROMIUM_PATH = $Edge
npm --prefix tools\emucat-runtime run build -- --abi3-guest-test pcx86-emucat-abi3-guest-test-preview $env:PCJS_ABI3_GUEST_TEST_DIR
$env:PCJS_ABI3_RAW_ONLY = '1'
node --test tools\emucat-runtime\abi3\browser.test.mjs
```

For exploratory lanes set `PCJS_ABI3_RAW_VARIANTS` before generating bindings and running
the suite. Each named JSON contains a private `{definition,firmware,media}` launch: verified
v2 graph, ABI 3 firmware descriptors with `data` byte arrays in place of `buffer`, explicit
physical selection rows, and either media `data` byte arrays or a `length` for a disposable
blank disk. Tests probe only the named exact fixture and never enroll it. An optional
`PCJS_ABI3_RAW_VARIANTS_ONLY=1` skips the two original Diagnostics controls.

The synthetic canary checks the zero-cycle boundary, refuses failed native power before
execution, and verifies a dirty floppy and primary HDD are still exported on invalid raw
CMOS **only after** the disk boundary becomes stable. The private checks distinguish Setup,
port writes, pre-POST replay and an actual DOS `VER`; a native CMOS read alone is not
qualification. Only a separate, evidenced release review can populate production bindings.
