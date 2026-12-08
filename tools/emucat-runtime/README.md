# PCx86 runtime for EmuCat

This recipe builds the code-only PCx86 **2.30** runtime for the fixed
`ibm-at-5170-rev3-cga` profile. It does not build the PCjs site or PCx86 v3.
Firmware, installation media and private disks are application-managed bytes;
they are not build inputs, runtime-origin files, or release assets.

## Build and qualify

Use Windows x64, Git, `tar.exe`, Node **22.22.3**, npm **10.9.8** and the
Java **21.0.11+9-LTS-211** runtime on `PATH`. The lock pins Gulp **5.0.1**,
Gulp CLI **3.1.0** and Google Closure Compiler **20260128.0.0**. The recipe
explicitly selects the Java backend and Closure `ADVANCED`, with no native
fallback. The browser test needs Playwright's Chromium or `PCJS_CHROMIUM_PATH`
pointing to a local Chromium executable.

From `tools\emucat-runtime`, with new destination folders:

```powershell
npm ci --ignore-scripts --no-audit --no-fund
New-Item -ItemType Directory -Force dist | Out-Null
npm run build -- --preview pcx86-emucat-b2-preview dist\preview-a
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build -- --preview pcx86-emucat-b2-preview dist\preview-b
node verify.mjs dist\preview-a dist\preview-b
$env:PCJS_RUNTIME_TEST_DIR = (Resolve-Path dist\preview-a).Path
npm test
```

Run the commands in order and stop on any failure. `ci` first resolves the
locked registry entries; the compiler and packager do not fetch inputs. The
second build gets a fresh dependency installation, a new staging directory
and separate output. `verify.mjs` checks the allowlist, canonical archive,
hashes and byte equality of all production outputs. The browser test serves
only the code-only allowlist on a separate loopback origin and generates all
test inputs in memory, including synthetic x86 code that exercises the AT
controller. It does not run the reference BIOS, CGA firmware or DOS.

`--preview` reads recipe files from the working tree and records the base
engine commit. Preview packages must not be released or pinned. `--release`
requires a clean checked-out commit containing the recipe, records that
**full** source commit, and refuses preview identifiers. It also compares
each staged upstream input with the exact blob at
`34b65f9abfff12ee6916f689bdafe6f1c33c3b9c`.

The ordered modules, defines and externs derive from `machines/machines.json`.
The recipe preserves Gulp's `concat/pcx86` and `compile/pcx86` build pipeline,
but stages only the selected v2 modules and required metadata. It excludes the
legacy embed/save entry points, replaces executable legacy format parsing
with strict JSON parsing in the staged compilation, and appends the reviewed
hooks. The hooks load the BIOS and character ROM directly from fixed-length
buffers and disable WebLib resource and range loads, storage and reload.
Only the optimized script is packaged; uncompiled code and sourcemaps are
not release outputs.

### Baseline provenance

The B0.2 924-file inventory was recomputed from raw Git blobs and matched
`38f9b4f615099ba8053a6b684857db20e51c06d65820f15827a96a6cf91f1eeb`.
121 paths match the historic raw checkout hashes and 917 match the normalized
checkout hashes. Windows `core.autocrlf=true` also changed the historical
`git archive` output to CRLF; this recipe disables that conversion and
compares the staged bytes against the blobs directly. The scope-wide B0.1
comparison residual remains unresolved because B0.1 did not publish a
per-file inventory beyond its sampled paths. Historical guest results are
not qualification for this package or an isolated deployment.

## Archive and consumer pin

`<release>.tar` is uncompressed USTAR: sorted flat regular entries, mode
`0644`, zero mtime/uid/gid, zero padding and no extension entries. The only
members are `LICENSE.txt`, `NOTICE.txt`, `manifest.json`, `pcx86.js`,
`runtime.css`, `runtime.html` and `runtime.mjs`. The `.sha256` sidecar is
outside the archive. Pin the outer SHA-256 **and** byte length in EmuCat.

The schema-1 manifest records the exact release, engine/profile, build source,
bridge protocol and adapter compatibility, toolchain, recipe ID and digest,
dependency lock SHA-256, upstream input SHA-256, qualification references and
license/notice filenames. Recipe and input digests hash ordered JSON arrays of
`[relativePath, sha256]` pairs. `artifacts` maps each non-manifest filename to
its exact `size` and `sha256`; each file must be nonempty and at most 2 MiB.
The consumer must validate the outer pin before extraction, then verify the
path allowlist, compatibility and every file. See `package-runtime.mjs` for
the exact schema and validation.

## Runtime origin and bridge

Serve the verified files by immutable digest at a dedicated HTTPS origin.
The static origin must not have app cookies, authenticated routes, private
assets, or a generic proxy. Embed `runtime.html` with
`sandbox="allow-scripts allow-same-origin"` **only** across distinct origins,
and set the iframe's `referrerpolicy="origin"`. Restrict the app's `frame-src`
to the runtime origin and send this runtime CSP with the exact app origin:

```text
default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; frame-src 'none'; frame-ancestors <app-origin>; form-action 'none'; base-uri 'none'
```

No `unsafe-eval` or inline script/style exception is needed by the synthetic
gate. This CSP and sandbox do not assert that arbitrary browser self-navigation
is impossible. There is no URL-bearing command; `pagehide` stops the runtime
and closes the port. Treat any unexpected iframe navigation, reload, timeout
or invalid response as a fault; reject pending operations and discard the
frame. Real deployment and reference guest isolation still need qualification.

Use exact target origins. After iframe load, its parent transfers one fresh
`MessagePort` via `{type:"pcjs-connect",protocol:1,session}` where `session`
is a fresh 32-character lowercase hex nonce. The frame accepts this once from
the parent window and its referrer origin; `frame-ancestors` independently
restricts who can embed it. Wait on the port for
`{type:"pcjs-ready",protocol:1,adapter:1,session,profile:"ibm-at-5170-rev3-cga"}`.

Send one request at a time as `{id,session,command,payload}`, with positive
increasing safe integer IDs. Responses are `{id,session,ok:true,result}` or
`{id,session,ok:false,error}`. Validate the session/ID, shapes, buffer bounds
and timeout on the application side before acting on a response.

| Command | Payload or added result fields |
| --- | --- |
| `initialize` | `{bios,cga,image,bays}` with fixed `ArrayBuffer`s (65,536, 8,192 and 21,411,840 bytes), and exactly two nullable floppy entries. No configuration or URLs. |
| `start`, `pause`, `resume`, `reset`, `status`, `dispose`, `releaseAll` | `null`. `reset` can refuse in-flight I/O. |
| `scan` | One qualified Set-1 make or break sequence (including extended keys, Pause, Break and Print Screen). The frame reserves keyboard queue space for releases. |
| `exchange` | `{bay:0\|1,floppy}`. A floppy is `null` or `{id,capacity:360\|1200,readOnly,bytes}`, with a lowercase `[a-z0-9-]` ID of at most 48 characters and an exact `capacity*1024` byte buffer. Success adds `exports`; controller or export refusal leaves the old disk in place. |
| `screenshot` | `null`; success adds a framebuffer `image/png` `Blob`, at most 8 MiB. The app owns the historical 4:3 presentation. |
| `capture` | `null`. Success stops and disposes the machine and transfers `image` plus `exports`. Busy returns no buffers; uncertain controller writes refuse capture. Restart in a new frame, passing the validated volatile copies. |

Status contains `state`, `busy`, `running`, `aborted`, HDD `generation`,
framebuffer `width`/`height`, CGA `mode` (0–6 or `null`), guest `leds`
(Scroll/Num/Caps bits 0/1/2 or `null`), and two `drives` entries
(`null` or `{id,changed,uncertain}`). Each export is `{id,image}` for a
changed, safely exportable floppy. Stable capture is a controller guarantee,
not guest filesystem consistency.

## Release

After agreed qualification and publication approval, commit the reviewed
code-only changes. Repeat both builds from that exact clean commit with
`--release`, a new immutable `pcx86-emucat-<version>` identifier and separate
output directories. Run `verify.mjs` and the browser qualification on the
actual release archive's files. Review the license and notice and inspect the
archive allowlist before publishing. No media-rights grant is implied.

Publish the agreed commit and tag first. On the verified fork, create the
release for the explicit existing tag (`gh release create <tag> --verify-tag`)
and attach only `<tag>.tar` and `<tag>.tar.sha256`. Download that exact asset
independently and recheck its size, digest, contents and commit before inviting
EmuCat to pin it. Do not replace a released asset and never use `latest`.
The fork was public at preflight; do not change visibility. If release access
changes, verify HTTPS release-asset authorization separately from Git access.
