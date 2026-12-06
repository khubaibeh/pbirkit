import { describe, expect, it } from "vite-plus/test";

import { findNode, modelGraph, usageOf, usersOf } from "./graph.ts";
import type { ModelGraph, Usage } from "./graph.ts";
import { checkMessage, lineageMessage, treeMessage, unusedMessage } from "./messages.ts";
import type { ModelSource } from "./messages.ts";
import type { ReportFile } from "./report.ts";

const SALES = `table Sales
\tmeasure 'Net Sales' = SUM ( Sales[Amount] ) - [Discounts]
\tmeasure Discounts = SUM ( Sales[Discount] )
\tmeasure Orphan = [Old Total] * 2
\tmeasure 'Old Total' = SUM ( Sales[Legacy] )
\tmeasure Broken = SUM ( Missing[Amount] )
\tcolumn Amount
\t\tsourceColumn: Amount
\tcolumn Discount
\tcolumn Legacy
\tcolumn CustomerKey
\tcolumn SpareKey
\tcolumn 'Order Date'
\t\tvariation Variation
\t\t\tisDefault
\t\t\tdefaultHierarchy: LocalDateTable_1.'Date Hierarchy'
\tcolumn Month
\t\tsortByColumn: MonthNumber
\tcolumn MonthNumber
\tpartition Sales = m
\t\tsource =
\t\t\t\tlet
\t\t\t\t    Source = Base
\t\t\t\tin
\t\t\t\t    Source
`;

const CUSTOMER = `table Customer
\tcolumn CustomerKey
\tcolumn Name
`;

const SPARE = `table Spare
\tcolumn SpareKey
`;

const LOCAL_DATE = `table LocalDateTable_1
\tisHidden
\tcolumn Date
\tcolumn Year
\thierarchy 'Date Hierarchy'
\t\tlevel Year
\t\t\tcolumn: Year
\tannotation __PBI_LocalDateTable = true
`;

const RELATIONSHIPS = `relationship r1
\tfromColumn: Sales.CustomerKey
\ttoColumn: Customer.CustomerKey

relationship r2
\tfromColumn: Sales.SpareKey
\ttoColumn: Spare.SpareKey
`;

const EXPRESSIONS = `expression Base = 1
expression Stale = 2
`;

const source = (property: string, table: string): Record<string, unknown> => ({
	Expression: { SourceRef: { Entity: table } },
	Property: property,
});

const visual = (path: string, fields: ReadonlyArray<unknown>): ReportFile => ({
	path,
	value: {
		visual: {
			visualType: "card",
			query: { queryState: { Values: { projections: fields.map((field) => ({ field })) } } },
		},
	},
});

const REPORT: ReadonlyArray<ReportFile> = [
	visual("pages/p1/visuals/v1/visual.json", [
		{ Measure: source("Net Sales", "Sales") },
		{ Column: source("Name", "Customer") },
	]),
	visual("pages/p1/visuals/v2/visual.json", [
		{ Column: source("Month", "Sales") },
		{
			HierarchyLevel: {
				Expression: {
					Hierarchy: {
						Expression: {
							PropertyVariationSource: {
								Expression: { SourceRef: { Entity: "Sales" } },
								Name: "Variation",
								Property: "Order Date",
							},
						},
						Hierarchy: "Date Hierarchy",
					},
				},
				Level: "Year",
			},
		},
	]),
	visual("pages/p1/visuals/v3/visual.json", [{ Column: source("Gone", "Sales") }]),
];

const graph = modelGraph({
	tmdl: [
		{ path: "tables/Sales.tmdl", text: SALES },
		{ path: "tables/Customer.tmdl", text: CUSTOMER },
		{ path: "tables/Spare.tmdl", text: SPARE },
		{ path: "tables/LocalDateTable_1.tmdl", text: LOCAL_DATE },
		{ path: "relationships.tmdl", text: RELATIONSHIPS },
		{ path: "expressions.tmdl", text: EXPRESSIONS },
	],
	report: REPORT,
});

const model: ModelSource = { name: "Shop", folder: "Shop.SemanticModel/definition", graph };

const idOf = (target: ModelGraph, text: string): string => {
	const lookup = findNode(target, text);
	if (lookup.kind !== "found") throw new Error(`${text} is ${lookup.kind}`);
	return lookup.id;
};

const usage = (text: string): Usage => usageOf(graph, idOf(graph, text));

const build = (files: ReadonlyArray<string>, report: ReadonlyArray<ReportFile> = []): ModelGraph =>
	modelGraph({ tmdl: files.map((text, index) => ({ path: `f${index}.tmdl`, text })), report });

const usageIn = (target: ModelGraph, text: string): Usage => usageOf(target, idOf(target, text));

const page = (fields: ReadonlyArray<unknown>): ReadonlyArray<ReportFile> => [
	visual("pages/p1/visuals/v1/visual.json", fields),
];

const PAIR = `table Spare
\tcolumn SpareKey
\tcolumn SpareName
`;

describe("modelGraph", () => {
	it("marks what a visual reaches through measures as used", () => {
		expect(usage("[Net Sales]")).toBe("used");
		expect(usage("[Discounts]")).toBe("used");
		expect(usage("Sales[Amount]")).toBe("used");
		expect(usage("Sales[Discount]")).toBe("used");
	});

	it("tells unused items from items that only unused items use", () => {
		expect(usage("[Orphan]")).toBe("unused");
		expect(usage("[Old Total]")).toBe("usedByUnused");
		expect(usage("Sales[Legacy]")).toBe("usedByUnused");
	});

	it("follows sort columns", () => {
		expect(usage("Sales[MonthNumber]")).toBe("used");
	});

	it("counts a relationship only when both tables are in use", () => {
		expect(usage("Customer[CustomerKey]")).toBe("used");
		expect(usage("Sales[CustomerKey]")).toBe("used");
		expect(usage("Spare")).toBe("unused");
		expect(usage("Sales[SpareKey]")).toBe("usedByUnused");
	});

	it("follows auto date hierarchies to their levels and columns", () => {
		expect(usage("Sales[Order Date]")).toBe("used");
		expect(usage("LocalDateTable_1")).toBe("used");
		expect(usage("LocalDateTable_1[Year]")).toBe("used");
		expect(usage("LocalDateTable_1[Date]")).toBe("unused");
	});

	it("follows M names from partitions to shared expressions", () => {
		expect(usage("Base")).toBe("used");
		expect(usage("Stale")).toBe("unused");
	});

	it("keeps a table in use when only a role reads it", () => {
		const guarded = modelGraph({
			tmdl: [
				{ path: "tables/Spare.tmdl", text: SPARE },
				{ path: "roles/Reader.tmdl", text: `role Reader\n\ttablePermission Spare = Spare[SpareKey] = 1\n` },
			],
			report: [],
		});
		expect(usageOf(guarded, idOf(guarded, "Spare[SpareKey]"))).toBe("used");
	});

	it("keeps the only column of a measure table in use", () => {
		const measures = modelGraph({
			tmdl: [
				{
					path: "tables/_Measures.tmdl",
					text: `table _Measures\n\tmeasure One = 1\n\tcolumn Value\n\t\tisHidden\n\tpartition _Measures = calculated\n\t\tsource = { BLANK () }\n`,
				},
			],
			report: [visual("pages/p1/visuals/v1/visual.json", [{ Measure: source("One", "_Measures") }])],
		});
		expect(usageOf(measures, idOf(measures, "_Measures[Value]"))).toBe("used");
	});

	it("keeps a hidden column of a measure table in use before a visible one", () => {
		const measures = build(
			[`table _Measures\n\tmeasure One = 1\n\tcolumn Label\n\tcolumn Value\n\t\tisHidden\n`],
			page([{ Measure: source("One", "_Measures") }]),
		);
		expect(usageIn(measures, "_Measures[Value]")).toBe("used");
		expect(usageIn(measures, "_Measures[Label]")).toBe("unused");
	});

	it("keeps a table that joins two tables in use", () => {
		const snowflake = build(
			[
				`table Sales\n\tcolumn Amount\n\tcolumn ProductKey\n\tcolumn OldKey\n`,
				`table Product\n\tcolumn ProductKey\n\tcolumn CategoryKey\n\tcolumn Label\n`,
				`table Category\n\tcolumn CategoryKey\n\tcolumn Name\n`,
				`table Old\n\tcolumn OldKey\n\tcolumn OlderKey\n`,
				`table Older\n\tcolumn OlderKey\n`,
				[
					"relationship a\n\tfromColumn: Sales.ProductKey\n\ttoColumn: Product.ProductKey",
					"relationship b\n\tfromColumn: Product.CategoryKey\n\ttoColumn: Category.CategoryKey",
					"relationship c\n\tfromColumn: Sales.OldKey\n\ttoColumn: Old.OldKey",
					"relationship d\n\tfromColumn: Old.OlderKey\n\ttoColumn: Older.OlderKey",
				].join("\n\n"),
			],
			page([{ Column: source("Amount", "Sales") }, { Column: source("Name", "Category") }]),
		);
		expect(usageIn(snowflake, "Product[ProductKey]")).toBe("used");
		expect(usageIn(snowflake, "Product[CategoryKey]")).toBe("used");
		expect(usageIn(snowflake, "Product[Label]")).toBe("unused");
		expect(usageIn(snowflake, "Old")).toBe("unused");
		expect(usageIn(snowflake, "Older")).toBe("unused");
	});

	it("follows the group by column of a field parameter", () => {
		const parameters = build(
			[
				`table Params\n\tcolumn Params\n\t\trelatedColumnDetails\n\t\t\tgroupByColumn: 'Params Fields'\n\tcolumn 'Params Fields'\n\tcolumn 'Params Order'\n`,
			],
			page([{ Column: source("Params", "Params") }]),
		);
		expect(usageIn(parameters, "Params[Params Fields]")).toBe("used");
		expect(usageIn(parameters, "Params[Params Order]")).toBe("unused");
	});

	it("keeps a column that a role secures in use", () => {
		const secured = build([
			PAIR,
			`role Reader\n\ttablePermission Spare\n\t\tcolumnPermission SpareName\n\t\t\tmetadataPermission: none\n`,
		]);
		expect(usageIn(secured, "Spare[SpareName]")).toBe("used");
		expect(usageIn(secured, "Spare[SpareKey]")).toBe("unused");
	});

	it("keeps what a perspective lists in use", () => {
		const listed = build([
			PAIR,
			`perspective Mobile\n\tperspectiveTable Spare\n\t\tperspectiveColumn SpareName\n`,
		]);
		expect(usageIn(listed, "Spare[SpareName]")).toBe("used");
		expect(usageIn(listed, "Spare[SpareKey]")).toBe("unused");
		const whole = build([PAIR, `perspective Mobile\n\tperspectiveTable Spare\n\t\tincludeAll\n`]);
		expect(usageIn(whole, "Spare[SpareKey]")).toBe("used");
		expect(usageIn(whole, "Spare[SpareName]")).toBe("used");
	});

	it("follows M names from one partition to all columns of another table", () => {
		const steps = [
			"let",
			"    Source = Raw,",
			'    Typed = Table.TransformColumnTypes(Source, {{"A", type date}}),',
			'    Added = Table.AddColumn(Typed, "X", each [Date])',
			"in",
			"    Added",
		];
		const loaded = build(
			[
				`table Raw\n\tcolumn A\n\tcolumn B\n\tpartition Raw = m\n\t\tsource = 1\n`,
				`table Date\n\tcolumn Day\n`,
				`table Clean\n\tcolumn A\n\tpartition Clean = m\n\t\tsource =\n${steps.map((step) => `\t\t\t\t${step}\n`).join("")}`,
			],
			page([{ Column: source("A", "Clean") }]),
		);
		expect(usageIn(loaded, "Raw[A]")).toBe("used");
		expect(usageIn(loaded, "Raw[B]")).toBe("used");
		expect(usageIn(loaded, "Date")).toBe("unused");
	});

	it("reads [Date] next to CALENDAR as the column CALENDAR makes", () => {
		const calendar = build(
			[
				`table Days\n\tcolumn Year\n\tpartition Days = calculated\n\t\tsource = SELECTCOLUMNS ( CALENDAR ( DATE ( 2020, 1, 1 ), DATE ( 2020, 12, 31 ) ), "Year", YEAR ( [Date] ) )\n`,
				`table Other\n\tcolumn Date\n`,
			],
			page([{ Column: source("Year", "Days") }]),
		);
		expect(usageIn(calendar, "Other")).toBe("unused");
	});

	it("does not tie a calculated table to columns it only reads", () => {
		const days = build(
			[
				`table Sales\n\tcolumn Day\n\tcolumn Date\n`,
				`table Days\n\tcolumn Date\n\tpartition Days = calculated\n\t\tsource = CALENDAR ( MIN ( Sales[Day] ), MAX ( Sales[Day] ) )\n`,
			],
			page([{ Column: source("Date", "Days") }]),
		);
		expect(usageIn(days, "Sales[Day]")).toBe("used");
		expect(usageIn(days, "Sales[Date]")).toBe("unused");
	});

	it("reads a plain column name in an iterator from the iterated table", () => {
		const iterated = build(
			[
				`table Sales\n\tmeasure Keys = SUMX ( Spare, [SpareKey] )\n\tcolumn Amount\n\t\tisHidden\n\tcolumn SpareKey\n`,
				PAIR,
			],
			page([{ Measure: source("Keys", "Sales") }]),
		);
		expect(usageIn(iterated, "Spare[SpareKey]")).toBe("used");
		expect(usageIn(iterated, "Sales[SpareKey]")).toBe("unused");
	});

	it("follows a calculated table column to the column it copies", () => {
		const copied = build(
			[PAIR, `table Copy\n\tcolumn SpareName\n\tpartition Copy = calculated\n\t\tsource = Spare\n`],
			page([{ Column: source("SpareName", "Copy") }]),
		);
		expect(usageIn(copied, "Spare[SpareName]")).toBe("used");
		expect(usageIn(copied, "Spare[SpareKey]")).toBe("unused");
	});

	it("links USERELATIONSHIP to the relationship it turns on", () => {
		const dated = build(
			[
				`table Orders\n\tmeasure Shipped = CALCULATE ( COUNTROWS ( Orders ), USERELATIONSHIP ( Orders[ShipDate], Dates[Date] ) )\n\tcolumn OrderDate\n\tcolumn ShipDate\n`,
				`table Dates\n\tcolumn Date\n`,
				"relationship a\n\tfromColumn: Orders.OrderDate\n\ttoColumn: Dates.Date\n\nrelationship b\n\tisActive: false\n\tfromColumn: Orders.ShipDate\n\ttoColumn: Dates.Date\n",
			],
			page([{ Measure: source("Shipped", "Orders") }]),
		);
		const [, inactive] = dated.relationships;
		expect(usersOf(dated, inactive ?? "").map((edge) => dated.nodes.get(edge.from)?.name)).toEqual([
			"Shipped",
		]);
	});

	it("marks a table that only an unused measure reads as used only by unused", () => {
		const stale = build([`table Sales\n\tmeasure Orphan = SUM ( Spare[SpareKey] )\n`, PAIR]);
		expect(usageIn(stale, "Spare")).toBe("usedByUnused");
	});

	it("accepts columns that DAX makes on the fly", () => {
		const series = build([
			`table Sales\n\tmeasure Steps = SUMX ( GENERATESERIES ( 1, 3 ), [Value] )\n\tmeasure Double = SUMX ( ADDCOLUMNS ( Sales, "Twice", 2 ), [Twice] )\n`,
		]);
		expect(series.problems).toEqual([]);
	});

	it("links a report measure under the wrong table and reports it", () => {
		const moved = build(
			[`table Sales\n\tmeasure Total = 1\n`, `table Customer\n\tcolumn Name\n`],
			page([{ Measure: source("Total", "Customer") }]),
		);
		expect(moved.problems.map((problem) => problem.message)).toEqual([
			"uses measure Customer[Total], but the measure is in Sales",
		]);
		expect(usageIn(moved, "[Total]")).toBe("used");
	});

	it("reads names in other scripts", () => {
		const unicode = build(
			[
				`table Ventes\n\tmeasure Total = SUM ( Ventes[Année] ) + SUM ( 'Ventes' [Montant] )\n\tcolumn Année\n\tcolumn Montant\n`,
			],
			page([{ Measure: source("Total", "Ventes") }]),
		);
		expect(unicode.problems).toEqual([]);
		expect(usageIn(unicode, "Ventes[Année]")).toBe("used");
		expect(usageIn(unicode, "Ventes[Montant]")).toBe("used");
	});

	it("reports references that do not resolve", () => {
		expect(graph.problems.map((problem) => problem.message)).toEqual([
			"uses Missing[Amount], but the model has no table Missing",
			"uses column Sales[Gone], which is not in the model",
		]);
	});
});

describe("findNode", () => {
	it("finds tables, measures and columns by DAX names", () => {
		expect(findNode(graph, "Sales").kind).toBe("found");
		expect(findNode(graph, "'Sales'").kind).toBe("found");
		expect(findNode(graph, "sales[net sales]").kind).toBe("found");
	});

	it("asks for a table when a column name is not unique", () => {
		const lookup = findNode(graph, "[CustomerKey]");
		expect(lookup.kind).toBe("ambiguous");
	});

	it("offers close names when nothing matches", () => {
		const lookup = findNode(graph, "[Net]");
		expect(lookup.kind === "missing" ? lookup.near.map((id) => graph.nodes.get(id)?.name) : []).toEqual([
			"Net Sales",
		]);
	});
});

describe("messages", () => {
	it("counts items and unused items in the tree", () => {
		const lines = treeMessage(model).split("\n");
		expect(lines[0]).toBe(
			"Shop model at Shop.SemanticModel/definition: 3 tables, 11 columns, 5 measures, 2 relationships, 2 expressions, 1 auto date table",
		);
		expect(lines[1]).toBe(
			"4 unused, 4 used only by unused, 2 problems. Run pbirkit model unused or pbirkit model check for the lists.",
		);
	});

	it("lists unused items with their file and line", () => {
		expect(unusedMessage(model)).toBe(
			[
				"Shop model at Shop.SemanticModel/definition: unused 3 measures, 3 columns, 1 table, 1 expression",
				"2 references do not resolve, and each one can hide a real use. Run pbirkit model check and fix them first.",
				"tables",
				"├─ table Sales",
				"│  ├─ column [Legacy] [used only by unused] tables/Sales.tmdl:10",
				"│  ├─ column [SpareKey] [used only by unused] tables/Sales.tmdl:12",
				"│  ├─ measure [Orphan] [unused] tables/Sales.tmdl:4",
				"│  ├─ measure [Old Total] [used only by unused] tables/Sales.tmdl:5",
				"│  └─ measure [Broken] [unused] tables/Sales.tmdl:6",
				"└─ table Spare (1 column) [unused] tables/Spare.tmdl:1",
				"   └─ relationship Sales[SpareKey] -> Spare[SpareKey] relationships.tmdl:5",
				"expressions",
				"└─ expression Stale [unused] expressions.tmdl:2",
				"Not checked: other reports on this model, DAX queries, and tools such as Excel. Check them before you remove an item.",
			].join("\n"),
		);
	});

	it("shows both directions of lineage", () => {
		const text = lineageMessage(model, idOf(graph, "[Discounts]"));
		expect(text.split("\n")[0]).toBe("measure Sales[Discounts] tables/Sales.tmdl:3");
		expect(text).toContain("uses\n└─ column Sales[Discount]");
		expect(text).toContain("used by\n└─ measure Sales[Net Sales]\n   └─ visual p1/v1 (card)");
	});

	it("shows the users of the members in a table lineage", () => {
		const text = lineageMessage(model, idOf(graph, "Customer"));
		expect(text).toContain("used by\n");
		expect(text).toContain("visual p1/v1 (card)");
	});

	it("lists each problem with its place", () => {
		expect(checkMessage(model)).toContain(
			"measure Sales[Broken] tables/Sales.tmdl:6: uses Missing[Amount], but the model has no table Missing",
		);
	});
});
