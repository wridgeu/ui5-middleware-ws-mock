# Architecture, Error Handling & Limitations

← [Back to README](../README.md)

This guide documents every failure policy, how the middleware hooks `ui5 serve`'s HTTP server under the hood, coexistence guarantees, and known limitations.

- [Error handling matrix](#error-handling-matrix)
- [How it works under the hood](#how-it-works-under-the-hood)
    - [The three phases of startup](#the-three-phases-of-startup)
    - [Why the hook is necessary](#why-the-hook-is-necessary)
    - [UI5 CLI extension packaging](#ui5-cli-extension-packaging)
    - [Coexistence safety](#coexistence-safety)
    - [Tradeoff vs. a standalone WebSocket server](#tradeoff-vs-a-standalone-websocket-server)
- [Limitations](#limitations)

---

## Error handling matrix

Every failure site is caught and logged through the middleware or route-scoped logger (`[ws-mock:<mountPath>]`). Connections remain open unless the handler explicitly closes them.

### Startup & configuration

| Site                                     | Log level | Behavior                                                                                                           |
| ---------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------ |
| Empty `routes` (`[]` or omitted)         | `warn`    | Returns a plain pass-through without hooking `upgrade` or `server.close` (and skips `getSourcePath()`).            |
| Non-array `routes`                       | `error`   | Ignored; treated as empty `routes`.                                                                                |
| Malformed route entry                    | `error`   | Entry without string `mountPath` and `handler` is skipped; other routes still load.                                |
| Non-string `rootPath` (e.g. `rootPath:`) | `error`   | Falls back to the project's source path instead of crashing startup.                                               |
| Handler `import()` / export failure      | `error`   | Logged with absolute file path. Route accepts upgrades and immediately closes with `1011` (`handler unavailable`). |
| Invalid `mountPath` pattern              | `error`   | `path-to-regexp` compile failure; route is disabled (never matches) and excluded from the listening banner.        |
| Duplicate or shadowed `mountPath`        | `warn`    | Route stays registered; earlier route wins (best-effort probe for broader patterns).                               |
| Unscoped `mountPath` (no static prefix)  | `warn`    | Route stays registered; may steal upgrades from other listeners (e.g. livereload).                                 |
| Duplicate parameter name in `mountPath`  | `warn`    | Route stays registered; `path-to-regexp` keeps only the last occurrence.                                           |

### Upgrade & server lifecycle

| Site                                         | Log level | Behavior                                                                                                           |
| -------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------ |
| Unparseable upgrade URL                      | `verbose` | Left unclaimed; answers `404 Not Found` if sole `upgrade` listener, otherwise falls through.                       |
| Malformed `%`-encoding in pathname           | `verbose` | Treated as non-match for that route; continues matching remaining routes / falls through.                          |
| Pre-handshake client error (`wsClientError`) | `warn`    | Replies `400 Bad Request` and destroys the socket.                                                                 |
| `WebSocketServer` `'error'` event            | `error`   | Always-on listener prevents uncaught EventEmitter crash.                                                           |
| Socket already upgraded by another listener  | `error`   | `wss.handleUpgrade` throw is caught so `ui5 serve` survives.                                                       |
| `server.close()` with open clients           | `warn`\*  | Terminates all open mock clients before calling the underlying `server.close()` (`warn` only if terminate throws). |

### Connection & handler runtime

| Site                                    | Log level | `onError` called? | Behavior                                                                                 |
| --------------------------------------- | --------- | ----------------- | ---------------------------------------------------------------------------------------- |
| `ctx.send` on non-open socket           | `warn`    | no                | Skipped (`ws.readyState !== OPEN`).                                                      |
| `ws.send` throws synchronously          | `error`   | no                | Caught; connection stays open.                                                           |
| `ctx.close` / `ctx.terminate` throws    | `warn`    | no                | Caught and logged.                                                                       |
| PCP `ctx.send(EncodeOptions)` empty key | `error`   | yes               | `encode()` throws, caught by callback wrapper; connection stays open.                    |
| Malformed inbound PCP frame (no `\n\n`) | `verbose` | no                | Delivered to `onMessage` as `{ fields: {}, body: raw }`, matching `SapPcpWebSocket`.     |
| Handler sync throw / async rejection    | `error`   | yes               | Caught by callback wrapper; connection stays open.                                       |
| `ws`-level `'error'` event              | `error`   | yes\*             | Always-on listener prevents process crash (\*`onError` waits for `onConnect` to settle). |
| `onError` itself throws / rejects       | `error`   | no                | Logged once; never re-enters `onError`.                                                  |

---

## How it works under the hood

UI5 tooling's custom-middleware API does not expose the underlying Node HTTP server needed to listen for `"upgrade"` events. This middleware obtains it through [`ui5-utils-express/lib/hook`](https://github.com/ui5-community/ui5-ecosystem-showcase/blob/main/packages/ui5-utils-express/lib/hook.js).

### The three phases of startup

1. **Factory invocation (startup):** `@ui5/server` reads `ui5.yaml`, imports the extension's `default` export (`wsMock`), and awaits `wsMock({ log, options, middlewareUtil })`. The factory validates config, compiles `mountPath` patterns, imports handler modules, logs diagnostics, and returns the `hook(...)` middleware.
2. **Mount (before listen):** `@ui5/server` mounts the returned function via `app.use(...)`. Because the hook exposes `handle`, `set`, and `emit`, Express treats it as a sub-app and emits `"mount"` with the parent `app`. The hook captures `app` and wraps `app.listen`.
3. **Listen (server start):** `@ui5/server` calls `app.listen(...)`. The wrapper invokes the original `listen`, grabs the returned `http.Server`, and runs the middleware's callback, which creates `new WebSocketServer({ noServer: true, handleProtocols })` and attaches `server.on("upgrade", ...)`.

### Why the hook is necessary

`@ui5/server`'s `MiddlewareUtil` exposes `getPathname`, `getMimeInfo`, `getProject`, `getDependencies`, and `resourceFactory` — there is no `getServer()` or `getApp()`. Observing Express's mount and listen lifecycle is the only way for a custom middleware to reach the HTTP server.

### UI5 CLI extension packaging

This package is published from the repository root as a UI5 CLI extension (`kind: extension`, `type: server-middleware`, `specVersion: "4.0"`):

- **Root `ui5.yaml`:** `@ui5/project` discovers the extension from the root `ui5.yaml` and loads `middleware.path` (`dist/middleware.js`) directly via dynamic `import()`.
- **No `.ui5/build-manifest.json`:** UI5 build manifests (generated by `ui5 build --create-build-manifest`) apply only to pre-built `kind: project` packages (`application`, `library`, `theme-library`). In `@ui5/project`, a build manifest takes precedence over `ui5.yaml` and describes only a single `kind: project`, so shipping one in an extension package would break root `ui5.yaml` extension discovery.
- **TypeScript declarations & source navigation:** `package.json` publishes `dist/` (compiled ESM `.js`, `.d.ts`, `.d.ts.map`, `.js.map`) alongside `src/` at the package root. Because `dist/` and `src/` remain siblings in the published tarball, every map's `../src/*.ts` target resolves inside the installed package for Go to Definition and debugging.

### Coexistence safety

- **HTTP middleware chain:** The middleware's HTTP handler is a pure pass-through (`next()`), leaving all regular HTTP requests untouched.
- **Upgrade event coexistence:** Multiple listeners can attach to `http.Server`'s `"upgrade"` event. When a request pathname does not match any configured route, this middleware returns with **no side effects** (unless it is the only `"upgrade"` listener, in which case it answers `404 Not Found` so the client does not hang).
- **Static prefix hygiene:** Coexistence relies on every `mountPath` starting with a static prefix (e.g. `/ws/...`). Unscoped patterns such as `/:anything` or `/{*splat}` match from the URL root and can steal upgrades meant for other middleware like `ui5-middleware-livereload`.

### Tradeoff vs. a standalone WebSocket server

| Integrated (`ui5-middleware-ws-mock`)                                  | Standalone Node WS server                       |
| ---------------------------------------------------------------------- | ----------------------------------------------- |
| **Same-origin:** same host & port as the UI (no CORS/cookie friction). | Separate port; may require proxy or CORS setup. |
| **Shared lifecycle:** `npm start` / Ctrl-C manages everything.         | Separate process orchestration.                 |
| **Proxy-friendly:** proxies to `ui5 serve` automatically cover WS.     | Needs separate proxy rules.                     |
| Coupled to `ui5-utils-express/lib/hook` (validated via e2e CLI test).  | Independent of UI5 tooling internals.           |

---

## Limitations

- **No `Origin` check:** Upgrades are accepted from any origin. Fine for `localhost`, but if you run `ui5 serve --accept-remote-connections`, validate `ctx.req.headers.origin` in `onConnect` and close unwanted connections with `ctx.close()`.
- **Handlers are loaded once at startup:** Handler modules are cached by Node's ESM loader for the lifetime of the `ui5 serve` process. Restart `ui5 serve` after editing handlers or `ui5.yaml`, or wrap it in a supervisor (`tsx watch`, `nodemon --watch <handlers-dir>`).
- **One handler module per route:** Compose layered behavior inside the handler module.
- **Path-only matching:** Query strings are not matched; read them from `ctx.req.url`.
- **UI5 Tooling `specVersion: "4.0"`:** Requires `@ui5/cli` ≥ 4.0.0 (uses `middlewareUtil.getProject().getRootPath()` and `getSourcePath()`).
