import { col, entity, hierarchy, level, variation } from "./field.ts";
import type {
	ColumnExpression,
	EntityRef,
	HierarchyExpression,
	HierarchyLevelExpression,
	VariationExpression,
} from "./field.ts";

type Names = Readonly<Record<string, string>>;

type Tables = Readonly<Record<string, EntityRef>>;

type Columns = Readonly<Record<string, Readonly<Record<string, ColumnExpression<EntityRef>>>>>;

export interface HierarchyNames {
	readonly name: string;
	readonly levels: Names;
}

export interface DateHierarchyNames {
	readonly variation: string;
	readonly hierarchy: string;
	readonly levels: Names;
}

type Only<T, K extends PropertyKey> = T & { readonly [P in Exclude<keyof T, K>]: never };

type PerTable<T, V> = { readonly [K in keyof T]?: Readonly<Record<string, V>> };

type PerColumn<C, V> = { readonly [K in keyof C]?: { readonly [P in keyof C[K]]?: V } };

type OnlyColumns<D, C> = Only<D, keyof C> & {
	readonly [K in keyof D & keyof C]: Only<D[K], keyof C[K]>;
};

type SourceOf<C> = C extends ColumnExpression<infer S> ? S : never;

type DateOf<C> = HierarchyExpression<VariationExpression<SourceOf<C>>>;

type LevelsOf<N, E> = N extends { readonly levels: infer L }
	? { readonly [Q in keyof L]: HierarchyLevelExpression<E> }
	: never;

export type TableRef<T extends Tables> = T[keyof T];

export interface HierarchyCatalog<H, L> {
	readonly hierarchies: H;
	readonly levels: L;
}

export interface DateHierarchyCatalog<H, L> {
	readonly dateHierarchies: H;
	readonly dateLevels: L;
}

const mapValues = <A, B>(
	record: Readonly<Record<string, A>>,
	f: (value: A, key: string) => B,
): Record<string, B> =>
	Object.fromEntries(Object.entries(record).map(([key, value]) => [key, f(value, key)]));

const levelsOf = (parent: HierarchyExpression, names: Names): Record<string, HierarchyLevelExpression> =>
	mapValues(names, (name) => level(parent, name));

export function defineTables<const T extends Names>(names: T): { readonly [K in keyof T]: EntityRef<T[K]> };
export function defineTables(names: Names) {
	return mapValues(names, (name) => entity(name));
}

export function defineColumns<const T extends Tables, const C extends PerTable<T, string>>(
	tables: T,
	columns: Only<C, keyof T>,
): { readonly [K in keyof C & keyof T]: { readonly [P in keyof NonNullable<C[K]>]: ColumnExpression<T[K]> } };
export function defineColumns(tables: Tables, columns: Readonly<Record<string, Names>>) {
	return Object.fromEntries(
		Object.entries(columns).flatMap(([key, names]) => {
			const table = tables[key];
			return table === undefined ? [] : [[key, mapValues(names, (name) => col(table, name))]];
		}),
	);
}

export function defineHierarchies<const T extends Tables, const H extends PerTable<T, HierarchyNames>>(
	tables: T,
	hierarchies: Only<H, keyof T>,
): HierarchyCatalog<
	{
		readonly [K in keyof H & keyof T]: { readonly [P in keyof NonNullable<H[K]>]: HierarchyExpression<T[K]> };
	},
	{
		readonly [K in keyof H & keyof T]: {
			readonly [P in keyof NonNullable<H[K]>]: LevelsOf<NonNullable<H[K]>[P], HierarchyExpression<T[K]>>;
		};
	}
>;
export function defineHierarchies(
	tables: Tables,
	hierarchies: Readonly<Record<string, Readonly<Record<string, HierarchyNames>>>>,
) {
	const known = Object.entries(hierarchies).flatMap(([key, names]) => {
		const table = tables[key];
		return table === undefined
			? []
			: [[key, mapValues(names, (shape) => ({ shape, built: hierarchy(table, shape.name) }))] as const];
	});
	return {
		hierarchies: Object.fromEntries(
			known.map(([key, items]) => [key, mapValues(items, ({ built }) => built)]),
		),
		levels: Object.fromEntries(
			known.map(([key, items]) => [
				key,
				mapValues(items, ({ shape, built }) => levelsOf(built, shape.levels)),
			]),
		),
	};
}

export function defineDateHierarchies<
	const C extends Columns,
	const D extends PerColumn<C, DateHierarchyNames>,
>(
	columns: C,
	dates: OnlyColumns<D, C>,
): DateHierarchyCatalog<
	{
		readonly [K in keyof D & keyof C]: {
			readonly [P in keyof NonNullable<D[K]> & keyof C[K]]: DateOf<C[K][P]>;
		};
	},
	{
		readonly [K in keyof D & keyof C]: {
			readonly [P in keyof NonNullable<D[K]> & keyof C[K]]: LevelsOf<NonNullable<D[K]>[P], DateOf<C[K][P]>>;
		};
	}
>;
export function defineDateHierarchies(
	columns: Columns,
	dates: Readonly<Record<string, Readonly<Record<string, DateHierarchyNames>>>>,
) {
	const known = Object.entries(dates).flatMap(([key, names]) => {
		const table = columns[key];
		if (table === undefined) return [];
		const items = Object.entries(names).flatMap(([columnKey, shape]) => {
			const column = table[columnKey];
			if (column === undefined) return [];
			const { Expression, Property } = column.Column;
			return [
				[
					columnKey,
					{ shape, built: hierarchy(variation(Expression, shape.variation, Property), shape.hierarchy) },
				] as const,
			];
		});
		return [[key, Object.fromEntries(items)] as const];
	});
	return {
		dateHierarchies: Object.fromEntries(
			known.map(([key, items]) => [key, mapValues(items, ({ built }) => built)]),
		),
		dateLevels: Object.fromEntries(
			known.map(([key, items]) => [
				key,
				mapValues(items, ({ shape, built }) => levelsOf(built, shape.levels)),
			]),
		),
	};
}

export function defineCalculationItems<const T extends Tables, const I extends PerTable<T, string>>(
	tables: T,
	items: Only<I, keyof T>,
): { readonly [K in keyof I & keyof T]: NonNullable<I[K]> };
export function defineCalculationItems(tables: Tables, items: Readonly<Record<string, Names>>) {
	return Object.fromEntries(Object.entries(items).filter(([key]) => tables[key] !== undefined));
}
