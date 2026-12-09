# EmuCat integration handoff (not implemented)

No v1 contract change is needed for the capabilities in this increment. Keep ADR 0071 (ordinary technical
development does not grant or certify rights), ADR 0072 (qualification is not eligibility), and ADR 0073
(immutable construction separate from catalog identity). Do not infer EmuCat catalog tuple membership
from a PCjs XML root, including `debugger` and `uncompiled` path variants.

1. **Definition attachment:** validate v1 and its canonical digest, attach immutable `{version,digest,definition}`
   to an exact catalog revision after a dry-run. Persist source and digest provenance. Do not replace an
   existing binding when the definition changes or downgrade to a curated selector.
2. **Resolution:** require the pinned runtime URL/origin, immutable verified archive, exact bridge/adapter
   pair, and authenticated profile ID/revision. Evaluate parameter rules and operation budgets as well as
   capability tokens. Reject an incompatible VM with component/parameter diagnostics, not a replacement VM.
3. **Private preparation:** authorize each case-sensitive firmware use against the owner and bound revision,
   then verify original digest/format and expected decoded digest and length. Transfer private copies;
   asset identifiers and source paths never become runtime-origin URLs. Authorize media independently of
   firmware and enforce per-slot ID, table/type/CHS, byte count, read-only state and transfer budgets.
4. **Effective topology:** present physical controller/slot identifiers, empty versus selected media, and
   ordered displays with exact IDs. Use returned effective topology rather than inferring it from the
   catalog name. Route display and screenshots by ID; the parent presents frame output, with no DOM
   objects crossing MessagePort. Preserve a separate virtual keyboard presentation model; map guest
   input to the supported device, send release-all on blur, and only send bounded mouse input when
   supported/active. Never promise a second fixed-disk mount or persistence.
5. **Error and lifecycle:** use the categories and terminal/nonterminal rules in the [ABI 3 proposal](abi-proposal.md).
   Busy and uncertain capture must never appear as an empty successful save. Drop a timed-out frame rather
   than retrying a possibly executed operation.
6. **Qualification:** separately exercise real authorized firmware POST and L2 initialization, then native
   guest boot/I/O, stable capture/refusal, cold restore and L3. Apply qualification review and private launch
   policy before any eligible tuple is published. Admission and synthetic evidence never promote a tuple.

The [inventory report](b3-inventory-coverage.md) distinguishes source/contract gaps from runtime gaps.
Revisit lexical override ambiguity with exact embedded-loader witnesses, model FPU/Sound Blaster/ATAPI only
with additive reviewed contracts, and keep externally controlled test fixtures out of the private runtime.
Do not substitute another BIOS for the unresolved PCjr source. No migration, adapter, Workbench,
production launch resolver, or qualification register was changed in EmuCat.
