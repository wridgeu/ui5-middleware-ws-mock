// Durable consumer-facing package validation.
//
// Proves the published npm artifact works end-to-end for UI5 and TypeScript
// consumers without relying on workspace aliases or repository paths:
//
//   1. Clean `dist/` (preserving `coverage/`) + fresh `npm pack` (exercising
//      `prepack` and verifying stale `dist/` files are wiped).
//   2. Exact tarball contents (no missing `dist/` or `src/`, no stray files, no
//      inapplicable `.ui5/build-manifest.json`).
//   3. Independent repacking of the unpacked tarball (no `tsconfig.json` or git)
//      with byte-for-byte SHA-256 content comparison.
//   4. Isolated `npm install` of the tarball into a temp directory outside the repo.
//   5. Root `ui5.yaml` parity, `dist/middleware.js` entry point, `package.json`
//      entry points / exports, and runtime ESM + `./package.json` resolution.
//   6. Trailing `//# sourceMappingURL=` directives and portable relative POSIX
//      targets on every shipped `.d.ts.map` and `.js.map` inside the package.
//   7. Isolated TypeScript consumer compilation (`NodeNext` with `skipLibCheck: false`,
//      `Bundler`, and CJS with `resolution-mode: "import"`).
//   8. Real TypeScript Language Server (`tsc --lsp -stdio`) Go to Definition from
//      consumer use sites to exact original `src/*.ts` files and declaration lines.
//   9. Negative control: deliberately corrupting a `.d.ts.map` path (`../../src/...`)
//      must fail both the map audit and the LSP Go to Definition check.
//
// Usage: node test/e2e/validate-package.mjs
//   KEEP_TMP=1   leave the temp directory in place for inspection

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const KEEP_TMP = process.env.KEEP_TMP === "1";
const IS_WINDOWS = process.platform === "win32";
const LSP_TIMEOUT_MS = 15_000;

const EXPECTED_TARBALL_FILES = [
	"LICENSE",
	"README.md",
	"dist/index.d.ts",
	"dist/index.d.ts.map",
	"dist/index.js",
	"dist/index.js.map",
	"dist/middleware.d.ts",
	"dist/middleware.d.ts.map",
	"dist/middleware.js",
	"dist/middleware.js.map",
	"dist/pcp.d.ts",
	"dist/pcp.d.ts.map",
	"dist/pcp.js",
	"dist/pcp.js.map",
	"dist/types.d.ts",
	"dist/types.d.ts.map",
	"dist/types.js",
	"dist/types.js.map",
	"package.json",
	"src/index.ts",
	"src/middleware.ts",
	"src/pcp.ts",
	"src/types.ts",
	"ui5.yaml",
].toSorted();

const failures = [];
function check(name, pass, detail) {
	console.log(`${pass ? "PASS" : "FAIL"}  ${name}  -- ${detail}`);
	if (!pass) failures.push(name);
	return pass;
}

function resolveNpmJsCli() {
	const fromEnv = process.env.npm_execpath;
	if (fromEnv && /\.[cm]?js$/i.test(fromEnv) && existsSync(fromEnv)) return fromEnv;
	const bundled = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
	return existsSync(bundled) ? bundled : null;
}

function runNpm(args, opts = {}) {
	const npmCli = resolveNpmJsCli();
	const res = npmCli
		? spawnSync(process.execPath, [npmCli, ...args], { encoding: "utf8", ...opts })
		: spawnSync(IS_WINDOWS ? "npm.cmd" : "npm", args, {
				encoding: "utf8",
				shell: IS_WINDOWS,
				...opts,
			});
	if (res.status !== 0) {
		if (res.stdout) process.stdout.write(res.stdout);
		if (res.stderr) process.stderr.write(res.stderr);
		throw new Error(`npm ${args.join(" ")} exited with ${res.status ?? res.signal}`);
	}
	return res;
}

function resolveTarCommand() {
	if (IS_WINDOWS) {
		const systemTar = join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
		if (existsSync(systemTar)) return systemTar;
	}
	return "tar";
}

function runCommand(cmd, args, opts = {}) {
	const res = spawnSync(cmd, args, { encoding: "utf8", ...opts });
	if (res.status !== 0) {
		if (res.stdout) process.stdout.write(res.stdout);
		if (res.stderr) process.stderr.write(res.stderr);
		throw new Error(`${cmd} ${args.join(" ")} exited with ${res.status ?? res.signal}`);
	}
	return res;
}

function packDir(cwd, destDir) {
	const res = runNpm(["pack", "--pack-destination", destDir, "--json"], { cwd });
	const parsed = JSON.parse(res.stdout);
	const entry = parsed[0];
	return {
		tarball: join(destDir, entry.filename),
		files: entry.files.map((f) => f.path).toSorted(),
	};
}

function realPath(p) {
	return realpathSync.native(p).replace(/^\\\\\?\\/, "");
}

function samePath(a, b) {
	return IS_WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isInside(parentDir, childPath) {
	const p = IS_WINDOWS ? parentDir.toLowerCase() : parentDir;
	const c = IS_WINDOWS ? childPath.toLowerCase() : childPath;
	const rel = relative(p, c);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function toPosix(p) {
	return p.replace(/\\/g, "/");
}

function listFilesRecursive(dir, baseDir = dir) {
	const out = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...listFilesRecursive(full, baseDir));
		} else {
			out.push(toPosix(relative(baseDir, full)));
		}
	}
	return out.toSorted();
}

function hashDirectoryFiles(dir) {
	const files = listFilesRecursive(dir);
	const hashes = new Map();
	for (const rel of files) {
		const digest = createHash("sha256")
			.update(readFileSync(join(dir, rel)))
			.digest("hex");
		hashes.set(rel, digest);
	}
	return hashes;
}

function isPortableRelativePosixPath(value) {
	return (
		typeof value === "string" &&
		!value.includes("\\") &&
		!value.startsWith("/") &&
		!value.startsWith("file:") &&
		!/^[A-Za-z]:/.test(value)
	);
}

function auditSourceMaps(installedPkgDir) {
	const errors = [];
	const distDir = join(installedPkgDir, "dist");
	const distFiles = listFilesRecursive(distDir);

	// Every shipped .d.ts and .js must end with its sibling //# sourceMappingURL directive.
	for (const rel of distFiles) {
		if (!rel.endsWith(".d.ts") && !rel.endsWith(".js")) continue;
		const full = join(distDir, rel);
		const lines = readFileSync(full, "utf8").trimEnd().split(/\r?\n/);
		const lastLine = lines.at(-1) ?? "";
		const expectedRef = `//# sourceMappingURL=${rel.split("/").pop()}.map`;
		if (lastLine !== expectedRef) {
			errors.push(
				`dist/${rel}: expected trailing "${expectedRef}", got ${JSON.stringify(lastLine)}`,
			);
		}
		if (!statSync(`${full}.map`, { throwIfNoEntry: false })?.isFile()) {
			errors.push(`dist/${rel}: sibling map file missing`);
		}
	}

	const mapFiles = distFiles.filter((f) => f.endsWith(".map"));
	if (mapFiles.length === 0) {
		errors.push("no .map files found under dist/");
		return { mapCount: 0, errors };
	}

	for (const rel of mapFiles) {
		const mapPath = join(distDir, rel);
		const mapDir = dirname(mapPath);
		const map = JSON.parse(readFileSync(mapPath, "utf8"));
		if (map.version !== 3) {
			errors.push(`dist/${rel}: expected version 3, got ${map.version}`);
		}
		if (!Array.isArray(map.sources) || map.sources.length === 0) {
			errors.push(`dist/${rel}: missing non-empty sources array`);
			continue;
		}
		const isTypeOnlyJsMap = rel === "types.js.map";
		if (!isTypeOnlyJsMap && (typeof map.mappings !== "string" || map.mappings.length === 0)) {
			errors.push(`dist/${rel}: empty mappings`);
		}
		if (
			map.sourceRoot !== undefined &&
			map.sourceRoot !== "" &&
			!isPortableRelativePosixPath(map.sourceRoot)
		) {
			errors.push(`dist/${rel}: non-portable sourceRoot ${JSON.stringify(map.sourceRoot)}`);
			continue;
		}
		for (let i = 0; i < map.sources.length; i++) {
			const src = map.sources[i];
			if (!isPortableRelativePosixPath(src)) {
				errors.push(`dist/${rel}: non-portable source path ${JSON.stringify(src)}`);
				continue;
			}
			const target = resolve(mapDir, map.sourceRoot || "", src);
			if (!isInside(installedPkgDir, target)) {
				errors.push(
					`dist/${rel}: source ${JSON.stringify(src)} escapes installed package (${target})`,
				);
				continue;
			}
			if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
				errors.push(
					`dist/${rel}: target ${JSON.stringify(src)} is not a real file inside installed package`,
				);
			}
		}
	}

	return { mapCount: mapFiles.length, errors };
}

async function resolveTscExe() {
	const modPath = join(REPO_ROOT, "node_modules", "typescript", "lib", "getExePath.js");
	const { default: getExePath } = await import(pathToFileURL(modPath).href);
	return getExePath({
		fs: await import("node:fs"),
		module: await import("node:module"),
		path: await import("node:path"),
		url: await import("node:url"),
	});
}

function findLineContaining(filePath, needle) {
	const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
	const idx = lines.findIndex((line) => line.includes(needle));
	if (idx === -1) {
		throw new Error(`Could not find ${JSON.stringify(needle)} in ${filePath}`);
	}
	return idx + 1;
}

function findPosition(source, needle, fromLine = 0) {
	const lines = source.split("\n");
	for (let i = fromLine; i < lines.length; i++) {
		const col = lines[i].indexOf(needle);
		if (col !== -1) return { line: i, character: col + 1 };
	}
	throw new Error(`Could not find ${JSON.stringify(needle)} from line ${fromLine}`);
}

async function runLspDefinitions(tscExe, consumerDir, consumerFilePath, consumerSource, queries) {
	const proc = spawn(tscExe, ["--lsp", "-stdio"], {
		cwd: consumerDir,
		stdio: ["pipe", "pipe", "pipe"],
	});
	let stderr = "";
	proc.stderr.on("data", (d) => {
		stderr += d.toString();
	});

	let buf = Buffer.alloc(0);
	const pending = new Map();
	let nextId = 1;

	function send(msg) {
		const json = JSON.stringify(msg);
		proc.stdin.write(`Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`);
	}

	function rejectAllPending(err) {
		for (const entry of pending.values()) {
			entry.reject(err);
		}
		pending.clear();
	}

	proc.once("error", (err) => rejectAllPending(err));
	proc.once("exit", (code, signal) => {
		if (pending.size > 0) {
			rejectAllPending(
				new Error(`LSP exited unexpectedly (code=${code}, signal=${signal})\n${stderr}`),
			);
		}
	});

	function request(method, params) {
		const id = nextId++;
		return new Promise((resolveReq, rejectReq) => {
			const timer = setTimeout(() => {
				pending.delete(id);
				rejectReq(
					new Error(`LSP ${method} timed out after ${LSP_TIMEOUT_MS}ms\n${stderr}`),
				);
			}, LSP_TIMEOUT_MS);
			pending.set(id, {
				resolve: (msg) => {
					clearTimeout(timer);
					resolveReq(msg);
				},
				reject: (err) => {
					clearTimeout(timer);
					rejectReq(err);
				},
			});
			const payload =
				params === undefined
					? { jsonrpc: "2.0", id, method }
					: { jsonrpc: "2.0", id, method, params };
			send(payload);
		});
	}

	proc.stdout.on("data", (chunk) => {
		buf = Buffer.concat([buf, chunk]);
		while (true) {
			const headerEnd = buf.indexOf("\r\n\r\n");
			if (headerEnd === -1) break;
			const header = buf.slice(0, headerEnd).toString("ascii");
			const match = header.match(/Content-Length:\s*(\d+)/i);
			if (!match) break;
			const len = Number(match[1]);
			const total = headerEnd + 4 + len;
			if (buf.length < total) break;
			const body = buf.slice(headerEnd + 4, total).toString("utf8");
			buf = buf.slice(total);
			const msg = JSON.parse(body);
			if (msg.method && msg.id !== undefined) {
				send({ jsonrpc: "2.0", id: msg.id, result: null });
			} else if (msg.id !== undefined && pending.has(msg.id)) {
				const waiter = pending.get(msg.id);
				pending.delete(msg.id);
				if (msg.error) {
					waiter.reject(
						new Error(`LSP error ${msg.error.code}: ${msg.error.message}\n${stderr}`),
					);
				} else {
					waiter.resolve(msg);
				}
			}
		}
	});

	try {
		const rootUri = pathToFileURL(consumerDir).href;
		await request("initialize", {
			processId: process.pid,
			rootUri,
			workspaceFolders: [{ uri: rootUri, name: "consumer" }],
			capabilities: {
				textDocument: {
					definition: { linkSupport: true },
				},
			},
		});
		send({ jsonrpc: "2.0", method: "initialized", params: {} });

		const consumerUri = pathToFileURL(consumerFilePath).href;
		send({
			jsonrpc: "2.0",
			method: "textDocument/didOpen",
			params: {
				textDocument: {
					uri: consumerUri,
					languageId: "typescript",
					version: 1,
					text: consumerSource,
				},
			},
		});

		const results = [];
		for (const query of queries) {
			const res = await request("textDocument/definition", {
				textDocument: { uri: consumerUri },
				position: query.position,
			});
			const locs = Array.isArray(res.result) ? res.result : res.result ? [res.result] : [];
			const mapped = locs.map((loc) => {
				const uri = loc.targetUri ?? loc.uri;
				const range = loc.targetSelectionRange ?? loc.range;
				const fsPath = realPath(fileURLToPath(uri));
				const lineText =
					readFileSync(fsPath, "utf8").split(/\r?\n/)[range.start.line] ?? "";
				return {
					fsPath,
					relFromConsumer: toPosix(relative(consumerDir, fsPath)),
					line: range.start.line + 1,
					col: range.start.character + 1,
					lineText: lineText.trim(),
				};
			});
			results.push({ ...query, locs: mapped });
		}

		await request("shutdown");
		send({ jsonrpc: "2.0", method: "exit" });
		return results;
	} finally {
		if (proc.exitCode === null) {
			const exited = new Promise((resolveExit) => {
				const t = setTimeout(resolveExit, 2_000);
				proc.once("exit", () => {
					clearTimeout(t);
					resolveExit();
				});
			});
			proc.kill();
			await exited;
		}
	}
}

function verifyNavigationResults(results, installedPkgDir, repoRootReal) {
	const errors = [];
	for (const item of results) {
		if (item.locs.length === 0) {
			errors.push(`${item.symbol}: no definition returned`);
			continue;
		}
		const target = item.locs[0];
		if (isInside(repoRootReal, target.fsPath)) {
			errors.push(`${item.symbol}: leaked into workspace repo (${target.fsPath})`);
			continue;
		}
		if (!isInside(installedPkgDir, target.fsPath)) {
			errors.push(`${item.symbol}: resolved outside installed package (${target.fsPath})`);
			continue;
		}
		const expectedFull = realPath(join(installedPkgDir, item.expectedFile));
		if (!samePath(target.fsPath, expectedFull)) {
			errors.push(
				`${item.symbol}: expected ${item.expectedFile}, got ${target.relFromConsumer}`,
			);
			continue;
		}
		if (target.line !== item.expectedLine) {
			errors.push(
				`${item.symbol}: expected line ${item.expectedLine}, got line ${target.line} (${target.lineText})`,
			);
			continue;
		}
		if (!target.lineText.includes(item.expectedSnippet)) {
			errors.push(
				`${item.symbol}: line ${target.line} (${target.lineText}) did not contain ${JSON.stringify(item.expectedSnippet)}`,
			);
		}
	}
	return errors;
}

async function main() {
	console.log(`[validate-package] node ${process.version}`);
	const repoRootReal = realPath(REPO_ROOT);
	const tscExe = await resolveTscExe();
	const tmp = mkdtempSync(join(tmpdir(), "wsmock-pkg-"));

	try {
		// 1. Clean dist + fresh npm pack via prepack (leave coverage/ intact)
		rmSync(join(REPO_ROOT, "dist"), { recursive: true, force: true });
		const staleMarker = join(REPO_ROOT, "dist", "stale-artifact.js");
		mkdirSync(join(REPO_ROOT, "dist"), { recursive: true });
		writeFileSync(staleMarker, "// should be deleted by clean build\n");

		const packOut = join(tmp, "pack");
		mkdirSync(packOut, { recursive: true });
		const { tarball, files: packedFiles } = packDir(REPO_ROOT, packOut);

		const exactFilesMatch =
			packedFiles.length === EXPECTED_TARBALL_FILES.length &&
			packedFiles.every((f, i) => f === EXPECTED_TARBALL_FILES[i]);
		check(
			"clean build & exact tarball contents",
			exactFilesMatch && !existsSync(staleMarker),
			`${packedFiles.length} files packed; stale dist wiped=${!existsSync(staleMarker)}`,
		);
		if (!exactFilesMatch) {
			const missing = EXPECTED_TARBALL_FILES.filter((f) => !packedFiles.includes(f));
			const extra = packedFiles.filter((f) => !EXPECTED_TARBALL_FILES.includes(f));
			console.error(`  missing: ${JSON.stringify(missing)}`);
			console.error(`  extra:   ${JSON.stringify(extra)}`);
		}
		check(
			"no inapplicable .ui5/build-manifest.json shipped",
			!packedFiles.some((f) => f.includes("build-manifest")),
			"extension package uses root ui5.yaml only",
		);

		// 2. Independent repacking of the unpacked tarball (no tsconfig.json / git / devDeps)
		const repackSrc = join(tmp, "repack-src");
		const repackOut = join(tmp, "repack-out");
		const repackVerify = join(tmp, "repack-verify");
		mkdirSync(repackSrc, { recursive: true });
		mkdirSync(repackOut, { recursive: true });
		mkdirSync(repackVerify, { recursive: true });
		runCommand(resolveTarCommand(), ["-xzf", tarball, "-C", repackSrc]);
		const unpackedRoot = join(repackSrc, "package");
		const originalHashes = hashDirectoryFiles(unpackedRoot);
		const { tarball: repackedTarball, files: repackedFiles } = packDir(unpackedRoot, repackOut);
		runCommand(resolveTarCommand(), ["-xzf", repackedTarball, "-C", repackVerify]);
		const repackedHashes = hashDirectoryFiles(join(repackVerify, "package"));
		const repackMatches =
			repackedFiles.length === packedFiles.length &&
			repackedFiles.every((f, i) => f === packedFiles[i]) &&
			repackedHashes.size === originalHashes.size &&
			[...originalHashes.entries()].every(
				([file, hash]) => repackedHashes.get(file) === hash,
			);
		check(
			"independent repack from unpacked tarball",
			repackMatches,
			`${repackedFiles.length} files match original tarball byte-for-byte`,
		);

		// 3. Fresh isolated npm install into a consumer dir outside the workspace
		const consumerPath = join(tmp, "consumer");
		mkdirSync(consumerPath, { recursive: true });
		const consumerDir = realPath(consumerPath);
		writeFileSync(
			join(consumerDir, "package.json"),
			JSON.stringify(
				{
					name: "isolated-wsmock-consumer",
					version: "1.0.0",
					private: true,
					type: "module",
				},
				null,
				2,
			),
		);
		runNpm(["install", "--no-audit", "--no-fund", "--prefer-offline", tarball], {
			cwd: consumerDir,
		});

		const installedPkgDir = realPath(
			join(consumerDir, "node_modules", "ui5-middleware-ws-mock"),
		);
		const isolatedFromRepo =
			isInside(consumerDir, installedPkgDir) && !isInside(repoRootReal, installedPkgDir);
		check("isolated tarball installation", isolatedFromRepo, `installed at ${installedPkgDir}`);

		// 4. Verify root ui5.yaml & middleware entry point + package.json exports
		// Full YAML + schema validation is exercised natively via @ui5/project/graph
		// in test/e2e/run-cli-validation.mjs; here we assert the installed ui5.yaml
		// matches the repo root byte-for-byte, dist/middleware.js exists, and no
		// inapplicable .ui5/build-manifest.json is shipped.
		const repoUi5Yaml = readFileSync(join(REPO_ROOT, "ui5.yaml"));
		const installedUi5Yaml = readFileSync(join(installedPkgDir, "ui5.yaml"));
		const mwFullPath = join(installedPkgDir, "dist", "middleware.js");
		const pkgJson = JSON.parse(readFileSync(join(installedPkgDir, "package.json"), "utf8"));
		const ui5YamlOk =
			installedUi5Yaml.equals(repoUi5Yaml) &&
			statSync(mwFullPath, { throwIfNoEntry: false })?.isFile() &&
			!existsSync(join(installedPkgDir, ".ui5", "build-manifest.json"));
		check(
			"root ui5.yaml & middleware entry point",
			ui5YamlOk,
			`ui5.yaml matches repo root; dist/middleware.js exists=${existsSync(mwFullPath)}`,
		);

		const entryPointsOk =
			existsSync(join(installedPkgDir, pkgJson.main)) &&
			existsSync(join(installedPkgDir, pkgJson.types)) &&
			existsSync(join(installedPkgDir, pkgJson.exports["."].types)) &&
			existsSync(join(installedPkgDir, pkgJson.exports["."].default)) &&
			pkgJson.exports["./package.json"] === "./package.json";
		check(
			"package.json entry points and exports",
			entryPointsOk,
			`main=${pkgJson.main} types=${pkgJson.types} ./package.json exported`,
		);

		// 5. Runtime ESM import + middleware direct import + ./package.json subpath resolve
		const runtimeProbe = [
			`import wsMock, { SUBPROTOCOL, encode, decode, pcpEscape, pcpUnescape } from "ui5-middleware-ws-mock";`,
			`import { pathToFileURL } from "node:url";`,
			`import { join } from "node:path";`,
			`if (typeof wsMock !== "function") throw new Error("default export is not a function");`,
			`if (SUBPROTOCOL !== "v10.pcp.sap.com") throw new Error("unexpected SUBPROTOCOL");`,
			`const wire = encode({ action: "PING", fields: { k: "a:b" }, body: "hi" });`,
			`const dec = decode(wire);`,
			`if (dec.fields["pcp-action"] !== "PING" || dec.fields.k !== "a:b" || dec.body !== "hi") throw new Error("codec roundtrip failed");`,
			`if (pcpUnescape(pcpEscape("a\\\\b:c\\nd")) !== "a\\\\b:c\\nd") throw new Error("escape roundtrip failed");`,
			`const pkgUrl = import.meta.resolve("ui5-middleware-ws-mock/package.json");`,
			`if (!pkgUrl.endsWith("/ui5-middleware-ws-mock/package.json")) throw new Error("bad package.json resolve: " + pkgUrl);`,
			`const mwMod = await import(pathToFileURL(join(process.cwd(), "node_modules/ui5-middleware-ws-mock/dist/middleware.js")).href);`,
			`if (typeof mwMod.default !== "function") throw new Error("ui5.yaml middleware.path default export is not a function");`,
			`console.log("RUNTIME_OK");`,
		].join("\n");
		const runtimeRes = runCommand(
			process.execPath,
			["--input-type=module", "-e", runtimeProbe],
			{
				cwd: consumerDir,
			},
		);
		check(
			"isolated runtime ESM & subpath resolution",
			runtimeRes.stdout.includes("RUNTIME_OK"),
			"default export, PCP codec, ./package.json export, and ui5.yaml middleware entry verified",
		);

		// 6. Audit all shipped .d.ts.map and .js.map files inside the installed package
		const { mapCount, errors: mapErrors } = auditSourceMaps(installedPkgDir);
		check(
			"shipped .d.ts.map and .js.map portability & targets",
			mapErrors.length === 0,
			mapErrors.length === 0
				? `all ${mapCount} map files resolve cleanly inside installed package`
				: mapErrors.join("; "),
		);

		// 7. Isolated TypeScript consumer compilation (NodeNext, bundler, and CJS resolution-mode)
		const consumerTsPath = join(consumerDir, "consumer.ts");
		const consumerSource = [
			`import wsMock, {`,
			`	SUBPROTOCOL,`,
			`	encode,`,
			`	decode,`,
			`	pcpEscape,`,
			`	pcpUnescape,`,
			`	type WebSocketHandler,`,
			`	type WebSocketContext,`,
			`	type PlainWebSocketContext,`,
			`	type PcpWebSocketContext,`,
			`	type WebSocketLog,`,
			`	type WebSocketMode,`,
			`	type PcpFrame,`,
			`	type InboundMessage,`,
			`	type WebSocketRoute,`,
			`	type RouteParams,`,
			`	type WebSocketMiddlewareConfiguration,`,
			`	type EncodeOptions,`,
			`	type DecodeResult,`,
			`} from "ui5-middleware-ws-mock";`,
			``,
			`interface Session { count: number; }`,
			`interface UserParams { userId: string; }`,
			``,
			`const route: WebSocketRoute = { mountPath: "/ws/:userId", handler: "h.ts" };`,
			`const config: WebSocketMiddlewareConfiguration = { routes: [route], rootPath: "." };`,
			``,
			`const handler: WebSocketHandler<Session, UserParams> = {`,
			`	onConnect: (ctx: WebSocketContext<Session, UserParams>) => {`,
			`		ctx.data.count = 0;`,
			`		const log: WebSocketLog = ctx.log;`,
			`		const mode: WebSocketMode = ctx.mode;`,
			`		if (ctx.mode === "pcp") {`,
			`			const pcpCtx: PcpWebSocketContext<Session, UserParams> = ctx;`,
			`			const opts: EncodeOptions = { action: "HELLO", body: SUBPROTOCOL };`,
			`			pcpCtx.send(opts);`,
			`		} else {`,
			`			const plainCtx: PlainWebSocketContext<Session, UserParams> = ctx;`,
			`			plainCtx.send(plainCtx.params.userId);`,
			`		}`,
			`		log.info(mode);`,
			`	},`,
			`	onMessage: (ctx, message: InboundMessage) => {`,
			`		const looseParams: RouteParams = { userId: ctx.params.userId };`,
			`		if (typeof message !== "string") {`,
			`			const frame: PcpFrame = message;`,
			`			const decoded: DecodeResult = decode(encode({ body: frame.body }));`,
			`			ctx.send(pcpUnescape(pcpEscape(decoded.body)));`,
			`		}`,
			`		void looseParams;`,
			`	},`,
			`};`,
			``,
			`void wsMock;`,
			`void config;`,
			`void handler;`,
			``,
		].join("\n");
		writeFileSync(consumerTsPath, consumerSource);

		const tsconfigNodeNext = join(consumerDir, "tsconfig.json");
		writeFileSync(
			tsconfigNodeNext,
			JSON.stringify(
				{
					compilerOptions: {
						target: "ES2023",
						module: "NodeNext",
						moduleResolution: "NodeNext",
						strict: true,
						noEmit: true,
					},
					include: ["consumer.ts"],
				},
				null,
				2,
			),
		);
		runCommand(tscExe, ["--noEmit", "-p", tsconfigNodeNext], { cwd: consumerDir });
		check(
			"isolated TS consumer (NodeNext, skipLibCheck=false)",
			true,
			"tsc --noEmit passed with full declaration checking",
		);

		const tsconfigBundler = join(consumerDir, "tsconfig.bundler.json");
		writeFileSync(
			tsconfigBundler,
			JSON.stringify(
				{
					compilerOptions: {
						target: "ES2023",
						module: "ESNext",
						moduleResolution: "Bundler",
						strict: true,
						noEmit: true,
						skipLibCheck: true,
					},
					include: ["consumer.ts"],
				},
				null,
				2,
			),
		);
		runCommand(tscExe, ["--noEmit", "-p", tsconfigBundler], { cwd: consumerDir });
		check("isolated TS consumer (Bundler)", true, "tsc --noEmit passed with zero errors");

		const consumerCtsPath = join(consumerDir, "consumer.cts");
		writeFileSync(
			consumerCtsPath,
			[
				`import type { WebSocketHandler } from "ui5-middleware-ws-mock" with {`,
				`	"resolution-mode": "import",`,
				`};`,
				`export const h: WebSocketHandler = { onConnect: (ctx) => ctx.send("ok") };`,
				``,
			].join("\n"),
		);
		const tsconfigCjs = join(consumerDir, "tsconfig.cjs.json");
		writeFileSync(
			tsconfigCjs,
			JSON.stringify(
				{
					compilerOptions: {
						target: "ES2023",
						module: "NodeNext",
						moduleResolution: "NodeNext",
						strict: true,
						noEmit: true,
						skipLibCheck: true,
					},
					include: ["consumer.cts"],
				},
				null,
				2,
			),
		);
		runCommand(tscExe, ["--noEmit", "-p", tsconfigCjs], { cwd: consumerDir });
		check(
			"isolated TS consumer (CJS resolution-mode: import)",
			true,
			"documented CJS import type pattern passed tsc --noEmit",
		);

		// 8. Real TypeScript Language Server Go to Definition checks from consumer use sites
		const srcMiddleware = join(installedPkgDir, "src", "middleware.ts");
		const srcTypes = join(installedPkgDir, "src", "types.ts");
		const srcPcp = join(installedPkgDir, "src", "pcp.ts");

		const navQueries = [
			{
				symbol: "wsMock",
				position: findPosition(consumerSource, "wsMock;", 50),
				expectedFile: "src/middleware.ts",
				expectedLine: findLineContaining(
					srcMiddleware,
					"export default async function wsMock(",
				),
				expectedSnippet: "export default async function wsMock(",
			},
			{
				symbol: "WebSocketHandler",
				position: findPosition(consumerSource, "WebSocketHandler<", 25),
				expectedFile: "src/types.ts",
				expectedLine: findLineContaining(srcTypes, "export interface WebSocketHandler"),
				expectedSnippet: "export interface WebSocketHandler",
			},
			{
				symbol: "WebSocketContext",
				position: findPosition(consumerSource, "WebSocketContext<", 27),
				expectedFile: "src/types.ts",
				expectedLine: findLineContaining(srcTypes, "export type WebSocketContext"),
				expectedSnippet: "export type WebSocketContext",
			},
			{
				symbol: "PcpWebSocketContext",
				position: findPosition(consumerSource, "PcpWebSocketContext<", 32),
				expectedFile: "src/types.ts",
				expectedLine: findLineContaining(srcTypes, "export interface PcpWebSocketContext"),
				expectedSnippet: "export interface PcpWebSocketContext",
			},
			{
				symbol: "PlainWebSocketContext",
				position: findPosition(consumerSource, "PlainWebSocketContext<", 36),
				expectedFile: "src/types.ts",
				expectedLine: findLineContaining(
					srcTypes,
					"export interface PlainWebSocketContext",
				),
				expectedSnippet: "export interface PlainWebSocketContext",
			},
			{
				symbol: "RouteParams",
				position: findPosition(consumerSource, "RouteParams =", 42),
				expectedFile: "src/types.ts",
				expectedLine: findLineContaining(srcTypes, "export type RouteParams ="),
				expectedSnippet: "export type RouteParams =",
			},
			{
				symbol: "WebSocketMiddlewareConfiguration",
				position: findPosition(consumerSource, "WebSocketMiddlewareConfiguration =", 24),
				expectedFile: "src/types.ts",
				expectedLine: findLineContaining(
					srcTypes,
					"export interface WebSocketMiddlewareConfiguration",
				),
				expectedSnippet: "export interface WebSocketMiddlewareConfiguration",
			},
			{
				symbol: "SUBPROTOCOL",
				position: findPosition(consumerSource, "SUBPROTOCOL }", 33),
				expectedFile: "src/pcp.ts",
				expectedLine: findLineContaining(srcPcp, "export const SUBPROTOCOL ="),
				expectedSnippet: "export const SUBPROTOCOL =",
			},
			{
				symbol: "EncodeOptions",
				position: findPosition(consumerSource, "EncodeOptions =", 33),
				expectedFile: "src/pcp.ts",
				expectedLine: findLineContaining(srcPcp, "export interface EncodeOptions"),
				expectedSnippet: "export interface EncodeOptions",
			},
			{
				symbol: "DecodeResult",
				position: findPosition(consumerSource, "DecodeResult =", 45),
				expectedFile: "src/pcp.ts",
				expectedLine: findLineContaining(srcPcp, "export interface DecodeResult"),
				expectedSnippet: "export interface DecodeResult",
			},
			{
				symbol: "encode",
				position: findPosition(consumerSource, "encode({", 45),
				expectedFile: "src/pcp.ts",
				expectedLine: findLineContaining(srcPcp, "export function encode("),
				expectedSnippet: "export function encode(",
			},
			{
				symbol: "decode",
				position: findPosition(consumerSource, "decode(encode", 45),
				expectedFile: "src/pcp.ts",
				expectedLine: findLineContaining(srcPcp, "export function decode("),
				expectedSnippet: "export function decode(",
			},
		];

		const navResults = await runLspDefinitions(
			tscExe,
			consumerDir,
			consumerTsPath,
			consumerSource,
			navQueries,
		);
		const navErrors = verifyNavigationResults(navResults, installedPkgDir, repoRootReal);
		check(
			"LSP Go to Definition to installed original sources",
			navErrors.length === 0,
			navErrors.length === 0
				? `${navResults.length} symbols resolved to exact src/{middleware,types,pcp}.ts lines`
				: navErrors.join("; "),
		);

		// 9. Negative control: deliberately break dist/types.d.ts.map (`../src/types.ts` -> `../../src/types.ts`)
		const typesMapPath = join(installedPkgDir, "dist", "types.d.ts.map");
		const originalTypesMap = readFileSync(typesMapPath, "utf8");
		const brokenTypesMap = originalTypesMap.replace(
			'"../src/types.ts"',
			'"../../src/types.ts"',
		);
		if (brokenTypesMap === originalTypesMap) {
			throw new Error("Failed to construct deliberately broken types.d.ts.map");
		}
		writeFileSync(typesMapPath, brokenTypesMap);

		const { errors: brokenMapErrors } = auditSourceMaps(installedPkgDir);
		check(
			"negative control: map audit catches broken .d.ts.map",
			brokenMapErrors.some((e) => e.includes("types.d.ts.map") && e.includes("escapes")),
			brokenMapErrors[0] ?? "no error detected",
		);

		const brokenNavResults = await runLspDefinitions(
			tscExe,
			consumerDir,
			consumerTsPath,
			consumerSource,
			[navQueries[1]], // WebSocketHandler
		);
		const brokenNavErrors = verifyNavigationResults(
			brokenNavResults,
			installedPkgDir,
			repoRootReal,
		);
		const landedInDts =
			brokenNavResults[0]?.locs[0]?.relFromConsumer.endsWith("dist/types.d.ts");
		check(
			"negative control: LSP navigation check fails on broken .d.ts.map",
			brokenNavErrors.length > 0 && landedInDts,
			brokenNavErrors[0] ?? "unexpected pass",
		);
	} finally {
		if (KEEP_TMP) {
			console.log(`[validate-package] KEEP_TMP set; left temp dir at ${tmp}`);
		} else {
			rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
		}
	}

	if (failures.length > 0) {
		console.error(`\n[validate-package] FAILED: ${failures.join(", ")}`);
		process.exit(1);
	}
	console.log("\n[validate-package] all package & consumer checks passed");
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
