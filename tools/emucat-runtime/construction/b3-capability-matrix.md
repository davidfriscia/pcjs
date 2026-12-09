# B4-R1-B3 construction profile

`pcx86-2.30-construction-b3`, profile version 1, is an **unpackaged** Linux-tested harness profile. It accepts
the same Construction Definition v1 and the same canonical digest as B2. The [capability gate](prepare.mjs)
is additional to v1 validation; a valid object can still fail there. Admission is not initialization or
qualification. There are no digest, source path, family, or display-name selectors.

| Area | Supported runtime parameters | Fail-closed boundary |
| --- | --- | --- |
| CPU/board | 5150/5160/Columbia MPC 1600/Zenith Z-150 with 8088 at 4,772,727 Hz; 5160 also admits 80188 at that clock; AT&T 6300 with 8086 at 8 MHz; 5170 or DeskPro 386 native chipset with 80286 at 6/8/12 MHz or 80386 at 16 MHz. Bus width follows CPU. Early boards require exact DIP values and FPU-off (AT&T uses both banks and requires its 48 TPI setting); later boards use board parameters without supplied DIP banks. | Other CPU/chipset models, clocks and DIP combinations; TV/composite monitor. |
| Memory | Full 4 KiB blocks. Fixed conventional RAM, v1-reviewed 5150/5160 switch-derived RAM, 20-bit upper sparse RAM, one extended region starting at 1 MiB on 24-bit; up to eight independent regions on 32-bit, with sparse RAM at or above 1 MiB. Native bus resolves unsigned block indices, including the `0xfffffff0` reset vector. | More than 32 MiB of physical RAM, 24-bit sparse RAM, initial overlaps, partial blocks, or memory in native CGA/MDA mirror ranges. |
| COMPAQ high memory | Typed `compaq-high` requires 640 KiB conventional RAM, native local `ramCPQ`, and exact `0xfa0000/0x60000`. Native `CTRL` at `0x80c00000` reserves a whole v1 block; only the hardware register bytes respond. This high memory does not contribute to the extended CMOS total. | No arbitrary local-ID opt-in, no arbitrary shadow sources or initial overlaps. Native writes switch the top 128 KiB at `0xfe0000` into `0xe0000` (writable/read-only); cold reset restores the original mapping and controller defaults before CPU restart. |
| ROM | BIOS, BASIC, disk option, expansion and video option; exact full-block mappings and v1 alias order. Typed option ROM notification is sent to the exact video component after native mapping and alias verification. | No notify expression, URL loading, implicit firmware or invalid font slice. |
| CGA/MDA/VDU | CGA 16 KiB, MDA 4 KiB. VDU deliberately uses native monitor inference: 4 KiB for mono, 16 KiB for color. These are checked against actual native card VRAM and aperture on power-on. Native CGA/MDA mirrors cover 32 KiB at `0xb8000`/`0xb0000`. | VDU monitor/size disagreement; no CGA stand-in for monochrome. IBM 8 KiB character ROM uses native offsets `[0x1800,0]`; exact CGA-only 2 KiB uses `[0]`. |
| EGA/VGA | EGA 64/128/256 KiB, default switch value or `0001`, `0110`, `0010`; VGA 256 KiB. IRQ absent (native 2), null (disabled), 2, or 9 on dual-PIC boards. Native remaps IRQ 2 to 9 on the AT slave PIC. EGA offsets `[0x3160,0x2230]`; VGA `[0x378d,0x3f8d,0x4eba]`. | Unreviewed switches/IRQs; only contract-ordered option font layouts. Native register-driven mode/aperture changes are not inferred from firmware provenance. |
| Displays | Up to 1,296,000 configured pixels per display. Single adapter or ordered CGA+MDA with distinct ports and apertures. `display` and PNG `screenshot` take an exact component ID for dual display. | EGA+MDA and VGA+MDA can contend for ports or reprogram apertures; not admitted. No automatic selection in multi-display operations. |
| Keyboard | Native US83 on early boards, US84/US101 on AT-class boards. `scan` is the existing bounded guest Set-1 injection (including extended, Print Screen and Pause forms), not a host key layout mapper. Held breaks are reserved and released on stop/reset. | US62 is absent from `Keyboardx86.MODELS`; PCjr controller semantics are not replaced by US83. No Workbench keyboard changes or claim that native host-side US101 translation is complete. |
| Peripherals | Serial adapters 1/2 (`0x3f8` IRQ4, `0x2f8` IRQ3), parallel adapters 1/2/3 (`0x3bc` IRQ7, `0x378` IRQ7, `0x278` IRQ5), native serial mouse by exact case-sensitive component reference. The `mouse` operation submits bounded relative movement and two button bits to the active native mouse. Chipset speaker honors the boolean, lazily creates native audio and closes its context on disposal. | Duplicate adapters are invalid under v1. No serial peers, terminal, remote connectivity, microphone, pointer lock or runtime-origin file/network services. No guarantee that browser autoplay permits audible output. |
| Floppy | Early board DIP-defined 360 KiB slots A through D; AT-class A/B, 360/1,200/1,440 KiB and mixed combinations. Explicit selection and exact raw CHS: `40/2/9`, `80/2/15`, `80/2/18` (512-byte sectors). Mounted media may be smaller only within the physical drive's CHS. | No CMOS C/D. No guessed geometry, hidden media or silent writable mount. Motor state is reported separately from active I/O. |
| Fixed disk | Exact XT DMA table types 0/1/2/3 (`306/2`, `375/8`, `306/6`, `306/4`); AT PIO types 1/2/4/5/10 (`306/4`, `615/4`, `940/8`, `940/6`, `820/3`); COMPAQ PIO types 1/2/4/5/10/25/35 (`306/4`, `615/4`, `1023/8`, `940/6`, `980/5`, `966/16`, `966/8`). All use 17 sectors except COMPAQ 35 (34); sector size 512. | Two positions, only position 0 may have a non-null constraint/selection. Empty is not an allocated blank disk. AT and COMPAQ are distinct despite the same I/O interface. No fixed-disk exchange. |

## Storage and resource limits

The harness checks definition structure, native compatibility, exact byte lengths and embedded geometry
before copying input. HDD construction checks the native `DRIVE_CTRLS`/`DRIVE_TYPES` result and uses
`Disk.buildDisk`'s native sector decoder with its drive shape locked. The harness-only build stages
this narrow override against the pinned source: no decoder duplication and no rewrite of guest bytes.
For example, an all-zero AT type 10 image is the same length as type 2, but must remain `820/3/17`.
Contradictory PCjs MBR geometry is rejected, not overridden. Legacy callers retain the original inference.

| Budget | Maximum |
| --- | ---: |
| Definition | 128 KiB canonical PREPARE input |
| Decoded firmware | 16 declared uses (v1); at most 14 applicable consumers, 512 KiB per ROM and 2 or 8 KiB per standalone font; 6,307,840 bytes aggregate ceiling |
| Physical RAM | 33,554,432 bytes, up to eight regions; no contiguous allocation for holes |
| Physical bus directory | 1,048,576 entries on a 32-bit bus; native 4 KiB data blocks are allocated only for mappings |
| Selected HDD | 134,529,024 bytes / 262,752 sectors, one disk |
| Selected floppies | 2,949,120 bytes aggregate (two 1,440 KiB media); early four-slot limit is 1,474,560 bytes |
| Selected RAW media | 137,478,144 bytes aggregate |
| Binary initialization transfer | 143,785,984 bytes (decoded firmware + media; excludes bounded descriptor JSON) |
| Capture | 137,478,144 raw bytes, stopped machine; PNG separately limited to 8,388,608 bytes |
| Serial mouse input | 127 mickeys in either direction per axis per command; up to 64 queued receive bytes including reserved release packets |
| Concurrency | One active machine per document and one operation in flight; cancellation/dispose is terminal |

These are logical payload and allocation ceilings, **not** a guaranteed browser RSS/heap limit. In addition
to RAM, PCx86 allocates native sector arrays/objects, video buffers, the bus directory and private copies
during prepare/load/capture. Hold only one initialization request; do not queue images. Floppy exchange may
briefly hold the outgoing image, old sectors and new sectors. Unmounted and failed staged native disk
objects are removed from the component registry; retaining a returned export is the caller's choice.

Busy capture returns status without bytes; interrupted or uncertain writes refuse capture. Stable capture
returns changed floppies and the selected primary fixed disk atomically and disposes. No second HDD capture
semantics are implied. Read the [inventory report](b3-inventory-coverage.md) for distinct synthetic evidence.
