// End-to-end validation that the middleware works under a given @ui5/cli version.
//
// Why this exists: the unit suite (test/middleware.test.ts) drives the factory
// with a structural stand-in for the UI5 tooling harness. It proves the
// middleware's own logic but never boots a real `ui5 serve`, so it cannot catch
// a break in the runtime contract the tooling provides (the factory params, the
// specVersion acceptance, or the `ui5-utils-express` hook that reaches the HTTP
// server). This harness closes that gap: it installs the packed middleware next
// to a real @ui5/cli, boots the server, and exercises the WebSocket wire.
//
// It is deliberately CLI-version agnostic: point UI5_CLI_VERSION at any release or
// dist-tag. The middleware declares no @ui5/* dependency (the host provides the
// runtime), so the version under test lives here, not in package.json.
//
// Usage: node test/e2e/run-cli-validation.mjs
//   UI5_CLI_VERSION  npm version/dist-tag to install (default: latest)
//   KEEP_TMP=1       leave the temp app in place for inspection

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket } from "ws";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const FIXTURE = join(HERE, "app");
const CLI_VERSION = process.env.UI5_CLI_VERSION ?? "latest";
const KEEP_TMP = process.env.KEEP_TMP === "1";
const READY_TIMEOUT_MS = 90_000;
const IS_WINDOWS = process.platform === "win32";
function resolveNpmJsCli() {
	const fromEnv = process.env.npm_execpath;
	if (fromEnv && /\.[cm]?js$/i.test(fromEnv) && existsSync(fromEnv)) return fromEnv;
	const bundled = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
	return existsSync(bundled) ? bundled : null;
}

function runNpm(args, opts = {}) {
	const npmCli = resolveNpmJsCli();
	const res = npmCli
		? spawnSync(process.execPath, [npmCli, ...args], { stdio: "inherit", ...opts })
		: spawnSync(IS_WINDOWS ? "npm.cmd" : "npm", args, {
				stdio: "inherit",
				shell: IS_WINDOWS,
				...opts,
			});
	if (res.status !== 0) {
		throw new Error(`npm ${args.join(" ")} exited with ${res.status ?? res.signal}`);
	}
	return res;
}

// Pack the middleware from the repo root into `dir`, returning the tarball path.
function packMiddleware(dir) {
	const npmCli = resolveNpmJsCli();
	const args = ["pack", "--pack-destination", dir, "--json"];
	const res = npmCli
		? spawnSync(process.execPath, [npmCli, ...args], { cwd: REPO_ROOT, encoding: "utf8" })
		: spawnSync(IS_WINDOWS ? "npm.cmd" : "npm", args, {
				cwd: REPO_ROOT,
				shell: IS_WINDOWS,
				encoding: "utf8",
			});
	if (res.status !== 0) {
		process.stderr.write(res.stderr ?? "");
		throw new Error(`npm pack failed with ${res.status}`);
	}
	const filename = JSON.parse(res.stdout)[0].filename;
	return join(dir, filename);
}

async function loadProjectGraph(cwd) {
	const requireFromApp = createRequire(join(cwd, "package.json"));
	const graphEntry = requireFromApp.resolve("@ui5/project/graph");
	const { graphFromPackageDependencies } = await import(pathToFileURL(graphEntry).href);
	return graphFromPackageDependencies({ cwd });
}
function runUi5(cwd, args) {
	const ui5Bin = join(cwd, "node_modules", "@ui5", "cli", "bin", "ui5.cjs");
	const res = spawnSync(process.execPath, [ui5Bin, ...args], { cwd, encoding: "utf8" });
	if (res.status !== 0) {
		throw new Error(
			`ui5 ${args.join(" ")} exited with ${res.status ?? res.signal}\n${res.stdout}\n${res.stderr}`,
		);
	}
	return res;
}

// Boot `ui5 serve` in `cwd`; resolve with { child, url } once it reports ready.
function bootServer(cwd) {
	const ui5Bin = join(cwd, "node_modules", "@ui5", "cli", "bin", "ui5.cjs");
	const child = spawn(process.execPath, [ui5Bin, "serve", "--port", "0"], {
		cwd,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let buffer = "";
	return new Promise((resolveReady, rejectReady) => {
		const timer = setTimeout(() => {
			stopServer(child);
			rejectReady(
				new Error(`server did not become ready within ${READY_TIMEOUT_MS}ms\n${buffer}`),
			);
		}, READY_TIMEOUT_MS);
		const onData = (chunk) => {
			buffer += chunk.toString();
			const match = buffer.match(/URL:\s*(http:\/\/[^\s]+)/);
			if (match && /Server started/.test(buffer)) {
				clearTimeout(timer);
				resolveReady({ child, url: match[1] });
			}
		};
		child.stdout.on("data", onData);
		child.stderr.on("data", onData);
		child.once("exit", (code) => {
			clearTimeout(timer);
			rejectReady(new Error(`server exited early (code ${code})\n${buffer}`));
		});
	});
}

function stopServer(child) {
	if (!child || child.exitCode !== null) return;
	if (IS_WINDOWS) {
		spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
	} else {
		child.kill("SIGTERM");
	}
}

// Rejects after EVENT_TIMEOUT_MS so a server that never answers (e.g. the middleware
// failed to attach to the HTTP server) fails the check instead of hanging the run.
const EVENT_TIMEOUT_MS = 5_000;
function nextEvent(ws, event) {
	return new Promise((res, rej) => {
		const timer = setTimeout(
			() => rej(new Error(`no "${event}" within ${EVENT_TIMEOUT_MS}ms`)),
			EVENT_TIMEOUT_MS,
		);
		ws.once(event, (value) => {
			clearTimeout(timer);
			res(value);
		});
		ws.once("error", (err) => {
			clearTimeout(timer);
			rej(err);
		});
	});
}

// Runs one assertion; a thrown error or timeout is recorded as a failed check.
async function attempt(name, fn) {
	try {
		await fn();
	} catch (err) {
		check(name, false, String(err?.message ?? err));
	}
}

async function assertPlainEcho(wsBase) {
	const ws = new WebSocket(`${wsBase}/ws/echo`);
	// Arm the first-message waiter before "open": the handler greets from onConnect and
	// the frame can arrive in the same read as the handshake response.
	const greeting = nextEvent(ws, "message");
	await nextEvent(ws, "open");
	const hello = String(await greeting);
	ws.send("ping");
	const echo = String(await nextEvent(ws, "message"));
	ws.close();
	return check(
		"plain /ws/echo",
		hello === "HELLO" && echo === "echo:ping",
		`hello=${hello} echo=${echo}`,
	);
}

async function assertParams(wsBase) {
	const ws = new WebSocket(`${wsBase}/ws/notify/42`);
	const first = nextEvent(ws, "message");
	await nextEvent(ws, "open");
	const msg = String(await first);
	ws.close();
	return check("params /ws/notify/:userId", msg === "subscribed:42", `msg=${msg}`);
}

async function assertHttpPassthrough(httpBase) {
	const res = await fetch(`${httpBase}/index.html`, {
		signal: AbortSignal.timeout(EVENT_TIMEOUT_MS),
	});
	const body = await res.text();
	const ok = res.status === 200 && body.includes("ws-mock CLI validation fixture");
	return check("http GET /index.html", ok, `status=${res.status}`);
}

async function assertPcp(wsBase) {
	const ws = new WebSocket(`${wsBase}/ws/echo`, ["v10.pcp.sap.com"]);
	const greeting = nextEvent(ws, "message");
	await nextEvent(ws, "open");
	const negotiated = ws.protocol;
	const frame = String(await greeting);
	ws.send("pcp-action:MESSAGE\npcp-body-type:text\n\nping");
	const reply = String(await nextEvent(ws, "message"));
	ws.close();
	const expectedGreeting = "pcp-action:MESSAGE\npcp-body-type:text\n\nHELLO";
	const expectedReply = "pcp-action:MESSAGE\npcp-body-type:text\n\necho:ping";
	const ok =
		negotiated === "v10.pcp.sap.com" && frame === expectedGreeting && reply === expectedReply;
	return check(
		"pcp negotiation & echo",
		ok,
		`proto=${negotiated} greeting=${JSON.stringify(frame)} reply=${JSON.stringify(reply)}`,
	);
}

const failures = [];
function check(name, pass, detail) {
	console.log(`${pass ? "PASS" : "FAIL"}  ${name}  -- ${detail}`);
	if (!pass) failures.push(name);
	return pass;
}

async function main() {
	console.log(`[cli-validation] @ui5/cli version under test: ${CLI_VERSION}`);
	console.log(`[cli-validation] node ${process.version}`);

	// Build and pack via prepack from the repo root.
	const tmp = mkdtempSync(join(tmpdir(), "wsmock-cli-"));
	const app = join(tmp, "app");
	try {
		cpSync(FIXTURE, app, { recursive: true });
		const tarball = packMiddleware(tmp);

		console.log(
			`[cli-validation] installing @ui5/cli@${CLI_VERSION} + packed middleware into ${app}`,
		);
		// Save to devDependencies (not --no-save): UI5 tooling discovers a custom
		// middleware extension from the project's declared dependencies, so a
		// package present only in node_modules is reported as "not found".
		runNpm(
			[
				"install",
				"--save-dev",
				"--no-audit",
				"--no-fund",
				`@ui5/cli@${CLI_VERSION}`,
				tarball,
			],
			{ cwd: app },
		);

		const installed = JSON.parse(
			readFileSync(join(app, "node_modules", "@ui5", "cli", "package.json"), "utf8"),
		).version;
		console.log(`[cli-validation] resolved @ui5/cli to ${installed}`);

		await attempt("@ui5/project native extension discovery", async () => {
			const graph = await loadProjectGraph(app);
			const ext = graph.getExtension("ui5-middleware-ws-mock");
			const asProject = graph.getProject("ui5-middleware-ws-mock");
			const mwFn = ext ? await ext.getMiddleware() : null;
			const ok =
				ext?.getKind() === "extension" &&
				ext?.getType() === "server-middleware" &&
				ext?.getSpecVersion().toString() === "4.0" &&
				ext?.getName() === "ui5-middleware-ws-mock" &&
				asProject === undefined &&
				typeof mwFn === "function";
			check(
				"@ui5/project native extension discovery",
				ok,
				ok
					? `kind=${ext.getKind()} type=${ext.getType()} specVersion=${ext.getSpecVersion()} middleware=function`
					: `ext=${ext?.getName() ?? "none"} kind=${ext?.getKind()} type=${ext?.getType()} project=${asProject?.getName() ?? "none"}`,
			);
		});

		await attempt("ui5 build consumer coexistence", () => {
			runUi5(app, ["build", "--dest", join(tmp, "dist-app")]);
			check("ui5 build consumer coexistence", true, "consumer app built cleanly");
		});

		const { child, url } = await bootServer(app);
		const httpBase = url.replace(/\/$/, "");
		const wsBase = httpBase.replace(/^http/, "ws");
		console.log(`[cli-validation] server ready at ${url}`);
		try {
			await attempt("http GET /index.html", () => assertHttpPassthrough(httpBase));
			await attempt("plain /ws/echo", () => assertPlainEcho(wsBase));
			await attempt("params /ws/notify/:userId", () => assertParams(wsBase));
			await attempt("pcp negotiation & echo", () => assertPcp(wsBase));
		} finally {
			stopServer(child);
		}

		// Discriminating negative check: replacing ui5.yaml with comment-only text
		// containing the same tokens must NOT be discovered by @ui5/project.
		await attempt("negative control: commented-out ui5.yaml rejected", async () => {
			const installedYaml = join(app, "node_modules", "ui5-middleware-ws-mock", "ui5.yaml");
			writeFileSync(
				installedYaml,
				[
					'# specVersion: "4.0"',
					"# metadata:",
					"#   name: ui5-middleware-ws-mock",
					"# kind: extension",
					"# type: server-middleware",
					"# middleware:",
					"#   path: dist/middleware.js",
					"",
				].join("\n"),
			);
			const graph = await loadProjectGraph(app);
			const ext = graph.getExtension("ui5-middleware-ws-mock");
			check(
				"negative control: commented-out ui5.yaml rejected",
				ext === undefined,
				ext === undefined
					? "@ui5/project ignored commented-out extension metadata"
					: `unexpectedly discovered extension ${ext.getName()}`,
			);
		});
	} finally {
		if (KEEP_TMP) {
			console.log(`[cli-validation] KEEP_TMP set; left temp app at ${app}`);
		} else {
			// Retries cover Windows holding the directory briefly after the server exits.
			rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
		}
	}

	if (failures.length > 0) {
		console.error(`\n[cli-validation] FAILED: ${failures.join(", ")}`);
		process.exit(1);
	}
	console.log(`\n[cli-validation] all checks passed under @ui5/cli ${CLI_VERSION}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
