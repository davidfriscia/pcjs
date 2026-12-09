# ABI 3 integration verification

**Scope:** a Linux integration preview of the production ABI 3 bridge, using synthetic firmware
and media only. This is separate from the historical B3 harness, delivery qualification, and any
EmuCat launch decision.

## Compiled cross-origin coverage

Chrome 158.0.8127.88 used real browser structured clone and transferred MessagePorts across two
different loopback origins. The runtime server served only packaged static files; its CSP used
an exact `frame-ancestors` origin, `connect-src 'none'`, and a self-only static script/style allowlist.
The iframe was sandboxed with `allow-scripts allow-same-origin`, an origin-only referrer and no
top navigation, forms, downloads or pointer lock. Tests rejected an outside embed, an opaque
frame, a same-origin sibling posing as the parent, wrong pairing/origin/nonce, incorrect port
counts and repeated connects. Parent and frame could not access each other's DOM, and a runtime
network request was blocked by CSP.

| Area | Direct evidence |
| --- | --- |
| Protocol | Exact ready pairing, transport vs machine readiness, monotonic IDs, replay/skip/wrong session, invalid requests and mixed response shapes, overlapping async commands, terminal errors, close-and-remove cancellation and suppression of late PNG callbacks. Connection and command timeout paths used the browser's controlled clock. A browser-generated `messageerror` on the accepted port retired the live frame. |
| Assets and limits | Exact definition digest, known profile pin, missing/unexpected/misassociated firmware, corrupt decoded hash, oversized and resizable buffers, duplicate references and detached input in local validation, wrong slot/table, equal-size unequal CHS and rejected secondary selection. No initialization on rejected inputs. |
| Lifecycle and cleanup | One initialization, start/pause/resume/stop/reset, logical stop and native CPU state, repeat stop, explicit disposal, partial native registration failure by canvas-context refusal, a native power failure induced during framebuffer allocation, independent readiness-deadline failure, `pagehide` cleanup and repeated new frames. The cleanup test dispatches `pagehide` and then closes/removes the frame; port-only close did not generate a dependable remote event in this Chrome. |
| Display and input | Native CGA guest writes painted an actual visible text screen; decoded PNG pixels matched that screen. Single and dual canvas selection, two ordered screenshots, exact display IDs, Set-1 modifiers and release, and native serial mouse activation, delta/button bounds and queue backpressure. B3 independently exercises more native input/audio behavior. |
| Media | Physical drive D DMA write and exact changed outgoing RAW; correct write protection; atomic floppy plus primary HDD capture; AT PIO busy and XT DMA interrupted-write refusal with no bytes. COMPAQ type 35 plus two 1,440 KiB floppies initialized together (137,478,144 selected RAW bytes), and its 134,529,024-byte HDD was captured after stop. All completed within ABI deadlines. |

## Inventory and regressions

The pinned EmuCat compiler (`300eec922d697211a11bba1c9d95b5ad1d08b948`) reproduced the original
109-root normalized inventory at PCjs `7461b71afee6af4ff997d65602ef33b9d9ad28f4`. All
**88/88** complete v1 definitions retained the independently checked baseline digests and passed
capability admission, the real ABI 3 handshake, initialization with transferable synthetic firmware
and explicit empty slots, exact effective topology checks, start/stop and disposal. The
[machine-readable sweep](inventory-evidence.json) records each stage and any failure.

The wire matrix contains the IBM PC 5150, XT 5160, AT 5170, XT EGA and DeskPro 386 VGA groups,
MDA, VDU, CGA+MDA, Zenith sparse RAM and devices with serial mouse. Additional targeted wire
tests cover drive D and maximum COMPAQ type 35 media. The 21 projection gaps had no complete
definition to sweep; they are not ABI 3 runtime failures. This did not infer catalog membership
or change the [B3 coverage decision](../construction/b3-inventory-coverage.md).

The separate B3/ABI 2 regression passed **326/326** TAP entries, including **134** native
construction browser subtests and the independently built EmuCat contract oracle. All ten shared
fixtures were byte-identical. The published B2 ABI 1 archive and original tests passed **2/2**;
the published B4 ABI 2 archive and original tests passed **2/2**, also included in the 326-entry
regression. Archive hashes were independently compared to the pinned values. No replacement
legacy builds or archives were used for those tests.

The [completion report](completion-report.md) records the exact commands, digests, and counts.
No real firmware POST, guest OS, L2, L3, Windows build or operational eligibility test was performed.
Browser scheduling, synchronous native execution and system memory can still cause timeout or
renderer loss. The separate native readiness timer was forced to expire before readiness could
complete; the test verifies its error and cleanup, not the timing of a naturally stalled device.
The ceilings are not measurements of browser heap or RSS.
