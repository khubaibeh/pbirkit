import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

vi.setConfig({ testTimeout: 60_000 });

const main = fileURLToPath(new URL("../main.ts", import.meta.url));
const core = fileURLToPath(new URL("../../../core", import.meta.url));

const SALES = `table Sales
\tcolumn Amount
`;

const configOf = (column: string, fields: string) => `import { defineConfig } from "@pbirkit/core/config";
import { SchemaUrl } from "@pbirkit/core/schemas/schema-url";

const platform = { $schema: SchemaUrl.platform["2.1.0"], version: "2.0" } as const;

export default defineConfig({
	name: "Checked",
	pbip: { version: "1.0" },
	report: {
		logicalId: "5d3f8d1e-7a52-4a0e-9a4b-2f0c6a1b9e01",
		platform,
		pbir: { $schema: SchemaUrl.pbir["2.0.0"], version: "4.0" },
		definition: {
			$schema: SchemaUrl.report["3.3.0"],
			themeCollection: { baseTheme: { name: "Base", type: "SharedResources", reportVersionAtImport: { visual: "2.13.0", page: "2.1.0", report: "3.3.0" } } },
		},
		version: { $schema: SchemaUrl.version["1.0.0"], version: "2.0.0" },
		pagesMetadata: { $schema: SchemaUrl.pages["1.0.0"], activePageName: "first" },
		pages: [
			{
				$schema: SchemaUrl.page["2.1.0"],
				name: "first",
				displayName: "First",
				displayOption: "FitToPage",
				visuals: [
					{
						$schema: SchemaUrl.visual["2.13.0"],
						name: "total",
						position: { x: 0, y: 0, width: 100, height: 100 },
						visual: {
							visualType: "card",
							query: {
								queryState: {
									Values: {
										projections: [
											{
												field: { Column: { Expression: { SourceRef: { Entity: "Sales" } }, Property: "${column}" } },
												queryRef: "Sales.${column}",
												nativeQueryRef: "${column}",
											},
										],
									},
								},
							},
						},
					},
				],
			},
		],
		resources: [{ kind: "baseTheme", name: "Base", theme: { name: "Base" } }],
	},
	model: {
		name: "Checked model",
		path: "Checked.SemanticModel",
		logicalId: "8c2b4e6f-1d3a-4f5b-9e7c-0a1b2c3d4e5f",
		platform,
		pbism: { version: "4.0" },
		definition: new URL("./model/", import.meta.url),
		${fields}
	},
});
`;

let root: string;

const run = (...command: ReadonlyArray<string>) =>
	spawnSync(process.execPath, [main, ...command], { cwd: root, encoding: "utf8" });

const project = (column: string, fields = "") => {
	writeFileSync(join(root, "pbirkit.config.ts"), configOf(column, fields));
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "pbirkit-model-check-"));
	mkdirSync(join(root, "node_modules", "@pbirkit"), { recursive: true });
	symlinkSync(core, join(root, "node_modules", "@pbirkit", "core"), "junction");
	mkdirSync(join(root, "model", "tables"), { recursive: true });
	writeFileSync(join(root, "model", "model.tmdl"), "model Model\n");
	writeFileSync(join(root, "model", "tables", "Sales.tmdl"), SALES);
	expect(spawnSync("git", ["init", "-q", root]).status).toBe(0);
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

it("warns about a visual field that the model lacks, and builds", () => {
	project("Amountt");

	const build = run("build");

	expect(build.status, build.stderr).toBe(0);
	expect(build.stderr).toContain("[WARN] build: visual first/total (card): uses column");
	expect(build.stderr).toContain("Amountt");
	expect(build.stderr).not.toContain("src/fields.ts");
	expect(existsSync(join(root, "dist", "Checked.pbip"))).toBe(true);
});

it("warns when the field catalog does not match the model", () => {
	project("Amount");
	mkdirSync(join(root, "src"));
	writeFileSync(join(root, "src", "fields.ts"), "export const tables = {};\n");

	const build = run("build");

	expect(build.status, build.stderr).toBe(0);
	expect(build.stderr).toContain(
		`[WARN] build: ${join("src", "fields.ts")} does not match the model. Run pbirkit model generate.`,
	);
	expect(build.stderr).not.toContain("uses column");
});

it("fails a strict build before it writes anything", () => {
	project("Amountt", 'fields: "strict",');

	const build = run("build");

	expect(build.status).toBe(1);
	expect(build.stderr).toContain(
		`[ERROR] build: ${join("src", "fields.ts")} does not exist. Run pbirkit model generate.`,
	);
	expect(build.stderr).toContain("[ERROR] build: visual first/total (card): uses column");
	expect(existsSync(join(root, "dist"))).toBe(false);
});

it("passes a strict build when the catalog and the fields match the model", () => {
	project("Amount", 'fields: "strict",');

	const generate = run("model", "generate");
	const build = run("build");

	expect(generate.status, generate.stderr).toBe(0);
	expect(build.status, build.stderr).toBe(0);
	expect(build.stderr).not.toContain("[WARN]");
});
