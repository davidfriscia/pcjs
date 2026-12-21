# PCx86 production bridge ABI 3

**This contract describes the implementation, not release or guest qualification.**
This is the wire contract for a PCx86 **2.30** bridge (`protocol:3`), adapter (`adapter:3`),
Machine Construction Definition **v1 or v2**, and a separately pinned capability profile.
Definition versions are independent of protocol, adapter, profile version, source commit, and
historical engine baseline. No downgrade, ABI 2 selector, or change to v1 is permitted.

The normative machine-readable contracts are [protocol](protocol.schema.json),
[manifest](manifest.schema.json), [profile](profile.schema.json), the unchanged
[v1 definition schema](../construction/fixtures/schema.json), and the
[v2 definition schema](../construction/fixtures/schema-v2.json). Use the command-specific
`x-pcjs-commands` entries when validating replies; a success envelope does not repeat the command.
`x-pcjs-type` denotes a structured-clone value, not a JSON object or base64 string:
`ArrayBuffer` is fixed, nonempty and at most `x-pcjs-maxBytes`; `Blob` is nonempty, has exactly
`x-pcjs-mime`, and is bounded by `x-pcjs-maxBytes`. The binary and cross-field rules below are
additional to JSON Schema. Data records are closed; no extra fields, sparse arrays or `undefined`
where `null` is specified. Strings match the case-sensitive patterns and lengths in the schema.
All integer wire fields are safe integers; negative zero is invalid.

## Identity, connection and envelopes

Authenticate the immutable archive and its manifest before making a frame. Check the exact runtime
origin, release, outer archive byte length and SHA-256, asset lengths and hashes, source/engine
identity and profile ID, version and SHA-256. The profile digest is lowercase SHA-256 of UTF-8 compact
canonical JSON, excluding **only** its own top-level `sha256`. Recursively sort keys in ASCII lexical
order (including numeric-looking keys), preserve all array order, and emit JSON literals without
extra whitespace, BOM or newline. The profile contains printable ASCII and safe integers. The
digest is not a signature; trust is rooted in a pin obtained outside the runtime document.
The profile schema recognizes the exact original and B5c.2 parameter sets under version 1.
Always pair with the digest belonging to the selected archive; the two profiles are not interchangeable.
Read `constructionVersions` from the authenticated manifest: `[1]` is v1-only; `[1,2]` supports
both under ABI 3. Refuse an unsupported `definition.version` before loading a frame; do not
relabel or retry as another version. Ready/connect are unchanged and do not advertise versions.

1. Create a fresh sandboxed document at the exact pinned runtime URL. Set `referrerPolicy="origin"`,
   `sandbox="allow-scripts allow-same-origin"`, and `tabIndex=-1`. Include a fragment with exactly two
   URL-encoded keys `parentOrigin` and `session`, in either order. `parentOrigin` is the canonical
   application origin (scheme, host and non-default port only), not the page URL. `session` is 16
   CSPRNG bytes formatted as 32 lowercase hex digits, generated anew before loading each document.
   Do not use a counter or reuse the nonce; the receiver checks format and equality to the document
   nonce, not its entropy or history across documents.
2. On the first iframe `load`, post `{type:"pcjs-connect",protocol:3,adapter:3,session,release,profileSha256}`
   using the exact runtime origin and a transfer list containing exactly one fresh `MessagePort`.
   The runtime verifies `source === window.parent`, the event's exact origin, exact referrer-origin
   agreement, the document nonce and compiled release/profile pairing. The serving origin must
   independently enforce `frame-ancestors` for the exact application origin. On rejection there
   is no message on the window or port. Wrong pairing does not negotiate another ABI.
3. Receive `{type:"pcjs-ready",protocol:3,adapter:3,session,release,profileSha256}` **on the port only**.
   Validate every field and reject any transferred port on replies. The frame removes its connect
   listener after accepting once. Repeated window messages are ignored; they cannot replace the
   existing connection. Ready here means transport only.
4. Send `{id,session,command,payload}`, starting at positive ID `1` and increasing by exactly `1`
   for each request, including recoverable refusals. Never wrap or skip. Send the next command
   only after validating the previous reply. Do not transfer MessagePorts on commands.
   Replies are exactly `{id,session,ok:true,result}` or `{id,session,ok:false,error}`. Validate
   both the correlation fields and the specific result and semantics before applying changes.

There are no unsolicited events. A wrong session, malformed request without a trusted correlation
ID, deserialization failure, or port close retires silently. A correlatable ordering fault, overlap,
unknown command, or invalid native result may return a terminal error before closing. The adapter
must treat either a terminal error or loss of the expected reply as frame retirement; an in-flight
operation must not be retried. The receiver rejects concurrency it observes while processing;
MessagePort FIFO does not reveal whether a sender has consumed a previous reply. Sender-side
serialization is mandatory regardless of scheduling.

## Commands and lifecycle

States are `disconnected`, `transport-ready`, `initializing`, `ready`, `running`, `paused`, and
`disposed`. The first and third are internal and not returned as status; `disposed` is terminal.
`running` is the requested powered run state. A status `running` boolean reports actual native CPU
execution separately. Stop does not perform guest shutdown, cut power, save, or snapshot.

| Command | Accepted state | Payload | Success / next state |
| --- | --- | --- | --- |
| `initialize` | transport-ready | `{definition,firmware,media}` | `{state:"ready",definitionDigest,effective,operations}`; once per frame |
| `status` | transport-ready, ready, running, paused | `null` | `{state:"transport-ready"}` before initialization; otherwise active status |
| `start` | ready | `null` | Active status, running, only after native power and hardware checks |
| `pause` | running | `null` | Active status, paused, releases input |
| `stop` | running, paused | `null` | Active status, paused; idempotent when paused |
| `resume` | paused | `null` | Active status, running, without remounting |
| `reset` | running, paused | `null` | Active status, preserves powered run intent; refuses busy/uncertain media |
| `scan` | running | An array such as `[42]` or `[224,157]` | Active status |
| `releaseAll` | ready, running, paused | `null` | Active status |
| `mouse` | running, native mouse active | `{dx:5,dy:-3,buttons:1}` | Active status |
| `display` | ready, running, paused | `{display:"videoCGA"}` or `{display:null}` for a single display | Display state; presents that canvas |
| `screenshot` | ready, running, paused | Same selector as `display` | `{display,png}`; does not switch presentation |
| `exchange` | ready, running, paused | `{controller:"fdcNEC",slot:"A",medium:null}` or an exact floppy selection | `{status,exports}`; zero or one changed outgoing floppy |
| `capture` | paused | `null` | `{state:"disposed",exports}`; atomic transfer and terminal |
| `dispose` | transport-ready, ready, running, paused | `null` | `{state:"disposed"}`; close port and remove frame |

Initialization is successful after registry construction, bus wiring, mapped private assets,
media topology and native readiness, not after power-on or POST. `definitionDigest` is exactly
the verified definition digest. A second `initialize` in an initialized document is refused;
invalid first initialization retires the document. `operations` is an ordered array of
`{command,states,conditional}`; it lists post-initialization commands only, in profile order.
`conditional` is null for base operations and `"peripheral.mouse"` for `mouse`; presence of that
operation does not mean the guest has activated its serial mouse.

The effective object projects machine identities without internal registry IDs. Components, RAM,
ROMs, peripherals and displays preserve definition order within each list. Board DIP strings are
null when absent, and memory's `allocated` is native state at initialization. ROMs report exact
mapping, ordered aliases, use ID and optional typed notify (`null` if absent). FDC slots contain
`id`, nominal `capacityKiB` and `selected` (null or `{id,chs,readOnly}`). `hardDisk:null` means
no HDC; otherwise exact `model`, `interface`, `table` and slots `0,1` with constraints and nullable
selections. A selected HDD includes `type`, exact CHS and `readOnly:false`. Position 1 remains empty.

Active status has `state`, `running`, `busy` (native controller state, not command serialization),
`aborted` (uncertain HDC write), `generation` (native HDC generation), nullable `leds` (AT guest
bits 0/1/2 for scroll/num/caps), nullable `cmos`, ordered current `displays`, nullable `activeDisplay`,
`mouseActive`, and physical-order `floppies`. A floppy row includes `slot`, `motor`, `selected`,
`changed` and `uncertain`. A motor can be on while the controller is idle. The app must not infer
write stability from motor state or from `generation` alone.

## Private data and ownership

`definition` is the complete versioned object, never a path, string or loader. The runtime
dispatches by explicit `version`, validates that version's closed shape and canonical SHA-256,
checks the common graph constraints and enforces the same capability profile. V1 retains its
Git/XML provenance. V2 uses `{kind:"board-recipe",recipe:{id,revision}}` under `generation`,
omits Git/XML fields, and declares per-use `encoding:"raw"` and exact `decoded:{bytes,sha256}`.
The canonical definition limit is 131,072 bytes including its top-level digest; canonical SHA-256
excludes only that field. Both versions have at most 48 components, depth 12, 16,384 values and
bounded strings and arrays. V1 declares at most 16 firmware uses; v2 declares 1–14.

`firmware` contains exactly one row for each required case-sensitive use; row order is not
significant. In v1 each is `{use,assetId,consumer,role,sourcePath,sourceRevision,format,originalSha256,decoded:{bytes,sha256},buffer}`.
`sourcePath` is PCjs repository provenance, never a load target. The descriptor must match the
definition exactly, including known original/decoded digest metadata and source revision. The runtime
recomputes the decoded SHA-256 and length; it **cannot** hash original bytes not sent or authenticate
the application's asset library. The adapter must reconcile immutable authorization, hash originals,
decode safely (no JS evaluation), and hash decoded bytes before transfer. No fallback.

In v2 each row is `{use,assetId,consumer,role,encoding:"raw",originalSha256,decoded:{bytes,sha256},buffer}`.
`assetId` must be `fw-` followed by 64 lowercase hexadecimal digits. This is an application asset
identity, independent of the selected original's `originalSha256`. The exact use, consumer, role,
decoded size and digest must match the v2 declaration and the received fixed buffer; the adapter
authenticates the asset and selected original. No legacy descriptors or source metadata are accepted.

The authenticated manifest's optional `generatedNvramVideo` property requires `generatedNvram: true`
and `nvramCodec: "pcx86-at-cmos-v1"`. It lists up to two reviewed `{model, optionRomSha256}` pairs
with at most one entry per model (`ega` or `vga`). These pairs extend generated v2 NVRAM only for
IBM AT 5170 Rev 3 with chipset monitor `ega`, one video adapter, and exactly two firmware uses:
the reviewed BIOS and the listed option ROM. The video adapter's `font.rom` names the ROM component
that consumes the `video-option` use and notifies that same adapter. The normal mapping, binding
and byte-integrity checks still apply. The v1 bindings and the existing generated v2 CGA bindings
are unchanged. Other configurations do not advertise an NVRAM codec and must not send a record.

For explicitly qualified generated v2 bindings, the authenticated manifest may also contain
`generatedRawNvram: {codec:"pcx86-at-cmos-ram-v1",bindings:[{definitionDigest,deviceModel,biosSha256}]}`.
The list has 1–32 unique definition digests. Each row authorizes only the exact graph digest,
native model (`5170` or `deskpro386`), and decoded system BIOS digest. A board or video family
does not authorize any other graph. The property is omitted with no qualifying bindings.

An adapter that supports this extension and has an authorized matching binding and effective disk
selection may add `nvramMode:"pcx86-at-cmos-ram-v1"` to a v2 `initialize` request. Raw mode returns
the selected name in `nvramCodec`. In this mode, omit `nvram` for native Initial, or supply one
exact raw record or one verified same-definition legacy semantic seed in `nvram`. The latter
applies only the legacy field to fresh powered CMOS; the runtime does not convert it offline.
Without selection, request and result shapes and the semantic v1/v2 rules are unchanged. ABI 2 and
construction v1 cannot negotiate raw. Resolved geometry must match the one actually attached primary
drive, or both the graph and runtime must have no HDC/HDD. Detaching a declared primary does not
make it diskless for NVRAM purposes. Secondary storage and ATAPI are excluded.

The raw record has exactly `{codec,deviceModel,definitionVersion,definitionDigest,biosSha256,byteLength,payloadHex,sha256}`.
`definitionVersion` is `2`, `byteLength` is `47`, and `payloadHex` encodes `0x10..0x31` then
`0x33..0x3f` as 94 lowercase hexadecimal digits, including the BIOS-written checksum. Sparse locations
read as `0xff`. The record hash covers UTF-8 compact JSON of the ordered array
`[codec,deviceModel,definitionVersion,definitionDigest,biosSha256,byteLength,payloadHex]`. It is not
the BIOS sum, nor an authorization token. The runtime validates the BIOS sum and protected
native topology independently, applies the record atomically after native power-on and before any
CPU execution, and does not repair the raw BIOS checksum. RTC, diagnostic and shutdown bytes,
century, and operational state are not part of this layout. Normal in-frame reset behavior is unchanged.

In raw mode, a successful stopped export is `{state:"disposed",exports,nvram:<raw record>}`.
If the disk boundary is stable but the raw image is refused, the only alternate result is
`{state:"disposed",exports,nvramError:<code>}` with `nvram-invalid`, `nvram-checksum` or
`nvram-topology`. This is a disk export, not an NVRAM save or Initial. Preserve the previous
NVRAM working/saved image and report the refusal; continue handling the returned disks.
Unstable media still returns an error without disposing the paused instance or exporting anything.
Durable saves remain explicit in the parent and are never full machine snapshots.

`media` is `{floppies,hardDisks}` in physical order, with one explicit `null` or selection per declared
slot; `[]` for `hardDisks` only when there is no HDC. A floppy selection is
`{id,controller,slot,capacityKiB,chs,readOnly,bytes}` and a primary HDD selection is
`{id,controller,slot:0,table,driveType,chs,bytes}`. CHS is `[cylinders,heads,sectorsPerTrack,512]`.
Check the physical slot, controller, exact table/type/shape and byte count; equal capacity is not
equal geometry. A contradictory embedded PCjs geometry header is refused. IDs are opaque
authorization identities, not paths. Do not mount the same floppy ID in multiple positions.
The adapter authenticates media under its application policy; shape alone is not authorization.

Floppy selection `capacityKiB` is the medium's size, not the nominal drive capacity reported
in the definition or effective topology. For the PCx86 FDC, B5c.2 `parameters.floppy.driveMediaKiB`
lists the admissible media for each nominal drive: 360 accepts 360; 1200 accepts 360, 720 and 1200;
1440 accepts 360, 720, 1200 and 1440. A 720 KiB medium must be exactly `[80,2,9,512]` with
737,280 bytes. The same checks apply to initialization and exchange. Older profiles without the map
only accepted the listed 360, 1200 and 1440 KiB media at or below the nominal drive capacity.

Send one unique fixed `ArrayBuffer` for each binary field and include it once in the transfer list.
Keep separate private volatile copies on the parent. Posted buffers are detached on the sender;
the bridge takes ownership, then lets native mapping/RAW decoding allocate only after checks.
Structured clone makes a transferred buffer indistinguishable from an ordinary cloned fixed buffer
to the receiver; it cannot see an unreferenced transferable or prove sender detachment. That part
is an adapter obligation. Duplicate reachable references, unexpected binary fields, wrong sizes,
shared, growable and resizable buffers are invalid; detached buffers cannot be sent today and are
also invalid to any local validator.

Logical ceilings (not heap/RSS limits): 33,554,432 RAM; 6,307,840 firmware aggregate
(at most 14 applicable uses, 512 KiB per ROM or 2/8 KiB per standalone font); 2,949,120 selected
floppy bytes (four early 360 KiB slots or two later slots); 134,529,024 selected HDD bytes;
137,478,144 selected RAW bytes; 143,785,984 total initialization binary bytes; 137,478,144
captured RAW bytes; 8,388,608 screenshot bytes. A profile budget refusal occurs before native
construction. Host allocation/structured-clone failure, OOM or renderer loss may preclude a reply;
close/remove the frame and report uncertain completion without retry.

## Display, input and stable media

Single-display frames present their native canvas automatically; `null` then means that exact
display. Dual-display frames start blank until the parent explicitly presents one native canvas.
Each selection replaces the visible canvas inside the same frame; the other adapter continues
its native operation. `display` returns
`{id,adapter,monitor,mode,address,apertureBytes,width,height,presentationWidth,presentationHeight}`.
`adapter`, nullable `monitor` and nullable `mode` are native PCx86 numeric values, not host UI enums.
`width` and `height` are native framebuffer dimensions; the configured presentation dimensions
are separate. A zero aperture means no native mapping; its address can be zero or null, and the
screen may be blank. PNG is encoded from the requested native presentation canvas (which includes
text rendering), with its presentation dimensions and MIME `image/png`. No DOM handles, clipboard,
fullscreen API, pointer lock or focus capture are exported. The app controls aspect ratio and UI.

`scan` is a single complete Set-1 make or break sequence, not a DOM key name. Accept ordinary
one-byte make/break codes `01..53`, `57`, `58`; `E0` prefixes for codes
`1C,1D,35,38,47,48,49,4B,4D,4F,50,51,52,53`; sequences `E0 2A E0 37`,
`E0 B7 E0 AA`, `E0 46 E0 C6` and `E1 1D 45 E1 9D C5`. Only an initialized
`iso102` keyboard accepts the additional one-byte `56` make and `D6` break
for `IntlBackslash`; `Backslash` remains `2B`/`AB`. The ABI 3 profile advertises
`keyboard.iso102` for 32-bit construction. This uses PCx86's enhanced keyboard
transport; the guest still selects its own layout. Reserve queue bytes for
held releases within the 20-code native keyboard limit. Release held keys in reverse make order.
Mouse deltas are signed integers in `[-127,127]`, buttons are the mask 0–3, and the UART limit
is 64 receive bytes including a 15-byte reserve for queued motion/button changes and release.
No partial input on backpressure; stop, reset, disposal, and focus loss release input. The parent
must also send `releaseAll` on its own blur, visibility loss or capture disable; keep virtual
keyboard presentation separate from the guest keyboard model.

`exchange` accepts only an idle native FDC position and validates the replacement before mutation.
A relevant busy or unstable-write refusal keeps the prior selection; drain guest disk operations
before a new attempt. `capture` requires paused CPU, idle controllers, consistent disk identities,
geometry and generations, and no interrupted writes. On success return changed writable floppies
in physical order, followed by the selected primary HDD (if any), as
`{controller,slot,id,chs,bytes}`. All buffers are transferred together, and no bytes are
returned on a refusal. An empty successful `exports:[]` means no eligible changed/mounted medium,
not busy. Controller stability does not prove guest filesystem consistency.

Successful capture terminates the frame. Apply complete, validated exports to the parent's
volatile map atomically by controller, slot, ID and CHS. Retain unchanged media separately;
restart cold via a new iframe, CSPRNG nonce, MessageChannel, the same authorized definition and
firmware, and new transferable copies of the resulting volatile media. No persistence, shutdown,
or CPU/RAM state is implied.

## Errors, timeouts and cancellation

Error is exactly `{category,code,message,terminal}`. The schema binds codes to their categories.
`message` is displayable fixed English diagnostic text, never an error discriminator. Native stacks,
host paths, firmware, media, credentials and internal IDs are not transmitted.

| Category | Meaning |
| --- | --- |
| `structure`, `semantics`, `integrity` | v1 codes; initialize fails terminally |
| `capability` | `capability-unavailable`; terminal on initialization, recoverable for unavailable optional operation |
| `asset` | `asset-integrity`; invalid authorization pairing, decoded length or digest; terminal |
| `media` | `media-geometry`, `media-busy`, `capture-unstable`; operation refusal unless initialization or a committed result cannot be validated |
| `device` | `bus-initialization`, `device-readiness`, `display-unavailable`, `input-backpressure`, `native-failure` |
| `lifecycle` | `invalid-state` recoverable; `timeout` and cancellation retire the session |
| `protocol` | `invalid-input` recoverable for known operational payloads; `bad-envelope`, `wrong-session`, `out-of-order`, `operation-in-progress`, `invalid-response` terminal |

Native readiness has a 10-second post-construction deadline. Parent deadline is 10 seconds starting
before frame load through transport ready, 30 seconds from posting `initialize`, 30 seconds from
posting any other command. Runtime also times accepted handshake/commands independently and checks
elapsed time after synchronous native work; a timer cannot preempt a blocked renderer. Any timeout,
uncertain native failure, failed power operation, unexpected iframe navigation, `pagehide`,
deserialization error or adapter cancellation retires that document. If idle, request `dispose`
and wait only within the current deadline. For cancellation close the port **and** remove the frame;
never rely only on browser support for remote-close events. Ignore all replies for a retired nonce.
There is no in-band cancellation or retry of operations whose completion is uncertain.

## Finalizations relative to B3

| B3 proposal | Final ABI 3 behavior and rationale |
| --- | --- |
| Fresh nonce only in connect/ready | Bind it to the loaded document via fragment and require exact origin fragment/referrer/header agreement. Keeps secrets out of URLs sent to the server; old prototypes must construct the fragment. |
| Diagnostics optionally include component/source path | Remove both, add required `terminal`, and normalize native code/category. No diagnostics based on untrusted data. Adapter can associate a code with the already authorized definition locally. |
| Busy capture returns success-shaped status with no exports | `ok:false`, `media/media-busy`, nonterminal. Distinguishes busy explicitly from a valid empty capture. |
| Bounded status and effective topology described in prose | Closed schemas and operation descriptors; no native local IDs, DOM or ambiguous single-display inference in a dual frame. |
| One active operation, cancellable by removing the window | Define recoverable invalid payload/lifecycle behavior, terminal sequence/overlap faults and both endpoint deadlines. No wire cancel or in-document restart. |

These finalizations apply only to `3/3`; there was no published B3 adapter. See the
[fixtures](fixtures.json), [effective initialization example](effective.example.json),
[architecture](architecture.md), and [handoff](handoff.md).
In the fixtures, replace `definitionFixture`/`definitionDigest` with the verified definition object
as `definition`. Replace each `bufferFixture` with a `buffer` of `decoded.bytes` zero bytes;
`reset-loop` additionally sets `EB FE` at offsets `length-16` and `length-15`. The `originalSha256`
fields in that synthetic vector are authorization placeholders, not attestations about PCjs ROMs.
Fixture nonces must never be reused by the adapter. The `postInitializePayloads` object lists
independent payload samples, not an executable command order.
