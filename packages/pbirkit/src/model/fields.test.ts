import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { CORE_PACKAGE } from "../core-package.ts";
import { fieldMembers, renderFields, sameFields } from "./fields.ts";
import { parseModel } from "./tmdl.ts";

const SALES = `table Sales
\tmeasure 'Net Sales' = 1
\tcolumn Amount
\tcolumn Secret
\t\tisHidden
\thierarchy Calendar
\t\tlevel Year
\t\t\tcolumn: Amount
\t\tlevel Month
\t\t\tcolumn: Secret
\tcolumn 'Order Date'
\t\tvariation Variation
\t\t\tisDefault
\t\t\tdefaultHierarchy: LocalDateTable_1.'Date Hierarchy'
`;

const LOCAL_DATE = `table LocalDateTable_1
\tisHidden
\tcolumn Date
\tcolumn Year
\tcolumn Month
\thierarchy 'Date Hierarchy'
\t\tlevel Year
\t\t\tcolumn: Year
\t\tlevel Month
\t\t\tcolumn: Month
\tannotation __PBI_LocalDateTable = true
`;

const TEMPLATE = `table DateTableTemplate_1
\tisHidden
\tcolumn Date
\tannotation __PBI_TemplateDateTable = true
`;

const TIME = `table 'Time Intelligence'
\tcolumn 'Time Calculation'
\tcalculationGroup
\t\tcalculationItem YTD = CALCULATE ( SELECTEDMEASURE (), DATESYTD ( 'Date'[Date] ) )
\t\tcalculationItem MTD = CALCULATE ( SELECTEDMEASURE (), DATESMTD ( 'Date'[Date] ) )
`;

const CATALOG_MODEL = parseModel([
	{ path: "tables/Sales.tmdl", text: SALES },
	{ path: "tables/Time.tmdl", text: TIME },
	{ path: "tables/LocalDateTable_1.tmdl", text: LOCAL_DATE },
	{ path: "tables/DateTableTemplate_1.tmdl", text: TEMPLATE },
]);

const CATALOG = renderFields(CATALOG_MODEL);

const EXPECTED = `import {
\tdefineCalculationItems,
\tdefineColumns,
\tdefineDateHierarchies,
\tdefineHierarchies,
\tdefineTables,
\tmeasure,
} from "${CORE_PACKAGE}/expr";

import type { MeasureExpression, TableRef } from "${CORE_PACKAGE}/expr";

export const tables = defineTables({
\tsales: "Sales",
\ttimeIntelligence: "Time Intelligence",
});

export const measures = {
\tnetSales: measure(tables.sales, "Net Sales"),
} as const satisfies Record<string, MeasureExpression<TableRef<typeof tables>>>;

export const columns = defineColumns(tables, {
\tsales: {
\t\tamount: "Amount",
\t\torderDate: "Order Date",
\t\tsecret: "Secret",
\t},
\ttimeIntelligence: {
\t\ttimeCalculation: "Time Calculation",
\t},
});

export const { hierarchies, levels } = defineHierarchies(tables, {
\tsales: {
\t\tcalendar: {
\t\t\tname: "Calendar",
\t\t\tlevels: {
\t\t\t\tmonth: "Month",
\t\t\t\tyear: "Year",
\t\t\t},
\t\t},
\t},
});

export const { dateHierarchies, dateLevels } = defineDateHierarchies(columns, {
\tsales: {
\t\torderDate: {
\t\t\tvariation: "Variation",
\t\t\thierarchy: "Date Hierarchy",
\t\t\tlevels: {
\t\t\t\tmonth: "Month",
\t\t\t\tyear: "Year",
\t\t\t},
\t\t},
\t},
});

export const calculationItems = defineCalculationItems(tables, {
\ttimeIntelligence: {
\t\tmtd: "MTD",
\t\tytd: "YTD",
\t},
});
`;

const KEYS = `table _Measures
\tmeasure 'Net Sales YoY %' = 1
\tmeasure 'Customer ID' = 1
\tmeasure free_float_hr_cnt = 1
\tmeasure 'Année' = 1
\tmeasure '2024 Target' = 1
\tmeasure class = 1
\tmeasure — = 1
\tmeasure __proto__ = 1
\tmeasure OrderDate = 1
\tmeasure SKU = 1
\tmeasure IDNumber = 1
`;

const CLASH = `table Sales
\tmeasure 'Net Sales' = 1
\tmeasure 'Net-Sales' = 1
`;

const LONG = `table 'Sales Performance Overview'
\tmeasure 'Average Revenue Per Customer Across All Regions And Sales Channels' = 1
\tmeasure 'Say "hi"' = 1
\tcolumn Country
\thierarchy 'Geography Drill Path For Regional Sales Managers And Their Directors In Every Country Today'
\t\tlevel 'Country Or Region Of The Shipping Address'
\t\t\tcolumn: Country
\tcalculationGroup
\t\tcalculationItem 'Prior Year To Date Revenue Adjusted For Currency Changes And Late Returns' = SELECTEDMEASURE ()
`;

const WRAPPED = `import {
\tdefineCalculationItems,
\tdefineColumns,
\tdefineDateHierarchies,
\tdefineHierarchies,
\tdefineTables,
\tmeasure,
} from "${CORE_PACKAGE}/expr";

import type { MeasureExpression, TableRef } from "${CORE_PACKAGE}/expr";

export const tables = defineTables({
\tsalesPerformanceOverview: "Sales Performance Overview",
});

export const measures = {
\taverageRevenuePerCustomerAcrossAllRegionsAndSalesChannels: measure(
\t\ttables.salesPerformanceOverview,
\t\t"Average Revenue Per Customer Across All Regions And Sales Channels",
\t),
\tsayHi: measure(tables.salesPerformanceOverview, 'Say "hi"'),
} as const satisfies Record<string, MeasureExpression<TableRef<typeof tables>>>;

export const columns = defineColumns(tables, {
\tsalesPerformanceOverview: {
\t\tcountry: "Country",
\t},
});

export const { hierarchies, levels } = defineHierarchies(tables, {
\tsalesPerformanceOverview: {
\t\tgeographyDrillPathForRegionalSalesManagersAndTheirDirectorsInEveryCountryToday: {
\t\t\tname: "Geography Drill Path For Regional Sales Managers And Their Directors In Every Country Today",
\t\t\tlevels: {
\t\t\t\tcountryOrRegionOfTheShippingAddress: "Country Or Region Of The Shipping Address",
\t\t\t},
\t\t},
\t},
});

export const { dateHierarchies, dateLevels } = defineDateHierarchies(columns, {});

export const calculationItems = defineCalculationItems(tables, {
\tsalesPerformanceOverview: {
\t\tpriorYearToDateRevenueAdjustedForCurrencyChangesAndLateReturns:
\t\t\t"Prior Year To Date Revenue Adjusted For Currency Changes And Late Returns",
\t},
});
`;

describe("renderFields", () => {
	it("renders the whole catalog of a small model", () => {
		expect(CATALOG).toBe(EXPECTED);
	});

	it("turns names into keys", () => {
		const text = renderFields(parseModel([{ path: "tables/Keys.tmdl", text: KEYS }]));
		expect(text).toContain(`export const tables = defineTables({
\tmeasures: "_Measures",
});`);
		expect(text).toContain(`export const measures = {
\t_2024Target: measure(tables.measures, "2024 Target"),
\tannée: measure(tables.measures, "Année"),
\tclass: measure(tables.measures, "class"),
\tcustomerID: measure(tables.measures, "Customer ID"),
\tfreeFloatHrCnt: measure(tables.measures, "free_float_hr_cnt"),
\tidNumber: measure(tables.measures, "IDNumber"),
\tnetSalesYoYPct: measure(tables.measures, "Net Sales YoY %"),
\torderDate: measure(tables.measures, "OrderDate"),
\tproto: measure(tables.measures, "__proto__"),
\tsku: measure(tables.measures, "SKU"),
\tunnamed: measure(tables.measures, "—"),
} as const satisfies Record<string, MeasureExpression<TableRef<typeof tables>>>;`);
	});

	it("hashes both names when keys clash", () => {
		const text = renderFields(parseModel([{ path: "tables/Clash.tmdl", text: CLASH }]));
		const keys = [...text.matchAll(/\t(netSales_[0-9a-z]{7}): measure/gu)].map((match) => match[1] ?? "");
		expect(keys).toHaveLength(2);
		expect(new Set(keys).size).toBe(2);
		expect(keys.every((key) => /^netSales_[0-9a-z]{7}$/u.test(key))).toBe(true);
		expect(text).not.toContain("\tnetSales: measure");
	});

	it("picks the default variation of a date column", () => {
		const sales = `table Sales
\tcolumn 'Order Date'
\t\tvariation First
\t\t\tdefaultHierarchy: LocalDateTable_1.'Date Hierarchy'
\t\tvariation Second
\t\t\tisDefault
\t\t\tdefaultHierarchy: LocalDateTable_2.'Date Hierarchy'
`;
		const text = renderFields(
			parseModel([
				{ path: "tables/Sales.tmdl", text: sales },
				{ path: "tables/LocalDateTable_1.tmdl", text: LOCAL_DATE },
				{
					path: "tables/LocalDateTable_2.tmdl",
					text: LOCAL_DATE.replace("LocalDateTable_1", "LocalDateTable_2"),
				},
			]),
		);
		expect(text).toContain('\t\torderDate: {\n\t\t\tvariation: "Second",');
		expect(text).not.toContain('"First"');
	});

	it("wraps long entries and picks quotes the way the formatter does", () => {
		expect(renderFields(parseModel([{ path: "tables/Sales.tmdl", text: LONG }]))).toBe(WRAPPED);
	});

	it("does not depend on the order of the files", () => {
		const alpha = `table Alpha\n\tcolumn A\n`;
		const beta = `table Beta\n\tmeasure Total = 1\n`;
		const forward = renderFields(
			parseModel([
				{ path: "a.tmdl", text: alpha },
				{ path: "b.tmdl", text: beta },
			]),
		);
		const reversed = renderFields(
			parseModel([
				{ path: "b.tmdl", text: beta },
				{ path: "a.tmdl", text: alpha },
			]),
		);
		expect(reversed).toBe(forward);
	});

	it("renders an empty model with every export", () => {
		const text = renderFields(parseModel([]));
		expect(text).toContain("export const tables = defineTables({});");
		expect(text).toContain("export const columns = defineColumns(tables, {});");
		expect(text).toContain("export const calculationItems = defineCalculationItems(tables, {});");
		expect(text).not.toContain("measure,");
	});
});

describe("sameFields", () => {
	it("ignores formatting differences", () => {
		const loose = CATALOG.replaceAll("\t", "    ")
			.replaceAll('"', "'")
			.replaceAll(/,[ ]*\n([ ]*[})\]])/gu, "\n$1")
			.replaceAll(";", "")
			.replaceAll("\n", "\r\n\r\n");
		expect(sameFields(CATALOG, loose)).toBe(true);
	});

	it("tells a changed string from the same text", () => {
		const renamed = CATALOG.replace('"Net Sales"', '"Net Revenue"');
		expect(sameFields(CATALOG, renamed)).toBe(false);
	});

	it("tells a changed key from the same text", () => {
		const rekeyed = CATALOG.replace("\tnetSales:", "\tsalesNet:");
		expect(sameFields(CATALOG, rekeyed)).toBe(false);
	});

	it("accepts a semicolon only where a statement ends", () => {
		expect(
			sameFields(
				CATALOG,
				CATALOG.replace('measure(tables.sales, "Net Sales")', 'measure;(tables.sales, "Net Sales")'),
			),
		).toBe(false);
		expect(
			sameFields(
				CATALOG,
				CATALOG.replace('measure(tables.sales, "Net Sales")', 'measure(tables.sales;, "Net Sales")'),
			),
		).toBe(false);
		expect(sameFields(CATALOG, CATALOG.replaceAll(");\n", ");;\n"))).toBe(false);
	});

	it("tells broken strings and escapes from the same text", () => {
		expect(sameFields(CATALOG, CATALOG.replace('"Net Sales"', '"\\x4eet Sales"'))).toBe(true);
		expect(sameFields(CATALOG, CATALOG.replace('"Net Sales"', '"\\xNet Sales"'))).toBe(false);
		expect(sameFields(CATALOG, CATALOG.replace('"Net Sales"', '"\\1Net Sales"'))).toBe(false);
		expect(sameFields(CATALOG, CATALOG.replace('"Net Sales"', '"Net\nSales"'))).toBe(false);
	});

	it("treats an escaped line separator as a line continuation", () => {
		const text = renderFields(
			parseModel([{ path: "tables/T.tmdl", text: "table T\n\tcolumn 'a\u2028b'\n" }]),
		);
		expect(sameFields(text, text.replace("a\u2028b", "a\\\u2028b"))).toBe(false);
		expect(sameFields(text, text.replace("a\u2028b", "a\\u2028b"))).toBe(true);
	});

	it("ends a line comment at a line separator", () => {
		expect(sameFields(CATALOG, `${CATALOG}// note\u2028export const extra = 1;\n`)).toBe(false);
		expect(sameFields(CATALOG, `${CATALOG}// note\n`)).toBe(true);
	});
});

describe("fieldMembers", () => {
	it("builds each member with the same JSON as the file", () => {
		const members = new Map(fieldMembers(CATALOG_MODEL).map(({ path, value }) => [path.join("."), value]));
		expect(members.get("measures.netSales")).toEqual({
			Measure: { Expression: { SourceRef: { Entity: "Sales" } }, Property: "Net Sales" },
		});
		expect(members.get("dateLevels.sales.orderDate.year")).toEqual({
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
		});
		expect([...members.keys()].filter((path) => path.startsWith("levels."))).toEqual([
			"levels.sales.calendar.month",
			"levels.sales.calendar.year",
		]);
	});
});

const core = fileURLToPath(new URL("../../../core", import.meta.url));
const tsgo = fileURLToPath(new URL("../../../../node_modules/.bin/tsgo", import.meta.url));

const PAGE = `import { calculationItems, columns, dateLevels, levels, measures } from "./fields.ts";

export const used = [
	measures.netSales,
	columns.sales.amount,
	levels.sales.calendar.year,
	dateLevels.sales.orderDate.month,
	calculationItems.timeIntelligence.ytd,
];
`;

const MISTAKES = [
	"columns.sales.region",
	'defineColumns(tables, { order: { id: "ID" } })',
	'({ x: measure("Orderz", "X") }) satisfies Record<string, MeasureExpression<TableRef<typeof tables>>>',
	'defineDateHierarchies(columns, { sales: { region: { variation: "V", hierarchy: "H", levels: {} } } })',
	'defineHierarchies(tables, { salez: { calendar: { name: "Calendar", levels: {} } } })',
	'defineCalculationItems(tables, { time: { ytd: "YTD" } })',
	"levels.sales.calendar.quarter",
];

describe("the type check", () => {
	it("accepts the catalog and rejects fields that it lacks", () => {
		const root = mkdtempSync(join(tmpdir(), "pbirkit-fields-"));
		mkdirSync(join(root, "node_modules", "@pbirkit"), { recursive: true });
		symlinkSync(core, join(root, "node_modules", "@pbirkit", "core"), "junction");
		writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
		writeFileSync(
			join(root, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ES2024",
					module: "NodeNext",
					moduleResolution: "NodeNext",
					strict: true,
					noEmit: true,
					allowImportingTsExtensions: true,
					exactOptionalPropertyTypes: true,
					noUncheckedIndexedAccess: true,
					noUnusedLocals: true,
					skipLibCheck: true,
				},
				include: ["*.ts"],
			}),
		);
		writeFileSync(join(root, "fields.ts"), CATALOG);
		writeFileSync(join(root, "page.ts"), PAGE);
		writeFileSync(
			join(root, "mistakes.ts"),
			[
				`import { defineCalculationItems, defineColumns, defineDateHierarchies, defineHierarchies, measure } from "${CORE_PACKAGE}/expr";`,
				`import type { MeasureExpression, TableRef } from "${CORE_PACKAGE}/expr";`,
				`import { columns, levels, tables } from "./fields.ts";`,
				...MISTAKES.map((mistake, index) => `export const mistake${String(index)} = ${mistake};`),
				"",
			].join("\n"),
		);

		const result = spawnSync(tsgo, ["-p", ".", "--pretty", "false"], { cwd: root, encoding: "utf8" });
		const lines = [...result.stdout.matchAll(/^([\w.]+)\((\d+),\d+\): error/gmu)].map(
			([, file, line]) => `${file ?? ""}:${line ?? ""}`,
		);

		expect(new Set(lines)).toEqual(new Set(MISTAKES.map((_, index) => `mistakes.ts:${String(index + 4)}`)));
	}, 30_000);
});
