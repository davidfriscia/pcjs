# EmuCat B4-R1-B4.2 implementation handoff

No EmuCat code, pin, qualification record or deployment was changed. This handoff refers to
the exact read-only EmuCat baseline
[`300eec922d697211a11bba1c9d95b5ad1d08b948`](https://github.com/davidfriscia/emucat/tree/300eec922d697211a11bba1c9d95b5ad1d08b948).
Implement the adapter against the [wire specification](wire.md), [schemas](protocol.schema.json)
and [fixtures](fixtures.json); do not infer field semantics from JavaScript. The preview
can drive development/integration tests, never the production pin.

| Pinned EmuCat path or symbol | Required ABI 3 work |
| --- | --- |
| `packages/contracts/src/browser-workbench.ts`: `browserWorkbenchLaunchSchema`, `dynamicBrowserLaunchSchema`, `browserRuntimeUrlSchema` | Add a distinct `3/3` launch member carrying the immutable definition v1 attachment, exact runtime/profile identity, media topology and authorized per-use descriptors. Keep the base runtime URL query/fragment free; the adapter adds the session fragment. Reuse `pcx86-construction.ts`, `pcx86-construction-validation.ts` and v1 fixtures unchanged. ABI 1/2 shape and reference launch stay separate. |
| `deploy/bin/browser-runtime.mjs`: `validatePin`, `verifyBundle`, `acquire`; `deploy/browser-runtime-pin.json` | Add an explicit ABI 3 branch and profile pin (ID/version/digest), exact engine/source identity and new artifact allowlist. Verify outer size/SHA-256 before extraction; strictly validate USTAR paths, regular-file lengths and hashes, schema-3 manifest and canonical profile digest. Keep independent verification tests for protocols 1 and 2. Never accept a profile fingerprint from the port as proof of artifact authentication. |
| `deploy/nginx/browser-runtime.conf.template`, `deploy/browser-runtime.compose.yaml`, `deploy/bin/emucatctl`, `apps/api/e2e/runtime-origin.ts` | Keep a dedicated credential-free runtime origin, digest-prefixed static paths, only the new ABI 3 allowlist for its own pin, correct MIME/no-sniff and exact `frame-ancestors`. Retain `default-src 'none'`, self-only scripts/styles, `connect-src 'none'`, and no forms/object/base/frame capability. Browser API origin is never the asset server. Audit the runtime env/rollback path before updating an approved production pin. |
| `apps/api/src/config.ts`, `apps/api/src/server.ts`, `apps/api/src/routes/browser-workbench.ts`: `registerBrowserWorkbenchRoutes` | Add explicit ABI 3 configuration and distinct launch route schema logic, with no `protocol !== 2` fallthrough to ABI 1. Preserve MARS and owner-private checks. Reconcile exactly the VM attachment and the authenticated profile as well as authorized immutable per-use assets and selected media. Serve decoded bytes only through the authenticated application boundary; no private runtime-origin routes. |
| `apps/api/src/browser-workbench/hardware-resolution.ts`: `resolveSelection`, `listCreatorConfigurations`, `findOwnedVmBinding`, `selectedDisk`; `curated-hardware.ts` | Add separate representability/capability/parameter/geometry/resource reasons for the exact immutable attachment. Do not translate an unsupported definition to a curated selector. A pinned capable runtime is one technical eligibility input, not qualification or catalog tuple membership. Preserve retirement, ownership and qualification semantics. |
| `apps/web/src/workbench/pcx86-adapter.ts`: `PCx86Adapter`, `WorkbenchRefusal`; `adapter.ts`: `WorkbenchAdapter`, `WorkbenchStatus`, `MachineInput`; `pcx86-input.ts` | Add a separately selected ABI 3 adapter. Construct iframe with pinned exact origin and the session fragment; await transport then machine readiness. Preserve one in flight, validate success/error correlation and payload, and route every `terminal:true`, response failure or timeout to frame retirement. Translate stable refusal codes separately from unexpected faults. Use the command table and native IDs, not the fixed two-bay/current single-display interface. |
| `apps/web/src/workbench/session.ts`: `useWorkbenchSession`; `Workbench.tsx`, `MediaBrowser.tsx`, `Keyboard.tsx` | Preserve existing user-visible Start/Stop/Pause and cancellation lifetimes. Separate logical stop from stable capture; consume capture only as a complete incident-free response. Select native displays by exact ordered ID without a new machine; present a single runtime frame, keep aspect ratio and UI outside it, and validate per-display screenshots. Slots are physical controller/slot pairs with exact geometry; no fabricated HDD or second-HDD operation. |
| `apps/api/e2e/browser-runtime-origin.e2e.test.ts`, `apps/api/e2e/browser-workbench.e2e.test.ts`, `apps/api/src/routes/browser-hardware-library.ts`, `docs/browser-emulation/assessments/b4-r1/08-qualification-strategy.md` | Add separately scoped browser integration evidence, then approved L2 initialization/real firmware POST and L3 guest/media evidence for the exact release, definition, adapter and assets. Update the existing qualification register only in that subsequent scope with explicit review. No synthetic admission, power or screenshot promotes a tuple. |

## Adapter sequencing and trust checks

1. Validate and authenticate the deployment pin before resolving the launch descriptor. Verify
   definition/schema/profile compatibility and digest; preserve source revision separately from engine
   and recipe revision. Keep the frame on a different browser origin from the application, without
   cookies, credentials, service workers or shared application storage. Use only the approved sandbox
   tokens and exact target origin. A second iframe `load` or load after retirement invalidates that
   document; clear its callbacks and close/remove the frame.
2. Generate a CSPRNG nonce, pin it in the fragment and envelope, and wait on exactly one accepted
   MessageChannel. Verify identity in the ready response, and validate every command-specific result
   before exposing it to UI or mutating state. Keep independent wall-clock budgets, serialize
   commands including focus/status/input, and suppress any response for an old or cancelled session.
3. Fetch assets through the owner-authorized application API. Reconcile immutable firmware IDs,
   original format/digest/source provenance and decoded length/digest against every exact use.
   Never decode by evaluating source. Authenticate RAW selections by application/library policy,
   verify exact slot/CHS/length and budgets locally, then transfer an independent copy of each
   buffer. Never transfer the parent's sole copy of volatile media.
4. Render frame output and route Set-1 keyboard and bounded mouse only while capture is active.
   A guest keyboard model is not a host key mapping or virtual keyboard layout. Preserve text
   inputs and browser shortcuts outside the guest. Send `releaseAll` on blur/visibility loss/capture
   end, and honor backpressure rather than filling the command queue or replaying a stale make.
5. For exchange and capture check exact identities, shape and aggregate limits before updating a
   retained volatile map. On busy refuse and keep that map; never treat busy as an empty export.
   On uncertainty close/remove as required by the wire outcome and retain only previously
   verified private bytes. After successful terminal capture publish the entire validated result
   to the volatile map and remove the frame; cold restart creates a new initialized runtime with
   fresh buffers. Do not introduce local, server or CPU/RAM persistence.

Honor ADR 0071 (ordinary technical work is not license certification), ADR 0072 (operational
eligibility is separate from qualification) and ADR 0073 (catalog identity is separate from
immutable native construction). Do not add legal attestations to ordinary technical flow or
publish third-party contents. Windows production packaging, authorized real firmware/guest tests,
eligibility review, pin selection and deployment remain subsequent work.
