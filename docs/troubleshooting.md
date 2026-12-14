# Troubleshooting

← [Back to README](../README.md)

Quick answers to common setup, routing, protocol, and TypeScript issues.

- [A handler edit didn't take effect](#a-handler-edit-didnt-take-effect)
- [WebSocket connect fails with `404 Not Found`](#websocket-connect-fails-with-404-not-found)
- [Client disconnects with code `1011`](#client-disconnects-with-code-1011)
- [A parametrized route never connects, or the wrong route answers](#a-parametrized-route-never-connects-or-the-wrong-route-answers)
- [Client disconnects with code `1006`](#client-disconnects-with-code-1006)
- [Handshake fails when the client offers a subprotocol](#handshake-fails-when-the-client-offers-a-subprotocol)
- [Custom `pcp-*` header disappears in PCP mode](#custom-pcp--header-disappears-in-pcp-mode)
- [`Could not find any build manifest in module ui5-middleware-ws-mock`](#could-not-find-any-build-manifest-in-module-ui5-middleware-ws-mock)
- [`Types of parameters 'ctx' and 'ctx' are incompatible`](#types-of-parameters-ctx-and-ctx-are-incompatible)
- [TypeScript can't find this package's types](#typescript-cant-find-this-packages-types)

---

## A handler edit didn't take effect

Handler modules are imported once at server startup and cached in Node's ESM loader for the process lifetime. Restart `ui5 serve`, or run it under a file-watching supervisor (such as `nodemon --watch webapp/wsmock --exec "ui5 serve"` or `tsx watch`). Note that `ui5-middleware-livereload` only reloads the browser and does not restart `ui5 serve`.

---

## WebSocket connect fails with `404 Not Found`

No configured route matched the upgrade request's pathname, and no other `"upgrade"` listener was registered on the server, so the middleware returned `404` instead of letting the client hang.

Check:

- Compare the client URL with the `[ws-mock] listening for upgrades on:` startup log.
- Matching is **case-sensitive** (`/WS/echo` will not match `/ws/echo`).
- Paths starting with `//` are matched literally.
- If another upgrade listener is present (e.g. livereload or a second `ui5-middleware-ws-mock` entry), unmatched upgrades are passed through without a `404`.

---

## Client disconnects with code `1011`

The handler module failed to load at startup (syntax error, broken import, missing `default` export, or a non-object `default` export such as a function).

The middleware accepts the upgrade and immediately closes with `1011 Internal Server Error` (`handler unavailable`). Check the `error` log printed at server startup — it includes the exact absolute file path the middleware tried to import. Fix the handler and restart `ui5 serve`.

---

## A parametrized route never connects, or the wrong route answers

Check the startup log for these diagnostics:

1. **`invalid mountPath pattern; route disabled`:** `path-to-regexp` v9 rejects legacy `:opt?` and bare `*` forms. Use `{/:opt}` and named `*splat` instead.
2. **`mountPath is unreachable`:** Matching is first-match-wins in declaration order. Place specific routes before broader ones (`/ws/exact` before `/ws/:kind`).
3. **`duplicate parameter name(s)`:** Only the last occurrence of a repeated param name is kept.
4. **Case mismatch (not logged):** Matching is case-sensitive, so `/WS/echo` does not match `/ws/echo`.

Each connection's `info` log prints the matched `path=...` and `params=...` to help verify which route answered. See [Configuration & Routing](configuration.md#parametrized-mount-paths).

---

## Client disconnects with code `1006`

Close code `1006` means the TCP connection dropped without a WebSocket close frame. Common causes:

- The handler called `ctx.terminate()`.
- The `ui5 serve` process exited or restarted.
- An uncaught exception was thrown inside a raw listener you attached directly to `ctx.ws.on(...)` (the middleware wraps `onConnect`/`onMessage`/`onClose`/`onError`, not custom listeners attached directly to `ctx.ws`).

---

## Handshake fails when the client offers a subprotocol

Only `v10.pcp.sap.com` is recognized. Any other offered subprotocol receives no echo from the server, causing the client to fail its own handshake per RFC 6455 §4.2.2. Plain `WebSocket` clients that offer no subprotocol connect normally in `"plain"` mode.

---

## Custom `pcp-*` header disappears in PCP mode

`pcp-*` is a reserved prefix in the SAP PCP v1.0 specification. `encode()` silently drops any key starting with `pcp-` from `EncodeOptions.fields`. Set the two reserved headers via the dedicated `action` and `bodyType` options, and avoid the `pcp-` prefix for application headers.

---

## `Could not find any build manifest in module ui5-middleware-ws-mock`

This `verbose` log line from `@ui5/project` (`verb graph:Module`) is **normal and expected** when running `ui5 serve --verbose`, `ui5 build --verbose`, or `ui5 tree --verbose`.

UI5 build manifests (`.ui5/build-manifest.json`) only apply to pre-built `kind: project` packages (`application`, `library`, `theme-library`). For every module in the dependency graph, `@ui5/project` checks for a build manifest first and then falls back to `ui5.yaml`, where it discovers `ui5-middleware-ws-mock` as a `kind: extension` / `type: server-middleware` package (confirmed by the following verbose line `Module ui5-middleware-ws-mock contains extension ui5-middleware-ws-mock`).

---

## `Types of parameters 'ctx' and 'ctx' are incompatible`

Writing `onConnect: (ctx: PcpWebSocketContext) => …` on a `WebSocketHandler` fails type-checking because function-property parameters are checked contravariantly under `strictFunctionTypes` — a callback that only accepts `PcpWebSocketContext` cannot satisfy a contract that may pass a `PlainWebSocketContext`.

Use an early-return guard (`if (ctx.mode !== "pcp") { ctx.close(1008, ...); return; }`) or a TypeScript `asserts` helper instead. See [Asserting a single mode](handlers-and-pcp.md#asserting-a-single-mode).

---

## TypeScript can't find this package's types

This package is published **ESM-only** (`dist/index.d.ts` is exposed under `exports["."].types` / `default`, with no `require` condition or `.d.cts` shadow). In legacy CommonJS resolution contexts (`"module": "commonjs"` / `"moduleResolution": "node10"`, or older TypeScript versions under `"node16"` / `"nodenext"` without `"type": "module"`), a plain `import type` may fail to resolve.

Three fixes:

1. **Per-import override:**
    ```typescript
    import type { WebSocketHandler } from "ui5-middleware-ws-mock" with {
    	"resolution-mode": "import",
    };
    ```
2. **Use ESM in the consuming project:** Set `"type": "module"` in `package.json` and `"module": "nodenext"` / `"moduleResolution": "nodenext"` in `tsconfig.json`.
3. **Bundler resolution:** Set `"moduleResolution": "bundler"` if you use a bundler (Vite, esbuild, etc.).
