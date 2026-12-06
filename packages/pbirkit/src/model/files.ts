import { Effect, FileSystem, HashMap, Option, Path } from "effect";

import { onFileSystem } from "../build/errors.ts";
import { sourceFolderEntries } from "../build/outputs.ts";
import { fileKey, textFiles } from "../build/tree.ts";
import type { Tree } from "../build/tree.ts";
import { ProjectSourceError } from "../pbip/errors.ts";
import type { ReportFile } from "./report.ts";
import type { TmdlFile } from "./tmdl.ts";

const decoder = new TextDecoder();

export const modelTmdl = (tree: Tree, model: string): ReadonlyArray<TmdlFile> =>
	textFiles(tree, `${model}/definition/`, ".tmdl");

const definitionFolder = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;

	const definition = path.join(folder, "definition");
	if (!(yield* fs.exists(definition).pipe(onFileSystem("check", definition)))) return folder;
	const info = yield* fs.stat(definition).pipe(onFileSystem("inspect", definition));
	return info.type === "Directory" ? definition : folder;
});

const tmdlText = (bytes: Uint8Array): string => decoder.decode(bytes).replace(/^\uFEFF/u, "");

export const readTmdlFolder = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;

	if (!(yield* fs.exists(folder).pipe(onFileSystem("check", folder))))
		return yield* new ProjectSourceError({ path: folder, detail: "the folder does not exist" });

	const base = yield* definitionFolder(folder);
	const entries = (yield* sourceFolderEntries(base, folder)).filter((entry) =>
		entry.toLowerCase().endsWith(".tmdl"),
	);
	const files: TmdlFile[] = [];

	for (const entry of entries) {
		const target = path.join(base, entry);
		if ((yield* fs.stat(target).pipe(onFileSystem("inspect", target))).type !== "File") continue;

		const bytes = yield* fs.readFile(target).pipe(onFileSystem("read", target));
		files.push({ path: entry, text: tmdlText(bytes) });
	}

	if (files.length === 0)
		return yield* new ProjectSourceError({ path: folder, detail: "it holds no .tmdl files" });

	return files.toSorted((left, right) => (left.path < right.path ? -1 : 1));
});

export const readTextFile = Effect.fnUntraced(function* (file: string) {
	const fs = yield* FileSystem.FileSystem;

	if (!(yield* fs.exists(file).pipe(onFileSystem("check", file)))) return Option.none<string>();
	return Option.some(yield* fs.readFileString(file).pipe(onFileSystem("read", file)));
});

export const writeTextFile = Effect.fnUntraced(function* (file: string, text: string) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;

	yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(onFileSystem("create", file));
	yield* fs.writeFileString(file, text).pipe(onFileSystem("write", file));
});

const parseJson = Option.liftThrowable((text: string): unknown => JSON.parse(text));

const LEGACY =
	"the report uses the legacy report.json format. pbirkit model reads only PBIR. Save the project in Desktop with the PBIR format on";

export const reportFiles = Effect.fnUntraced(function* (tree: Tree, report: string) {
	const folder = `${report}/definition`;
	const files = textFiles(tree, `${folder}/`, ".json");
	if (files.length === 0)
		return yield* new ProjectSourceError({
			path: report,
			detail: HashMap.has(tree, fileKey(`${report}/report.json`))
				? LEGACY
				: "it holds no report definition files",
		});
	const parsed: Array<ReportFile> = [];
	for (const file of files) {
		const value = parseJson(file.text);
		if (Option.isNone(value))
			return yield* new ProjectSourceError({
				path: `${folder}/${file.path}`,
				detail: "it is not valid JSON",
			});
		parsed.push({ path: file.path, value: value.value });
	}
	return parsed;
});
