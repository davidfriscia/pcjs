# B4-R1-B3 inventory coverage

The pinned EmuCat B1 compiler (`300eec922d697211a11bba1c9d95b5ad1d08b948`, compiler `1.0.0`) ran
against the PCjs Git tree `7461b71afee6af4ff997d65602ef33b9d9ad28f4`. All 109 browser XML roots
matched the published normalized per-root results, including all 88 definition digests.
15 browser JSON candidates and six tool fixtures remain outside those 109 roots. These are source
roots, not the 130 B3 catalog tuples; no MariaDB crosswalk, deduplication into tuples or import was run.

| Stage | B2 baseline | B3 |
| --- | ---: | ---: |
| Browser XML roots | 109 | 109 |
| Fully projected and independently contract/digest valid | 88 | 88 |
| Capability-admitted original definitions | 0 | 88 |
| Admitted original definitions constructed, powered and disposed in compiled Chrome harness with synthetic firmware and explicit empty media | Not run | 88 |
| Real firmware initialized / L2 / L3 / operationally launchable | Not established | Not established |

This is +88 original definitions, 100% of the projected inventory or 80.7% of all assessed XML
roots. The B2 result is for unmodified B1 definitions; B2's curated construction parity and 64 KiB
variant remain independent historical evidence. The B3 synthetic sweep keeps every definition, digest,
component and declared geometry intact. It supplies synthetic authorized bytes per use, no actual
firmware, and empty media. It does not prove guest behavior or selected-media operations per root.
Dedicated [compiled tests](browser.test.mjs) provide separate evidence for those mechanics.

## By family

| Family | XML roots | Projected | B2 admitted | B3 admitted |
| --- | ---: | ---: | ---: | ---: |
| AT&T 6300 | 2 | 2 | 0 | 2 |
| Columbia MPC 1600 | 2 | 2 | 0 | 2 |
| COMPAQ DeskPro 386 | 21 | 17 | 0 | 17 |
| COMPAQ LTE/286 | 3 | 3 | 0 | 3 |
| COMPAQ Portable | 2 | 2 | 0 | 2 |
| IBM PCjr 4860 | 1 | 0 | 0 | 0 |
| IBM PC 5150 | 13 | 11 | 0 | 11 |
| IBM XT 5160 | 29 | 23 | 0 | 23 |
| IBM AT 5170 | 32 | 24 | 0 | 24 |
| Progressive Pro 386 | 2 | 2 | 0 | 2 |
| Zenith Z-150 | 2 | 2 | 0 | 2 |

## By capability

Figures are **B3 admitted / projected**. A root may appear under more than one adapter, memory role
or peripheral. B2 admitted zero originals in each group.

| Dimension | Counts |
| --- | --- |
| CPU model | 8086 2/2; 8088 38/38; 80188 2/2; 80286 27/27; 80386 19/19 |
| Bus width | 20-bit 42/42; 24-bit 27/27; 32-bit 19/19 |
| Video adapter | CGA 28/28; MDA 13/13; VDU 2/2; EGA 30/30; VGA 16/16; one CGA+MDA root |
| RAM role | Conventional 88/88; extended 32/32; COMPAQ high 17/17; declared sparse 2/2 (Zenith upper RAM window, not the synthetic 32-bit case) |
| Disk table | No controller 22/22; XT 23/23; AT 26/26; COMPAQ 17/17 |
| Peripherals | Speaker 88/88; serial 76/76; parallel 25/25; mouse 57/57 |

All original definitions include the speaker, which B2 did not admit. B2 also lacked tokens for
the extended video, memory, CPU, board, disk and peripheral groups above. This is separate from
the 21 projection failures below. Projected coverage does not measure non-inventory paths
(for example, unsupported EGA+MDA and secondary hard disks).

## Remaining projection gaps

| Roots | Category | Follow-up for EmuCat or upstream PCjs |
| ---: | --- | --- |
| 2 | Ambiguous source semantics | XT EGA mono case-only FDC `autoMount` override; compare exact embedded reference expansion and require unambiguous normalized source before projecting. |
| 1 | Missing source dependency and compiler reference boundary | The PC custom root uses an unadmitted and absent sample disk XML reference. Determine whether this is removable presentation/demo data from source evidence; never substitute another tree or fetch guest media. |
| 1 | Missing source asset | PCjr BIOS source identity absent at the pin. A complete definition was not available; do not infer a replacement firmware. US62 and PCjr runtime support would need separate native qualification. |
| 4 | Contract limitation | FPU declarations lack a v1 component kind. Propose typed CPU/FPU and switch relationships with positive/negative vectors if needed. |
| 4 | Contract limitation | Sound Blaster declarations are not PC speaker. Review typed I/O, IRQ/DMA topology and audio lifecycle, not a speaker fallback. |
| 2 | Contract limitation | ATAPI is not fixed geometry RAW storage. Review a separate typed read-only device and operation rules. |
| 7 | External tool/control semantics | `testctl` is outside v1 and the closed runtime. Do not admit arbitrary external controller or test script execution. |

These categories preserve B1's compiler decisions; runtime changes cannot create missing definitions,
and no definition is reconstructed from the assessment CSV. An additive compiler improvement could
expose full definitions directly in inventory mode as a development-only output; the existing CLI
emits summaries and the public compiler API can already return complete results.

## Reproduction and machine-readable output

[b3-inventory-coverage.json](b3-inventory-coverage.json) records each root, family, projection, digest, tokens, both gate
results (all missing tokens, or first parameter failure), applicable operation list, exact asset
requirements, slot constraints, and actual compiled/qualification status. Profile-level resource
ceilings apply to all admitted roots; the JSON embeds the exact harness profile and budgets so
consumers can distinguish them from a release manifest. No asset access was required.
Unprojected roots have no gate result because there is no definition to validate.

Use the pinned [compiler instructions](https://github.com/davidfriscia/emucat/blob/300eec922d697211a11bba1c9d95b5ad1d08b948/docs/browser-emulation/b4-r1/offline-definition-compiler.md).
In a scratch checkout with Node 22 and pinned pnpm, restore dependencies and build contracts, then:

```sh
cd "$EMUCAT/apps/api"
pnpm exec tsx src/browser-construction/cli.ts --git "$PCJS" \
  --revision 7461b71afee6af4ff997d65602ef33b9d9ad28f4 --compiler 1.0.0 \
  --inventory ../../docs/browser-emulation/assessments/b4-r1/native-coverage.csv > "$EVIDENCE/b1-inventory.json"
PCJS="$PCJS" EVIDENCE="$EVIDENCE" pnpm exec tsx -e '
  import { readFileSync } from "node:fs";
  import { compilePcx86Definition } from "./src/browser-construction/compiler.ts";
  import { gitPcx86Source } from "./src/browser-construction/source.ts";
  const report = JSON.parse(readFileSync(`${process.env.EVIDENCE}/b1-inventory.json`, "utf8"));
  const source = gitPcx86Source(process.env.PCJS, report.revision);
  for (const row of report.results) if (row.digest)
    row.definition = compilePcx86Definition(source, row.root, report.compiler).definition;
  console.log(JSON.stringify(report));
' > "$EVIDENCE/b1-full.json"
```

Hydrate the historical XML blobs before using the compiler with a partial Git clone; its source
adapter deliberately disables lazy network fetch. It only checks firmware entries for existence.
The comparer normalizes reporting fields as B1 documents, verifies all digests, and joins browser
TAP by source root. To recalculate B2, extract the starting revision's `definition.mjs`, `prepare.mjs`
and `fixtures/schema.json` to a scratch directory with their relative paths intact. Add only
`export { checkCapabilities };` to the scratch `prepare.mjs`, then run a copy of
`measure-coverage.mjs` there with just the full and published B1 JSON arguments, producing
`b2-coverage.json`. Or reuse the checked-in row results as the B2 input. For B3, use the committed
runtime and the TAP from the [completion report](b3-completion-report.md):

```sh
cd "$PCJS/tools/emucat-runtime/construction"
node measure-coverage.mjs "$EVIDENCE/b1-full.json" \
  "$EMUCAT/docs/browser-emulation/b4-r1/inventory-results.json" \
  "$EVIDENCE/b2-coverage.json" "$EVIDENCE/b3-tests-commit.tap"
```
