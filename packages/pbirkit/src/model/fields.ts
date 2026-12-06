import * as expr from "@pbirkit/core/expr";

import { CORE_PACKAGE } from "../core-package.ts";
import { isAutoDateTable } from "./tmdl.ts";
import type { Column, Hierarchy, Model } from "./tmdl.ts";

interface Call {
	readonly kind: "call";
	readonly name: "measure";
	readonly args: ReadonlyArray<Value>;
}

type Value =
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "ref"; readonly path: string }
	| Call;

interface Leaf {
	readonly key: string;
	readonly value: Value;
}

interface Branch {
	readonly key: string;
	readonly children: ReadonlyArray<Entry>;
}

type Entry = Leaf | Branch;

interface Named {
	readonly key: string;
	readonly name: string;
}

interface TableItems<T> {
	readonly key: string;
	readonly items: ReadonlyArray<T>;
}

interface MeasureItem extends Named {
	readonly table: string;
}

interface HierarchyItem extends Named {
	readonly levels: ReadonlyArray<Named>;
}

interface DateItem {
	readonly key: string;
	readonly variation: string;
	readonly hierarchy: string;
	readonly levels: ReadonlyArray<Named>;
}

interface DateHierarchy {
	readonly variation: string;
	readonly hierarchy: Hierarchy;
}

interface Catalog {
	readonly tables: ReadonlyArray<Named>;
	readonly measures: ReadonlyArray<MeasureItem>;
	readonly columns: ReadonlyArray<TableItems<Named>>;
	readonly hierarchies: ReadonlyArray<TableItems<HierarchyItem>>;
	readonly dateHierarchies: ReadonlyArray<TableItems<DateItem>>;
	readonly calculationItems: ReadonlyArray<TableItems<Named>>;
}

interface Token {
	readonly kind: "string" | "word" | "char" | "invalid";
	readonly value: string;
}

const TOKEN =
	/\s+|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?\*\/|"((?:[^"\\\n\r]|\\[\s\S])*)"|'((?:[^'\\\n\r]|\\[\s\S])*)'|([\p{ID_Continue}$\u200C\u200D]+)|([\s\S])/gu;

const ESCAPE =
	/\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(0(?![0-9])|\r\n|[^0-9xu])|([\s\S]))/gu;

const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
	["n", "\n"],
	["r", "\r"],
	["t", "\t"],
	["b", "\b"],
	["f", "\f"],
	["v", "\v"],
	["0", "\0"],
	["\n", ""],
	["\r", ""],
	["\r\n", ""],
	["\u2028", ""],
	["\u2029", ""],
]);

const STATEMENTS: ReadonlySet<string> = new Set(["export", "import"]);

const CLOSERS: ReadonlySet<string> = new Set(["}", ")", "]"]);

const PRINT_WIDTH = 120;

const TAB_WIDTH = 2;

const WIDE =
	/[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;

const ZERO_WIDTH = /[\p{Mn}\p{Me}\u200B-\u200F]/u;

const DEFINERS = [
	"defineCalculationItems",
	"defineColumns",
	"defineDateHierarchies",
	"defineHierarchies",
	"defineTables",
] as const;

const MEASURES_TYPE = "Record<string, MeasureExpression<TableRef<typeof tables>>>";

const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const countOf = (value: string, char: string): number => value.split(char).length - 1;

const literal = (value: string): string => {
	const json = JSON.stringify(value);
	return countOf(value, '"') > countOf(value, "'")
		? `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
		: json;
};

const text = (value: string): Value => ({ kind: "text", text: value });

const lowerFirst = (word: string): string =>
	word.replace(/^\p{Lu}+(?=\p{Lu}\p{Ll})|^\p{Lu}+/u, (capitals) => capitals.toLowerCase());

const upperFirst = (word: string): string => {
	const [first = "", ...rest] = Array.from(word);
	return first.toUpperCase() + rest.join("");
};

const keyOf = (name: string): string => {
	const [first, ...rest] = name
		.replaceAll("%", " Pct ")
		.replaceAll("#", " Count ")
		.replaceAll("&", " And ")
		.split(/[^\p{ID_Continue}]+|_+/u)
		.filter((word) => word.length > 0);
	if (first === undefined) return "unnamed";
	const joined = `${lowerFirst(first)}${rest.map(upperFirst).join("")}`;
	return /^[\p{ID_Start}$_]/u.test(joined) ? joined : `_${joined}`;
};

const hashOf = (name: string): string => {
	let hash = 0x811c9dc5;
	for (let index = 0; index < name.length; index += 1)
		hash = Math.imul(hash ^ name.charCodeAt(index), 0x01000193);
	return (hash >>> 0).toString(36).padStart(7, "0");
};

const keyed = <T>(
	items: ReadonlyArray<T>,
	nameOf: (item: T) => string,
): ReadonlyArray<readonly [string, T]> => {
	const unique = new Map<string, T>();
	for (const item of items) if (!unique.has(nameOf(item))) unique.set(nameOf(item), item);
	const bases = [...unique].map(([name, item]) => ({ name, item, base: keyOf(name) }));
	const counts = new Map<string, number>();
	for (const { base } of bases) counts.set(base, (counts.get(base) ?? 0) + 1);
	const used = new Set<string>();
	return bases
		.map((entry) =>
			counts.get(entry.base) === 1 ? entry : { ...entry, base: `${entry.base}_${hashOf(entry.name)}` },
		)
		.toSorted((left, right) => compareText(left.name, right.name))
		.map(({ item, base }) => {
			let key = base;
			for (let attempt = 2; used.has(key); attempt += 1) key = `${base}_${attempt}`;
			used.add(key);
			return [key, item] as const;
		})
		.toSorted(([left], [right]) => compareText(left, right));
};

const named = <T extends { readonly name: string }>(items: ReadonlyArray<T>): ReadonlyArray<Named> =>
	keyed(items, (item) => item.name).map(([key, item]) => ({ key, name: item.name }));

const sameName = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase();

const dateHierarchyOf = (model: Model, column: Column): ReadonlyArray<DateHierarchy> =>
	column.variations
		.toSorted((left, right) => Number(right.isDefault) - Number(left.isDefault))
		.flatMap((variation) => {
			const ref = variation.hierarchy;
			const hierarchy =
				ref === undefined
					? undefined
					: model.tables
							.find((table) => sameName(table.name, ref.table))
							?.hierarchies.find((candidate) => sameName(candidate.name, ref.name));
			return hierarchy === undefined ? [] : [{ variation: variation.name, hierarchy }];
		})
		.slice(0, 1);

const perTable = <T>(key: string, items: ReadonlyArray<T>): ReadonlyArray<TableItems<T>> =>
	items.length === 0 ? [] : [{ key, items }];

const catalogOf = (model: Model): Catalog => {
	const tables = keyed(
		model.tables.filter((table) => !isAutoDateTable(table)),
		(table) => table.name,
	);
	const measures = keyed(
		tables.flatMap(([key, table]) => table.measures.map((measure) => ({ key, measure }))),
		(entry) => entry.measure.name,
	);

	const columns: Array<TableItems<Named>> = [];
	const hierarchies: Array<TableItems<HierarchyItem>> = [];
	const dates: Array<TableItems<DateItem>> = [];
	const items: Array<TableItems<Named>> = [];

	for (const [tableKey, table] of tables) {
		const tableColumns = keyed(table.columns, (column) => column.name);
		columns.push(
			...perTable(
				tableKey,
				tableColumns.map(([key, column]) => ({ key, name: column.name })),
			),
		);
		dates.push(
			...perTable(
				tableKey,
				tableColumns.flatMap(([key, column]) =>
					dateHierarchyOf(model, column).map(({ variation, hierarchy }) => ({
						key,
						variation,
						hierarchy: hierarchy.name,
						levels: named(hierarchy.levels),
					})),
				),
			),
		);
		hierarchies.push(
			...perTable(
				tableKey,
				keyed(table.hierarchies, (hierarchy) => hierarchy.name).map(([key, hierarchy]) => ({
					key,
					name: hierarchy.name,
					levels: named(hierarchy.levels),
				})),
			),
		);
		items.push(...perTable(tableKey, named(table.calculationItems)));
	}

	return {
		tables: tables.map(([key, table]) => ({ key, name: table.name })),
		measures: measures.map(([key, { key: table, measure }]) => ({ key, table, name: measure.name })),
		columns,
		hierarchies,
		dateHierarchies: dates,
		calculationItems: items,
	};
};

const flat = (value: Value): string => {
	switch (value.kind) {
		case "text":
			return literal(value.text);
		case "ref":
			return value.path;
		case "call":
			return `${value.name}(${value.args.map(flat).join(", ")})`;
	}
};

const charWidth = (char: string): number =>
	char === "\t" ? TAB_WIDTH : ZERO_WIDTH.test(char) ? 0 : WIDE.test(char) ? 2 : 1;

const widthOf = (text: string): number => Array.from(text).reduce((sum, char) => sum + charWidth(char), 0);

const fits = (line: string): boolean => widthOf(line) <= PRINT_WIDTH;

const indent = (depth: number, line: string): string => `${"\t".repeat(depth)}${line}`;

const expression = (value: Value, depth: number, head: string, tail: string): ReadonlyArray<string> => {
	const line = indent(depth, `${head}${flat(value)}${tail}`);
	if (value.kind !== "call" || fits(line)) return [line];
	return [
		indent(depth, `${head}${value.name}(`),
		...value.args.flatMap((arg) => expression(arg, depth + 1, "", ",")),
		indent(depth, `)${tail}`),
	];
};

const isShortArgument = (value: Value): boolean =>
	value.kind === "text" && literal(value.text).length <= PRINT_WIDTH / 4;

const breaksInside = (value: Value, head: string, depth: number): boolean =>
	value.kind === "call" &&
	(value.args.length > 1 || !value.args.every(isShortArgument)) &&
	fits(indent(depth, `${head}${value.name}(`));

const property = (key: string, value: Value, depth: number): ReadonlyArray<string> => {
	const head = `${key}: `;
	return fits(indent(depth, `${head}${flat(value)},`)) ||
		widthOf(key) < TAB_WIDTH + 3 ||
		breaksInside(value, head, depth)
		? expression(value, depth, head, ",")
		: [indent(depth, `${key}:`), ...expression(value, depth + 1, "", ",")];
};

const renderEntry = (entry: Entry, depth: number): ReadonlyArray<string> =>
	"value" in entry
		? property(entry.key, entry.value, depth)
		: entry.children.length === 0
			? [indent(depth, `${entry.key}: {},`)]
			: [
					indent(depth, `${entry.key}: {`),
					...entry.children.flatMap((child) => renderEntry(child, depth + 1)),
					indent(depth, "},"),
				];

const renderObject = (head: string, entries: ReadonlyArray<Entry>, tail: string): string =>
	entries.length === 0
		? `${head}{}${tail}`
		: [`${head}{`, ...entries.flatMap((entry) => renderEntry(entry, 1)), `}${tail}`].join("\n");

const renderImport = (keyword: string, names: ReadonlyArray<string>, from: string): string => {
	const line = `${keyword} { ${names.join(", ")} } from "${from}";`;
	return fits(line)
		? line
		: [`${keyword} {`, ...names.map((name) => indent(1, `${name},`)), `} from "${from}";`].join("\n");
};

const leaf = ({ key, name }: Named): Entry => ({ key, value: text(name) });

const branches = <T>(groups: ReadonlyArray<TableItems<T>>, entry: (item: T) => Entry): ReadonlyArray<Entry> =>
	groups.map(({ key, items }) => ({ key, children: items.map(entry) }));

const hierarchyEntry = ({ key, name, levels }: HierarchyItem): Entry => ({
	key,
	children: [
		{ key: "name", value: text(name) },
		{ key: "levels", children: levels.map(leaf) },
	],
});

const dateEntry = ({ key, variation, hierarchy, levels }: DateItem): Entry => ({
	key,
	children: [
		{ key: "variation", value: text(variation) },
		{ key: "hierarchy", value: text(hierarchy) },
		{ key: "levels", children: levels.map(leaf) },
	],
});

const measureEntry = ({ key, table, name }: MeasureItem): Entry => ({
	key,
	value: { kind: "call", name: "measure", args: [{ kind: "ref", path: `tables.${table}` }, text(name)] },
});

export interface FieldCounts {
	readonly tables: number;
	readonly measures: number;
	readonly columns: number;
}

export const fieldCounts = (model: Model): FieldCounts => {
	const catalog = catalogOf(model);
	return {
		tables: catalog.tables.length,
		measures: catalog.measures.length,
		columns: catalog.columns.reduce((sum, { items }) => sum + items.length, 0),
	};
};

export const renderFields = (model: Model): string => {
	const catalog = catalogOf(model);
	const helpers = [...DEFINERS, ...(catalog.measures.length === 0 ? [] : ["measure"])].toSorted(compareText);
	const from = `${CORE_PACKAGE}/expr`;

	return [
		renderImport("import", helpers, from),
		renderImport("import type", ["MeasureExpression", "TableRef"], from),
		renderObject("export const tables = defineTables(", catalog.tables.map(leaf), ");"),
		renderObject(
			"export const measures = ",
			catalog.measures.map(measureEntry),
			` as const satisfies ${MEASURES_TYPE};`,
		),
		renderObject("export const columns = defineColumns(tables, ", branches(catalog.columns, leaf), ");"),
		renderObject(
			"export const { hierarchies, levels } = defineHierarchies(tables, ",
			branches(catalog.hierarchies, hierarchyEntry),
			");",
		),
		renderObject(
			"export const { dateHierarchies, dateLevels } = defineDateHierarchies(columns, ",
			branches(catalog.dateHierarchies, dateEntry),
			");",
		),
		renderObject(
			"export const calculationItems = defineCalculationItems(tables, ",
			branches(catalog.calculationItems, leaf),
			");",
		),
	]
		.join("\n\n")
		.concat("\n");
};

export interface FieldMember {
	readonly path: ReadonlyArray<string>;
	readonly value: unknown;
}

const recordOf = <T, V>(
	items: ReadonlyArray<T>,
	entry: (item: T) => readonly [string, V],
): Record<string, V> => Object.fromEntries(items.map(entry));

const namesOf = (items: ReadonlyArray<Named>): Record<string, string> =>
	recordOf(items, ({ key, name }) => [key, name]);

const membersOf = (path: ReadonlyArray<string>, value: unknown, depth: number): ReadonlyArray<FieldMember> =>
	depth === 0
		? [{ path, value }]
		: typeof value === "object" && value !== null
			? Object.entries(value).flatMap(([key, child]) => membersOf([...path, key], child, depth - 1))
			: [];

export const fieldMembers = (model: Model): ReadonlyArray<FieldMember> => {
	const catalog = catalogOf(model);
	const tables = expr.defineTables(namesOf(catalog.tables));
	const measures = Object.fromEntries(
		catalog.measures.flatMap(({ key, table, name }) => {
			const source = tables[table];
			return source === undefined ? [] : [[key, expr.measure(source, name)] as const];
		}),
	);
	const columns = expr.defineColumns(
		tables,
		recordOf(catalog.columns, ({ key, items }) => [key, namesOf(items)]),
	);
	const { hierarchies, levels } = expr.defineHierarchies(
		tables,
		recordOf(catalog.hierarchies, ({ key, items }) => [
			key,
			recordOf(items, (item) => [item.key, { name: item.name, levels: namesOf(item.levels) }]),
		]),
	);
	const { dateHierarchies, dateLevels } = expr.defineDateHierarchies(
		columns,
		recordOf(catalog.dateHierarchies, ({ key, items }) => [
			key,
			recordOf(items, (item) => [
				item.key,
				{ variation: item.variation, hierarchy: item.hierarchy, levels: namesOf(item.levels) },
			]),
		]),
	);

	return [
		...membersOf(["measures"], measures, 1),
		...membersOf(["columns"], columns, 2),
		...membersOf(["hierarchies"], hierarchies, 2),
		...membersOf(["dateHierarchies"], dateHierarchies, 2),
		...membersOf(["levels"], levels, 3),
		...membersOf(["dateLevels"], dateLevels, 3),
	];
};

const isBadEscape = ([, braced, , , , bad]: RegExpMatchArray): boolean =>
	bad !== undefined || (braced !== undefined && Number.parseInt(braced, 16) > 0x10ffff);

const decode = (text: string): string | undefined =>
	Array.from(text.matchAll(ESCAPE)).some(isBadEscape)
		? undefined
		: text.replace(
				ESCAPE,
				(_raw: string, braced?: string, four?: string, two?: string, other?: string): string => {
					const hex = braced ?? four ?? two;
					return hex === undefined
						? (SIMPLE_ESCAPES.get(other ?? "") ?? other ?? "")
						: String.fromCodePoint(Number.parseInt(hex, 16));
				},
			);

const tokenOf = ([, double, single, word, char]: RegExpMatchArray): Token | undefined => {
	const quoted = double ?? single;
	if (quoted !== undefined) {
		const value = decode(quoted);
		return value === undefined ? { kind: "invalid", value: quoted } : { kind: "string", value };
	}
	if (word !== undefined) return { kind: "word", value: word };
	return char === undefined ? undefined : { kind: "char", value: char };
};

const isChar = (token: Token | undefined, value: string): boolean =>
	token?.kind === "char" && token.value === value;

const isOptional = (token: Token, next: Token | undefined): boolean =>
	(isChar(token, ";") && (next === undefined || (next.kind === "word" && STATEMENTS.has(next.value)))) ||
	(isChar(token, ",") && next?.kind === "char" && CLOSERS.has(next.value));

function* significant(text: string): Generator<Token, void, undefined> {
	let previous: Token | undefined;
	for (const match of text.matchAll(TOKEN)) {
		const token = tokenOf(match);
		if (token === undefined) continue;
		if (previous !== undefined && !isOptional(previous, token)) yield previous;
		previous = token;
	}
	if (previous !== undefined && !isOptional(previous, undefined)) yield previous;
}

export const sameFields = (left: string, right: string): boolean => {
	if (left === right) return true;
	const others = significant(right);
	for (const token of significant(left)) {
		const other = others.next();
		if (other.done === true || other.value.kind !== token.kind || other.value.value !== token.value)
			return false;
	}
	return others.next().done === true;
};
