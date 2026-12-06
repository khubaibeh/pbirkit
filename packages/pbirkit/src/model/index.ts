import { fileURLToPath } from "node:url";

import { Console, Effect, HashMap, Option, Path } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { modelFolderOf, reportFolder } from "@pbirkit/core/build";

import { configFiles, readConfig } from "../build/config.ts";
import { buildTree } from "../build/outputs.ts";
import { fromCwd } from "../build/paths.ts";
import { fileKey, isOwned } from "../build/tree.ts";
import type { Tree } from "../build/tree.ts";
import { errorMessage, exitWith, setExitCode } from "../messages.ts";
import { ProjectSourceError } from "../pbip/errors.ts";
import { findProject } from "../pbip/project.ts";
import { modelTmdl, reportFiles } from "./files.ts";
import { findNode, modelGraph } from "./graph.ts";
import { checkMessage, lineageMessage, lookupMessage, treeMessage, unusedMessage } from "./messages.ts";
import type { ModelSource } from "./messages.ts";

const SOURCE_HELP = [
	"Use either --pbip for a PBIP folder or .pbip file, or --config for a config file.",
	"The command reads the TMDL files of the model and the JSON files of the report.",
	"It skips the config checks, so it works on a project that fails pbirkit build.",
];

const NAMES_HELP = [
	"Names follow DAX: Table[Name], or 'Table Name'[Name] when the table name has spaces.",
	"An item is in use when a visual, a page, a bookmark, a report filter, a role or a perspective reaches it.",
	"The path can run through measures, calculated columns and tables, sort columns, hierarchies and relationships.",
	"A relationship counts when it joins tables in use, directly or through other tables.",
	"A table in use keeps one column, since a table cannot lose all its columns.",
	"The command reads DAX and M with a light scan, so a few links can be wrong or missing.",
];

const helpText = (lines: ReadonlyArray<string>): string =>
	lines.reduce((text, line) => `${text}\n${line === "" ? "" : `  ${line}`}`);

const TREE_HELP = helpText([
	"List the tables, columns, measures, hierarchies, relationships, roles, expressions and functions of the model.",
	...SOURCE_HELP,
	"",
	"The first line counts the items. The second line counts the unused items and the problems.",
	"Each later line names one item. After the name:",
	"",
	"  (2 visuals, 3 measures)   the items that use it directly",
	"  -> [Column]               the column of a hierarchy level",
	"  [hidden]                  the item is hidden",
	"  [calculated]              the column has a DAX expression",
	"  [inactive]                the relationship is inactive",
	"  [auto date]               Desktop made the table for Auto date/time",
	"  [unused]                  nothing uses the item",
	"  [used only by unused]     only unused items use it",
	"",
	"The tree lists an auto date table on one line, with the column it serves.",
	"",
	...NAMES_HELP,
]);

const LINEAGE_HELP = helpText([
	"Show what one item uses, and what uses it, as two trees.",
	...SOURCE_HELP,
	"",
	"ITEM is one of:",
	"",
	"  Table[Name]       a column, measure, hierarchy or calculation item",
	"  'Table Name'[Name]",
	"  [Name]            a measure, or a column or hierarchy whose name is unique",
	"  Name              a table, an expression, a function or a role",
	"",
	"The uses tree follows each link down to the source tables and expressions.",
	"The used by tree follows each link up to the visuals, pages, bookmarks and roles.",
	'An item that the tree already showed gets "(see above)" and no children.',
	"",
	...NAMES_HELP,
]);

const UNUSED_HELP = helpText([
	"List the tables, columns, measures, hierarchies, expressions and functions that nothing uses.",
	...SOURCE_HELP,
	"",
	"An unused table stands for all its items. Each line ends with the file and line of the item.",
	"[used only by unused] marks an item that only unused items use. It becomes unused once you remove them.",
	"Under an unused table, the lines list the relationships that go with it.",
	"Auto date tables come last, with the column each one serves.",
	"Run pbirkit model check first. A reference that does not resolve can hide a real use.",
	"",
	"Other reports on the same model, DAX queries and tools such as Excel can still use an item.",
	"Check them before you remove anything.",
	"",
	...NAMES_HELP,
]);

const CHECK_HELP = helpText([
	"List the references that do not resolve to an item of the model.",
	...SOURCE_HELP,
	"",
	"It checks the fields of visuals, filters and bookmarks, the DAX of measures, calculated columns,",
	"calculated tables, calculation items, roles and report measures, sort columns, hierarchy levels,",
	"relationships, perspectives and auto date hierarchies.",
	"",
	"Exit codes: 0 no problems, 1 problems, 2 error.",
	"",
	...NAMES_HELP,
]);

const flags = {
	config: Flag.String("config").pipe(
		Flag.withAlias("c"),
		Flag.optional,
		Flag.withDescription("Config file of the project (defaults to pbirkit.config.ts)"),
	),
	pbip: Flag.String("pbip").pipe(Flag.optional, Flag.withDescription("PBIP project folder or .pbip file")),
};

const MODEL_BIM =
	"the model is a model.bim file. pbirkit model reads only TMDL. Save the project in Desktop with the TMDL format on";

const requireTmdl = Effect.fnUntraced(function* (tree: Tree, model: string, folder: string) {
	const files = modelTmdl(tree, model);
	if (files.length > 0) return files;
	return yield* new ProjectSourceError({
		path: folder,
		detail: HashMap.has(tree, fileKey(`${model}/model.bim`)) ? MODEL_BIM : "it holds no .tmdl files",
	});
});

const sourceOf = Effect.fnUntraced(function* (input: {
	readonly name: string;
	readonly folder: string;
	readonly tree: Tree;
	readonly report: string;
	readonly model: string;
}) {
	const tmdl = yield* requireTmdl(input.tree, input.model, input.folder);
	const source: ModelSource = {
		name: input.name,
		folder: input.folder,
		graph: modelGraph({ tmdl, report: yield* reportFiles(input.tree, input.report) }),
	};
	return source;
});

const NO_MODEL = "the report has no local semantic model, so there is nothing to read";

const projectSource = Effect.fnUntraced(function* (pbip: string) {
	const path = yield* Path.Path;

	const project = yield* findProject(pbip);
	if (project.model === undefined) return yield* new ProjectSourceError({ path: pbip, detail: NO_MODEL });

	return yield* sourceOf({
		name: project.name,
		folder: fromCwd(path, path.join(project.root, project.model, "definition")),
		tree: project.tree,
		report: project.report,
		model: project.model,
	});
});

const configSource = Effect.fnUntraced(function* (file: string) {
	const path = yield* Path.Path;

	const config = yield* readConfig(file);
	const model = Option.getOrUndefined(modelFolderOf(config));
	const definition = config.model?.definition;
	if (model === undefined || definition === undefined)
		return yield* new ProjectSourceError({ path: file, detail: NO_MODEL });

	const report = reportFolder(config);
	const files = (yield* configFiles(config)).filter((entry) =>
		isOwned([`${report}/`, `${model}/`], entry.path),
	);
	return yield* sourceOf({
		name: config.name,
		folder: fromCwd(path, fileURLToPath(definition)),
		tree: yield* buildTree(files, []),
		report,
		model,
	});
});

const readSource = Effect.fnUntraced(function* (config: Option.Option<string>, pbip: Option.Option<string>) {
	const path = yield* Path.Path;

	return yield* Option.match(pbip, {
		onNone: () => configSource(path.resolve(Option.getOrElse(config, () => "pbirkit.config.ts"))),
		onSome: projectSource,
	});
});

const withSource = (
	command: string,
	input: { readonly config: Option.Option<string>; readonly pbip: Option.Option<string> },
	show: (source: ModelSource) => Effect.Effect<void>,
) =>
	Option.isSome(input.config) && Option.isSome(input.pbip)
		? exitWith(2)(`[ERROR] ${command}: --config and --pbip are mutually exclusive`)
		: readSource(input.config, input.pbip).pipe(
				Effect.flatMap(show),
				Effect.catch((error) => exitWith(2)(errorMessage(command)(error))),
			);

const tree = Command.make("tree", flags, (input) =>
	withSource("model tree", input, (source) => Console.log(treeMessage(source))),
).pipe(
	Command.withDescription(TREE_HELP),
	Command.withShortDescription("List the model items, with what uses each one"),
	Command.withExamples(({ commandPath }) => [
		{
			command: commandPath.join(" "),
			description: "Print the model tree of pbirkit.config.ts in this folder",
		},
		{
			command: `${commandPath.join(" ")} --pbip ./project`,
			description: "Print the model tree of a PBIP project",
		},
	]),
);

const lineageFlags = {
	...flags,
	item: Argument.String("item").pipe(
		Argument.withDescription("The item, such as Sales[Amount], [Net Sales] or Customer"),
	),
};

const lineage = Command.make("lineage", lineageFlags, ({ item, ...input }) =>
	withSource("model lineage", input, (source) => {
		const lookup = findNode(source.graph, item);
		return lookup.kind === "found"
			? Console.log(lineageMessage(source, lookup.id))
			: exitWith(2)(lookupMessage(source, item, lookup));
	}),
).pipe(
	Command.withDescription(LINEAGE_HELP),
	Command.withShortDescription("Show what one model item uses, and what uses it"),
	Command.withExamples(({ commandPath }) => [
		{ command: `${commandPath.join(" ")} "[Net Sales]"`, description: "Trace one measure" },
		{ command: `${commandPath.join(" ")} "'Sales Data'[Amount]"`, description: "Trace one column" },
		{ command: `${commandPath.join(" ")} Customer`, description: "Trace one table" },
	]),
);

const unused = Command.make("unused", flags, (input) =>
	withSource("model unused", input, (source) => Console.log(unusedMessage(source))),
).pipe(
	Command.withDescription(UNUSED_HELP),
	Command.withShortDescription("List the model items that nothing uses"),
);

const check = Command.make("check", flags, (input) =>
	withSource("model check", input, (source) =>
		Effect.andThen(
			Console.log(checkMessage(source)),
			setExitCode(source.graph.problems.length === 0 ? 0 : 1),
		),
	),
).pipe(
	Command.withDescription(CHECK_HELP),
	Command.withShortDescription("List the references that do not resolve to an item of the model"),
);

export const model = Command.make("model").pipe(
	Command.withDescription("Read the semantic model: its items, their lineage, and what nothing uses"),
	Command.withSubcommands([tree, lineage, unused, check]),
);
