# Proposed PCx86 bridge / EmuCat adapter ABI 3

**Historical B3 proposal.** For the implemented integration-preview protocol and changes
since this proposal, use the [final ABI 3 wire specification](../abi3/wire.md).

**Review proposal only.** The harness has no MessagePort listener. Do not advertise or accept this
protocol in production before PCjs and EmuCat agree on the artifact, the adapter and the profile.
The [B3 profile](b3-capability-matrix.md) describes the unpackaged harness, not an ABI 3 release.
ABI 1 and ABI 2 retain their existing initialization semantics; specifically, the ABI 2 `machine`
field remains a curated selector and never accepts a definition.

## Artifact and session

Use a separately versioned bridge/adapter pair (`3/3`, proposal only). The runtime manifest must
pin `engine:"pcx86"`, `engineVersion:"2.30"`, `engineBaseline`, `sourceRepository`, the complete
fork implementation `sourceCommit`, `release`, `bridgeProtocol:3`, `adapterCompatibility:3`,
and existing per-asset sizes and SHA-256. Add `constructionVersions:[1]` and a closed
`constructionProfile:{id,version,sha256,capabilities,parameters,budgets,operations,conditionalOperations}`.
Hash its canonical JSON with only its own `sha256` omitted; sort keys and preserve array order.
An incompatible profile revision requires a separate pin. Pin the exact runtime origin, release,
outer archive size and SHA-256 and fingerprint of the profile in EmuCat before creating the frame.
The iframe's profile identity must match the authenticated manifest; it is neither a
fallback nor proof of runtime qualification. Keep the dedicated cross-origin iframe, sandbox and
strict CSP from B4. No private asset route, state restore, generic fetch proxy or credentials are
present at that origin.

Use one fresh CSPRNG 128-bit lowercase hex session nonce per document and a single transferred MessagePort,
accepted once from the expected parent window and exact origin. Proposed connect:
`{type:"pcjs-connect",protocol:3,adapter:3,session,release,profileSha256}`. Reply only on the port:
`{type:"pcjs-ready",protocol:3,adapter:3,session,release,profileSha256}`. This acknowledges transport, **not**
machine readiness. Reject wrong release/pairing before `initialize`; never down-negotiate a definition
to an older ABI. The app serializes one command at a time with positive consecutive safe
integer `id`, starting at `1`: `{id,session,command,payload}`. Replay, wrong session, duplicate IDs, port misuse, bad
result shapes, timeouts or unexpected navigation are protocol faults; cancel or close the port and
discard the frame. Do not retry an uncertain operation in the same document.

The frame accepts the connect event only with `event.source === parent`, exact configured parent
origin and one port; it removes the window listener on acceptance. The caller uses an exact target
origin (not `*`) and an isolated-origin sandboxed iframe, preserving the origin needed by the
handshake without enabling top navigation, forms, downloads, shared storage or same-origin access
to the application. Use strict CSP with self-only script, no eval, no outgoing connections, exact
`frame-ancestors` and no base/form action. Do not share cookies/credentials with the runtime origin.

## Initialize request and assets

`initialize` may be called once per document after transport handshake. Its exact payload is
`{definition, firmware, media}`. `definition` is the v1 construction definition object, including
its schema/version, engine/source provenance and top-level digest. It is not a string, loader path,
asset bundle or signature. The host authenticates the exact definition and asset authorization from
the application/library, checks release/profile compatibility, reconciles immutable library IDs,
and verifies originals and decoded bytes before transfer.

Each firmware row is
`{use,assetId,consumer,role,sourcePath,sourceRevision,format,originalSha256,decoded:{bytes,sha256},buffer}`.
There is exactly one row per required use, matched case-sensitively; no extras and no fallback. The
verified immutable `assetId` is opaque in the runtime. `sourcePath` is provenance only. The runtime
reconciles it with the definition and the authorization, checks any contract-pinned digests, and
verifies the decoded buffer again before allocation. It cannot independently hash original bytes that
are not sent. Metadata must not include paths to host files, URLs, callbacks, classes or module names.

`media` is `{floppies,hardDisks}` with one `null` or selection per declared physical slot, in its
declared order. `hardDisks:[]` means no controller; `[null,null]` is an empty two-position controller.
A floppy selection is `{id,controller,slot,capacityKiB,chs,readOnly,bytes}`, and a hard disk selection
is `{id,controller,slot,table,driveType,chs,bytes}`. Only the authenticated profile's allowed
positions, operations and CHS combinations are eligible. Controller and slot IDs are exact, and all
four CHS fields and byte length must match. Define any library digest/authentication requirements
for media at the host boundary; geometry alone is not authorization. `id` is an authorized
opaque selection identity, not a path. Read-only floppy selection must be enforced by the runtime.
Do not offer HDD selections in secondary position even if a v1 definition declares a constraint.

Use one distinct fixed `ArrayBuffer` per row, included exactly once in the transfer list. Do not
transfer retained application buffers; transfer copies and treat the originals as private. Shared,
growable, resizable, detached, wrong-length and unexpected buffers are refused. Proposed receiver
budgets: definition up to 128 KiB; sixteen v1 uses with the effective topology ceiling of fourteen;
512 KiB per ROM or 2/8 KiB per font, 6,307,840 firmware bytes aggregate; four early 360 KiB slots or
up to two later slots at 1,440 KiB each (2,949,120 floppy bytes aggregate); one HDD up to 134,529,024
bytes; 137,478,144 selected RAW bytes aggregate; 143,785,984 binary initialization bytes aggregate;
33,554,432 bytes of native physical RAM; and at most 137,478,144 captured RAW bytes. PNG screenshot
has its own 8,388,608-byte limit. See the [matrix](b3-capability-matrix.md) for native overhead.
Check descriptor lengths, association and aggregate budget before transfer and before copies. Receiver
owns transferred buffers; caller retains only its own untransferred copies; close drops unconsumed bytes.
Version these limits with the authenticated profile. No budget is an assertion about the browser's RSS.

## Response and lifecycle

Endpoint responses are `{id,session,ok:true,result}` or
`{id,session,ok:false,error:{category,code,message,component?,sourcePath?}}`. The initialization
success carries `{state:"ready",effective,operations,definitionDigest}`; `effective` reports the
actual CPU/clock, bus, chipset/DIPs, RAM declarations and allocation status, ROMs and aliases, keyboard,
peripheral links, ordered display IDs and VRAM/monitor/IRQ, and controller/slot topology including exact
selected geometry and read-only state. Definition order and native device identity are distinct; omit
internal namespaces. Ready means native registration, bus initialization, private ROM/asset mapping,
declared drives and readiness callbacks succeeded, not that RAM was powered, firmware POST ran or the
CPU started. `start` returns running status only after native power and mapping verification.

| Command | Payload and successful result |
| --- | --- |
| `status`, `start`, `pause`, `stop`, `resume`, `reset`, `releaseAll` | `null`; bounded state/topology/motor/busy/generation status. Pause/stop halt a powered CPU without discarding media. Reset is refused while media is busy/uncertain. |
| `scan` | One bounded Set-1 sequence; status. Release-all occurs on focus loss by the adapter and on runtime stop/reset/dispose. |
| `mouse` | `{dx,dy,buttons}` with integral deltas -127 to 127 and mask 0–3, translated to the local native operation only if present and active; status. Return `input-backpressure` without accepting the command if the 64-byte receive budget (including packet reserve for button release) or the pending movement limit would be exceeded. |
| `display` | `{display}` with the exact case-sensitive ID; `null` allowed only on a single display. Returns display state (resolution, mode, address, aperture), never a DOM object. Visible rendering stays in the frame. |
| `screenshot` | Same display selection; `{display,png}` with bounded `image/png` Blob. |
| `exchange` | `{controller,slot,medium}` matching a physical FDC slot; `medium` is an authorized selection or `null`. Returns status and any changed stable outgoing RAW image; a refusal preserves the old selection. |
| `capture` | `null`; `{state:"disposed",exports:[{controller,slot,id,chs,bytes}]}`. All export descriptors and buffers commit together. No HDD exchange or second-HDD capture in this profile. |
| `dispose` | `null`; `{state:"disposed"}`; close port and remove iframe. |

Lifecycle: `disconnected -> transport-ready -> initializing -> ready -> running <-> paused`.
`stop` is idempotent in `paused`; `reset` preserves the powered running/paused state; `capture` is
only applicable in `paused`. `dispose`, initialization/power failure, protocol fault and successful
capture transition to terminal `disposed`. No new initialization in that document. A busy capture
returns status with `busy:true` and **no** exports. An interrupted/uncertain write or failed geometry
check is `capture-unstable`, not partial success. Capture is synchronous with respect to guest execution:
CPU must stay stopped; controller must remain idle and generation unchanged. The caller receives only
whole validated exports. Volatile copies may be reauthorized and transferred to a new frame; this is
not persistence or a CPU/RAM snapshot.

Proposed categories: `structure`, `semantics`, `integrity`, `capability`, `asset`, `media`,
`device`, `lifecycle` and `protocol`. Reuse v1 definition codes and distinguish unavailable
capabilities, asset integrity, media geometry, readiness timeout/cancellation, busy and unstable
capture. The proposed codes include `capability-unavailable`, `asset-integrity`, `media-geometry`,
`bus-initialization`, `display-unavailable`, `device-readiness`, `media-busy`, `capture-unstable`,
`invalid-input`, `input-backpressure`, `invalid-state`, `operation-in-progress`, `bad-envelope`, `wrong-session`,
`out-of-order`, `pairing-mismatch`, `cancelled` and `timeout`. Structural/semantic/digest errors reuse
v1 codes. Map native exceptions to the relevant code and a fixed safe message; never serialize stacks,
private host paths, asset bytes or guest contents in an error.

Proposed host deadlines: 10 seconds for connection, 30 seconds for initialization, 30 seconds for each
command including capture; configuration may only use limits published for the pinned profile.
Native readiness has an independent 10-second post-construction deadline. There is no overtaking
in-band cancel command. The caller cancels outstanding work by closing the port and removing the iframe,
and ignores any late result. `pagehide`, invalid handshake after acceptance, message deserialization error
and timeout retire the machine. When idle, send `dispose` on close if possible, but do not wait past the
deadline. No retry in the same frame after ambiguous completion.

## Required before publishing

Implement and review a **new** ABI 3 PCjs bridge, immutable packaging/manifest with the authenticated
profile, and an integration build that exposes only the protocol, not the harness debug surface.
Add cross-origin authentication, CSP/sandbox verification, command/error serialization, replay and
timeout tests, transferable-buffer and aggregate limits, cancellation race tests and explicit wire
display rendering. Run the unchanged ABI 1/2 release regressions. EmuCat implements the separately
reviewed [adapter and authorization handoff](b3-emucat-handoff.md). Verify an actual production
artifact with the production toolchain and cross-repository tests before assigning the release pin.
Neither the production MessagePort bridge nor a release is part of this increment.
