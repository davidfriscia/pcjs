# Isolated PCx86 2.30 runtime architecture

ABI 3 is a separate production implementation, packaged and exercised as a Linux integration
preview. The existing ABI 1 and ABI 2 archives and expected behavior are unchanged. This
implementation does not establish production qualification, real firmware POST, L2, L3 or
permission to launch any EmuCat configuration.

- [`runtime.html`](runtime.html) is the production document bootstrap. Its deferred `pcx86.js`
  is a single Closure ADVANCED compilation unit containing the pinned engine, native registry,
  shape validator and [`bridge.js`](bridge.js). The build strips both ABI 2 and harness window
  exports before compilation. No bridge module needs an engine global, custom event or script loader.
  Stable wire properties are quoted or drawn from the generated JSON contracts; native property
  names remain internal. Pinned PCx86 externs and the compiler DOM externs are retained.
- The deployment HTTP response and iframe sandbox isolate the document. The bootstrap matches exact
  parent origin, exact parent window, one transferred MessagePort and independently pinned release,
  profile digest and per-document nonce. The port is the sole command transport after acceptance.
  The dispatcher validates request and reply shape, serializes commands and tracks explicit lifecycle.
- [`prepare.mjs`](../construction/prepare.mjs) is the capability gate and generation source for the
  published profile (including exact disk geometry, conditional operations and resource limits).
  V1 verification is independent of the gate. ABI 3 prepares receiver-owned fixed buffers without
  a second staging copy. It checks distinct references, authorizations, exact geometry, lengths,
  aggregate budgets and decoded firmware hashes before native registration. Native engine memory,
  sector data and component overhead are allocated normally. The B3 harness still copies its
  inputs because its direct caller is not a MessagePort boundary.
- [`registry.js`](../construction/registry.js) reuses the B3 closed native constructor map and
  suspended Computer path. ROM mapping and alias checks, native readiness and start-time memory/video
  checks remain native. It does not load XML, evaluate JavaScript or open provenance paths. The
  existing engine hook blocks arbitrary resource and range loads; the compiled build replaces
  legacy evaluation with JSON parsing. Boot never auto-mounts demo media.
- Native rendering uses the selected guest canvas, with inert DOM input. Mouse and Set-1 operations
  use native bounded queues. Native audio uses the chipset speaker under browser autoplay policy
  and is closed on disposal; no recording or audio acquisition is exposed. `display` and PNG
  use explicit display IDs and never transfer DOM objects.
- Exchange and capture use the native I/O tracking and disk encoder. Capture is synchronous with
  respect to native guest execution: verify CPU stopped, idle controllers, HDD generation and
  floppy mount identity/generations, then validate output descriptors and transfer the whole result.
  Pointer replacement during exchange happens only after outgoing stability and incoming validation.
- Terminal cleanup drops the port and references, clears native readiness and operation timers,
  aborts event listeners, stops CPU, powers down without saving, clears registrations and callbacks,
  removes local presentation and closes the audio context. Port close support is browser-dependent;
  frame removal is mandatory. Synchronous browser work can't be forcibly interrupted by a timer;
  parent removal, per-document retirement and deadline checks prevent late results being applied.

- The B5f.5 candidate adds conditional Sound Blaster 2.0 playback and secondary
  ATAPI CD-ROM. The Sound Blaster has a managed output gain and context independent
  of the PC Speaker. An in-frame activation control is available when browser
  autoplay policy blocks playback. Scheduled buffers are retired at pause/reset,
  Stop and disposal.
- An optical mount transfers exactly one short-lived `MessagePort`. Native
  READ(10) requests aligned blocks of at most 31 sectors through that port.
  The runtime never receives a fetch URL or credentials, and the managed path
  never enters native remote-image access, capture, or writes. Device resets
  and replacement invalidate older reads. The sandbox and network policy
  otherwise remain unchanged.

Excluded hardware remains explicitly unsupported: PCjr/US62, EGA or VGA combined with MDA,
secondary HDD selection/capture, FPU and external test control. The optical path
does not support CD audio, mixed-mode, media writing, or large multi-phase
packets. No implicit OS shutdown or guest snapshot exists.
