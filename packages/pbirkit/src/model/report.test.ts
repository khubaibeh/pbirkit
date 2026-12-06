import { describe, expect, it } from "vite-plus/test";

import { reportFieldUses, reportMeasures } from "./report.ts";

const source = (entity: string) => ({ SourceRef: { Entity: entity } });

const column = (entity: string, name: string) => ({
	Column: { Expression: source(entity), Property: name },
});

describe("reportFieldUses", () => {
	it("collects columns, measures, hierarchies and levels from a visual", () => {
		const value = {
			visual: {
				query: {
					queryState: {
						Values: {
							projections: [
								{ field: column("Sales", "Net Amount") },
								{ field: { Measure: { Expression: source("_Measures"), Property: "Net Sales" } } },
								{ field: { Hierarchy: { Expression: source("Date"), Hierarchy: "Calendar" } } },
								{
									field: {
										HierarchyLevel: {
											Expression: {
												Hierarchy: { Expression: source("Date"), Hierarchy: "Calendar" },
											},
											Level: "Year",
										},
									},
								},
							],
						},
					},
				},
			},
		};

		expect(reportFieldUses([{ path: "visual.json", value }])).toEqual([
			{ path: "visual.json", target: { kind: "column", table: "Sales", name: "Net Amount" } },
			{ path: "visual.json", target: { kind: "measure", table: "_Measures", name: "Net Sales" } },
			{ path: "visual.json", target: { kind: "hierarchy", table: "Date", name: "Calendar" } },
			{ path: "visual.json", target: { kind: "level", table: "Date", hierarchy: "Calendar", name: "Year" } },
		]);
	});

	it("looks inside containers such as an aggregation", () => {
		const value = {
			Select: [
				{
					Aggregation: {
						Function: 0,
						Expression: column("Sales", "Quantity"),
					},
				},
			],
		};

		expect(reportFieldUses([{ path: "aggregate.json", value }])).toEqual([
			{ path: "aggregate.json", target: { kind: "column", table: "Sales", name: "Quantity" } },
		]);
	});

	it("resolves aliases and lets inner scopes shadow outer ones", () => {
		const value = {
			Version: 2,
			From: [{ Name: "s", Entity: "Sales", Type: 0 }, { Name: "t" }],
			Where: [
				{
					Condition: {
						Column: { Expression: { SourceRef: { Source: "s" } }, Property: "Region" },
					},
				},
				{
					From: [{ Name: "s", Entity: "Date", Type: 0 }],
					Where: [
						{
							Condition: {
								Column: { Expression: { SourceRef: { Source: "s" } }, Property: "Year" },
							},
						},
						{
							Condition: {
								Column: { Expression: { SourceRef: { Source: "t" } }, Property: "Nope" },
							},
						},
						{
							Condition: {
								Column: { Expression: { SourceRef: { Source: "missing" } }, Property: "Nope" },
							},
						},
					],
				},
			],
		};

		expect(reportFieldUses([{ path: "filter.json", value }])).toEqual([
			{ path: "filter.json", target: { kind: "column", table: "Sales", name: "Region" } },
			{ path: "filter.json", target: { kind: "column", table: "Date", name: "Year" } },
		]);
	});

	it("dedupes targets inside one file and keeps them across files", () => {
		const value = { first: column("Sales", "Net Amount"), second: column("Sales", "Net Amount") };
		const files = [
			{ path: "a.json", value },
			{ path: "b.json", value },
		];

		expect(reportFieldUses(files)).toEqual([
			{ path: "a.json", target: { kind: "column", table: "Sales", name: "Net Amount" } },
			{ path: "b.json", target: { kind: "column", table: "Sales", name: "Net Amount" } },
		]);
	});

	it("reads all three variation forms", () => {
		const variation = {
			PropertyVariationSource: {
				Expression: source("Sales"),
				Name: "Variation",
				Property: "Order Date",
			},
		};
		const value = {
			withLevel: {
				HierarchyLevel: {
					Expression: { Hierarchy: { Expression: variation, Hierarchy: "Date Hierarchy" } },
					Level: "Year",
				},
			},
			withoutLevel: { Hierarchy: { Expression: variation, Hierarchy: "Date Hierarchy" } },
			bare: variation,
		};

		expect(reportFieldUses([{ path: "variation.json", value }])).toEqual([
			{
				path: "variation.json",
				target: {
					kind: "variation",
					table: "Sales",
					column: "Order Date",
					variation: "Variation",
					hierarchy: "Date Hierarchy",
					level: "Year",
				},
			},
			{
				path: "variation.json",
				target: {
					kind: "variation",
					table: "Sales",
					column: "Order Date",
					variation: "Variation",
					hierarchy: "Date Hierarchy",
					level: undefined,
				},
			},
			{
				path: "variation.json",
				target: {
					kind: "variation",
					table: "Sales",
					column: "Order Date",
					variation: "Variation",
					hierarchy: undefined,
					level: undefined,
				},
			},
		]);
	});

	it("keeps walking past a kind that does not decode", () => {
		const value = {
			SparklineData: {
				Measure: { Measure: { Expression: source("Sales"), Property: "Total" } },
				Groupings: [{ Column: { Expression: source("Sales"), Property: "Month" } }],
			},
		};

		expect(reportFieldUses([{ path: "sparkline.json", value }])).toEqual([
			{ path: "sparkline.json", target: { kind: "measure", table: "Sales", name: "Total" } },
			{ path: "sparkline.json", target: { kind: "column", table: "Sales", name: "Month" } },
		]);
	});

	it("reads a group reference and its grouped columns", () => {
		const value = {
			GroupRef: {
				Expression: source("Product"),
				Property: "Color (groups)",
				GroupedColumns: [{ Column: { Expression: source("Product"), Property: "Color" } }],
			},
		};

		expect(reportFieldUses([{ path: "group.json", value }])).toEqual([
			{ path: "group.json", target: { kind: "column", table: "Product", name: "Color (groups)" } },
			{ path: "group.json", target: { kind: "column", table: "Product", name: "Color" } },
		]);
	});

	it("resolves a group reference alias", () => {
		const value = {
			From: [{ Name: "p", Entity: "Product" }],
			GroupRef: {
				Expression: { SourceRef: { Source: "p" } },
				Property: "Color (groups)",
				GroupedColumns: [{ Column: { Expression: { SourceRef: { Source: "p" } }, Property: "Color" } }],
			},
		};

		expect(reportFieldUses([{ path: "group.json", value }])).toEqual([
			{ path: "group.json", target: { kind: "column", table: "Product", name: "Color (groups)" } },
			{ path: "group.json", target: { kind: "column", table: "Product", name: "Color" } },
		]);
	});

	it("ignores values that are not objects", () => {
		expect(
			reportFieldUses([
				{ path: "a.json", value: 42 },
				{ path: "b.json", value: null },
				{ path: "c.json", value: [1, "two", false] },
			]),
		).toEqual([]);
	});
});

describe("reportMeasures", () => {
	it("reads well formed measures and skips malformed entries", () => {
		const value = {
			entities: [
				{
					name: "Sales",
					measures: [
						{ name: "Total", expression: "SUM(Sales[Amount])" },
						{ name: 7, expression: "SUM(Sales[Amount])" },
						{ name: "No Expression" },
						{ name: "Bad Expression", expression: 3 },
					],
				},
				{ name: "No Measures" },
				{ measures: [{ name: "Orphan", expression: "1" }] },
				"nope",
			],
		};

		expect(reportMeasures(value)).toEqual([
			{ table: "Sales", name: "Total", expression: "SUM(Sales[Amount])" },
		]);
	});

	it("returns nothing for a malformed document", () => {
		expect(reportMeasures(null)).toEqual([]);
		expect(reportMeasures({ entities: "x" })).toEqual([]);
		expect(reportMeasures({})).toEqual([]);
	});
});
