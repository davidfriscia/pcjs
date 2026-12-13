# B5c.1 ABI 3 NVRAM handover

This branch preserves the implementation candidate based on the published b41 source,
`2aecac98c856c9de56567b8a1e8ffee1f9bcf906`. It is not a release. The paired EmuCat handover
document gives the exact checkout, private fixture provenance and release gates:
[`docs/browser-emulation/b5c/b5c1-web-to-local-handover.md`](https://github.com/davidfriscia/emucat/blob/develop/docs/browser-emulation/b5c/b5c1-web-to-local-handover.md).

`abi3/nvram.mjs` admits only the reviewed CGA DeskPro Rev F and CGA IBM AT Rev 3 combinations
with exact construction and decoded firmware digests. The one-value `pcx86-at-cmos-v1` codec
represents COMPAQ CGA width (`14h & 30h`) or the IBM Setup-completion bit (`33h & 40h`).
`construction/registry.js` calls the hook after native power-on and before CPU scheduling;
it captures only after the paused/stable checks. The bridge keeps the ABI number, scope,
session, correlation and retirement semantics. The artifact metadata and initialization
response advertise the capability. No explicit register access exists on the wire.

The Web proof observed that COMPAQ default POST raised 162 with a valid `0135h` checksum.
SETUP 5.05 selected 40 columns and rebooted without 162. Restoring only the width on a new
runtime gave `14h=51h`, checksum `0145h`, and booted without the warning; the matched no-state
control returned to `14h=41h` and warning 162. The IBM Setup-cleared bit retained `33h=BFh`
and a valid `0125h` sum across cold start; Diagnostics reached its menu instead of rerunning
Setup. See the paired report for detailed inputs, POST readings and failure distinctions.

After the Windows builds in [build.md](build.md), run the locked fork tests from its root:

```powershell
$env:PCJS_ABI3_TEST_DIR = $BuildOutput
$env:PCJS_CHROMIUM_PATH = $Chrome
$env:PCJS_ABI3_NVRAM_FIXTURES = $PrivateDir
# Optional: a verified record from the disposable EmuCat SQL recovery helper.
$env:PCJS_ABI3_RECOVERED_NVRAM = Join-Path $PrivateDir 'recovered-nvram.json'
node --test tools/emucat-runtime/abi3/contract.test.mjs tools/emucat-runtime/abi3/nvram.test.mjs tools/emucat-runtime/abi3/browser.test.mjs
```

Set the recovered-record variable only if that file exists; without it the test uses the real
guest's own capture. The guest cases are skipped without `PCJS_ABI3_NVRAM_FIXTURES`. The two
fixture JSONs contain decoded firmware arrays and Diagnostics floppy bytes; keep them out of
Git, test uploads and the release archive. An unpackaged Web test bundle was used for the
original guest run; it is neither a build input nor production provenance.
