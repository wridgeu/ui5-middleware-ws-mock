# Configuration & Routing

← [Back to README](../README.md)

This guide covers all `ui5.yaml` configuration options, handler path resolution (`rootPath`), and parametrized `mountPath` matching.

- [Configuration options](#configuration-options)
- [`rootPath` resolution matrix](#rootpath-resolution-matrix)
- [Multiple routes](#multiple-routes)
- [Parametrized mount paths](#parametrized-mount-paths)
    - [Pattern syntax](#pattern-syntax)
    - [Matching rules](#matching-rules)
    - [Startup diagnostics](#startup-diagnostics)
    - [Typing `ctx.params`](#typing-ctxparams)

---

## Configuration options

Configure the middleware under `server.customMiddleware` in `ui5.yaml`:

```yaml
server:
    customMiddleware:
        - name: ui5-middleware-ws-mock
          afterMiddleware: compression
          configuration:
              rootPath: "." # optional
              routes:
                  - mountPath: /ws/echo
                    handler: wsmock/handlers/echo.ts
```

| Key                  | Type               | Required | Default                   | Description                                                                                                            |
| -------------------- | ------------------ | -------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `routes`             | `WebSocketRoute[]` | yes      | —                         | List of WebSocket routes. If omitted or empty, the middleware logs a warning and acts as a no-op pass-through.         |
| `routes[].mountPath` | `string`           | yes      | —                         | Upgrade pathname pattern (`path-to-regexp` v9 / Express 5 syntax). Matched in declaration order, first match wins.     |
| `routes[].handler`   | `string`           | yes      | —                         | Path to the handler module (`.ts` or `.js`), resolved against the effective root. Absolute paths are used as-is.       |
| `rootPath`           | `string`           | no       | UI5 project's source path | Base directory for relative `routes[].handler` paths. Resolved relative to the project root (directory of `ui5.yaml`). |

> [!NOTE]
> The default root comes from `@ui5/project`'s `getSourcePath()`: `webapp/` for `application` projects and `src/` for `library` / `theme-library` projects (honoring `resources.configuration.paths` overrides). `module`-type projects have no single source path, so `rootPath` is required there.

---

## `rootPath` resolution matrix

Assume a project rooted at `<project>/` (the directory containing `ui5.yaml`):

| Configuration                                        | Resolved handler file                     | Best fit                                   |
| ---------------------------------------------------- | ----------------------------------------- | ------------------------------------------ |
| _(omitted)_ + `handler: wsmock/handlers/foo.ts`      | `<project>/webapp/wsmock/handlers/foo.ts` | Handlers kept inside `webapp/` (or `src/`) |
| `rootPath: "."` + `handler: wsmock/handlers/foo.ts`  | `<project>/wsmock/handlers/foo.ts`        | Handlers next to `ui5.yaml`                |
| `rootPath: test/wsmock` + `handler: handlers/foo.ts` | `<project>/test/wsmock/handlers/foo.ts`   | Mocks grouped with test fixtures           |
| `rootPath: /shared/wsmocks` + `handler: foo.ts`      | `/shared/wsmocks/foo.ts`                  | Shared mocks in a monorepo                 |

> [!TIP]
> **Keeping mock handlers out of `ui5 build` output:** `ui5-middleware-ws-mock` itself never enters your app's `ui5 build` output or HTTP runtime, but handler files stored inside `webapp/` are part of your application's source tree and will be copied by `ui5 build`. To keep them out of production builds, place your `wsmock/` folder outside `webapp/` (using `rootPath: "."` or `rootPath: "test/wsmock"`) or exclude them in `ui5.yaml` via `builder.resources.excludes` (e.g. `"/resources/<namespace>/wsmock/**"`, or `"wsmock/**"` without a leading slash for `application` projects).

On Windows, quote absolute paths or use forward slashes in YAML:

```yaml
configuration:
    rootPath: "C:/shared/wsmocks"
```

Run `ui5 serve --verbose` to inspect the resolved root and every absolute handler path at startup:

```text
[ws-mock] resolving handler paths against /abs/path/to/project/webapp
[ws-mock:/ws/foo] handler loaded from wsmock/handlers/foo.ts (/abs/path/to/project/webapp/wsmock/handlers/foo.ts)
[ws-mock] listening for upgrades on: /ws/foo
```

---

## Multiple routes

Multiple routes in the same middleware entry share the resolved root. Each route loads its own handler module:

```yaml
configuration:
    routes:
        - mountPath: /ws/notifications/admin
          handler: wsmock/handlers/admin.ts
        - mountPath: /ws/notifications/:userId
          handler: wsmock/handlers/notifications.ts
```

List more specific patterns before broader ones — matching is **first-match-wins** in declaration order.

---

## Parametrized mount paths

`mountPath` is matched against the HTTP upgrade request's pathname using [`path-to-regexp`](https://github.com/pillarjs/path-to-regexp) v9 (the same syntax Express 5 uses). Extracted values are percent-decoded and exposed on `ctx.params`.

> [!NOTE]
> `mountPath` matches the **server-side request pathname** using `path-to-regexp` (Express) syntax (`:param`, `{...}`, `*splat`). It does **not** use UI5's client-side hash-routing syntax (crossroads.js: `{param}`, `:optional:`, `*rest*`), which never reaches the server.

### Pattern syntax

| Pattern                          | Example pathname       | `ctx.params`                 |
| -------------------------------- | ---------------------- | ---------------------------- |
| `/ws/echo` (literal)             | `/ws/echo`             | `{}`                         |
| `/ws/notifications/:userId`      | `/ws/notifications/42` | `{ userId: "42" }`           |
| `/ws/feed{/:topic}` (optional)   | `/ws/feed`             | `{}`                         |
| `/ws/feed{/:topic}` (optional)   | `/ws/feed/news`        | `{ topic: "news" }`          |
| `/ws/files/*splat` (1+ segments) | `/ws/files/a/b/c`      | `{ splat: ["a", "b", "c"] }` |
| `/ws/files{/*splat}` (0+ segs)   | `/ws/files`            | `{}`                         |

Example handler:

```typescript
// webapp/wsmock/handlers/notifications.ts
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler = {
	onConnect: (ctx) => {
		// Connect to /ws/notifications/42 -> ctx.params.userId === "42"
		ctx.send(`subscribed user ${ctx.params.userId}`);
	},
};

export default handler;
```

### Matching rules

- **`path-to-regexp` v9 strict syntax:**
    - Named parameters (`:userId`) capture one segment as a `string`.
    - Wildcards must be named (`*splat`) and resolve to a `string[]`.
    - Optional segments use braces (`{/:topic}`), not a trailing `?`.
    - Legacy bare `*` and `:opt?` forms are rejected at startup (logged at `error`; that route is disabled).
- **Percent-decoding:** Parameters are decoded with `decodeURIComponent` (`/ws/u/caf%C3%A9` → `{ name: "café" }`). A pathname with invalid percent-encoding (e.g. `%ZZ`) is logged at `verbose` and treated as a non-match.
- **Case-sensitive, trailing slash optional:** `/ws/echo` matches `/ws/echo` and `/ws/echo/`, but not `/WS/ECHO`. (Patterns that end with a trailing slash, such as `/ws/echo/`, do not match a double trailing slash `/ws/echo//`.)
- **Path-only matching:** Query strings are ignored during route matching; read them from `ctx.req.url` inside the handler.
- **First match wins:** Routes are evaluated in declaration order. Unmatched pathnames are passed through to other upgrade listeners (such as livereload); if `ui5-middleware-ws-mock` is the sole upgrade listener, it responds `404 Not Found` so the client fails fast instead of hanging.

### Startup diagnostics

At startup, the middleware inspects the compiled route table and logs warnings (without disabling the routes) for common configuration mistakes:

| Condition                   | Severity | Behavior                                                                                         |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| Invalid `mountPath` syntax  | `error`  | Route is disabled (never matches) and omitted from the `listening for upgrades on:` banner.      |
| Exact duplicate `mountPath` | `warn`   | Earlier route wins; the later entry is shadowed.                                                 |
| Shadowed by earlier pattern | `warn`   | Earlier broader pattern already matches this route's path; reorder more specific routes first.   |
| No leading static segment   | `warn`   | Patterns like `/:kind` or `/{*splat}` claim root upgrades and can steal traffic from livereload. |
| Duplicate parameter name    | `warn`   | `path-to-regexp` keeps only the last occurrence, dropping earlier values.                        |

Each incoming connection also logs the concrete pathname and extracted params at `info`:

```text
[ws-mock:/ws/notifications/:userId] connect (mode=plain) path=/ws/notifications/42 params={"userId":"42"}
```

### Typing `ctx.params`

By default, `ctx.params` has type `RouteParams` (`Partial<Record<string, string | string[]>>`). Indexed reads are `string | string[] | undefined`, so narrow before using as a `string`:

```typescript
if (typeof ctx.params.userId === "string") {
	ctx.send(`hello ${ctx.params.userId}`);
}
```

To avoid narrowing on every read, pass the expected capture shape as the **second** type argument to `WebSocketHandler<TData, TParams>`:

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

interface NotificationParams {
	userId: string;
	topic?: string;
}

const handler: WebSocketHandler<Record<string, unknown>, NotificationParams> = {
	onConnect: (ctx) => {
		ctx.send(`user=${ctx.params.userId} topic=${ctx.params.topic ?? "all"}`);
	},
};

export default handler;
```

Like `TData`, `TParams` is a compile-time assertion (the middleware does not validate it at runtime). Declare optional segments as optional fields (`topic?: string`).
