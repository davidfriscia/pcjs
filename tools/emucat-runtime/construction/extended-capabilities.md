# B4-R1-B3 capability backlog

This is the historical B2 handoff. See the [B3 profile](b3-capability-matrix.md) for delivered capabilities
and the [B3 report](b3-completion-report.md) for what remains.

`ibm-xt-ega.json` and `deskpro-386.json` already pass exact v1 semantics and digest verification.
The compiled generic profile deliberately refuses both. B3 should extend the closed registry by
capability, not by selector or digest. Do not generalize launch or writable media eligibility
from a passing constructor test.

| Capability | Native integration and dependencies | Verification and risks |
| --- | --- | --- |
| MDA and VDU | Add native video parameter translation in `registry.js`; inspect `Videox86.reset`, monitor inference and `setFontData`. Keep 4 KiB MDA and 4/16 KiB VDU explicit. | Test standalone 8 KiB character layout, native aperture/ports, resolution and screenshot. Do not count CGA color rendering as monochrome support. |
| EGA and VGA, ordered notifications | Use native `Videox86.onROMLoad` after all targets are registered; map `irq:null` to native `-1`, preserve absent IRQ, validate EGA switches and VRAM. Use typed references and exact ordered EGA/VGA offsets, not a notify expression. | Exercise XT EGA 128 KiB and DeskPro VGA 256 KiB, plus EGA 64/256 KiB and denied routes. ROM size check must cover complete fonts. Verify the compiled paths, actual display, and IRQ/port behavior before widening `prepare.mjs`. |
| Dual video | Replace single-display state and IRQ/adapter assumptions with ordered native Video instances in the registry, `Computer` video lookup, explicit focus/render routing and per-display operations. | Test MDA first and second in each admitted pair, contested ports and programmable apertures, stable presentation IDs, and denial of unreviewed pairs. Native priority is order-dependent. |
| 80386 / 32-bit bus / sparse RAM | Audit `I386`, `PAGEBLOCKS`, `Busx86`, `CPUx86` reset/paging and memory allocation limits. Support individual sparse regions without widening initial overlap policy. | Exercise unsigned high addresses and alias destinations, reset vector, high and low boundaries, memory pressure and teardown. `I386` compiled does not prove this path. |
| COMPAQ high RAM and shadowing | Inspect `DESKPRO386`, `RAMx86.reset`, `CompaqController`, `Busx86.getMemoryBlocks/setMemoryBlocks`. Map the reviewed `compaq-high` component to native local role `ramCPQ`, reserving its register block without aliasing arbitrary definition IDs. | Test `0x80C00000` and `FA0000/60000`, ordered DeskPro BIOS aliases, switchable shadow transitions and cold reset. Preserve v1's no-initial-overlap semantics; shadowing occurs after initialization. |
| COMPAQ disk table and additional slots/types | Verify `HDC.initBus`, `DRIVE_CTRLS`/`DRIVE_TYPES`, `Disk.buildDisk` and CMOS. COMPAQ uses AT PIO ports, not a new arbitrary controller. Replace the single active HDD hook state with independently tracked supported slots before admitting another one. | Use type 4 (AT 940/8/17, COMPAQ 1023/8/17) and type 35 (34 sectors), not only type 5. Exact image lengths/CHS, local placeholders, both slot states, aborted/partial writes and atomic multi-media capture need separate evidence. |
| Additional floppies | Inspect `FDC.initBus/initController`, chipset DIP bank/CMOS treatment and runtime status/exchange. Extend the initial dual-slot limits only with actual drive type and media tests. | Test physical A–D order, 1440 KiB, mixed or other approved capacities, DMA/motor states and stopped capture. Native drive ceilings do not authorize all media sizes. |
| Additional keyboard models | Use `Keyboardx86` model and correct chipset input paths; review 62-key and board-specific 8255/8042/8041 behavior. | Test exact models, reserved release space, modifiers, special Set-1 sequences, focus, reset and disposal. |
| Serial, parallel, mouse and speaker | Integrate `SerialPort`, `ParallelPort`, `Mouse` by closed component type, fixed per-adapter port addresses, exact case-sensitive local serial lookup and lifecycle-managed input. Review native ChipSet audio lifecycle separately. | No terminal, remote serial, local files, audio hardware access policy change or DOM listeners that survive disposal. Test COM1/COM2 ownership, duplicate ports, serial mouse routing, detaching host input and audio cleanup. Native originals should remain explicitly rejected until these gates pass. |

When extending the contract beyond admitted v1 values, propose a versioned change with EmuCat
first. The current backlog requires narrower runtime checks and new implementation, not deleting
v1 fields. Re-run unchanged B4 regressions, then use authorized private firmware and exact
compiled artifacts for L2; add guest boot, media write/capture/refusal and cold-restore for L3
before operational promotion. Do not start B5a as part of this handoff.
