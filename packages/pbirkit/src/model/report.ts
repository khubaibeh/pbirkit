import { at } from "@pbirkit/core/expr";

export interface ReportFile {
	readonly path: string;
	readonly value: unknown;
}

export type FieldTarget =
	| { readonly kind: "column"; readonly table: string; readonly name: string }
	| { readonly kind: "measure"; readonly table: string; readonly name: string }
	| { readonly kind: "hierarchy"; readonly table: string; readonly name: string }
	| { readonly kind: "level"; readonly table: string; readonly hierarchy: string; readonly name: string }
	| {
			readonly kind: "variation";
			readonly table: string;
			readonly column: string;
			readonly variation: string;
			readonly hierarchy: string | undefined;
			readonly level: string | undefined;
	  };

export interface FieldUse {
	readonly path: string;
	readonly target: FieldTarget;
}

export interface ReportMeasure {
	readonly table: string;
	readonly name: string;
	readonly expression: string;
}

type Scopes = ReadonlyArray<ReadonlyMap<string, string>>;

interface VariationParts {
	readonly table: string;
	readonly column: string;
	readonly variation: string;
}

const kindKeys: ReadonlyArray<string> = [
	"Column",
	"GroupRef",
	"Measure",
	"Hierarchy",
	"HierarchyLevel",
	"PropertyVariationSource",
];

const stringAt = (value: unknown, key: string): string | undefined => {
	const found = at(value, key);
	return typeof found === "string" ? found : undefined;
};

const aliasScope = (from: ReadonlyArray<unknown>): ReadonlyMap<string, string> => {
	const aliases = new Map<string, string>();
	for (const entry of from) {
		const name = stringAt(entry, "Name");
		const entity = stringAt(entry, "Entity");
		if (name !== undefined && entity !== undefined) aliases.set(name, entity);
	}
	return aliases;
};

const sourceTable = (value: unknown, scopes: Scopes): string | undefined => {
	const ref = at(value, "SourceRef");
	const entity = stringAt(ref, "Entity");
	if (entity !== undefined) return entity;
	const alias = stringAt(ref, "Source");
	if (alias === undefined) return undefined;
	for (let index = scopes.length - 1; index >= 0; index -= 1) {
		const scope = scopes[index];
		if (scope === undefined) continue;
		const table = scope.get(alias);
		if (table !== undefined) return table;
	}
	return undefined;
};

const variationParts = (value: unknown, scopes: Scopes): VariationParts | undefined => {
	const table = sourceTable(at(value, "Expression"), scopes);
	const variation = stringAt(value, "Name");
	const column = stringAt(value, "Property");
	if (table === undefined || variation === undefined || column === undefined) return undefined;
	return { table, column, variation };
};

const variationTarget = (value: unknown, scopes: Scopes): FieldTarget | undefined => {
	const parts = variationParts(value, scopes);
	if (parts === undefined) return undefined;
	return {
		kind: "variation",
		table: parts.table,
		column: parts.column,
		variation: parts.variation,
		hierarchy: undefined,
		level: undefined,
	};
};

const hierarchyTarget = (value: unknown, scopes: Scopes): FieldTarget | undefined => {
	const name = stringAt(value, "Hierarchy");
	if (name === undefined) return undefined;
	const from = at(value, "Expression");
	const table = sourceTable(from, scopes);
	if (table !== undefined) return { kind: "hierarchy", table, name };
	const parts = variationParts(at(from, "PropertyVariationSource"), scopes);
	if (parts === undefined) return undefined;
	return {
		kind: "variation",
		table: parts.table,
		column: parts.column,
		variation: parts.variation,
		hierarchy: name,
		level: undefined,
	};
};

const levelTarget = (value: unknown, scopes: Scopes): FieldTarget | undefined => {
	const name = stringAt(value, "Level");
	if (name === undefined) return undefined;
	const hierarchy = at(at(value, "Expression"), "Hierarchy");
	const hierarchyName = stringAt(hierarchy, "Hierarchy");
	if (hierarchyName === undefined) return undefined;
	const from = at(hierarchy, "Expression");
	const table = sourceTable(from, scopes);
	if (table !== undefined) return { kind: "level", table, hierarchy: hierarchyName, name };
	const parts = variationParts(at(from, "PropertyVariationSource"), scopes);
	if (parts === undefined) return undefined;
	return {
		kind: "variation",
		table: parts.table,
		column: parts.column,
		variation: parts.variation,
		hierarchy: hierarchyName,
		level: name,
	};
};

const propertyTarget = (
	kind: "column" | "measure",
	value: unknown,
	scopes: Scopes,
): FieldTarget | undefined => {
	const table = sourceTable(at(value, "Expression"), scopes);
	const name = stringAt(value, "Property");
	if (table === undefined || name === undefined) return undefined;
	if (kind === "column") return { kind: "column", table, name };
	return { kind: "measure", table, name };
};

const targetOf = (key: string, value: unknown, scopes: Scopes): FieldTarget | undefined => {
	if (key === "Column" || key === "GroupRef") return propertyTarget("column", value, scopes);
	if (key === "Measure") return propertyTarget("measure", value, scopes);
	if (key === "Hierarchy") return hierarchyTarget(value, scopes);
	if (key === "HierarchyLevel") return levelTarget(value, scopes);
	if (key === "PropertyVariationSource") return variationTarget(value, scopes);
	return undefined;
};

const walk = (value: unknown, scopes: Scopes, out: FieldTarget[]): void => {
	if (Array.isArray(value)) {
		for (const item of value) walk(item, scopes, out);
		return;
	}
	if (typeof value !== "object" || value === null) return;
	const from = at(value, "From");
	const next = Array.isArray(from) ? [...scopes, aliasScope(from)] : scopes;
	for (const key of kindKeys) {
		const inner = at(value, key);
		if (inner === undefined) continue;
		const target = targetOf(key, inner, next);
		if (target === undefined) continue;
		out.push(target);
		if (key !== "GroupRef") return;
	}
	for (const key of Object.keys(value)) walk(at(value, key), next, out);
};

const targetKey = (target: FieldTarget): string => {
	if (target.kind === "variation")
		return [
			"variation",
			target.table,
			target.column,
			target.variation,
			target.hierarchy ?? "",
			target.level ?? "",
		].join("\u0000");
	if (target.kind === "level") return ["level", target.table, target.hierarchy, target.name].join("\u0000");
	return [target.kind, target.table, target.name].join("\u0000");
};

export const reportFieldUses = (files: ReadonlyArray<ReportFile>): ReadonlyArray<FieldUse> => {
	const uses: FieldUse[] = [];
	for (const file of files) {
		const targets: FieldTarget[] = [];
		walk(file.value, [], targets);
		const seen = new Set<string>();
		for (const target of targets) {
			const key = targetKey(target);
			if (seen.has(key)) continue;
			seen.add(key);
			uses.push({ path: file.path, target });
		}
	}
	return uses;
};

export const reportMeasures = (value: unknown): ReadonlyArray<ReportMeasure> => {
	const measures: ReportMeasure[] = [];
	const entities = at(value, "entities");
	if (!Array.isArray(entities)) return measures;
	for (const entity of entities) {
		const table = stringAt(entity, "name");
		if (table === undefined) continue;
		const items = at(entity, "measures");
		if (!Array.isArray(items)) continue;
		for (const item of items) {
			const name = stringAt(item, "name");
			const expression = stringAt(item, "expression");
			if (name === undefined || expression === undefined) continue;
			measures.push({ table, name, expression });
		}
	}
	return measures;
};
