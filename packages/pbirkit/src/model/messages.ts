import { dependentsOf, upstreamOf, usageOf, usersOf } from "./graph.ts";
import type {
	Edge,
	EdgeKind,
	GraphNode,
	Lookup,
	Mark,
	ModelGraph,
	NodeKind,
	Problem,
	Usage,
} from "./graph.ts";
import { bracket, fieldName, tableName } from "./names.ts";
import type { ObjectRef } from "./tmdl.ts";

export interface ModelSource {
	readonly name: string;
	readonly folder: string;
	readonly graph: ModelGraph;
}

interface Line {
	readonly text: string;
	readonly children: ReadonlyArray<Line>;
}

const NOUNS: Readonly<Record<NodeKind, readonly [string, string]>> = {
	visual: ["visual", "visuals"],
	page: ["page", "pages"],
	bookmark: ["bookmark", "bookmarks"],
	report: ["report filter", "report filters"],
	file: ["file", "files"],
	measure: ["measure", "measures"],
	reportMeasure: ["report measure", "report measures"],
	column: ["column", "columns"],
	calculationItem: ["calculation item", "calculation items"],
	hierarchy: ["hierarchy", "hierarchies"],
	level: ["level", "levels"],
	relationship: ["relationship", "relationships"],
	role: ["role", "roles"],
	perspective: ["perspective", "perspectives"],
	table: ["table", "tables"],
	expression: ["expression", "expressions"],
	function: ["function", "functions"],
};

const KIND_ORDER: ReadonlyArray<NodeKind> = Object.keys(NOUNS).filter(
	(kind): kind is NodeKind => kind in NOUNS,
);

const MARK_TEXT: Readonly<Record<Mark, string>> = {
	hidden: "hidden",
	calculated: "calculated",
	inactive: "inactive",
	autoDate: "auto date",
	dateTemplate: "auto date template",
};

const USAGE_TEXT: Readonly<Record<Usage, string | undefined>> = {
	used: undefined,
	unused: "unused",
	usedByUnused: "used only by unused",
};

const TRACKED: ReadonlySet<NodeKind> = new Set([
	"table",
	"column",
	"measure",
	"hierarchy",
	"reportMeasure",
	"relationship",
	"expression",
	"function",
]);

const LISTED: ReadonlySet<NodeKind> = new Set(["column", "measure", "hierarchy", "reportMeasure"]);

const UPSTREAM_NOTE: Partial<Record<EdgeKind, string>> = {
	sort: "sort column",
	group: "group by column",
	dateHierarchy: "auto date",
};

const DOWNSTREAM_NOTE: Partial<Record<EdgeKind, string>> = {
	sort: "sorts by it",
	group: "groups by it",
	dateHierarchy: "auto date",
};

const NOT_CHECKED =
	"Not checked: other reports on this model, DAX queries, and tools such as Excel. Check them before you remove an item.";

const count = (total: number, [one, many]: readonly [string, string]): string =>
	`${total} ${total === 1 ? one : many}`;

const render = (lines: ReadonlyArray<Line>, indent: string): ReadonlyArray<string> =>
	lines.flatMap((line, index) => {
		const last = index === lines.length - 1;
		return [
			`${indent}${last ? "└─ " : "├─ "}${line.text}`,
			...render(line.children, `${indent}${last ? "   " : "│  "}`),
		];
	});

const section = (title: string, lines: ReadonlyArray<Line>): ReadonlyArray<string> =>
	lines.length === 0 ? [] : [title, ...render(lines, "")];

const endName = (end: ObjectRef | undefined): string =>
	end === undefined ? "?" : fieldName(end.table, end.name);

const nodeLabel = (node: GraphNode): string => {
	switch (node.kind) {
		case "table":
		case "role":
		case "perspective":
		case "expression":
		case "function":
			return `${node.kind} ${tableName(node.name)}`;
		case "column":
		case "measure":
		case "hierarchy":
			return `${node.kind} ${fieldName(node.table, node.name)}`;
		case "calculationItem":
			return `calculation item ${fieldName(node.table, node.name)}`;
		case "reportMeasure":
			return `report measure ${fieldName(node.table, node.name)}`;
		case "level":
			return `level ${fieldName(node.table, node.hierarchy)}${bracket(node.name)}`;
		case "relationship":
			return `relationship ${endName(node.from)} -> ${endName(node.to)}`;
		case "visual":
			return `visual ${node.page}/${node.name}${node.visualType === undefined ? "" : ` (${node.visualType})`}`;
		case "page":
		case "bookmark":
		case "file":
			return `${node.kind} ${node.name}`;
		case "report":
			return "report filters";
	}
};

const memberLabel = (node: GraphNode): string => {
	switch (node.kind) {
		case "column":
		case "measure":
		case "hierarchy":
		case "level":
			return `${node.kind} ${bracket(node.name)}`;
		case "calculationItem":
			return `calculation item ${bracket(node.name)}`;
		case "reportMeasure":
			return `report measure ${bracket(node.name)}`;
		default:
			return nodeLabel(node);
	}
};

const location = (node: GraphNode): string =>
	node.at === undefined ? "" : ` ${node.at.path}:${String(node.at.line)}`;

const usage = (graph: ModelGraph, node: GraphNode): Usage =>
	TRACKED.has(node.kind) ? usageOf(graph, node.id) : "used";

const notes = (graph: ModelGraph, node: GraphNode): string => {
	const items = [...node.marks.map((mark) => MARK_TEXT[mark]), USAGE_TEXT[usage(graph, node)]].filter(
		(item): item is string => item !== undefined,
	);
	return items.length === 0 ? "" : ` [${items.join(", ")}]`;
};

const userSummary = (graph: ModelGraph, id: string): string => {
	const kinds = new Map<NodeKind, Set<string>>();
	for (const edge of usersOf(graph, id)) {
		const user = graph.nodes.get(edge.from);
		if (user === undefined) continue;
		kinds.set(user.kind, (kinds.get(user.kind) ?? new Set()).add(user.id));
	}
	const parts = KIND_ORDER.flatMap((kind) => {
		const users = kinds.get(kind);
		return users === undefined ? [] : [count(users.size, NOUNS[kind])];
	});
	return parts.length === 0 ? "" : ` (${parts.join(", ")})`;
};

const nodesOf = (graph: ModelGraph, ids: ReadonlyArray<string>): ReadonlyArray<GraphNode> =>
	ids.flatMap((id) => {
		const node = graph.nodes.get(id);
		return node === undefined ? [] : [node];
	});

const isAuto = (node: GraphNode): boolean =>
	node.marks.includes("autoDate") || node.marks.includes("dateTemplate");

const levelTarget = (graph: ModelGraph, node: GraphNode): string => {
	const column = (graph.uses.get(node.id) ?? []).find((edge) => edge.kind === "level");
	const target = column === undefined ? undefined : graph.nodes.get(column.to);
	return target === undefined ? "" : ` -> ${bracket(target.name)}`;
};

const memberLine = (graph: ModelGraph, node: GraphNode): Line => ({
	text: `${memberLabel(node)}${node.kind === "level" ? levelTarget(graph, node) : ""}${userSummary(graph, node.id)}${notes(graph, node)}`,
	children: nodesOf(graph, node.children).map((child) => memberLine(graph, child)),
});

const dateNote = (node: GraphNode): string =>
	node.kind === "table" && node.dateFor !== undefined
		? ` for ${fieldName(node.dateFor.table, node.dateFor.name)}`
		: "";

const tableLine = (graph: ModelGraph, node: GraphNode): Line => ({
	text: `${nodeLabel(node)}${dateNote(node)}${userSummary(graph, node.id)}${notes(graph, node)}`,
	children: isAuto(node) ? [] : nodesOf(graph, node.children).map((child) => memberLine(graph, child)),
});

const plainLine = (graph: ModelGraph, node: GraphNode): Line => ({
	text: `${nodeLabel(node)}${userSummary(graph, node.id)}${notes(graph, node)}`,
	children: [],
});

const modelNodes = (graph: ModelGraph): ReadonlyArray<GraphNode> =>
	nodesOf(graph, graph.tables)
		.filter((table) => !isAuto(table))
		.flatMap((table) => [table, ...nodesOf(graph, table.children)]);

const header = (source: ModelSource): string => `${source.name} model at ${source.folder}`;

const sizeLine = (source: ModelSource): string => {
	const { graph } = source;
	const tables = nodesOf(graph, graph.tables);
	const auto = tables.filter((table) => table.marks.includes("autoDate")).length;
	const members = modelNodes(graph);
	const total = (kind: NodeKind): number => members.filter((node) => node.kind === kind).length;
	const sizes: ReadonlyArray<readonly [number, readonly [string, string]]> = [
		[tables.filter((table) => !isAuto(table)).length, NOUNS.table],
		[total("column"), NOUNS.column],
		[total("measure"), NOUNS.measure],
		[total("hierarchy"), NOUNS.hierarchy],
		[graph.relationships.length, NOUNS.relationship],
		[graph.roles.length, NOUNS.role],
		[graph.perspectives.length, NOUNS.perspective],
		[graph.expressions.length, NOUNS.expression],
		[graph.functions.length, NOUNS.function],
		[auto, ["auto date table", "auto date tables"]],
	];
	return `${header(source)}: ${sizes
		.filter(([size], index) => size > 0 || index < 3)
		.map(([size, noun]) => count(size, noun))
		.join(", ")}`;
};

const unusedItems = (graph: ModelGraph): ReadonlyArray<GraphNode> =>
	[
		...modelNodes(graph).filter((node) => node.kind === "table" || LISTED.has(node.kind)),
		...nodesOf(graph, graph.expressions),
		...nodesOf(graph, graph.functions),
	].filter((node) => usageOf(graph, node.id) !== "used");

export const treeMessage = (source: ModelSource): string => {
	const { graph } = source;
	const unused = unusedItems(graph);
	const indirect = unused.filter((node) => usageOf(graph, node.id) === "usedByUnused").length;
	return [
		sizeLine(source),
		`${String(unused.length - indirect)} unused, ${String(indirect)} used only by unused, ${count(graph.problems.length, ["problem", "problems"])}. Run pbirkit model unused or pbirkit model check for the lists.`,
		...section(
			"tables",
			nodesOf(graph, graph.tables).map((node) => tableLine(graph, node)),
		),
		...section(
			"relationships",
			nodesOf(graph, graph.relationships).map((node) => plainLine(graph, node)),
		),
		...section(
			"roles",
			nodesOf(graph, graph.roles).map((node) => plainLine(graph, node)),
		),
		...section(
			"perspectives",
			nodesOf(graph, graph.perspectives).map((node) => plainLine(graph, node)),
		),
		...section(
			"expressions",
			nodesOf(graph, graph.expressions).map((node) => plainLine(graph, node)),
		),
		...section(
			"functions",
			nodesOf(graph, graph.functions).map((node) => plainLine(graph, node)),
		),
	].join("\n");
};

const lineageLines = (
	graph: ModelGraph,
	id: string,
	edges: (id: string) => ReadonlyArray<Edge>,
	other: (edge: Edge) => string,
	edgeNotes: Partial<Record<EdgeKind, string>>,
	seen: Set<string>,
): ReadonlyArray<Line> =>
	edges(id).flatMap((edge) => {
		const node = graph.nodes.get(other(edge));
		if (node === undefined) return [];
		const note = edgeNotes[edge.kind];
		const text = `${nodeLabel(node)}${note === undefined ? "" : ` (${note})`}${notes(graph, node)}`;
		if (seen.has(node.id)) return [{ text: `${text} (see above)`, children: [] }];
		seen.add(node.id);
		return [{ text, children: lineageLines(graph, node.id, edges, other, edgeNotes, seen) }];
	});

export const lineageMessage = (source: ModelSource, id: string): string => {
	const { graph } = source;
	const node = graph.nodes.get(id);
	if (node === undefined) return "";
	const up = lineageLines(
		graph,
		id,
		(from) => upstreamOf(graph, from),
		(edge) => edge.to,
		UPSTREAM_NOTE,
		new Set([id]),
	);
	const down = lineageLines(
		graph,
		id,
		(to) => dependentsOf(graph, to),
		(edge) => edge.from,
		DOWNSTREAM_NOTE,
		new Set([id]),
	);
	return [
		`${nodeLabel(node)}${location(node)}${notes(graph, node)}`,
		...(up.length === 0 ? ["uses nothing"] : ["uses", ...render(up, "")]),
		...(down.length === 0 ? ["used by nothing"] : ["used by", ...render(down, "")]),
	].join("\n");
};

export const lookupMessage = (source: ModelSource, text: string, lookup: Lookup): string => {
	const prefix = "[ERROR] model lineage:";
	const labels = (ids: ReadonlyArray<string>): ReadonlyArray<string> =>
		nodesOf(source.graph, ids).map((node) => `  ${nodeLabel(node)}`);
	switch (lookup.kind) {
		case "found":
			return "";
		case "ambiguous":
			return [
				`${prefix} ${JSON.stringify(text)} matches more than one item. Name one of these:`,
				...labels(lookup.ids),
			].join("\n");
		case "missing":
			return [
				`${prefix} ${header(source)} has no table, column, measure, hierarchy, expression, function or role ${JSON.stringify(text)}.`,
				"Write a column or measure as Table[Name] or 'Table Name'[Name], and a table or expression by its name.",
				...(lookup.near.length === 0 ? [] : ["Close names:", ...labels(lookup.near)]),
			].join("\n");
	}
};

const unusedLine = (graph: ModelGraph, node: GraphNode, label: string): Line => ({
	text: `${label}${notes(graph, node)}${location(node)}`,
	children: [],
});

const joins = (node: GraphNode, table: GraphNode): boolean =>
	node.kind === "relationship" &&
	[node.from, node.to].some(
		(end) => end !== undefined && end.table.toLowerCase() === table.name.toLowerCase(),
	);

const unusedTable = (graph: ModelGraph, table: GraphNode): ReadonlyArray<Line> => {
	const members = nodesOf(graph, table.children).filter((node) => LISTED.has(node.kind));
	if (usageOf(graph, table.id) !== "used") {
		const sizes = (["column", "measure", "hierarchy"] as const)
			.map((kind) => [members.filter((node) => node.kind === kind).length, NOUNS[kind]] as const)
			.filter(([size]) => size > 0)
			.map(([size, noun]) => count(size, noun));
		return [
			{
				text: `${nodeLabel(table)}${sizes.length === 0 ? "" : ` (${sizes.join(", ")})`}${notes(graph, table)}${location(table)}`,
				children: nodesOf(graph, graph.relationships)
					.filter((node) => joins(node, table))
					.map((node) => ({ text: `${nodeLabel(node)}${location(node)}`, children: [] })),
			},
		];
	}
	const unused = members.filter((node) => usageOf(graph, node.id) !== "used");
	return unused.length === 0
		? []
		: [
				{
					text: nodeLabel(table),
					children: unused.map((node) => unusedLine(graph, node, memberLabel(node))),
				},
			];
};

export const unusedMessage = (source: ModelSource): string => {
	const { graph } = source;
	const items = unusedItems(graph);
	const kinds = KIND_ORDER.flatMap((kind) => {
		const total = items.filter((node) => node.kind === kind).length;
		return total === 0 ? [] : [count(total, NOUNS[kind])];
	});
	const tables = nodesOf(graph, graph.tables);
	const auto = tables.filter((table) => table.marks.includes("autoDate"));
	const idle = auto.filter((table) => usageOf(graph, table.id) !== "used");
	return [
		kinds.length === 0
			? `${header(source)}: nothing unused`
			: `${header(source)}: unused ${kinds.join(", ")}`,
		...(graph.problems.length === 0
			? []
			: [
					`${count(graph.problems.length, ["reference does", "references do"])} not resolve, and each one can hide a real use. Run pbirkit model check and fix them first.`,
				]),
		...section(
			"tables",
			tables.filter((table) => !isAuto(table)).flatMap((table) => unusedTable(graph, table)),
		),
		...section(
			"expressions",
			nodesOf(graph, graph.expressions)
				.filter((node) => usageOf(graph, node.id) !== "used")
				.map((node) => unusedLine(graph, node, nodeLabel(node))),
		),
		...section(
			"functions",
			nodesOf(graph, graph.functions)
				.filter((node) => usageOf(graph, node.id) !== "used")
				.map((node) => unusedLine(graph, node, nodeLabel(node))),
		),
		...(idle.length === 0
			? []
			: [
					`auto date tables: no visual uses ${String(idle.length)} of ${String(auto.length)}. Turn off Auto date/time in Desktop to drop them. Do not delete them by hand.`,
					...render(
						idle.map((table) => ({ text: `${nodeLabel(table)}${dateNote(table)}`, children: [] })),
						"",
					),
				]),
		NOT_CHECKED,
	].join("\n");
};

const problemText = (graph: ModelGraph, problem: Problem): string => {
	const node = graph.nodes.get(problem.node);
	const where = node === undefined ? "report" : `${nodeLabel(node)}${location(node)}`;
	return `${where}: ${problem.message}`;
};

const REPORT_KINDS: ReadonlySet<NodeKind> = new Set(["visual", "page", "bookmark", "report", "file"]);

export const fieldProblems = (graph: ModelGraph): ReadonlyArray<string> =>
	graph.problems.flatMap((problem) => {
		const kind = graph.nodes.get(problem.node)?.kind;
		return kind !== undefined && REPORT_KINDS.has(kind) ? [problemText(graph, problem)] : [];
	});

export const checkMessage = (source: ModelSource): string => {
	const { graph } = source;
	const lines = graph.problems.map((problem) => ({ text: problemText(graph, problem), children: [] }));
	return [`${header(source)}: ${count(lines.length, ["problem", "problems"])}`, ...render(lines, "")].join(
		"\n",
	);
};
