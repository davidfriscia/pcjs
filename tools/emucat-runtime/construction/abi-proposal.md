# Proposed generic construction wire integration

**Review proposal only.** The harness has no MessagePort listener. Do not advertise or accept this
protocol in production before PCjs and EmuCat agree on the artifact, the adapter and the profile.
ABI 1 and ABI 2 retain their existing initialization semantics; specifically, the ABI 2 `machine`
field remains a curated selector and never accepts a definition.

## Artifact and session

Use a separately versioned bridge/adapter pair (proposed `3/3`, not assigned). Pin the runtime
origin, exact release, archive size and SHA-256, asset manifest, engine baseline, fork implementation
revision and capability profile in EmuCat. The host verifies these before creating the frame. The
iframe's profile response is descriptive and must match the authenticated manifest; it is neither a
fallback nor proof of runtime qualification. Keep the dedicated cross-origin iframe, sandbox and
strict CSP from B4. No private asset route, state restore, generic fetch proxy or credentials are
present at that origin.

Use one fresh 128-bit lowercase hex session nonce per document and a single transferred MessagePort,
accepted once from the expected parent window and exact origin. Proposed connect:
`{type:"pcjs-connect",protocol:3,adapter:3,session}`. Reply only on the port:
`{type:"pcjs-ready",protocol:3,adapter:3,session,profile}`. This acknowledges transport, **not**
machine readiness. Reject wrong release/pairing before `initialize`; never down-negotiate a definition
to an older ABI. The app serializes one command at a time with positive, strictly increasing safe
integer `id`: `{id,session,command,payload}`. Replay, wrong session, duplicate IDs, port misuse, bad
result shapes, timeouts or unexpected navigation are protocol faults; cancel or close the port and
discard the frame. Do not retry an uncertain operation in the same document.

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
for media at the host boundary; geometry alone is not authorization.

Use one distinct fixed `ArrayBuffer` per row, included exactly once in the transfer list. Do not
transfer retained application buffers; transfer copies and treat the originals as private. Shared,
growable, resizable, detached, wrong-length and unexpected buffers are refused. Proposed receiver
budgets: definition 128 KiB, up to sixteen decoded uses at 512 KiB each, at most two selected floppies
at 1,200 KiB each and a single hard disk of at most 21,411,840 bytes for this profile. Check array and
field bounds before allocation. Per-operation budgets are independently versioned with the profile.

## Response and lifecycle

Endpoint responses are `{id,session,ok:true,result}` or
`{id,session,ok:false,error:{category,code,message,component?,sourcePath?}}`. The initialization
success carries `{state:"ready",effective,operations,definitionDigest}`; `effective` reports the
actual CPU/clock, bus, chipset/DIPs, RAM and allocation status, ROMs and aliases, keyboard, display,
and full controller/slot topology including selected geometry. Definition order and native device
identity are distinct; internal machine namespaces need not be exposed by the adapter. No CPU start
or downloadable resource is permitted before success. Validation or initialization failure is
terminal to the frame.

Preserve `status`, `start`, `pause`, `resume`, `reset`, `scan`, `releaseAll`, `screenshot`,
`exchange`, `capture` and `dispose`. Propose `stop` for explicitly halting a powered CPU without
discarding media. `exchange` addresses the exact floppy slot and takes a single nullable selected
medium in the shape above; success atomically returns any changed outgoing bytes. No HDD exchange
in this profile. `screenshot` returns a bounded `image/png` Blob, not a DOM object. A busy capture
returns status with `busy:true` and no exports or HDD bytes. Other unstable capture is an error,
not a partial success. Stable stopped-state capture returns exact-sized transferable images and
disposes; resume from saved volatile copies requires a new frame. No persistence is included.

Proposed categories: `structure`, `semantics`, `integrity`, `capability`, `asset`, `media`,
`device`, `lifecycle` and `protocol`. Reuse v1 definition codes and distinguish unavailable
capabilities, asset integrity, media geometry, readiness timeout/cancellation, busy and unstable
capture. Map native exceptions to safe bounded messages; never serialize stacks, private paths,
asset bytes, or guest contents in an error. The caller sends `dispose` on close if possible; runtime
timeouts, `pagehide`, port errors and host close all retire the document. The receiving side takes no
actions on late results. Agree exact error/response shapes and applicability before implementation.
