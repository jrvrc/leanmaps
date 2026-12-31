# Third-party notices

`proofzoom` is Copyright 2026 jrvrc and licensed under the Apache License 2.0
(see [`LICENSE`](LICENSE)).

This file summarizes the third-party software used by `proofzoom`. Versions below
were verified against `web/pnpm-lock.yaml` and the installed packages in
`web/node_modules/` for the `v0.5.0` release (70 unique package/version entries
scanned via each package's `package.json` `license` field; the web dependency
set is unchanged from `v0.4.0` — the Proof Brief planner, citation verifier,
and plan diff are implemented in pure TypeScript; no new npm packages were
added). For the optional offline indexer under `index/`, the Python DuckDB
package (`duckdb==2.0.1`, MIT License) is a separately installed optional
dependency and is not bundled into the web viewer or shipped in `web/dist/`.
The full unmodified
license text stored in `LICENSES/` is also copied into `web/dist/` by
`pnpm --dir web build`.

## Lean toolchain

- **Lean 4** (`leanprover/lean4:v4.37.1`), including Lake and the core library —
  Apache License 2.0. Upstream: https://github.com/leanprover/lean4
  - Pinned by `examples/lean-toolchain`, `extractor/lean-toolchain`, and
    `fixtures/lean-toolchain`.
  - `examples/lake-manifest.json`, `extractor/lake-manifest.json`, and
    `fixtures/lake-manifest.json` list **zero** external Lake packages. The
    extractor, fixtures, and examples have no Mathlib or other package
    dependencies.

## Web viewer runtime dependencies

These packages are bundled into or loaded by the production web viewer.

| Package | Version | License | Upstream source |
| --- | --- | --- | --- |
| `@xyflow/react` | 13.1.0 | MIT | https://github.com/xyflow/xyflow |
| `@xyflow/system` | 1.0.2 | MIT | https://github.com/xyflow/xyflow |
| `elkjs` | 0.12.2 | **EPL-2.0 OR GPL-3.0-or-later** (used under EPL-2.0) | https://github.com/kieler/elkjs |
| `react` | 19.3.1 | MIT | https://github.com/facebook/react |
| `react-dom` | 19.3.1 | MIT | https://github.com/facebook/react |
| `scheduler` | 0.28.0 | MIT | https://github.com/facebook/react |
| `react-compiler-runtime` | 1.0.0 | MIT | https://github.com/facebook/react |
| `zustand` | 5.1.1 | MIT | https://github.com/pmndrs/zustand |
| `classcat` | 5.0.5 | MIT | https://github.com/jorgebucaran/classcat |
| `d3-color` | 3.1.1 | ISC | https://github.com/d3/d3-color |
| `d3-dispatch` | 3.0.2 | ISC | https://github.com/d3/d3-dispatch |
| `d3-drag` | 3.0.1 | ISC | https://github.com/d3/d3-drag |
| `d3-ease` | 3.0.2 | BSD-3-Clause | https://github.com/d3/d3-ease |
| `d3-interpolate` | 3.0.2 | ISC | https://github.com/d3/d3-interpolate |
| `d3-selection` | 3.0.1 | ISC | https://github.com/d3/d3-selection |
| `d3-timer` | 3.0.2 | ISC | https://github.com/d3/d3-timer |
| `d3-transition` | 3.0.2 | ISC | https://github.com/d3/d3-transition |
| `d3-zoom` | 3.0.1 | ISC | https://github.com/d3/d3-zoom |

### `elkjs` (EPL-2.0) notice

`elkjs@0.12.2` is distributed under `EPL-2.0 OR GPL-3.0-or-later`. `proofzoom`
uses it unmodified as an npm dependency under the Eclipse Public License 2.0
(EPL-2.0); we do not vendor, patch, or redistribute a modified copy of its
source.

- Upstream source: https://github.com/kieler/elkjs
- Upstream license: https://github.com/kieler/elkjs/blob/master/LICENSE.md
- Local unmodified copy: [`LICENSES/EPL-2.0.txt`](LICENSES/EPL-2.0.txt)
  (copied verbatim from
  `web/node_modules/.pnpm/elkjs@0.12.2/node_modules/elkjs/LICENSE.md`,
  SHA-256 `637e81f4a1b6b4079535c499fca05e238cf7605c1ff5b76d60d7da7ce96700c9`).

EPL-2.0 is a weak-copyleft license. Downstream redistributors of the bundled
web build should retain this notice and the EPL-2.0 terms for `elkjs`.

## Offline indexer optional dependency (not bundled in the web viewer)

`index/proofzoom-index` and `index/proofzoom_index.py` use DuckDB over local
Parquet/NDJSON files. Users install it separately with the minimal requirement
in [`index/requirements.txt`](index/requirements.txt):

```bash
python3 -m pip install duckdb==2.0.1
```

| Package | Version | License | Upstream source |
| --- | --- | --- | --- |
| `duckdb` (Python package) | 2.0.1 | MIT | https://github.com/duckdb/duckdb-python |

- Upstream license: MIT — Copyright 2018–2026 Stichting DuckDB Foundation.
- Local unmodified license copy: [`LICENSES/MIT-DuckDB.txt`](LICENSES/MIT-DuckDB.txt)
  (copied verbatim from the `duckdb==2.0.1` wheel's
  `duckdb-2.0.1.dist-info/licenses/LICENSE`).
- The offline indexer makes **zero network calls** and **zero LLM API calls**.
  All other index/brief/check-citations/diff logic uses the Python standard
  library only.

## Web build and test dependencies (not runtime-bundled)

These packages are development/build/test dependencies and are not part of the
browser runtime bundle.

| Package | Version | License | Upstream source |
| --- | --- | --- | --- |
| `vite` | 8.4.6 | MIT | https://github.com/vitejs/vite |
| `@vitejs/plugin-react` | 6.4.0 | MIT | https://github.com/vitejs/vite-plugin-react |
| `rolldown` | 1.6.0 | MIT | https://github.com/rolldown/rolldown |
| `@rolldown/binding-linux-x64-gnu` | 1.6.0 | MIT | https://github.com/rolldown/rolldown |
| `lightningcss` | 1.33.0 | **MPL-2.0** | https://github.com/parcel-bundler/lightningcss |
| `lightningcss-linux-x64-gnu` | 1.33.0 | **MPL-2.0** | https://github.com/parcel-bundler/lightningcss |
| `postcss` | 8.5.35 | MIT | https://github.com/postcss/postcss |
| `typescript` | 7.1.2 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `@typescript/typescript-linux-x64` | 7.1.2 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `vitest` | 5.1.2 | MIT | https://github.com/vitest-dev/vitest |
| `ajv` | 8.21.0 | MIT | https://github.com/ajv-validator/ajv |
| `@types/react` | 19.3.4 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react-dom` | 19.3.0 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |

### `lightningcss` (MPL-2.0) — build-time only

`lightningcss@1.33.0` and its platform binary
`lightningcss-linux-x64-gnu@1.33.0` are licensed under the Mozilla Public
License 2.0 (MPL-2.0), a weak-copyleft license.

- Dependency path: `vite@8.4.6` (a `devDependency` of `proofzoom-web`) →
  `lightningcss@1.33.0`; `pnpm list --prod` excludes it.
- It is used unmodified as an npm dependency only at build time by Vite for CSS
  transformation/minification. Its JavaScript/native code is not bundled into
  the production JS runtime, so it is **dev-only, not runtime-bundled**;
  therefore its MPL-2.0 text is not copied into `LICENSES/`.
- Upstream source: https://github.com/parcel-bundler/lightningcss
- Upstream license: https://github.com/parcel-bundler/lightningcss/blob/master/LICENSE
  (installed copy: `web/node_modules/.pnpm/lightningcss@1.33.0/node_modules/lightningcss/LICENSE`).

## License audit summary

All 70 installed npm package/version entries were checked; the optional Python `duckdb==2.0.1` package is additionally MIT-licensed. No dependency was found
under GPL-only, AGPL, LGPL, SSPL, CC-BY-NC, a proprietary license, `UNLICENSED`,
or with a missing license field. The only GPL-family option observed is the
alternative `GPL-3.0-or-later` arm of `elkjs`'s dual license, which `proofzoom`
does not select. The only weak-copyleft licenses found are `elkjs` (EPL-2.0, a
runtime dependency; text included in `LICENSES/EPL-2.0.txt`) and `lightningcss`
(MPL-2.0, build-time only through Vite; not runtime-bundled).
