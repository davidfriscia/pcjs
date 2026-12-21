# R1b device-level NVRAM guest evidence

These are local PCjs observations from an **unpackaged** Closure ADVANCED test build in Edge
on Windows, based on `f82ae534122c2be4c1d3dade1c226a439637cf80`. Node 22.22.3, npm 10.9.8
and Java 21.0.11+9-LTS-211 used the runtime lock. The test build admitted individual probe
bindings, not production hardware families. No live service or database was changed. The
runs do not establish an authenticated release, EmuCat storage behavior, owner acceptance
or qualification outside the exact listed graph/attachment.

## Pilot candidates

Each listed cold run used disposable, private media. `Setup + raw + DOS` means real IBM
Diagnostics 2.00 or COMPAQ SETUP 5.05, two non-legacy CMOS bytes written by a booted
guest over ports `70h/71h`, stopped raw capture with its BIOS sum intact, all 47 bytes
matched at the first x86 step of a new frame, and PC DOS 3.30 `VER` without acknowledging
a firmware warning after replay. Both guest-written bytes still matched after DOS.
The 13 exported EmuCat graph digests and effective HDD slot, table, drive type and exact
CHS were matched independently against the prepared test fixtures.

| Target | Exact v2 definition digest | Effective HDD | Observation |
|---|---|---|---|
| IBM 5170 Rev 3 CGA | `8f070e341e6ac2b2da6c71bb2570fbc2e8de2b056b1fc2638164f44a3710513c` | AT Type 2, `615/4/17/512` | Setup + raw + DOS |
| IBM 5170 Rev 3 EGA | `53d9d94c86b730183cef50f7a95296210ebe4669168566c96b3eb3c7422952fa` | AT Type 2, `615/4/17/512` | Setup + raw + DOS |
| IBM 5170 Rev 3 VGA | `131c91fb1729baf83facf0ef9be9a26517480aef619d14137189e3f017b2a710` | AT Type 2, `615/4/17/512` | Setup + raw + DOS |
| IBM 5170 Rev 3 VGA, mixed RAM/floppies, US101 | `040703e0ba4076b7f68276943f4055d76dacfa6eaf847e8607cf2d4f0b681589` | No HDC or HDD | Setup + raw + DOS |
| COMPAQ DeskPro 386 Rev F CGA | `aac46734bd298eb25cb310b27d1e669e778f581e16adc4d143149937c30235d7` | COMPAQ Type 5, `940/6/17/512` | Setup + raw + DOS at 40 columns; explicit legacy 80-column seed also produced raw capture and cold DOS |
| COMPAQ DeskPro 386 Rev F IBM EGA | `a7ffcbf830771c7a06f044ef0077261e46fa7cf9b222b89cb192d21180ca5138` | COMPAQ Type 5, `940/6/17/512` | SETUP saved the current monitor; checksum-valid capture, guest port markers and cold DOS |
| COMPAQ DeskPro 386 Rev F IBM VGA | `431184496f9c6cd8f4bfb19ccccc98c8ae69e302233c5ab47ba8a961ae5e137c` | COMPAQ Type 5, `940/6/17/512` | SETUP saved the current monitor; checksum-valid capture, guest port markers and cold DOS |

On both non-CGA Rev F routes SETUP 5.05 displayed the current monitor without a
COMPAQ-board prompt. Accepting the existing settings rebooted without F1, leaving all
protected bytes unchanged. The only persisted deltas against pre-SETUP CMOS were
`0x19: 0x00 → 0x05` (inactive extended-drive byte for Type 5) and
`0x2f: 0x35 → 0x3a` (the BIOS checksum low byte). A new frame replayed each capture
and ran a probe that wrote the two markers using guest CMOS ports. After another cold
replay, PC DOS `VER` ran and both markers still matched. No CGA-width interpretation
or guard exception was applied to EGA/VGA.

IBM Rev 3 CGA/EGA/VGA with 640+384 KiB and Type 2 also passed the same raw guest checks
(`af848485…82cb6`, `64fa80bd…bd095`, `c7aa3d59…bba`). Those are separate graphs from
the default EmuCat launches above. The original IBM/COMPAQ 640 KiB B5c.1-derived v2
fixture bindings (`630cdc42…5c2e`, `b6d7642a…b60ca`) likewise passed; they are test
fixtures, not application launch bindings. Initial COMPAQ setup used its expected F1
resume prompt, not the subsequent raw restore.

## Exploratory lanes, not pilot admissions

| Target | Exact v2 definition digest | Observation |
|---|---|---|
| IBM 5170 Rev 1 EGA | `0749f3520344bea6090832a7d070692a805f94fe69cd7a9ac0eacec6f5dee9f4` | Raw port writes and cold DOS passed; Setup not exercised |
| IBM 5170 Rev 2 EGA | `018fc6578820b1af96effe2bb761a35f466e748691b15c056640eabc205d9b08` | No probe marker or known resume prompt within 45 seconds; no cold-replay claim |
| DeskPro Rev E EGA | `fdd75a3a50ade95bc8a981ca05b79faac14a913f65fbb44fb2df703923302fe3` | Raw port writes and cold DOS passed; Setup not exercised |
| DeskPro Rev J.4 VGA | `cc8da955817f44f8be24d54a97906f523dfedd152c3c6b8db62b74f5d4f486d1` | Raw port writes and cold DOS passed; Setup not exercised |
| DeskPro Rev K.2 VGA | `c4d17c738f1940e16ef68a1486b057c3bccdf02d054c8755b9a57ea277fe1a23` | Raw port writes and cold DOS passed; Setup not exercised |
| DeskPro Rev N.1 VGA | `e2d8ca94bc3cf159ed8631b7a8ff826f2911cac85082e86bdd111a0e7d89cc85` | Initial POST requested F1 before the probe; no raw capture/replay claim |
| LTE/286 B.1 CGA | `d85a65c7f674994afdfb87f9e701d1aec7f59fbe29ce8622b6aefa73ded9248d` | Native POST 304; not bypassed; no raw capture/replay claim |
| LTE/286 B.3 CGA | `3273762d7cecc3629e386b41fd11e9d2d8bc6445b7d9008df0bc6796d2cf3fff` | Native POST 304; not bypassed; no raw capture/replay claim |

No broader display/firmware cartesian product was tested. The legacy 5150/XT and other
pre-AT controls do not receive raw CMOS. No unrelated boot fixes were attempted.

## Reproduction and limits

- Unit and contract: `node --test tools\emucat-runtime\abi3\contract.test.mjs tools\emucat-runtime\abi3\nvram.test.mjs tools\emucat-runtime\construction\definition.test.mjs tools\emucat-runtime\construction\prepare.test.mjs`.
  With the existing EmuCat construction oracle: 209 passed and two packaged-artifact checks
  skipped (no candidate release artifact).
- Compiled construction: `node --test tools\emucat-runtime\construction\browser.test.mjs`
  with `PCJS_CONSTRUCTION_TEST_DIR` pointing at a fresh `--construction-harness` build;
  47 passed. ABI 2: `node --test tools\emucat-runtime\runtime.test.mjs` with a fresh
  `--preview` build in `PCJS_RUNTIME_TEST_DIR`; two passed.
- Compiled ABI 3: `node --test tools\emucat-runtime\abi3\browser.test.mjs` with the recipe
  and environment in [build.md](build.md). The canary checks the zero-cycle boundary,
  failed native power, invalid restore, detached-vs-no-HDC behavior, and preservation of
  both dirty floppy sectors and dirty HDD sectors when a guest CMOS checksum fails. The
  busy disk boundary refuses the operation and keeps the instance paused; only after idle
  does the alternate export include both modified media with `nvramError` and no `nvram`.
- Real guest slices used the same browser command with `PCJS_ABI3_RAW_ONLY=1`;
  matrix slices used `PCJS_ABI3_RAW_VARIANTS_ONLY=1` and `--test-skip-pattern` to separate
  IBM from DeskPro/LTE. The latter exploratory failures above are expected limits, not
  silently converted to Initial. Fixture firmware came from pinned local Git objects or
  the verified private preparation flow. The report does not include binaries, dumps,
  screenshots or media data.

The compiled test-only outcomes are prerequisites, not substitutes for independent
production-archive reproduction, paired storage tests, historical scope replay and a
publication decision. The local candidate admits the seven exact graphs in the pilot table,
not the exploratory or B5c.1-derived fixture bindings.
