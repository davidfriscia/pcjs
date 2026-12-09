# B4 construction parity

The comparison input is the [published B4 parity vector](fixtures/b4-parity.json) and the matching
native definitions, not a list of new selectors. The harness tests explicitly derive unsupported-feature-free
realizations and recompute each definition digest. It never edits the published fixtures or silently
changes any submitted definition.

| Family | Existing B4 realization and synthetic generic result | Native source differences |
| --- | --- | --- |
| PC 5150 | 8088/20-bit at 4,772,727 Hz; SW1 `01001001`, SW2 `10011000`; native switch-allocated 256 KiB; BIOS at `FE000`, BASIC at `F6000`; CGA, US83; dual 360 KiB floppies and no HDC. | Native COM1, parallel adapter 2 and speaker are rejected as unavailable in the unmodified definition. |
| XT 5160 | 8088/20-bit at 4,772,727 Hz; SW1 `01001001`; fixed 640 KiB; BIOS/BASIC and Xebec at `C8000`; CGA, US83, dual 360 KiB; XT DMA, empty or exact type 3 `306/4/17/512` (10,653,696 bytes). | Native COM1 and speaker are unavailable. Touch keygrid and demo disk are not runtime construction data. The synthetic boot stub does not test the Xebec BIOS's `1701` empty-drive message. |
| AT 5170 | 80286/24-bit at 8 MHz; 640 + 384 KiB; BIOS `F0000` at reset alias `FF0000`; CGA, US101; dual 1,200 KiB mechanisms, 360 or 1,200 KiB selected media; AT PIO, empty or exact type 2 `615/4/17/512` (21,411,840 bytes). | Native US84 is constructed in a separately signed test realization and is not replaced with US101 by the runtime. Native COM1, mouse and speaker are unavailable as a set. Demo automount is excluded. |

Under the compiled harness all cases report the native bus, mapped ROM regions, alias identity,
floppy slots, CGA 16 KiB/1280×800 and `[0x1800, 0]` font route. The 5150 switch RAM and AT CMOS RAM
totals are checked after power-on. The case-insensitive-looking hex notation above is for addresses,
not IDs; all definition references and firmware uses are case-sensitive.

The synthetic browser suite exercises native power, key make/break and release, display/PNG, reset,
pause/resume/stop, floppy insertion/ejection, disposal, empty HDC semantics, and selected XT/AT
geometry and capture. It also exercises busy incomplete AT PIO, completed and aborted XT DMA,
an FDC DMA write with exact stopped capture and refusal of invalid replacement, and invalid assets
before construction. Capture mechanics are not L3. The immutable published ABI 1 and ABI 2 archives were independently
verified and each passed its two historical regression tests, including the relevant compiled browser
gate. Neither archive was rebuilt as a Windows release or replaced. The real PC-DOS 3.30 suite was not
rerun. See the [completion report](completion-report.md) for the exact revisions and evidence.

## Additional data-only configuration

PCjs [`ibm/5150/cga/64kb/machine.xml`](../../../machines/pcx86/ibm/5150/cga/64kb/machine.xml)
changes the 5150's SW2 to `11111000`, giving 64 KiB switch-allocated RAM and a native enabled BIOS
memory test. The test helper reconstructs the exact B1 inventory definition from the shared 256 KiB
vector and inspected XML differences. The historical root blob has SHA-256
`43df2987d0ebe3a120eb8ce1c9e3a74eeb89ecc07eaa559ffdae5a16b3fff7b4`; the reconstructed native
definition matches the published per-root digest
`5c52f0ece88625a83d866c1afed1ba3de8f1bfecc91893464645e9c9e5793255`.
The admitted realization explicitly turns off speaker and omits the same unimplemented ports as the
B4 baseline. It runs native initialization, power-on and disposal in Chromium alongside an isolated
256 KiB instance. No new constructor, identifier branch or digest allowlist is involved. This is
synthetic construction evidence, not a claim that either definition has passed POST.
