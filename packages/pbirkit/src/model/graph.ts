import { at } from "@pbirkit/core/expr";

import { daxReferences } from "./dax.ts";
import type { DaxReference } from "./dax.ts";
import { bracket, fieldName, tableName } from "./names.ts";
import { reportFieldUses, reportMeasures } from "./report.ts";
import type { FieldTarget, ReportFile, ReportMeasure } from "./report.ts";
import { isAutoDateTable, isDateTableTemplate, isLocalDateTable, parseModel } from "./tmdl.ts";
import type { Location, ObjectRef, Table, TmdlFile, Variation } from "./tmdl.ts";

export type Mark = "hidden" | "calculated" | "inactive" | "autoDate" | "dateTemplate";

interface NodeBase {
	readonly id: string;
	readonly name: string;
	readonly at: Location | undefined;
	readonly marks: ReadonlyArray<Mark>;
	readonly children: ReadonlyArray<string>;
}

export type GraphNode =
	| (NodeBase & { readonly kind: "table"; readonly dateFor: ObjectRef | undefined })
	| (NodeBase & {
			readonly kind:
				| "role"
				| "perspective"
				| "expression"
				| "function"
				| "page"
				| "bookmark"
				| "report"
				| "file";
	  })
	| (NodeBase & {
			readonly kind: "column" | "measure" | "hierarchy" | "calculationItem" | "reportMeasure";
			readonly table: string;
	  })
	| (NodeBase & { readonly kind: "level"; readonly table: string; readonly hierarchy: string })
	| (NodeBase & {
			readonly kind: "relationship";
			readonly from: ObjectRef | undefined;
			readonly to: ObjectRef | undefined;
	  })
	| (NodeBase & { readonly kind: "visual"; readonly page: string; readonly visualType: string | undefined });

export type NodeKind = GraphNode["kind"];

export type EdgeKind =
	| "dax"
	| "m"
	| "sort"
	| "level"
	| "item"
	| "relationship"
	| "permission"
	| "field"
	| "dateHierarchy"
	| "group"
	| "perspective"
	| "home"
	| "data";

export interface Edge {
	readonly from: string;
	readonly to: string;
	readonly kind: EdgeKind;
}

export interface Problem {
	readonly node: string;
	readonly message: string;
}

export interface ModelGraph {
	readonly nodes: ReadonlyMap<string, GraphNode>;
	readonly tables: ReadonlyArray<string>;
	readonly relationships: ReadonlyArray<string>;
	readonly roles: ReadonlyArray<string>;
	readonly perspectives: ReadonlyArray<string>;
	readonly expressions: ReadonlyArray<string>;
	readonly functions: ReadonlyArray<string>;
	readonly uses: ReadonlyMap<string, ReadonlyArray<Edge>>;
	readonly usedBy: ReadonlyMap<string, ReadonlyArray<Edge>>;
	readonly alive: ReadonlySet<string>;
	readonly problems: ReadonlyArray<Problem>;
}

export type Usage = "used" | "unused" | "usedByUnused";

export type Lookup =
	| { readonly kind: "found"; readonly id: string }
	| { readonly kind: "ambiguous"; readonly ids: ReadonlyArray<string> }
	| { readonly kind: "missing"; readonly near: ReadonlyArray<string> };

type DaxScope =
	| { readonly kind: "row"; readonly table: string }
	| { readonly kind: "outputs"; readonly table: string }
	| { readonly kind: "free" };

const SEPARATOR = "\u001F";

const VISUAL_FILE = /^pages\/([^/]+)\/visuals\/([^/]+)\/visual\.json$/u;

const PAGE_FILE = /^pages\/([^/]+)\/page\.json$/u;

const BOOKMARK_FILE = /^bookmarks\/(.+)\.bookmark\.json$/u;

const EXTENSIONS_FILE = "reportExtensions.json";

const M_TOKEN =
	/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\[\s*#"(?:[^"]|"")*"\s*\]|\[[^\[\]=,"]*\]|#"((?:[^"]|"")*)"|"(?:[^"]|"")*"|([A-Za-z_][A-Za-z0-9_.]*)/gu;

const MEMBER_EDGES: ReadonlySet<EdgeKind> = new Set(["home", "data"]);

const RELATIONSHIP_CALLS: ReadonlySet<string> = new Set(["USERELATIONSHIP", "CROSSFILTER"]);

const SERIES = /GENERATESERIES|\{/iu;

const SERIES_COLUMN = /^Value\d*$/iu;

const CALENDAR = /CALENDAR(AUTO)?\s*\(/iu;

const append = (edges: Map<string, Array<Edge>>, id: string, edge: Edge): void => {
	const list = edges.get(id);
	if (list === undefined) edges.set(id, [edge]);
	else list.push(edge);
};

const idOf = (kind: NodeKind, ...names: ReadonlyArray<string>): string =>
	[kind, ...names.map((name) => name.toLowerCase())].join(SEPARATOR);

const marksOf = (...marks: ReadonlyArray<Mark | false>): ReadonlyArray<Mark> =>
	marks.filter((mark): mark is Mark => mark !== false);

const mNames = (text: string): ReadonlyArray<string> =>
	Array.from(text.matchAll(M_TOKEN)).flatMap(([, quoted, plain]) =>
		quoted === undefined ? (plain === undefined ? [] : [plain]) : [quoted.replaceAll('""', '"')],
	);

const tableMarks = (table: Table): ReadonlyArray<Mark> =>
	marksOf(
		table.hidden && "hidden",
		isLocalDateTable(table) && "autoDate",
		isDateTableTemplate(table) && "dateTemplate",
	);

const dateSources = (tables: ReadonlyArray<Table>): ReadonlyMap<string, ObjectRef> =>
	new Map(
		tables.flatMap((table) =>
			table.columns.flatMap((column) =>
				column.variations.flatMap((variation) =>
					variation.hierarchy === undefined
						? []
						: [[variation.hierarchy.table.toLowerCase(), { table: table.name, name: column.name }] as const],
				),
			),
		),
	);

const consumerOf = (file: ReportFile): GraphNode => {
	const base = { at: undefined, marks: [], children: [] };
	const visual = VISUAL_FILE.exec(file.path);
	if (visual !== null) {
		const [, page = "", name = ""] = visual;
		const type = at(at(file.value, "visual"), "visualType");
		return {
			...base,
			kind: "visual",
			id: idOf("visual", page, name),
			name,
			page,
			visualType: typeof type === "string" ? type : undefined,
		};
	}
	const page = PAGE_FILE.exec(file.path)?.[1];
	if (page !== undefined) return { ...base, kind: "page", id: idOf("page", page), name: page };
	const bookmark = BOOKMARK_FILE.exec(file.path)?.[1];
	if (bookmark !== undefined)
		return { ...base, kind: "bookmark", id: idOf("bookmark", bookmark), name: bookmark };
	if (file.path === "report.json") return { ...base, kind: "report", id: idOf("report"), name: "report" };
	return { ...base, kind: "file", id: idOf("file", file.path), name: file.path };
};

const extensionMeasures = (files: ReadonlyArray<ReportFile>): ReadonlyArray<ReportMeasure> =>
	files.flatMap((file) => (file.path === EXTENSIONS_FILE ? reportMeasures(file.value) : []));

export const modelGraph = (input: {
	readonly tmdl: ReadonlyArray<TmdlFile>;
	readonly report: ReadonlyArray<ReportFile>;
}): ModelGraph => {
	const model = parseModel(input.tmdl);
	const extras = extensionMeasures(input.report);
	const dates = dateSources(model.tables);

	const nodes = new Map<string, GraphNode>();
	const uses = new Map<string, Array<Edge>>();
	const usedBy = new Map<string, Array<Edge>>();
	const edgeKeys = new Set<string>();
	const problems: Array<Problem> = [];
	const problemKeys = new Set<string>();
	const measureNames = new Map<string, string>();
	const columnsByName = new Map<string, Array<string>>();
	const variations = new Map<string, ReadonlyArray<Variation>>();

	const add = (node: GraphNode): string => {
		if (!nodes.has(node.id)) nodes.set(node.id, node);
		return node.id;
	};

	const has = (id: string): string | undefined => (nodes.has(id) ? id : undefined);

	const link = (from: string, to: string, kind: EdgeKind): void => {
		const key = [from, to, kind].join("\n");
		if (from === to || edgeKeys.has(key)) return;
		edgeKeys.add(key);
		const edge = { from, to, kind };
		append(uses, from, edge);
		append(usedBy, to, edge);
	};

	const complain = (node: string, message: string): void => {
		const key = `${node}\n${message}`;
		if (problemKeys.has(key)) return;
		problemKeys.add(key);
		problems.push({ node, message });
	};

	const tableIds = model.tables.map((table) => {
		const extra = extras.filter((measure) => measure.table.toLowerCase() === table.name.toLowerCase());
		const member = { at: undefined, marks: [], children: [] };
		const children = [
			...table.columns.map((column) =>
				add({
					kind: "column",
					id: idOf("column", table.name, column.name),
					name: column.name,
					table: table.name,
					at: column.at,
					marks: marksOf(column.hidden && "hidden", column.expression !== undefined && "calculated"),
					children: [],
				}),
			),
			...table.measures.map((measure) =>
				add({
					kind: "measure",
					id: idOf("measure", table.name, measure.name),
					name: measure.name,
					table: table.name,
					at: measure.at,
					marks: marksOf(measure.hidden && "hidden"),
					children: [],
				}),
			),
			...table.hierarchies.map((hierarchy) =>
				add({
					kind: "hierarchy",
					id: idOf("hierarchy", table.name, hierarchy.name),
					name: hierarchy.name,
					table: table.name,
					at: hierarchy.at,
					marks: marksOf(hierarchy.hidden && "hidden"),
					children: hierarchy.levels.map((level) =>
						add({
							kind: "level",
							id: idOf("level", table.name, hierarchy.name, level.name),
							name: level.name,
							table: table.name,
							hierarchy: hierarchy.name,
							at: level.at,
							marks: [],
							children: [],
						}),
					),
				}),
			),
			...table.calculationItems.map((item) =>
				add({
					kind: "calculationItem",
					id: idOf("calculationItem", table.name, item.name),
					name: item.name,
					table: table.name,
					at: item.at,
					marks: [],
					children: [],
				}),
			),
			...extra.map((measure) =>
				add({
					...member,
					kind: "reportMeasure",
					id: idOf("reportMeasure", table.name, measure.name),
					name: measure.name,
					table: table.name,
				}),
			),
		];
		const auto = isAutoDateTable(table);
		for (const column of table.columns) {
			variations.set(idOf("column", table.name, column.name), column.variations);
			if (auto) continue;
			const named = columnsByName.get(column.name.toLowerCase());
			if (named === undefined)
				columnsByName.set(column.name.toLowerCase(), [idOf("column", table.name, column.name)]);
			else named.push(idOf("column", table.name, column.name));
		}
		for (const measure of table.measures)
			if (!measureNames.has(measure.name.toLowerCase()))
				measureNames.set(measure.name.toLowerCase(), idOf("measure", table.name, measure.name));
		for (const measure of extra)
			if (!measureNames.has(measure.name.toLowerCase()))
				measureNames.set(measure.name.toLowerCase(), idOf("reportMeasure", table.name, measure.name));
		return add({
			kind: "table",
			id: idOf("table", table.name),
			name: table.name,
			at: table.at,
			marks: tableMarks(table),
			children,
			dateFor: dates.get(table.name.toLowerCase()),
		});
	});

	const relationshipIds = model.relationships.map((relationship, index) =>
		add({
			kind: "relationship",
			id: idOf("relationship", String(index)),
			name: relationship.name,
			at: relationship.at,
			marks: marksOf(!relationship.active && "inactive"),
			children: [],
			from: relationship.from,
			to: relationship.to,
		}),
	);
	const roleIds = model.roles.map((role) =>
		add({ kind: "role", id: idOf("role", role.name), name: role.name, at: role.at, marks: [], children: [] }),
	);
	const perspectiveIds = model.perspectives.map((perspective) =>
		add({
			kind: "perspective",
			id: idOf("perspective", perspective.name),
			name: perspective.name,
			at: perspective.at,
			marks: [],
			children: [],
		}),
	);
	const expressionIds = model.expressions.map((expression) =>
		add({
			kind: "expression",
			id: idOf("expression", expression.name),
			name: expression.name,
			at: expression.at,
			marks: [],
			children: [],
		}),
	);
	const functionIds = model.functions.map((fn) =>
		add({
			kind: "function",
			id: idOf("function", fn.name),
			name: fn.name,
			at: fn.at,
			marks: [],
			children: [],
		}),
	);

	const tableColumn = (table: string, name: string): string | undefined => has(idOf("column", table, name));

	const isVirtual = (name: string, text: string): boolean =>
		text.toLowerCase().includes(`"${name.toLowerCase()}"`) ||
		(SERIES_COLUMN.test(name) && SERIES.test(text)) ||
		(name.toLowerCase() === "date" && CALENDAR.test(text));

	const bracketTargets = (
		name: string,
		text: string,
		scope: DaxScope,
		reach: ReadonlyArray<string>,
	): ReadonlyArray<string> | "skip" => {
		const measure = measureNames.get(name.toLowerCase());
		if (measure !== undefined) return [measure];
		const columns = [...new Set(reach.flatMap((table) => tableColumn(table, name) ?? []))];
		if (columns.length > 0) return columns;
		if (scope.kind === "outputs" && tableColumn(scope.table, name) !== undefined) return "skip";
		if (isVirtual(name, text)) return "skip";
		return columnsByName.get(name.toLowerCase()) ?? [];
	};

	const relationshipsByColumns = new Map<string, Array<string>>();
	model.relationships.forEach((relationship, index) => {
		if (relationship.from === undefined || relationship.to === undefined) return;
		const key = [
			idOf("column", relationship.from.table, relationship.from.name),
			idOf("column", relationship.to.table, relationship.to.name),
		]
			.toSorted()
			.join("\n");
		const id = idOf("relationship", String(index));
		const found = relationshipsByColumns.get(key);
		if (found === undefined) relationshipsByColumns.set(key, [id]);
		else found.push(id);
	});

	const relationshipLinks = (from: string, references: ReadonlyArray<DaxReference>, start: number): void => {
		const columns = references
			.slice(start + 1)
			.flatMap((reference) => (reference.kind === "qualified" ? [reference] : []))
			.slice(0, 2)
			.map((reference) => idOf("column", reference.table, reference.name));
		if (columns.length < 2) return;
		for (const id of relationshipsByColumns.get(columns.toSorted().join("\n")) ?? []) link(from, id, "dax");
	};

	const qualifiedTarget = (table: string, name: string, scope: DaxScope): string | undefined | "skip" => {
		if (!nodes.has(idOf("table", table))) return undefined;
		if (scope.kind === "outputs" && scope.table.toLowerCase() === table.toLowerCase()) return "skip";
		return (
			tableColumn(table, name) ??
			has(idOf("measure", table, name)) ??
			has(idOf("reportMeasure", table, name)) ??
			measureNames.get(name.toLowerCase())
		);
	};

	const qualifiedProblem = (table: string, name: string): string =>
		nodes.has(idOf("table", table))
			? `uses ${fieldName(table, name)}, but ${tableName(table)} has no column or measure ${bracket(name)}`
			: `uses ${fieldName(table, name)}, but the model has no table ${tableName(table)}`;

	const daxLinks = (from: string, text: string, scope: DaxScope): void => {
		const references = daxReferences(text);
		const mentioned = references.flatMap((reference) =>
			reference.kind === "qualified"
				? [reference.table]
				: reference.kind === "table" || reference.kind === "word"
					? [reference.name]
					: [],
		);
		const reach = [...(scope.kind === "row" ? [scope.table] : []), ...mentioned].filter((table) =>
			nodes.has(idOf("table", table)),
		);
		for (const [index, reference] of references.entries()) {
			switch (reference.kind) {
				case "qualified": {
					const target = qualifiedTarget(reference.table, reference.name, scope);
					if (target === undefined) complain(from, qualifiedProblem(reference.table, reference.name));
					else if (target !== "skip") link(from, target, "dax");
					break;
				}
				case "bracket": {
					const targets = bracketTargets(reference.name, text, scope, reach);
					if (targets === "skip") break;
					if (targets.length === 0)
						complain(
							from,
							`uses ${bracket(reference.name)}, but the model has no measure or column ${bracket(reference.name)}`,
						);
					for (const target of targets) link(from, target, "dax");
					break;
				}
				case "table": {
					const target = has(idOf("table", reference.name));
					if (target === undefined)
						complain(from, `uses table ${tableName(reference.name)}, but the model has no such table`);
					else link(from, target, "dax");
					break;
				}
				case "word": {
					const target = has(idOf("table", reference.name));
					if (target !== undefined) link(from, target, "dax");
					break;
				}
				case "call": {
					const target = has(idOf("function", reference.name));
					if (target !== undefined) link(from, target, "dax");
					if (RELATIONSHIP_CALLS.has(reference.name.toUpperCase()))
						relationshipLinks(from, references, index);
					break;
				}
			}
		}
	};

	const mLinks = (from: string, text: string): void => {
		for (const name of mNames(text)) {
			const expression = has(idOf("expression", name));
			if (expression !== undefined && nodes.get(expression)?.name === name) link(from, expression, "m");
			const table = has(idOf("table", name));
			if (table === undefined || table === from || nodes.get(table)?.name !== name) continue;
			link(from, table, "m");
			for (const child of nodes.get(table)?.children ?? [])
				if (nodes.get(child)?.kind === "column") link(from, child, "m");
		}
	};

	const passthroughLinks = (table: Table, source: string): void => {
		const sources = new Set(
			daxReferences(source).flatMap((reference) =>
				reference.kind === "table" || reference.kind === "word" ? [reference.name.toLowerCase()] : [],
			),
		);
		sources.delete(table.name.toLowerCase());
		for (const column of table.columns)
			for (const other of sources) {
				const target = tableColumn(other, column.name);
				if (target !== undefined) link(idOf("column", table.name, column.name), target, "dax");
			}
	};

	for (const table of model.tables) {
		const tableId = idOf("table", table.name);
		const row: DaxScope = { kind: "row", table: table.name };
		const free: DaxScope = { kind: "free" };
		const items = table.calculationItems.map((item) => idOf("calculationItem", table.name, item.name));
		for (const column of table.columns) {
			const id = idOf("column", table.name, column.name);
			link(id, tableId, "data");
			for (const item of items) link(id, item, "item");
			if (column.expression !== undefined) daxLinks(id, column.expression, row);
			for (const name of column.groupBy) {
				const target = tableColumn(table.name, name);
				if (target === undefined)
					complain(id, `groups by ${bracket(name)}, but ${tableName(table.name)} has no such column`);
				else link(id, target, "group");
			}
			if (column.sortBy !== undefined) {
				const target = tableColumn(table.name, column.sortBy);
				if (target === undefined)
					complain(id, `sorts by ${bracket(column.sortBy)}, but ${tableName(table.name)} has no such column`);
				else link(id, target, "sort");
			}
			for (const variation of column.variations)
				if (
					variation.hierarchy !== undefined &&
					!nodes.has(idOf("hierarchy", variation.hierarchy.table, variation.hierarchy.name))
				)
					complain(
						id,
						`has a date hierarchy in ${tableName(variation.hierarchy.table)}, which is not in the model`,
					);
		}
		for (const measure of table.measures) {
			const id = idOf("measure", table.name, measure.name);
			link(id, tableId, "home");
			for (const expression of measure.expressions) daxLinks(id, expression, free);
		}
		for (const hierarchy of table.hierarchies) {
			const id = idOf("hierarchy", table.name, hierarchy.name);
			link(id, tableId, "home");
			for (const level of hierarchy.levels) {
				const levelId = idOf("level", table.name, hierarchy.name, level.name);
				link(id, levelId, "level");
				link(levelId, id, "home");
				const target = level.column === undefined ? undefined : tableColumn(table.name, level.column);
				if (target === undefined)
					complain(
						levelId,
						`reads column ${bracket(level.column ?? "")}, but ${tableName(table.name)} has no such column`,
					);
				else link(levelId, target, "level");
			}
		}
		for (const item of table.calculationItems) {
			const id = idOf("calculationItem", table.name, item.name);
			link(id, tableId, "home");
			for (const expression of item.expressions) daxLinks(id, expression, free);
		}
		for (const expression of table.daxExpressions) daxLinks(tableId, expression, free);
		for (const expression of table.mExpressions) mLinks(tableId, expression);
		for (const partition of table.partitions) {
			if (partition.source !== undefined) {
				if (partition.kind?.toLowerCase() === "calculated") {
					daxLinks(tableId, partition.source, { kind: "outputs", table: table.name });
					passthroughLinks(table, partition.source);
				} else mLinks(tableId, partition.source);
			}
			if (partition.expressionSource !== undefined) {
				const target = has(idOf("expression", partition.expressionSource));
				if (target === undefined)
					complain(tableId, `reads expression ${partition.expressionSource}, which is not in the model`);
				else link(tableId, target, "m");
			}
		}
		for (const measure of extras.filter((extra) => extra.table.toLowerCase() === table.name.toLowerCase())) {
			const id = idOf("reportMeasure", table.name, measure.name);
			link(id, tableId, "home");
			daxLinks(id, measure.expression, free);
		}
	}

	for (const measure of extras)
		if (!nodes.has(idOf("table", measure.table)))
			complain(
				add({
					kind: "file",
					id: idOf("file", EXTENSIONS_FILE),
					name: EXTENSIONS_FILE,
					at: undefined,
					marks: [],
					children: [],
				}),
				`has report measure ${fieldName(measure.table, measure.name)}, but the model has no table ${tableName(measure.table)}`,
			);

	model.relationships.forEach((relationship, index) => {
		const id = idOf("relationship", String(index));
		for (const [side, end] of [
			["fromColumn", relationship.from],
			["toColumn", relationship.to],
		] as const) {
			if (end === undefined) {
				complain(id, `has no ${side}`);
				continue;
			}
			const target = tableColumn(end.table, end.name);
			if (target === undefined)
				complain(id, `joins ${fieldName(end.table, end.name)}, which is not in the model`);
			else link(id, target, "relationship");
		}
	});

	for (const role of model.roles) {
		const id = idOf("role", role.name);
		for (const permission of role.permissions) {
			const target = has(idOf("table", permission.table));
			if (target === undefined)
				complain(id, `filters table ${tableName(permission.table)}, which is not in the model`);
			else link(id, target, "permission");
			daxLinks(id, permission.expression, { kind: "row", table: permission.table });
			for (const name of permission.columns) {
				const column = tableColumn(permission.table, name);
				if (column === undefined)
					complain(id, `secures column ${fieldName(permission.table, name)}, which is not in the model`);
				else link(id, column, "permission");
			}
		}
	}

	for (const perspective of model.perspectives) {
		const id = idOf("perspective", perspective.name);
		for (const entry of perspective.tables) {
			const table = has(idOf("table", entry.table));
			if (table === undefined) {
				complain(id, `lists table ${tableName(entry.table)}, which is not in the model`);
				continue;
			}
			link(id, table, "perspective");
			const members: ReadonlyArray<readonly [NodeKind, ReadonlyArray<string>]> = [
				["column", entry.columns],
				["measure", entry.measures],
				["hierarchy", entry.hierarchies],
			];
			for (const [kind, names] of members)
				for (const name of names) {
					const target = has(idOf(kind, entry.table, name));
					if (target === undefined)
						complain(id, `lists ${kind} ${fieldName(entry.table, name)}, which is not in the model`);
					else link(id, target, "perspective");
				}
			if (entry.includeAll)
				for (const child of nodes.get(table)?.children ?? []) link(id, child, "perspective");
		}
	}

	for (const expression of model.expressions) mLinks(idOf("expression", expression.name), expression.text);

	for (const fn of model.functions) daxLinks(idOf("function", fn.name), fn.text, { kind: "free" });

	const fieldLinks = (from: string, target: FieldTarget): void => {
		switch (target.kind) {
			case "column":
			case "measure":
			case "hierarchy": {
				const found =
					target.kind === "column"
						? tableColumn(target.table, target.name)
						: target.kind === "measure"
							? (has(idOf("measure", target.table, target.name)) ??
								has(idOf("reportMeasure", target.table, target.name)))
							: has(idOf("hierarchy", target.table, target.name));
				const moved = target.kind === "measure" ? measureNames.get(target.name.toLowerCase()) : undefined;
				const home = moved === undefined ? undefined : nodes.get(moved);
				if (found === undefined && moved !== undefined && home?.kind === "measure") {
					complain(
						from,
						`uses measure ${fieldName(target.table, target.name)}, but the measure is in ${tableName(home.table)}`,
					);
					link(from, moved, "field");
				} else if (found === undefined)
					complain(
						from,
						`uses ${target.kind} ${fieldName(target.table, target.name)}, which is not in the model`,
					);
				else link(from, found, "field");
				return;
			}
			case "level": {
				const found = has(idOf("level", target.table, target.hierarchy, target.name));
				if (found === undefined)
					complain(
						from,
						`uses level ${bracket(target.name)} of ${fieldName(target.table, target.hierarchy)}, which is not in the model`,
					);
				else link(from, found, "field");
				return;
			}
			case "variation": {
				const column = tableColumn(target.table, target.column);
				if (column === undefined) {
					complain(from, `uses column ${fieldName(target.table, target.column)}, which is not in the model`);
					return;
				}
				link(from, column, "field");
				const variation = (variations.get(column) ?? []).find(
					(item) => item.name.toLowerCase() === target.variation.toLowerCase(),
				);
				if (variation?.hierarchy === undefined) {
					complain(
						from,
						`uses the auto date hierarchy of ${fieldName(target.table, target.column)}, but the column has none`,
					);
					return;
				}
				const hierarchyName = target.hierarchy ?? variation.hierarchy.name;
				const hierarchy = has(idOf("hierarchy", variation.hierarchy.table, hierarchyName));
				if (hierarchy !== undefined) link(from, hierarchy, "dateHierarchy");
				const level =
					target.level === undefined
						? undefined
						: has(idOf("level", variation.hierarchy.table, hierarchyName, target.level));
				if (level !== undefined) link(from, level, "dateHierarchy");
				return;
			}
		}
	};

	const files = new Map(input.report.map((file) => [file.path, file]));
	const consumerIds = new Set<string>();
	for (const use of reportFieldUses(input.report)) {
		const file = files.get(use.path);
		if (file === undefined) continue;
		const id = add(consumerOf(file));
		consumerIds.add(id);
		fieldLinks(id, use.target);
	}

	const alive = new Set<string>();
	const spread = (start: string): void => {
		const stack = [start];
		for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
			if (alive.has(id)) continue;
			alive.add(id);
			for (const edge of uses.get(id) ?? []) stack.push(edge.to);
		}
	};
	for (const id of [...consumerIds, ...roleIds, ...perspectiveIds]) spread(id);

	const joints = relationshipIds.flatMap((id) => {
		const node = nodes.get(id);
		if (node?.kind !== "relationship" || node.from === undefined || node.to === undefined) return [];
		const from = has(idOf("table", node.from.table));
		const to = has(idOf("table", node.to.table));
		return from === undefined || to === undefined || from === to ? [] : [{ id, from, to }];
	});

	const bridged = (): ReadonlySet<string> => {
		const neighbours = new Map<string, Set<string>>();
		for (const { from, to } of joints) {
			neighbours.set(from, (neighbours.get(from) ?? new Set()).add(to));
			neighbours.set(to, (neighbours.get(to) ?? new Set()).add(from));
		}
		const leaves = [...neighbours].flatMap(([id, around]) =>
			!alive.has(id) && around.size <= 1 ? [id] : [],
		);
		for (let id = leaves.pop(); id !== undefined; id = leaves.pop()) {
			const around = neighbours.get(id);
			if (around === undefined) continue;
			neighbours.delete(id);
			for (const other of around) {
				const next = neighbours.get(other);
				if (next === undefined) continue;
				next.delete(id);
				if (!alive.has(other) && next.size <= 1) leaves.push(other);
			}
		}
		const kept = new Set<string>();
		const stack = [...neighbours.keys()].filter((id) => alive.has(id));
		for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
			if (kept.has(id)) continue;
			kept.add(id);
			stack.push(...(neighbours.get(id) ?? []));
		}
		return kept;
	};

	const placeholder = (id: string): string | undefined => {
		const columns = (nodes.get(id)?.children ?? []).flatMap((child) => {
			const node = nodes.get(child);
			return node?.kind === "column" ? [node] : [];
		});
		if (!alive.has(id) || columns.some((column) => alive.has(column.id))) return undefined;
		return (columns.find((column) => column.marks.includes("hidden")) ?? columns[0])?.id;
	};

	for (let changed = true; changed;) {
		changed = false;
		const kept = bridged();
		for (const joint of joints)
			if (!alive.has(joint.id) && kept.has(joint.from) && kept.has(joint.to)) {
				spread(joint.id);
				changed = true;
			}
		for (const id of tableIds) {
			const column = placeholder(id);
			if (column === undefined) continue;
			spread(column);
			changed = true;
		}
	}

	return {
		nodes,
		tables: tableIds,
		relationships: relationshipIds,
		roles: roleIds,
		perspectives: perspectiveIds,
		expressions: expressionIds,
		functions: functionIds,
		uses,
		usedBy,
		alive,
		problems,
	};
};

export const usersOf = (graph: ModelGraph, id: string): ReadonlyArray<Edge> =>
	(graph.usedBy.get(id) ?? []).filter((edge) => !MEMBER_EDGES.has(edge.kind));

export const upstreamOf = (graph: ModelGraph, id: string): ReadonlyArray<Edge> =>
	(graph.uses.get(id) ?? []).filter((edge) => edge.kind !== "home");

export const dependentsOf = (graph: ModelGraph, id: string): ReadonlyArray<Edge> => {
	const table = graph.nodes.get(id)?.kind === "table";
	return (graph.usedBy.get(id) ?? []).filter(
		(edge) => !MEMBER_EDGES.has(edge.kind) || (table && graph.alive.has(edge.from)),
	);
};

const outsideUsers = (graph: ModelGraph, id: string): ReadonlyArray<Edge> => {
	const node = graph.nodes.get(id);
	if (node?.kind !== "table") return usersOf(graph, id);
	const inside = new Set([
		id,
		...node.children.flatMap((child) => [child, ...(graph.nodes.get(child)?.children ?? [])]),
	]);
	return [...inside]
		.flatMap((member) => usersOf(graph, member))
		.filter((edge) => !inside.has(edge.from) && edge.kind !== "relationship");
};

export const usageOf = (graph: ModelGraph, id: string): Usage =>
	graph.alive.has(id) ? "used" : outsideUsers(graph, id).length === 0 ? "unused" : "usedByUnused";

const plainName = (text: string): string =>
	text.startsWith("'") && text.endsWith("'") && text.length > 1
		? text.slice(1, -1).replaceAll("''", "'")
		: text;

const candidates = (graph: ModelGraph, text: string): ReadonlyArray<string> => {
	const trimmed = text.trim();
	const references = daxReferences(trimmed);
	const [reference] = references;
	const existing = (ids: ReadonlyArray<string>): ReadonlyArray<string> =>
		ids.filter((id) => graph.nodes.has(id));
	if (references.length === 1 && reference?.kind === "qualified")
		return existing(
			(["column", "measure", "hierarchy", "calculationItem", "reportMeasure"] as const).map((kind) =>
				idOf(kind, reference.table, reference.name),
			),
		);
	if (references.length === 1 && reference?.kind === "bracket") {
		const named = (kinds: ReadonlySet<NodeKind>): ReadonlyArray<string> =>
			Array.from(graph.nodes.values())
				.filter((node) => kinds.has(node.kind) && node.name.toLowerCase() === reference.name.toLowerCase())
				.map((node) => node.id);
		const measures = named(new Set(["measure", "reportMeasure"]));
		return measures.length > 0 ? measures : named(new Set(["column", "hierarchy"]));
	}
	const name = plainName(trimmed);
	return existing(
		(["table", "expression", "function", "role", "perspective"] as const).map((kind) => idOf(kind, name)),
	);
};

export const findNode = (graph: ModelGraph, text: string): Lookup => {
	const ids = candidates(graph, text);
	const [only] = ids;
	if (ids.length === 1 && only !== undefined) return { kind: "found", id: only };
	if (ids.length > 1) return { kind: "ambiguous", ids };
	const words = text
		.toLowerCase()
		.split(/[^\p{L}\p{N}_]+/u)
		.filter((word) => word.length > 0);
	const last = words.at(-1) ?? "";
	return {
		kind: "missing",
		near:
			last === ""
				? []
				: Array.from(graph.nodes.values())
						.filter(
							(node) =>
								node.kind !== "level" && node.at !== undefined && node.name.toLowerCase().includes(last),
						)
						.slice(0, 8)
						.map((node) => node.id),
	};
};
