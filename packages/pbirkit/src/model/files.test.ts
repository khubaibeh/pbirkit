import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { expect, it } from "vite-plus/test";

import { readTmdlFolder } from "./files.ts";

const read = (folder: string) =>
	Effect.runPromise(readTmdlFolder(folder).pipe(Effect.provide(NodeServices.layer)));

it("reads tmdl from the definition folder and skips sibling scripts", async () => {
	const root = mkdtempSync(join(tmpdir(), "pbirkit-model-"));
	mkdirSync(join(root, "definition"));
	mkdirSync(join(root, "TMDLScripts"));
	writeFileSync(join(root, "definition", "model.tmdl"), "model Model\n");
	writeFileSync(join(root, "TMDLScripts", "script.tmdl"), "table Script\n");

	const files = await read(root);

	expect(files.map((file) => file.path)).toEqual(["model.tmdl"]);
	expect(files[0]?.text).toBe("model Model\n");
});

it("skips a tmdl file that git ignores", async () => {
	const root = mkdtempSync(join(tmpdir(), "pbirkit-model-git-"));
	expect(spawnSync("git", ["init", "-q", root]).status).toBe(0);
	mkdirSync(join(root, "definition"));
	writeFileSync(join(root, ".gitignore"), "ignored.tmdl\n");
	writeFileSync(join(root, "definition", "kept.tmdl"), "model Model\n");
	writeFileSync(join(root, "definition", "ignored.tmdl"), "model Ignored\n");

	const files = await read(root);

	expect(files.map((file) => file.path)).toEqual(["kept.tmdl"]);
});
