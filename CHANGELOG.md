# Changelog

## [0.7.3](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.7.2...v0.7.3) (2026-12-14)


### Bug Fixes

* **package:** harden npm packaging and add consumer validation ([#44](https://github.com/wridgeu/ui5-middleware-ws-mock/issues/44)) ([e14ebb9](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/e14ebb91097dd544afb31350d5a291b6dbaf90c9))

## [0.7.2](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.7.1...v0.7.2) (2026-11-30)


### Miscellaneous

* trigger 0.7.2 release for updated npm README ([#42](https://github.com/wridgeu/ui5-middleware-ws-mock/issues/42)) ([8f53911](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/8f539112a137562a3dfbdd1ece38e75712f9bbce))

## [0.7.1](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.7.0...v0.7.1) (2026-11-29)


### Bug Fixes

* guard socket.writable in upgrade reject and tidy release workflow ([#39](https://github.com/wridgeu/ui5-middleware-ws-mock/issues/39)) ([363ae70](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/363ae701fdad7844e45b1576a5655aec336063b5))

## [0.7.0](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.6.0...v0.7.0) (2026-11-24)


### ⚠ BREAKING CHANGES

* Minimum supported Node.js version is now >=24 (Node.js 22 is no longer supported).

### Features

* drop Node.js 22 support and require Node.js &gt;=24 ([#37](https://github.com/wridgeu/ui5-middleware-ws-mock/issues/37)) ([7594e43](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/7594e439d2009fbd3c368afd7b20ba1538569236))

## [0.6.0](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.5.2...v0.6.0) (2026-11-24)


### ⚠ BREAKING CHANGES

* **deps:** Upgraded path-to-regexp from v8 to v9. Multi-parameter single segments (e.g. /:a.:b matching /x.y.z) now match greedily on the last parameter ({ a: 'x', b: 'y.z' }) instead of the first ({ a: 'x.y', b: 'z' }), and patterns ending with a trailing slash (e.g. /ws/echo/) no longer match a duplicate trailing slash (/ws/echo//); patterns without a trailing slash still match both /ws/echo and /ws/echo/.

### Features

* **deps:** upgrade path-to-regexp to v9 and bump ws ([215747f](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/215747f906b6637637e261ead67d747431a45292))

## [0.5.2](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.5.1...v0.5.2) (2026-11-24)


### Bug Fixes

* validate rootPath/handler exports, make empty routes a true no-op ([#32](https://github.com/wridgeu/ui5-middleware-ws-mock/issues/32)) ([4a4f738](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/4a4f73871b357577ba9c13a5f22bddeb5c31c97b))

## [0.5.1](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.5.0...v0.5.1) (2026-10-16)


### Bug Fixes

* close hanging upgrades, order lifecycle callbacks and harden config and input handling ([167bc83](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/167bc83fb5a6d14ba217a100bebf9a9a343705cc))
* gate socket-error onError on onConnect; scope PR to hardening ([fe0a7f1](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/fe0a7f1daf5cc31ec4274d452e1e35a1f8f1c285))
* harden e2e harness and shutdown, tighten tests, refresh docs ([1ce3d0c](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/1ce3d0c19034d5f385622605d50e7e192964a15a))
* harden upgrade handling, lifecycle ordering and config validation; add real-CLI e2e and real type tests ([fdd129b](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/fdd129bf959656a611ffe8ed7dc7e5b74b3b74f4))
* keep PCP fields a normal object, destroy rejected upgrade sockets, document callback order ([12071f1](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/12071f1e1e9bd70b177d281cf403f568ff866790))


### Code Refactoring

* **test:** import Duplex type at the top of the file ([ae7e7fc](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/ae7e7fc1d7146307efd3d7e8e0cca5e7b01b8bff))
* tidy e2e harness comments and drop an unused return field ([85395e4](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/85395e4ac5224013ce20643a74cf35ccf556efa6))
* tighten the onConnect ordering comment ([c50062e](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/c50062e2b7d50f2d90bda0c9dd8094c49363e603))

## [0.5.0](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.4.1...v0.5.0) (2026-06-17)


### ⚠ BREAKING CHANGES

* **pcp:** `decode()` now returns `{ fields, body }` instead of `{ pcpFields, body }`. Code calling the exported `decode()` directly must read `.fields`. The `onMessage` `PcpFrame.fields` surface is unchanged.

### Features

* support parametrized mount paths via path-to-regexp ([3094061](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/309406113af73ec51d6105abdde116962f0aa4c3))
* type ctx.params via a TParams generic and sound RouteParams ([9a0bddd](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/9a0bdddefa940505bf9b3373407919cd20aeea86))


### Bug Fixes

* anchor PCP field regex to remove quadratic backtracking (ReDoS) ([dbedad6](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/dbedad68463213009f8daaecb578d96d0a52f5e1))
* make parametrized mountPath matching case-sensitive ([bf4bf3c](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/bf4bf3c1ef524fbb307de64388d306a425d2b598))
* **pcp:** anchor field regex (ReDoS) + unify decoded field map under `fields` ([04dc712](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/04dc712a61ccf970a57cdcf34ee3d97b33e206c3))


### Code Refactoring

* collapse duplicated return literals in loadHandler/createContext ([173af1a](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/173af1a380a18f139eecd87e8d256e0e1d19b29f))
* **pcp:** unify the decoded field map under `fields` ([4b03b6d](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/4b03b6db7aab9591463dd2951e0c0f6b596c7bf5))

## [0.4.1](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.4.0...v0.4.1) (2026-06-14)


### Bug Fixes

* **deps:** raise ws floor to ^8.21.0 and clear audit advisories ([da03bd1](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/da03bd11401494990bece7fbb06c347639b87a46))

## [0.4.0](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.3.2...v0.4.0) (2026-06-13)


### Features

* **types:** add a typed per-connection ctx.data bag ([473a118](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/473a11874c980352f129c2eafa53a4932d60fafc))


### Code Refactoring

* **middleware:** split invoke into settle and notifyError ([b06ceb4](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/b06ceb4af0e69e29e7bd6852a4ffc1ede36f5eb4))
* **test:** extract waitForOpen helper for the open-await idiom ([18c6f1a](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/18c6f1a9dfe5f82ca45a50aa816d8f9b494cfea9))

## [0.3.2](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.3.1...v0.3.2) (2026-05-15)


### Bug Fixes

* **middleware:** normalize ws message payloads via WebSocket.RawData ([d48ac0f](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/d48ac0fd8877cd0e9880d9c2d33493092e2e6a8b))


### Code Refactoring

* **middleware:** cache absolute handler path, scope handlerRoot, drop dead branches ([5e0d6e0](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/5e0d6e0041f5ff4560fd59630bad65f4b65a1ba6))
* **pcp:** simplify unescape to a single-pass regex with regression tests ([f31faf9](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/f31faf9d88481baa496cd2797df1ff7c4a7fe596))

## [0.3.1](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.3.0...v0.3.1) (2026-05-13)


### Code Refactoring

* **middleware:** drop redundant undefined-onError arg in socket-error invoke call ([e530bee](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/e530beec1e4e418e15bd73fc67176e07872dd77a))
* **middleware:** surface connection errors via onError hook and server listeners ([b730b61](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/b730b619ca25873f319cc729c3e4215c82417db7))
* **pcp:** widen bodyType union and cache unescape regex ([2377143](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/2377143326e8d23a88f226d6627f8645f93e0002))
* **types:** mode-discriminated ctx with PCP-aware send overload ([f711acb](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/f711acb4c13c39be0bafc0c444217b687b50c95a))

## [0.3.0](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.2.1...v0.3.0) (2026-05-11)


### ⚠ BREAKING CHANGES

* **middleware:** handler paths now resolve under `<project>/webapp/` by default instead of the project root. Existing configs typically need a one-line tweak: either drop a now-redundant `webapp/` prefix from each `handler` value (so `./webapp/wsmock/foo.ts` becomes `wsmock/foo.ts`), or pin `rootPath: "."` to keep the previous project-root resolution unchanged. Configs that already used bare paths under `webapp/` (e.g. `handler: webapp/wsmock/foo.ts`) will silently resolve to a doubled `webapp/webapp/...` path under the new default and fail to load — same one-line fix applies.

### Bug Fixes

* **middleware:** catch getSourcePath() throws on non-Application projects ([45ca45f](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/45ca45f5db618463362413e57fc355c5b21e3490))
* **middleware:** default handler resolution to source path, add rootPath ([ac5c7c8](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/ac5c7c80567a326896ddbd8546bc44fb7d9fc344))
* **middleware:** drop getSourcePath() fallback, let it throw on non-Application projects ([aea43cc](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/aea43cc5afee78a7b38b623a9ba80b2bd7dfdd7f))
* **middleware:** skip handler-root resolution when routes is empty ([df770cc](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/df770cc99680ac0ddfd5880501926ec1f221738d))

## [0.2.1](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.2.0...v0.2.1) (2026-05-08)


### Bug Fixes

* **middleware:** hoist ws error listener so refused connections cannot crash the process ([0edd3c7](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/0edd3c7e72dce29abdddac5ee611883e8f00fcae))
* **middleware:** log verbose on malformed PCP frames ([acb6f53](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/acb6f53bd674271ca4322e9359bf1e97104ad15f))
* **middleware:** log verbose on unparseable upgrade urls ([1ac335e](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/1ac335ee358c9d1c1acd8e16a8832548cddf4863))


### Code Refactoring

* **pcp:** drop redundant String() coercion in pcpEscape ([682482b](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/682482bf7d7ae3840066aa33e14a9ce37f542931))
* **types:** extract WebSocketMode and dedupe FactoryParameters.log ([3b47e8a](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/3b47e8a700779c9f2088446f494c6afd3ec85a99))

## [0.2.0](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.1.1...v0.2.0) (2026-05-06)


### ⚠ BREAKING CHANGES

* **log:** `ctx.log.debug` is removed; use `ctx.log.verbose`. `ctx.log.silly` and `ctx.log.perf` are added. The structural `FactoryParameters.log` type now requires the six v4 level methods; versions of `@ui5/logger` older than v4 are not supported.
* ctx.send signature changes from ({ action, data }) => void to (message: string) => void. The WebSocketHandler.actions map is removed. WebSocketInboundFrame ({ action, data, raw }) is replaced by InboundMessage = string | PcpFrame. Existing handlers that relied on the action-routing convention or the JSON envelope must migrate to onMessage with a ctx.mode branch; see the README for the user-land routing recipe.

### Features

* drop action routing and payload encoding from middleware ([3ee7da6](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/3ee7da6138619fd40c587f82668fb7e5fac7b846))


### Bug Fixes

* **log:** bind ctx.log methods and align with @ui5/logger v4 levels ([411ce09](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/411ce09b1c7bfea843f3639bc57578322d5d9ad5))
* route package main + exports through dist/index.js ([9961d17](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/9961d1714f1c13e6842ebd339665db6995b00325))


### Code Refactoring

* drop dead encode try/catch in ctx.send ([f16ca4c](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/f16ca4c70726f95251cb3dbe275f4ef690ae67c3))
* **pcp:** use map() in pcpUnescape and drop non-null assertion ([d7560b9](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/d7560b97825c30e520f2d85ca17c9c45c097c4fe))

## [0.1.1](https://github.com/wridgeu/ui5-middleware-ws-mock/compare/v0.1.0...v0.1.1) (2026-05-04)


### Code Refactoring

* drop redundant non-null assertions and casts in dispatch ([e23b1f6](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/e23b1f67070016cfa2cc3b84fa58a60bae626f33))

## 0.1.0 (2026-05-04)


### Features

* initial implementation of ui5-middleware-ws-mock ([eec9848](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/eec98483f64bf5861ae51c1bb96e2a918f94840b))


### Bug Fixes

* warn on duplicate mountPath and tidy review findings ([5352049](https://github.com/wridgeu/ui5-middleware-ws-mock/commit/5352049bf6579ae764d0a3145375458eb32e129a))
