# e2e: CLI and consumer package validation

The unit suite drives the middleware factory with a structural stand-in for the
UI5 tooling harness. It proves the middleware's own logic, while the two scripts
here prove the published npm package end-to-end against real consumers:

## 1. Real `@ui5/cli` validation (`run-cli-validation.mjs`)

[`run-cli-validation.mjs`](run-cli-validation.mjs):

1. builds and packs the middleware from the repo root,
2. copies the [`app/`](app) fixture to a temp directory and installs
   `@ui5/cli` plus the packed tarball into the copy,
3. asserts `@ui5/project/graph` natively discovers `ui5-middleware-ws-mock` as a
   `server-middleware` extension (not a UI5 project), loads its middleware
   factory, and rejects a commented-out `ui5.yaml` negative control; also verifies
   `ui5 build` succeeds on the consuming app,
4. boots `ui5 serve` against it, and
5. verifies HTTP pass-through (`GET /index.html`) plus real WebSocket exchanges
   for plain-mode echo, a parametrized route (`ctx.params`), and SAP PCP v1.0
   negotiation and round-trip echo.

```bash
npm run validate:cli
```

Environment knobs:

| Variable          | Default  | Purpose                                                  |
| ----------------- | -------- | -------------------------------------------------------- |
| `UI5_CLI_VERSION` | `latest` | npm version or dist-tag of `@ui5/cli` to install.        |
| `KEEP_TMP`        | unset    | Set to `1` to leave the temp app in place for debugging. |

The middleware declares no `@ui5/*` dependency (the host `ui5 serve` process
provides the runtime), so the CLI version under test lives in this harness, not
in `package.json`. CI runs the harness for `latest` on PRs touching runtime or
package files (skipping docs-only PRs) and on demand via `workflow_dispatch`. Run
it locally against another release with
`UI5_CLI_VERSION=<version|dist-tag> npm run validate:cli` (PowerShell: set
`$env:UI5_CLI_VERSION` first).

## 2. Consumer package & source-navigation validation (`validate-package.mjs`)

[`validate-package.mjs`](validate-package.mjs) runs in CI (Ubuntu + Windows) and
in a read-only pre-publish validation job to verify the packed npm artifact
without workspace aliases:

1. clears `dist/` (preserving `coverage/`) and runs fresh `npm pack` (exercising
   `prepack` clean build and verifying stale `dist/` files are removed),
2. asserts exact tarball contents (including `ui5.yaml`, `dist/*`, `src/*`, and
   no inapplicable `.ui5/build-manifest.json`),
3. unpacks the tarball and independently repacks it without `tsconfig.json` or
   `.git`, asserting byte-for-byte identical file contents via SHA-256 digests,
4. installs the tarball into an isolated temp consumer directory,
5. verifies root `ui5.yaml` parity with the repo, `dist/middleware.js` presence,
   `package.json` entry points / exports (including `./package.json`), and
   runtime ESM imports,
6. audits every shipped `.d.ts`/`.js` trailing `//# sourceMappingURL=` directive
   and every `.d.ts.map`/`.js.map` for portable relative POSIX paths resolving to
   real files inside the installed package,
7. compiles isolated TypeScript consumers (`NodeNext` with `skipLibCheck: false`,
   `Bundler`, and CommonJS with `resolution-mode: "import"`),
8. exercises TypeScript's real Language Server (`tsc --lsp -stdio`) Go to
   Definition from consumer use sites and asserts exact original `src/*.ts`
   files and declaration lines, and
9. runs a negative control that deliberately corrupts `dist/types.d.ts.map`
   (`../src/types.ts` → `../../src/types.ts`) and verifies both the map audit
   and the LSP navigation check fail.

```bash
npm run validate:package
```
