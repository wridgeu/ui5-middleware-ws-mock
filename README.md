<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License"></a>
  <a href="https://www.npmjs.com/package/ui5-middleware-ws-mock"><img src="https://img.shields.io/npm/v/ui5-middleware-ws-mock.svg" alt="npm"></a>
  <a href="https://npmx.dev/package/ui5-middleware-ws-mock"><img src="https://img.shields.io/npm/v/ui5-middleware-ws-mock?label=npmx.dev&color=0a0a0a" alt="npmx"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node-%E2%89%A524-green.svg" alt="Node"></a>
  <a href="https://ui5.github.io/cli/stable/pages/Configuration/"><img src="https://img.shields.io/badge/UI5%20Tooling%20specVersion-4.0-blue.svg" alt="UI5 Tooling specVersion"></a>
  <a href="https://www.npmjs.com/package/@ui5/cli"><img src="https://img.shields.io/badge/%40ui5%2Fcli-%E2%89%A54.0.0-blue.svg" alt="UI5 CLI"></a>
</p>

<h1 align="center">ui5-middleware-ws-mock</h1>

A UI5 custom server middleware that mocks WebSocket endpoints directly inside `ui5 serve` — with optional **SAP Push Channel Protocol (PCP) v1.0** (`v10.pcp.sap.com`) subprotocol support and Express-style parametrized routes.

The middleware is transport-only beyond the wire layer: plain WebSocket frames pass through as raw UTF-8 strings, PCP frames are decoded into `{ fields, body }`, and all payload semantics (JSON, base64, custom envelopes) belong to your handler modules.

> [!NOTE]
> Much of this repository was authored hands-off, through speech-to-text dictation paired with AI coding assistance, during post-surgery recovery with only one hand. That said, the majority of the implementation is grounded in pre-existing patterns from the UI5 ecosystem (notably Peter Muessig's work credited below) and conventional Node / WebSocket / PCP techniques that were ported, refactored, and hardened. It was partially "vibe-coded". There can be hallucinations missed during review or simple consumption-side bugs; no software is perfect. Feel free to open an issue or a PR and fix them directly.

**Contents:** [Quick start](#quick-start) · [Features and non-goals](#features-and-non-goals) · [Configuration](#configuration) · [Handler API](#handler-api) · [Documentation](#documentation) · [Version compatibility](#version-compatibility) · [Contributing](#contributing)

---

## Quick start

**Requirements:** Node.js ≥ 24 (native TypeScript type stripping; `.js` handlers also work) and `@ui5/cli` ≥ 4.0.0.

### 1. Install

```bash
npm install --save-dev ui5-middleware-ws-mock
```

### 2. Register in `ui5.yaml`

```yaml
server:
    customMiddleware:
        - name: ui5-middleware-ws-mock
          afterMiddleware: compression
          configuration:
              routes:
                  - mountPath: /ws/echo
                    handler: wsmock/handlers/echo.ts
```

UI5 CLI auto-discovers the extension natively from the installed package-root `ui5.yaml` (`kind: extension`, `type: server-middleware`, `middleware.path: dist/middleware.js`) — no UI5 library `.ui5/build-manifest.json` or manifest rewriting applies to server-middleware extensions (see [UI5 CLI extension packaging](docs/architecture-and-errors.md#ui5-cli-extension-packaging)). Relative `handler` paths resolve under your UI5 source folder (`webapp/` for applications, `src/` for libraries); set `configuration.rootPath` to override (see [Configuration & Routing](docs/configuration.md)).

### 3. Write a handler

Create `webapp/wsmock/handlers/echo.ts` and `default`-export a `WebSocketHandler`:

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler = {
	onConnect: (ctx) => ctx.send("HELLO"),
	onMessage: (ctx, message) => {
		const body = typeof message === "string" ? message : message.body;
		ctx.send(`echo:${body}`);
	},
	onClose: (ctx, code) => ctx.log.info(`close ${code}`),
};

export default handler;
```

### 4. Start `ui5 serve`

```bash
npm start
```

At startup you will see:

```text
[ws-mock] listening for upgrades on: /ws/echo
```

Use `ui5 serve --verbose` to also print the resolved handler root and each absolute handler file path.

### 5. Connect from your app

Connect from the browser using plain `WebSocket` or UI5's `SapPcpWebSocket` — the same route serves both:

```javascript
// Plain WebSocket -> ctx.mode === "plain"
const ws = new WebSocket(`ws://${location.host}/ws/echo`);

// SAP PCP v1.0 (sap/ui/core/ws/SapPcpWebSocket) -> ctx.mode === "pcp"
const pcp = new SapPcpWebSocket("/ws/echo", SapPcpWebSocket.SUPPORTED_PROTOCOLS.v10);
```

> [!TIP]
> Handler modules are imported once at startup. Restart `ui5 serve` after editing handlers or `ui5.yaml` (or run it under `nodemon` / `tsx watch`).

---

## Features and non-goals

### What it does

- **Same-origin WebSocket mocking** inside `ui5 serve` — no separate server process or CORS setup.
- **Per-connection plain & SAP PCP v1.0 negotiation** — negotiates `v10.pcp.sap.com` when offered; otherwise runs in plain mode.
- **Parametrized routes (`path-to-regexp` v9)** — supports named params (`/ws/notify/:userId`), optional segments (`/ws/feed{/:topic}`), and named wildcards (`/ws/files/*splat`), surfaced percent-decoded on `ctx.params`.
- **Type-safe handlers** — `ctx` narrows on `ctx.mode` (`"pcp"` vs `"plain"`), and `WebSocketHandler<TData, TParams>` types both per-connection `ctx.data` and `ctx.params`.
- **Resilient error handling** — catches handler throws, rejections, malformed frames, and non-open-socket sends without crashing `ui5 serve`.
- **Coexistence-safe** — leaves non-matching upgrade requests untouched for other listeners (such as `ui5-middleware-livereload`).

### What it does not do

- Does not impose a payload contract (no built-in JSON envelope or action-routing framework — see the [action-routing recipe](docs/handlers-and-pcp.md#named-message-dispatch-action-routing)).
- Does not use UI5 client-side hash-routing syntax (`{param}`, `:opt:`, `*rest*`); `mountPath` uses Express 5 / `path-to-regexp` v9 syntax.
- Does not support multiple handler modules per route or persist state across restarts.
- Does not proxy to a real backend (use `ui5-middleware-simpleproxy` or `fiori-tools-proxy`).

---

## Configuration

| Key                  | Type               | Required | Default             | Description                                                                                         |
| -------------------- | ------------------ | -------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| `routes`             | `WebSocketRoute[]` | yes      | —                   | Mounted WebSocket routes, matched in declaration order (first match wins).                          |
| `routes[].mountPath` | `string`           | yes      | —                   | Pathname pattern (`path-to-regexp` v9 / Express 5 syntax). Case-sensitive; trailing slash optional. |
| `routes[].handler`   | `string`           | yes      | —                   | Handler module path (`.ts` or `.js`), resolved against the effective root.                          |
| `rootPath`           | `string`           | no       | Project source path | Base directory for `handler` paths (`"."` = project root; required for `module`-type projects).     |

For the full `rootPath` resolution matrix, parametrized route syntax, startup warnings, and typing `ctx.params`, see **[Configuration & Routing](docs/configuration.md)**.

---

## Handler API

A handler module `default`-exports a `WebSocketHandler<TData, TParams>` (all callbacks are optional and may be `async`):

```typescript
export interface WebSocketHandler<TData = Record<string, unknown>, TParams = RouteParams> {
	onConnect?: (ctx: WebSocketContext<TData, TParams>) => void | Promise<void>;
	onMessage?: (
		ctx: WebSocketContext<TData, TParams>,
		message: InboundMessage, // string (plain) | PcpFrame (pcp)
	) => void | Promise<void>;
	onClose?: (
		ctx: WebSocketContext<TData, TParams>,
		code: number,
		reason: string,
	) => void | Promise<void>;
	onError?: (ctx: WebSocketContext<TData, TParams>, err: unknown) => void | Promise<void>;
}
```

### `WebSocketContext`

`WebSocketContext` is a discriminated union (`PlainWebSocketContext | PcpWebSocketContext`) keyed by `mode`:

| Field       | Type                                                                            | Description                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `mode`      | `"pcp" \| "plain"`                                                              | Negotiated wire mode (fixed per connection). Narrow on this for PCP `send` options.                                               |
| `send`      | plain: `(msg: string) => void`<br>pcp: `(msg: string \| EncodeOptions) => void` | Sends a frame. PCP mode wraps strings in a default frame or calls `encode(options)`.                                              |
| `params`    | `TParams` (default `RouteParams`)                                               | Percent-decoded `mountPath` parameters (`string` or `string[]`).                                                                  |
| `data`      | `TData` (default `Record<string, unknown>`)                                     | Mutable per-connection state bag shared across all callbacks.                                                                     |
| `log`       | `WebSocketLog`                                                                  | Route-scoped logger (`[ws-mock:<mountPath>]`) with `@ui5/logger` v4 levels (`silly`, `verbose`, `perf`, `info`, `warn`, `error`). |
| `ws`        | `WebSocket`                                                                     | Raw `ws` socket instance.                                                                                                         |
| `req`       | `http.IncomingMessage`                                                          | Original HTTP upgrade request (`url`, `headers`, `socket.remoteAddress`).                                                         |
| `close`     | `(code?: number, reason?: string) => void`                                      | Cleanly closes the socket (default code `1000`).                                                                                  |
| `terminate` | `() => void`                                                                    | Hard-kills the socket without a close handshake (client sees `1006`).                                                             |

### Package exports

- **Default:** `wsMock` (UI5 custom middleware factory)
- **PCP codec values:** `SUBPROTOCOL`, `encode`, `decode`, `pcpEscape`, `pcpUnescape`
- **Types:** `WebSocketHandler`, `WebSocketContext`, `PlainWebSocketContext`, `PcpWebSocketContext`, `WebSocketLog`, `WebSocketMode`, `InboundMessage`, `PcpFrame`, `RouteParams`, `WebSocketRoute`, `WebSocketMiddlewareConfiguration`, `EncodeOptions`, `DecodeResult`

See **[Handlers, PCP Wire Layer & Recipes](docs/handlers-and-pcp.md)** for mode narrowing, the standalone PCP codec API, backpressure, and recipes (action routing, typed sessions, broadcasts, periodic push, SAP APC/AMC mocking, latency, and forced disconnects).

---

## Documentation

| Guide                                                            | What it covers                                                                               |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [Configuration & Routing](docs/configuration.md)                 | `rootPath` matrix, `path-to-regexp` v9 patterns, startup warnings, typing `ctx.params`.      |
| [Handlers, PCP & Recipes](docs/handlers-and-pcp.md)              | PCP negotiation, standalone codec API, single-mode guards, lifecycle, backpressure, recipes. |
| [Architecture & Error Handling](docs/architecture-and-errors.md) | Complete error-handling matrix, 3-phase startup hook, coexistence safety, limitations.       |
| [Troubleshooting](docs/troubleshooting.md)                       | Fixes for `404`, `1006`, `1011`, route mismatches, PCP headers, and ESM TypeScript types.    |
| [E2E CLI Validation](test/e2e/README.md)                         | Real `ui5 serve` integration test harness against `@ui5/cli`.                                |

---

## Version compatibility

| `ui5-middleware-ws-mock` | UI5 Tooling `specVersion` | `@ui5/cli` | Node.js |
| ------------------------ | ------------------------- | ---------- | ------- |
| `≥ 0.7.0`                | `4.0`                     | `≥ 4.0.0`  | `≥ 24`  |

> [!NOTE]
> Pre-1.0, public types and configuration shape may change in minor releases (`0.x.0`). Under npm semver, `^0.7.0` and `~0.7.0` resolve to the same range (`>=0.7.0 <0.8.0`). TypeScript is optional for consumers; this package is built with TypeScript `~7.0` and ships standard `.d.ts` declarations.

---

## Contributing

Issues and pull requests are welcome — bug reports, feature ideas, design questions, or field notes. For larger changes, opening an issue first helps align on the approach.

- Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (enforced via `commitlint`).
- Run `npm run check` (formatting, linting, type-checks) and `npm test` (Vitest unit + type-level tests in `test/*.test-d.ts`) before opening a PR.
- Run `npm run validate:package` to verify clean build, tarball contents, independent repacking, isolated TypeScript consumer compilation, and LSP Go to Definition to original `src/*.ts` sources.
- Run `npm run validate:cli` to verify against a real `ui5 serve` instance (see [`test/e2e/README.md`](test/e2e/README.md)).

## Related

- [Specification of the Push Channel Protocol (PCP)](https://community.sap.com/t5/application-development-and-automation-blog-posts/specification-of-the-push-channel-protocol-pcp/ba-p/13137541) — SAP's PCP v1.0 wire-format spec implemented in [`src/pcp.ts`](src/pcp.ts).
- [`ui5-utils-express/lib/hook.js`](https://github.com/ui5-community/ui5-ecosystem-showcase/blob/main/packages/ui5-utils-express/lib/hook.js) — helper used to obtain the underlying HTTP server.
- [`ui5-lib-misc-util` § websocket](https://github.com/wridgeu/ui5-lib-misc-util/blob/main/packages/lib/README.md#websocket) — example UI5 WebSocket client.

## License

MIT. See [LICENSE](LICENSE).

## Credits

> [!NOTE]
> The pattern of hosting a WebSocket endpoint alongside `ui5 serve`, and the technique used to obtain the underlying HTTP server from inside the UI5 tooling lifecycle, originate from prior work by Peter Muessig in the UI5 community ecosystem. This package adds a per-route mock dispatch model with PCP negotiation on top of that foundation.

- [`ui5-middleware-websocket`](https://github.com/ui5-community/ui5-ecosystem-showcase/tree/main/packages/ui5-middleware-websocket) by Peter Muessig — original demonstration of hosting a WebSocket endpoint inside `ui5 serve`.
- [`ui5-utils-express`](https://github.com/ui5-community/ui5-ecosystem-showcase/tree/main/packages/ui5-utils-express) by Peter Muessig — the `lib/hook` helper used to reach the underlying HTTP server.
