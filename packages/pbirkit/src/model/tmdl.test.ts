import { describe, expect, it } from "vite-plus/test";

import { isAutoDateTable, isDateTableTemplate, isLocalDateTable, parseModel } from "./tmdl.ts";

const parse = (text: string, path = "tables/T.tmdl"): ReturnType<typeof parseModel> =>
	parseModel([{ path, text }]);

describe("parseModel", () => {
	it("decodes quoted names with spaces, dots and doubled quotes", () => {
		const model = parse(`table 'Sales.That''s'
\tcolumn 'Order ID'
\t\tsourceColumn: Order ID`);
		expect(model.tables).toHaveLength(1);
		const table = model.tables[0];
		if (table === undefined) throw new Error("missing table");
		expect(table.name).toBe("Sales.That's");
		expect(table.columns[0]?.name).toBe("Order ID");
		expect(table.columns[0]?.expression).toBeUndefined();
		expect(table.columns[0]?.hidden).toBe(false);
	});

	it("reads bare isHidden as true and isHidden: false as false", () => {
		const model = parse(`table T
\tcolumn A
\t\tisHidden
\tcolumn B
\t\tisHidden: false
\tcolumn C`);
		const columns = model.tables[0]?.columns ?? [];
		expect(columns.map((column) => column.hidden)).toEqual([true, false, false]);
	});

	it("reads an inline measure body", () => {
		const model = parse(`table T
\tmeasure Total = SUM ( T[Amount] )
\t\tformatString: #,0`);
		const measure = model.tables[0]?.measures[0];
		expect(measure?.name).toBe("Total");
		expect(measure?.expressions).toEqual(["SUM ( T[Amount] )"]);
	});

	it("reads a standard multi-line measure body followed by properties", () => {
		const model = parse(`table T
\tmeasure Ratio =
\t\t\tVAR _x = 1
\t\t\tRETURN _x
\t\tformatString: 0.0
\tcolumn Amount`);
		const table = model.tables[0];
		expect(table?.measures[0]?.expressions).toEqual(["VAR _x = 1\nRETURN _x"]);
		expect(table?.columns).toHaveLength(1);
	});

	it("reads a lenient one-level-deeper measure body ended by a property", () => {
		const model = parse(`table T
\tmeasure 'M' =
\t\tVAR _v = 1
\t\tRETURN
\t\t\t_v
\t\tlineageTag: abc`);
		expect(model.tables[0]?.measures[0]?.expressions).toEqual(["VAR _v = 1\nRETURN\n\t_v"]);
	});

	it("treats a fenced measure body as text", () => {
		const model = parse(`table T
\tmeasure Fenced = \`\`\`
\t\tcolumn X
\t\tmeasure Y = 1
\t\`\`\`
\t\tlineageTag: abc`);
		const table = model.tables[0];
		expect(table?.columns).toHaveLength(0);
		expect(table?.measures).toHaveLength(1);
		expect(table?.measures[0]?.expressions).toEqual(["column X\nmeasure Y = 1"]);
	});

	it("reads a calculated column with a sort column", () => {
		const model = parse(`table T
\tcolumn 'Value Class' =
\t\t\tSWITCH ( 1 )
\t\tsortByColumn: 'Value Class Order'`);
		const column = model.tables[0]?.columns[0];
		expect(column?.expression).toBe("SWITCH ( 1 )");
		expect(column?.sortBy).toBe("Value Class Order");
	});

	it("reads column variations with a default hierarchy", () => {
		const model = parse(`table T
\tcolumn Date
\t\tvariation Variation
\t\t\tisDefault
\t\t\tdefaultHierarchy: LocalDateTable_8f44-1e91.'Date Hierarchy'`);
		const variation = model.tables[0]?.columns[0]?.variations[0];
		expect(variation?.name).toBe("Variation");
		expect(variation?.hierarchy).toEqual({
			table: "LocalDateTable_8f44-1e91",
			name: "Date Hierarchy",
		});
		expect(variation?.isDefault).toBe(true);
	});

	it("marks only the variation with an isDefault line", () => {
		const model = parse(`table T
\tcolumn 'Order Date'
\t\tvariation First
\t\t\tdefaultHierarchy: LocalDateTable_1.'Date Hierarchy'
\t\tvariation Second
\t\t\tisDefault
\t\t\tdefaultHierarchy: LocalDateTable_2.'Date Hierarchy'`);
		const variations = model.tables[0]?.columns[0]?.variations ?? [];
		expect(variations.map((variation) => variation.name)).toEqual(["First", "Second"]);
		expect(variations.map((variation) => variation.isDefault)).toEqual([false, true]);
	});

	it("reads hierarchy levels and their columns", () => {
		const model = parse(`table T
\thierarchy 'Date Hierarchy'
\t\tlineageTag: 1
\t\tlevel Year
\t\t\tcolumn: Year
\t\tlevel Month
\t\t\tcolumn: 'Month Name'`);
		const hierarchy = model.tables[0]?.hierarchies[0];
		expect(hierarchy?.name).toBe("Date Hierarchy");
		expect(hierarchy?.levels.map((level) => level.name)).toEqual(["Year", "Month"]);
		expect(hierarchy?.levels.map((level) => level.column)).toEqual(["Year", "Month Name"]);
	});

	it("reads calculation group items and their format string expressions", () => {
		const model = parse(`table TC
\tcalculationGroup
\t\tprecedence: 20
\t\tcalculationItem Current =
\t\t\tSELECTEDMEASURE()
\t\tcalculationItem 'YoY %' =
\t\t\tDIVIDE ( 1, 2 )
\t\t\tformatStringExpression =
\t\t\t\tIF ( 1, "0.0%", "0%" )`);
		const items = model.tables[0]?.calculationItems ?? [];
		expect(items.map((item) => item.name)).toEqual(["Current", "YoY %"]);
		expect(items[0]?.expressions).toEqual(["SELECTEDMEASURE()"]);
		expect(items[1]?.expressions).toEqual(["DIVIDE ( 1, 2 )", 'IF ( 1, "0.0%", "0%" )']);
	});

	it("reads m and calculated partitions with their sources", () => {
		const model = parse(`table T
\tpartition T = m
\t\tmode: import
\t\tsource =
\t\t\tlet
\t\t\t\tSource = 1
\t\t\tin
\t\t\t\tSource
\tpartition Alt = calculated
\t\tsource = { BLANK () }
\tpartition Entity = entity
\t\texpressionSource: 'My Query'`);
		const partitions = model.tables[0]?.partitions ?? [];
		expect(partitions.map((partition) => partition.kind)).toEqual(["m", "calculated", "entity"]);
		expect(partitions[0]?.source).toBe("let\n\tSource = 1\nin\n\tSource");
		expect(partitions[1]?.source).toBe("{ BLANK () }");
		expect(partitions[2]?.source).toBeUndefined();
		expect(partitions[2]?.expressionSource).toBe("My Query");
	});

	it("reads relationships with quoted ends and an inactive flag", () => {
		const model = parse(
			`relationship rel1
\tfromColumn: 'Data Refresh'.'Date Time'
\ttoColumn: Date.Date

relationship rel2
\tfromColumn: Sales.'Order Date'
\ttoColumn: Date.Date
\tisActive: false`,
			"relationships.tmdl",
		);
		expect(model.relationships).toHaveLength(2);
		expect(model.relationships[0]?.from).toEqual({ table: "Data Refresh", name: "Date Time" });
		expect(model.relationships[0]?.to).toEqual({ table: "Date", name: "Date" });
		expect(model.relationships[0]?.active).toBe(true);
		expect(model.relationships[1]?.active).toBe(false);
	});

	it("reads role table permissions with inline and multi-line bodies", () => {
		const model = parse(
			`role 'Regional Admin'
\tmodelPermission: read

\ttablePermission FactSales =
\t\tVAR _allowed = 1
\t\tRETURN _allowed

\ttablePermission 'Dim Customer' = 'Dim Customer'[IsActive] = TRUE()`,
			"roles/Regional Admin.tmdl",
		);
		const role = model.roles[0];
		expect(role?.name).toBe("Regional Admin");
		expect(role?.permissions.map((permission) => permission.table)).toEqual(["FactSales", "Dim Customer"]);
		expect(role?.permissions[0]?.expression).toBe("VAR _allowed = 1\nRETURN _allowed");
		expect(role?.permissions[1]?.expression).toBe("'Dim Customer'[IsActive] = TRUE()");
	});

	it("reads shared expressions and functions", () => {
		const model = parse(
			`expression DataFolder = "C:/x" meta [IsParameterQuery=true]
\tlineageTag: x

expression ReadCsv =
\t\tlet
\t\t    Source = 1
\t\tin
\t\t    Source
\tlineageTag: y

function 'My.Fn' =
\t\t( x : DOUBLE ) => x`,
			"expressions.tmdl",
		);
		expect(model.expressions.map((expression) => expression.name)).toEqual(["DataFolder", "ReadCsv"]);
		expect(model.expressions[0]?.text).toBe('"C:/x" meta [IsParameterQuery=true]');
		expect(model.expressions[1]?.text).toBe("let\n    Source = 1\nin\n    Source");
		expect(model.functions[0]?.name).toBe("My.Fn");
		expect(model.functions[0]?.text).toBe("( x : DOUBLE ) => x");
	});

	it("never turns an annotation body into structure", () => {
		const model = parse(`table T
\tcolumn Real
\t\tannotation Big =
\t\t\t\t{
\t\t\t\t\tcolumn Fake
\t\t\t\t}
\tmeasure M = 1
\t\tannotation Note =
\t\t\t\tmeasure Fake = 2`);
		const table = model.tables[0];
		expect(table?.columns.map((column) => column.name)).toEqual(["Real"]);
		expect(table?.measures.map((measure) => measure.name)).toEqual(["M"]);
		expect(table?.measures[0]?.expressions).toEqual(["1"]);
	});

	it("merges the same table declared in two files", () => {
		const model = parseModel([
			{ path: "tables/A.tmdl", text: "table Split\n\tcolumn A\n" },
			{ path: "tables/B.tmdl", text: "table split\n\tisHidden\n\tmeasure M = 1\n" },
		]);
		expect(model.tables).toHaveLength(1);
		const table = model.tables[0];
		expect(table?.at).toEqual({ path: "tables/A.tmdl", line: 1 });
		expect(table?.hidden).toBe(true);
		expect(table?.columns.map((column) => column.name)).toEqual(["A"]);
		expect(table?.measures.map((measure) => measure.name)).toEqual(["M"]);
	});

	it("recognises auto date tables by their annotations and not their names", () => {
		const model = parseModel([
			{ path: "tables/Manual.tmdl", text: "table LocalDateTable_Manual\n\tcolumn Date\n" },
			{
				path: "tables/Local.tmdl",
				text: "table LocalDateTable_1\n\tannotation __PBI_LocalDateTable = true\n",
			},
			{
				path: "tables/Template.tmdl",
				text: "table DateTableTemplate_1\n\tannotation __PBI_TemplateDateTable = TRUE\n",
			},
		]);
		const manual = model.tables.find((table) => table.name === "LocalDateTable_Manual");
		const local = model.tables.find((table) => table.name === "LocalDateTable_1");
		const template = model.tables.find((table) => table.name === "DateTableTemplate_1");
		if (manual === undefined || local === undefined || template === undefined)
			throw new Error("missing table");
		expect(manual.autoDate).toBeUndefined();
		expect(isAutoDateTable(manual)).toBe(false);
		expect(local.autoDate).toBe("local");
		expect(isLocalDateTable(local)).toBe(true);
		expect(isDateTableTemplate(local)).toBe(false);
		expect(template.autoDate).toBe("template");
		expect(isDateTableTemplate(template)).toBe(true);
		expect(isAutoDateTable(template)).toBe(true);
	});

	it("keeps an auto date marker when the table is split across files", () => {
		const model = parseModel([
			{ path: "tables/A.tmdl", text: "table LocalDateTable_1\n\tcolumn Date\n" },
			{
				path: "tables/B.tmdl",
				text: "table LocalDateTable_1\n\tannotation __PBI_LocalDateTable = true\n",
			},
		]);
		expect(model.tables[0]?.autoDate).toBe("local");
	});

	it("merges a hierarchy declared in two files and keeps its levels in order", () => {
		const forward = parseModel([
			{ path: "tables/A.tmdl", text: "table T\n\thierarchy Calendar\n\t\tlevel Year\n" },
			{
				path: "tables/B.tmdl",
				text: "table T\n\thierarchy Calendar\n\t\tisHidden\n\t\tlevel Month\n",
			},
		]);
		const forwardHierarchy = forward.tables[0]?.hierarchies[0];
		expect(forward.tables[0]?.hierarchies).toHaveLength(1);
		expect(forwardHierarchy?.at).toEqual({ path: "tables/A.tmdl", line: 2 });
		expect(forwardHierarchy?.hidden).toBe(true);
		expect(forwardHierarchy?.levels.map((level) => level.name)).toEqual(["Year", "Month"]);

		const reverse = parseModel([
			{
				path: "tables/B.tmdl",
				text: "table T\n\thierarchy Calendar\n\t\tisHidden\n\t\tlevel Month\n",
			},
			{ path: "tables/A.tmdl", text: "table T\n\thierarchy Calendar\n\t\tlevel Year\n" },
		]);
		const reverseHierarchy = reverse.tables[0]?.hierarchies[0];
		expect(reverse.tables[0]?.hierarchies).toHaveLength(1);
		expect(reverseHierarchy?.at).toEqual({ path: "tables/B.tmdl", line: 2 });
		expect(reverseHierarchy?.hidden).toBe(true);
		expect(reverseHierarchy?.levels.map((level) => level.name)).toEqual(["Month", "Year"]);
	});

	it("reads CRLF input with a byte order mark", () => {
		const model = parse("\uFEFFtable T\r\n\tcolumn A\r\n\t\tisHidden\r\n\r\n");
		expect(model.tables).toHaveLength(1);
		expect(model.tables[0]?.columns[0]?.name).toBe("A");
		expect(model.tables[0]?.columns[0]?.hidden).toBe(true);
	});

	it("returns both the body and the format string definition of a measure", () => {
		const model = parse(`table T
\tmeasure Pct = DIVIDE ( 1, 2 )
\t\tformatStringDefinition =
\t\t\tIF ( 1, "0.0%", "0%" )`);
		expect(model.tables[0]?.measures[0]?.expressions).toEqual(["DIVIDE ( 1, 2 )", 'IF ( 1, "0.0%", "0%" )']);
	});

	it("ignores model files, refs and unknown content", () => {
		const model = parseModel([
			{
				path: "model.tmdl",
				text: "model Model\n\tculture: en-US\n\tdataAccessOptions\n\t\tfastCombine\n\nref table T\n\nannotation A = 1\n",
			},
			{ path: "tables/T.tmdl", text: "\t\t\n\tnot a real line\n" },
		]);
		expect(model.tables).toEqual([]);
		expect(model.relationships).toEqual([]);
		expect(model.roles).toEqual([]);
		expect(model.expressions).toEqual([]);
		expect(model.functions).toEqual([]);
		expect(model.perspectives).toEqual([]);
	});

	it("reads groupBy columns from related column details", () => {
		const model = parse(`table T
	column Parameter
		relatedColumnDetails
			groupByColumn: 'Parameter Fields'
			groupByColumn: Other
	column Plain`);
		const columns = model.tables[0]?.columns ?? [];
		expect(columns[0]?.groupBy).toEqual(["Parameter Fields", "Other"]);
		expect(columns[1]?.groupBy).toEqual([]);
	});

	it("reads column permissions under a table permission", () => {
		const model = parse(
			`role Reader
	modelPermission: read
	tablePermission Employee
		columnPermission Salary = none
		columnPermission 'Home Address' = none
	tablePermission Sales = 1 = 1
		columnPermission Amount = read`,
			"roles/Reader.tmdl",
		);
		const permissions = model.roles[0]?.permissions ?? [];
		expect(permissions.map((permission) => permission.expression)).toEqual(["", "1 = 1"]);
		expect(permissions[0]?.columns).toEqual(["Salary", "Home Address"]);
		expect(permissions[1]?.columns).toEqual(["Amount"]);
	});

	it("reads both format string forms on calculation items", () => {
		const model = parse(`table TC
	calculationGroup
		calculationItem A =
			SELECTEDMEASURE()
			formatStringDefinition = "0.0%"
			formatStringExpression =
				IF ( 1, "0", "0.0" )`);
		expect(model.tables[0]?.calculationItems[0]?.expressions).toEqual([
			"SELECTEDMEASURE()",
			'"0.0%"',
			'IF ( 1, "0", "0.0" )',
		]);
	});

	it("collects table DAX expressions from detail rows and calculation groups", () => {
		const model = parse(`table T
	detailRowsDefinition =
		SELECTCOLUMNS ( T, "A", T[A] )
	calculationGroup
		precedence: 1
		noSelectionExpression = [Total]
			formatStringDefinition = "0"
		multipleOrEmptySelectionExpression = [Total]
	defaultDetailRowsDefinition = ROW ( "x", 1 )`);
		expect(model.tables[0]?.daxExpressions).toEqual([
			'SELECTCOLUMNS ( T, "A", T[A] )',
			"[Total]",
			'"0"',
			"[Total]",
			'ROW ( "x", 1 )',
		]);
	});

	it("collects refresh policy M expressions", () => {
		const model = parse(`table Sales
	refreshPolicy
		policyType: basic
		rollingWindowPeriods: 3
		sourceExpression =
				let
				    Source = Sql.Database("x", "y")
				in
				    Source
		pollingExpression = Poll`);
		expect(model.tables[0]?.mExpressions).toEqual([
			'let\n    Source = Sql.Database("x", "y")\nin\n    Source',
			"Poll",
		]);
	});

	it("reads perspectives with includeAll and their members", () => {
		const model = parse(
			`perspective 'Sales View'
	perspectiveTable Sales
		perspectiveColumn Amount
		perspectiveMeasure 'Total Sales'
		perspectiveHierarchy 'Date Hierarchy'
	perspectiveTable Customer
		includeAll
	perspectiveTable Product
		includeAll: false`,
			"perspectives/Sales View.tmdl",
		);
		const perspective = model.perspectives[0];
		expect(perspective?.name).toBe("Sales View");
		expect(perspective?.at).toEqual({ path: "perspectives/Sales View.tmdl", line: 1 });
		expect(perspective?.tables.map((table) => table.table)).toEqual(["Sales", "Customer", "Product"]);
		expect(perspective?.tables[0]?.columns).toEqual(["Amount"]);
		expect(perspective?.tables[0]?.measures).toEqual(["Total Sales"]);
		expect(perspective?.tables[0]?.hierarchies).toEqual(["Date Hierarchy"]);
		expect(perspective?.tables[0]?.includeAll).toBe(false);
		expect(perspective?.tables[1]?.includeAll).toBe(true);
		expect(perspective?.tables[2]?.includeAll).toBe(false);
	});

	it("merges ref table members and keeps the real table location", () => {
		const model = parseModel([
			{
				path: "model.tmdl",
				text: "ref table Sales\n\tcolumn Extra\n\tmeasure Added = 1\n\nref table Missing\n\tcolumn Only\n\nref table Ghost\n\nref role Reader\n\tmodelPermission: read\n",
			},
			{ path: "tables/Sales.tmdl", text: "table Sales\n\tcolumn Amount\n" },
		]);
		const sales = model.tables.find((table) => table.name === "Sales");
		expect(sales?.at).toEqual({ path: "tables/Sales.tmdl", line: 1 });
		expect(sales?.columns.map((column) => column.name)).toEqual(["Extra", "Amount"]);
		expect(sales?.measures.map((measure) => measure.name)).toEqual(["Added"]);
		const missing = model.tables.find((table) => table.name === "Missing");
		expect(missing?.at).toEqual({ path: "model.tmdl", line: 5 });
		expect(missing?.columns.map((column) => column.name)).toEqual(["Only"]);
		expect(model.tables.map((table) => table.name)).toEqual(["Sales", "Missing"]);
		expect(model.roles).toEqual([]);
	});

	it("keeps a lenient body going past unknown colon lines and bare identifiers", () => {
		const model = parse(`table T
	measure Style =
		display: flex;
		Source
		RETURN 1
	column Real`);
		expect(model.tables[0]?.measures[0]?.expressions).toEqual(["display: flex;\nSource\nRETURN 1"]);
		expect(model.tables[0]?.columns.map((column) => column.name)).toEqual(["Real"]);
	});
});
