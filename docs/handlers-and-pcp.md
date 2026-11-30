# Handlers, PCP Wire Layer & Recipes

← [Back to README](../README.md)

This guide covers subprotocol negotiation, the standalone PCP v1.0 codec API, mode narrowing, backpressure, and common handler patterns (including SAP APC / AMC mocking).

- [Wire layer: Plain WebSocket vs. SAP PCP v1.0](#wire-layer-plain-websocket-vs-sap-pcp-v10)
    - [Subprotocol negotiation](#subprotocol-negotiation)
    - [Outbound frames (`ctx.send`)](#outbound-frames-ctxsend)
    - [Inbound frames (`onMessage`)](#inbound-frames-onmessage)
    - [Standalone PCP codec API](#standalone-pcp-codec-api)
- [Asserting a single mode](#asserting-a-single-mode)
- [Callback lifecycle and concurrency](#callback-lifecycle-and-concurrency)
- [Backpressure and payload limits](#backpressure-and-payload-limits)
- [Handler recipes](#handler-recipes)
    - [Named-message dispatch ("action routing")](#named-message-dispatch-action-routing)
    - [Stateful per-connection handlers (`ctx.data` and `WeakMap`)](#stateful-per-connection-handlers-ctxdata-and-weakmap)
    - [Shared state across connections (broadcast)](#shared-state-across-connections-broadcast)
    - [Periodic push](#periodic-push)
    - [Mocking SAP APC scenarios (stateful vs. stateless)](#mocking-sap-apc-scenarios-stateful-vs-stateless)
    - [Simulating backend latency](#simulating-backend-latency)
    - [Forcing disconnects for retry testing](#forcing-disconnects-for-retry-testing)

---

## Wire layer: Plain WebSocket vs. SAP PCP v1.0

The middleware operates strictly at the transport layer:

- **Plain WebSocket (`ctx.mode === "plain"`):** Frames pass through as raw UTF-8 strings.
- **SAP PCP v1.0 (`ctx.mode === "pcp"`):** Frames are framed per the [SAP PCP v1.0 specification](https://community.sap.com/t5/application-development-and-automation-blog-posts/specification-of-the-push-channel-protocol-pcp/ba-p/13137541), byte-compatible with `sap.ui.core.ws.SapPcpWebSocket`. Inbound frames are decoded into `{ fields, body }`.

In either mode, payload semantics (JSON, base64, CSV, opaque text, custom envelopes) are completely up to your handler.

### Subprotocol negotiation

Negotiation is **per connection**, not per route. The same `mountPath` can serve plain and PCP clients concurrently.

The middleware configures `WebSocketServer` with:

```typescript
new WebSocketServer({
	noServer: true,
	handleProtocols: (protocols) => (protocols.has("v10.pcp.sap.com") ? "v10.pcp.sap.com" : false),
});
```

- Client offers `v10.pcp.sap.com` → server echoes it → `ctx.mode === "pcp"`.
- Client offers no subprotocol → no subprotocol echoed → `ctx.mode === "plain"`.
- Client offers only an unrecognized subprotocol → no echo returned → client fails its own handshake per RFC 6455 §4.2.2.

`ctx.mode` is fixed for the lifetime of the connection.

### Outbound frames (`ctx.send`)

`WebSocketContext` is a discriminated union (`PlainWebSocketContext | PcpWebSocketContext`) narrowed by `ctx.mode`:

```typescript
// Valid in both modes:
ctx.send("HELLO");

// Valid only after narrowing to PCP mode:
if (ctx.mode === "pcp") {
	ctx.send({
		action: "EVENT",
		bodyType: "text",
		fields: { correlationId: "abc" },
		body: "payload",
	});
}
```

- **Plain mode:** Writes the string verbatim via `ws.send`.
- **PCP mode (string):** Wraps the string in a default frame (`pcp-action:MESSAGE`, `pcp-body-type:text`).
- **PCP mode (`EncodeOptions`):** Calls `encode(options)` internally and sends the resulting wire string.
- **Binary PCP payloads:** Base64-encode the bytes and set `bodyType: "binary"`:

    ```typescript
    if (ctx.mode === "pcp") {
    	ctx.send({ bodyType: "binary", body: someBuffer.toString("base64") });
    }
    ```

- **Raw escape hatch:** For wire formats the public encoder does not cover, call `ctx.ws.send(rawWireString)` directly.

### Inbound frames (`onMessage`)

`InboundMessage` is `string | PcpFrame` (where `PcpFrame` is an alias for `DecodeResult`):

```typescript
export interface DecodeResult {
	fields: Record<string, string>; // includes pcp-action, pcp-body-type, and custom fields
	body: string; // raw body bytes as UTF-8
}
```

Narrow with `typeof message === "string"` (or `ctx.mode === "plain"`) before accessing `message.fields` / `message.body`.

### Standalone PCP codec API

The PCP v1.0 codec in [`src/pcp.ts`](../src/pcp.ts) is re-exported from the package root for tests, fixtures, or fan-out workers that do not have a `WebSocketContext`:

```typescript
import {
	SUBPROTOCOL,
	encode,
	decode,
	pcpEscape,
	pcpUnescape,
	type EncodeOptions,
	type DecodeResult,
} from "ui5-middleware-ws-mock";
```

| Export               | Signature                             | Description                                                                                                       |
| -------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `SUBPROTOCOL`        | `"v10.pcp.sap.com"`                   | WebSocket subprotocol identifier for PCP v1.0.                                                                    |
| `encode(options?)`   | `(options?: EncodeOptions) => string` | Encodes a PCP wire string (`pcp-action`, `pcp-body-type`, custom fields, `\n\n`, body). Throws on empty key `""`. |
| `decode(text)`       | `(text: string) => DecodeResult`      | Parses a PCP wire string into `{ fields, body }`. Missing `\n\n` returns `{ fields: {}, body: text }`.            |
| `pcpEscape(value)`   | `(value: string) => string`           | Escapes `\`, `:`, and LF (newline) to `\\`, `\:`, and `\n`.                                                       |
| `pcpUnescape(value)` | `(value: string) => string`           | Single-pass unescape of `\\`, `\:`, and `\n` (to LF).                                                             |

`EncodeOptions` fields:

| Property   | Type                                  | Default     | Notes                                                                             |
| ---------- | ------------------------------------- | ----------- | --------------------------------------------------------------------------------- |
| `action`   | `string`                              | `"MESSAGE"` | Emitted as `pcp-action`.                                                          |
| `bodyType` | `"text" \| "binary" \| (string & {})` | `"text"`    | Emitted as `pcp-body-type`.                                                       |
| `fields`   | `Record<string, string>`              | `{}`        | Application headers. Keys starting with `pcp-` are silently ignored; `""` throws. |
| `body`     | `string`                              | `""`        | Raw body string after the `\n\n` separator.                                       |

---

## Asserting a single mode

When a route only serves one mode (for example, a PCP-only endpoint), avoid repeating `if (ctx.mode === "pcp")` at every send site by narrowing once at the top of the callback.

**Option 1: Early-return guard (recommended)**

Closing the socket makes the rejection visible to the client (a bare `throw` would only log and leave the socket open):

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler = {
	onConnect: (ctx) => {
		if (ctx.mode !== "pcp") {
			ctx.log.warn(`rejecting non-PCP client (mode=${ctx.mode})`);
			ctx.close(1008, "route requires PCP subprotocol"); // 1008 = Policy Violation
			return;
		}
		// ctx is narrowed to PcpWebSocketContext here
		ctx.send({ action: "HELLO", body: "" });
	},
};

export default handler;
```

**Option 2: Reusable TypeScript `asserts` helper**

```typescript
import type {
	PcpWebSocketContext,
	WebSocketContext,
	WebSocketHandler,
} from "ui5-middleware-ws-mock";

function assertPcp(ctx: WebSocketContext): asserts ctx is PcpWebSocketContext {
	if (ctx.mode !== "pcp") {
		ctx.close(1008, "route requires PCP subprotocol");
		throw new Error(`expected PCP route, got mode=${ctx.mode}`);
	}
}

const handler: WebSocketHandler = {
	onConnect: (ctx) => {
		assertPcp(ctx);
		ctx.send({ action: "HELLO", body: "" });
	},
};

export default handler;
```

> [!WARNING]
> Do not cast `ctx as PcpWebSocketContext`. If a plain client connects, plain mode's `ctx.send` expects a `string` and will pass the options object straight to `ws.send`, transmitting `[object Object]` instead of failing cleanly. For why `onConnect: (ctx: PcpWebSocketContext) => …` does not compile, see [Troubleshooting](troubleshooting.md#types-of-parameters-ctx-and-ctx-are-incompatible).

---

## Callback lifecycle and concurrency

- All four callbacks (`onConnect`, `onMessage`, `onClose`, `onError`) are optional and may be `async`.
- **`onConnect` runs first.** `onMessage`, `onClose`, and socket-error `onError` wait until `onConnect` settles, so an `async onConnect` can safely initialize `ctx.data` before any message is processed. (An `onConnect` that never settles will hold those callbacks back.)
- **Inbound frames run concurrently.** Once `onConnect` has settled, `async onMessage` calls are dispatched as frames arrive (not queued serially), and `onClose` does not wait for in-flight `onMessage` promises.
- **No `onMessage` defined:** Inbound frames are dropped with a `verbose` log.
- **`onError`:** Invoked after `ctx.log.error` whenever a callback throws/rejects, PCP `ctx.send` fails in `encode()`, or the underlying `ws` socket emits `'error'`. A throw from `onError` itself is logged once and does not re-enter `onError`.

---

## Backpressure and payload limits

- **Backpressure:** The middleware does not throttle outbound frames. For periodic push or fan-out handlers, check `ctx.ws.bufferedAmount` and skip ticks when a slow client falls behind:

    ```typescript
    import type { WebSocketHandler } from "ui5-middleware-ws-mock";

    const handler: WebSocketHandler = {
    	onConnect: (ctx) => {
    		const timer = setInterval(() => {
    			if (ctx.ws.bufferedAmount > 1_000_000) return; // ~1 MiB unsent
    			ctx.send(`tick at ${Date.now()}`);
    		}, 100);
    		ctx.ws.on("close", () => clearInterval(timer));
    	},
    };

    export default handler;
    ```

- **`maxPayload` default:** Inbound frames larger than `ws`'s default 100 MiB ceiling are rejected at the WebSocket layer with close code `1009` (`Message Too Big`) before reaching `onMessage`.

---

## Handler recipes

### Named-message dispatch ("action routing")

The middleware does not impose an application-level routing convention. Build one in a few lines on top of `onMessage`:

```typescript
import type { WebSocketContext, WebSocketHandler } from "ui5-middleware-ws-mock";

type Action = (ctx: WebSocketContext, body: string) => void;

const actions: Record<string, Action> = {
	PING: (ctx, body) => reply(ctx, "PONG", body),
	BAR: (ctx, body) => reply(ctx, "BAR_REPLY", body),
};

function reply(ctx: WebSocketContext, action: string, body: string): void {
	if (ctx.mode === "pcp") {
		ctx.send({ fields: { action }, body });
	} else {
		ctx.send(`${action}:${body}`);
	}
}

const handler: WebSocketHandler = {
	onMessage: (ctx, message) => {
		let action: string | undefined;
		let body: string;
		if (typeof message === "string") {
			const idx = message.indexOf(":");
			action = idx >= 0 ? message.slice(0, idx) : message;
			body = idx >= 0 ? message.slice(idx + 1) : "";
		} else {
			action = message.fields.action;
			body = message.body;
		}
		const fn = action ? actions[action] : undefined;
		if (fn) fn(ctx, body);
		else ctx.log.verbose(`unhandled action=${action ?? "(none)"}`);
	},
};

export default handler;
```

### Stateful per-connection handlers (`ctx.data` and `WeakMap`)

Each connection gets a fresh, empty `ctx.data` object shared across all callbacks and discarded when the connection ends. Parameterize `WebSocketHandler<TData>` to type it without casts:

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler<{ count: number }> = {
	onConnect: (ctx) => {
		ctx.data.count = 0;
		ctx.send("HELLO");
	},
	onMessage: (ctx) => {
		ctx.data.count += 1;
		ctx.send(`count=${ctx.data.count}`);
	},
};

export default handler;
```

`TData` survives `ctx.mode` narrowing and is a compile-time assertion (the bag starts `{}`): initialize required fields in `onConnect` and mark lazily populated fields as optional.

<details>
<summary>Larger example: typed session bag (identity, subscriptions, sequence)</summary>

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

interface Session {
	user: { id: string; roles: string[] };
	subscriptions: Set<string>;
	lastSeq: number;
	pendingAck?: { seq: number; sentAt: number };
}

const handler: WebSocketHandler<Session> = {
	onConnect: (ctx) => {
		const url = new URL(ctx.req.url ?? "/", "http://localhost");
		ctx.data.user = { id: url.searchParams.get("user") ?? "anonymous", roles: ["viewer"] };
		ctx.data.subscriptions = new Set();
		ctx.data.lastSeq = 0;
		ctx.send(`WELCOME ${ctx.data.user.id}`);
	},
	onMessage: (ctx, message) => {
		const body = typeof message === "string" ? message : message.body;
		const [verb, ...rest] = body.split(":");
		if (verb === "SUB") {
			ctx.data.subscriptions.add(rest.join(":"));
			ctx.data.lastSeq += 1;
			ctx.data.pendingAck = { seq: ctx.data.lastSeq, sentAt: Date.now() };
			ctx.send(`ACK ${ctx.data.lastSeq}`);
		}
	},
	onClose: (ctx) => {
		ctx.log.info(`closing ${ctx.data.user.id}: ${ctx.data.subscriptions.size} subscription(s)`);
	},
};

export default handler;
```

</details>

**Alternative (`WeakMap`):** Because `ctx` is a stable object reference for the life of a connection, you can also keep state off `ctx.data` in a module-level `WeakMap<WebSocketContext, T>`; entries are garbage-collected when the connection ends.

### Shared state across connections (broadcast)

```typescript
import type { WebSocketContext, WebSocketHandler } from "ui5-middleware-ws-mock";

const subscribers = new Set<WebSocketContext>();

const handler: WebSocketHandler = {
	onConnect: (ctx) => {
		subscribers.add(ctx);
	},
	onClose: (ctx) => {
		subscribers.delete(ctx);
	},
	onMessage: (_ctx, message) => {
		const body = typeof message === "string" ? message : message.body;
		for (const sub of subscribers) sub.send(`event:${body}`);
	},
};

export default handler;
```

### Periodic push

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler = {
	onConnect: (ctx) => {
		const timer = setInterval(() => {
			ctx.send(`tick at ${Date.now()}`);
		}, 1000);
		ctx.ws.on("close", () => clearInterval(timer));
	},
};

export default handler;
```

### Mocking SAP APC scenarios (stateful vs. stateless)

SAP's ABAP Push Channel (APC) comes in two server-side flavors; both use identical PCP wire framing, so a `sap.ui.core.ws.SapPcpWebSocket` client cannot tell them apart:

- **Stateful APC** (available since AS ABAP 7.50) preserves handler attributes across messages in a non-blocking model. Mock it with [`ctx.data`](#stateful-per-connection-handlers-ctxdata-and-weakmap).
- **Stateless APC** (default) runs each inbound message in its own session and relies on shared memory, DB, or an ABAP Messaging Channel (AMC) for pub/sub fan-out. Mock AMC fan-out with [Shared state across connections](#shared-state-across-connections-broadcast) and [Periodic push](#periodic-push).

References:

- [APC — ABAP Push Channels (ABAP Keyword Documentation)](https://help.sap.com/doc/abapdocu_755_index_htm/7.55/en-US/abenapc.htm)
- [AMC — ABAP Messaging Channels (ABAP Keyword Documentation)](https://help.sap.com/doc/abapdocu_755_index_htm/7.55/en-US/abenamc.htm)

### Simulating backend latency

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler = {
	onMessage: async (ctx, message) => {
		await new Promise((r) => setTimeout(r, 500));
		const body = typeof message === "string" ? message : message.body;
		ctx.send(`ack:${body}`);
	},
};

export default handler;
```

### Forcing disconnects for retry testing

```typescript
import type { WebSocketHandler } from "ui5-middleware-ws-mock";

const handler: WebSocketHandler = {
	onMessage: (ctx, message) => {
		const body = typeof message === "string" ? message : message.body;
		if (body === "DISCONNECT") return ctx.close(1001, "requested"); // clean close
		if (body === "TERMINATE") return ctx.terminate(); // abrupt; client sees 1006
	},
};

export default handler;
```
