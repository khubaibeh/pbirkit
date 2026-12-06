import { describe, expect, it } from "vite-plus/test";

import { daxReferences } from "./dax.ts";

describe("daxReferences", () => {
	it("reads qualified columns and bare words", () => {
		expect(daxReferences("SUM ( Sales[Net Amount] )")).toEqual([
			{ kind: "call", name: "SUM" },
			{ kind: "qualified", table: "Sales", name: "Net Amount" },
		]);
		expect(daxReferences("_Measures[Net Sales]")).toEqual([
			{ kind: "qualified", table: "_Measures", name: "Net Sales" },
		]);
		expect(daxReferences("COUNTROWS ( Sales )")).toEqual([
			{ kind: "call", name: "COUNTROWS" },
			{ kind: "word", name: "Sales" },
		]);
	});

	it("reads quoted tables and escaped quotes and brackets", () => {
		expect(daxReferences("'Product'[List Price]")).toEqual([
			{ kind: "qualified", table: "Product", name: "List Price" },
		]);
		expect(daxReferences("COUNTROWS ( 'Sales' )")).toEqual([
			{ kind: "call", name: "COUNTROWS" },
			{ kind: "table", name: "Sales" },
		]);
		expect(daxReferences("'People''s Data'[Name]")).toEqual([
			{ kind: "qualified", table: "People's Data", name: "Name" },
		]);
		expect(daxReferences("[Net]]Sales]")).toEqual([{ kind: "bracket", name: "Net]Sales" }]);
	});

	it("joins a table to a bracket across spaces and tabs", () => {
		expect(daxReferences("Sales [Net Amount]")).toEqual([
			{ kind: "qualified", table: "Sales", name: "Net Amount" },
		]);
		expect(daxReferences("SUM('Sales' [Qty])")).toEqual([
			{ kind: "call", name: "SUM" },
			{ kind: "qualified", table: "Sales", name: "Qty" },
		]);
		expect(daxReferences("SUM(Sales\t[Qty])")).toEqual([
			{ kind: "call", name: "SUM" },
			{ kind: "qualified", table: "Sales", name: "Qty" },
		]);
		expect(daxReferences("[Gross Sales] - [Net Sales]")).toEqual([
			{ kind: "bracket", name: "Gross Sales" },
			{ kind: "bracket", name: "Net Sales" },
		]);
	});

	it("keeps a bracket that follows a keyword", () => {
		expect(daxReferences("RETURN [X]")).toEqual([{ kind: "bracket", name: "X" }]);
		expect(daxReferences("IN [X]")).toEqual([{ kind: "bracket", name: "X" }]);
		expect(daxReferences("NOT [X]")).toEqual([{ kind: "bracket", name: "X" }]);
	});

	it("keeps a bracket that follows a variable name", () => {
		expect(daxReferences("VAR Sales = 1 RETURN Sales [Qty]")).toEqual([{ kind: "bracket", name: "Qty" }]);
		expect(daxReferences("VAR Sales = 1 RETURN SUM ( Sales [Qty] )")).toEqual([
			{ kind: "call", name: "SUM" },
			{ kind: "bracket", name: "Qty" },
		]);
	});

	it("does not join a table and a bracket across a newline", () => {
		expect(daxReferences("Sales\n[Qty]")).toEqual([
			{ kind: "word", name: "Sales" },
			{ kind: "bracket", name: "Qty" },
		]);
	});

	it("reads unicode identifiers", () => {
		expect(daxReferences("SUM(销售[金额])")).toEqual([
			{ kind: "call", name: "SUM" },
			{ kind: "qualified", table: "销售", name: "金额" },
		]);
		expect(daxReferences("Größe + 1")).toEqual([{ kind: "word", name: "Größe" }]);
		expect(daxReferences("VAR Größe = 1 RETURN Größe")).toEqual([]);
	});

	it("skips string literals", () => {
		expect(daxReferences(`IF ( [Net Sales] > 0, "[Fake] and 'Fake'[X]", "a""b" )`)).toEqual([
			{ kind: "call", name: "IF" },
			{ kind: "bracket", name: "Net Sales" },
		]);
	});

	it("skips all three kinds of comment", () => {
		const text = [
			"// [Fake] 'Fake'[X]",
			"-- [Fake2] 'Fake2'[Y]",
			"/* [Fake3]",
			"'Fake3'[Z] */",
			"[Real]",
		].join("\n");
		expect(daxReferences(text)).toEqual([{ kind: "bracket", name: "Real" }]);
	});

	it("drops variable names everywhere", () => {
		const text = `VAR _dates = CALCULATETABLE ( DATEADD ( 'Date'[Date], -1, YEAR ), 'Date'[Is Past] ) RETURN IF ( HASONEVALUE ( 'Date'[Year] ) && NOT ISEMPTY ( _dates ), CALCULATE ( [Net Sales], _dates ) )`;
		expect(daxReferences(text)).toEqual([
			{ kind: "call", name: "CALCULATETABLE" },
			{ kind: "call", name: "DATEADD" },
			{ kind: "qualified", table: "Date", name: "Date" },
			{ kind: "word", name: "YEAR" },
			{ kind: "qualified", table: "Date", name: "Is Past" },
			{ kind: "call", name: "IF" },
			{ kind: "call", name: "HASONEVALUE" },
			{ kind: "qualified", table: "Date", name: "Year" },
			{ kind: "call", name: "ISEMPTY" },
			{ kind: "call", name: "CALCULATE" },
			{ kind: "bracket", name: "Net Sales" },
		]);
		expect(daxReferences("VAR _x = 1 RETURN _x + [Net Sales]")).toEqual([
			{ kind: "bracket", name: "Net Sales" },
		]);
	});

	it("drops a variable named like a table", () => {
		expect(daxReferences("VAR Sales = 1 RETURN Sales")).toEqual([]);
	});

	it("skips numbers", () => {
		expect(daxReferences("[A] * 1.5E-3 + .5 + 2.")).toEqual([{ kind: "bracket", name: "A" }]);
		expect(daxReferences("1E-5")).toEqual([]);
	});

	it("reads calls with spaces and dots", () => {
		expect(daxReferences("SUM ( x )")).toEqual([
			{ kind: "call", name: "SUM" },
			{ kind: "word", name: "x" },
		]);
		expect(daxReferences(`EdwardCharles.NativeHTML.HTMLimage ( "x" )`)).toEqual([
			{ kind: "call", name: "EdwardCharles.NativeHTML.HTMLimage" },
		]);
	});

	it("drops function parameters", () => {
		expect(daxReferences("( Width : DOUBLE, Height : DOUBLE ) => Width * Height")).toEqual([
			{ kind: "word", name: "Width" },
			{ kind: "word", name: "Height" },
		]);
	});

	it("keeps duplicates in source order", () => {
		expect(daxReferences("[A] + [A]")).toEqual([
			{ kind: "bracket", name: "A" },
			{ kind: "bracket", name: "A" },
		]);
	});

	it("reads a field parameter table", () => {
		expect(daxReferences(`{ ("Net Sales", NAMEOF('_Measures'[Net Sales]), 0) }`)).toEqual([
			{ kind: "call", name: "NAMEOF" },
			{ kind: "qualified", table: "_Measures", name: "Net Sales" },
		]);
	});

	it("reads the value class order column", () => {
		const text = [
			"VAR _value = 'Product'[Lifetime Net Sales]",
			"VAR _runningShare =",
			"    DIVIDE (",
			"        SUMX ( FILTER ( 'Product', 'Product'[Lifetime Net Sales] >= _value ), 'Product'[Lifetime Net Sales] ),",
			"        SUM ( 'Product'[Lifetime Net Sales] )",
			"    )",
			"RETURN",
			"    SWITCH ( TRUE (), ISBLANK ( _value ), 4, _runningShare <= 0.7, 1, _runningShare <= 0.9, 2, 3 )",
		].join("\n");
		expect(daxReferences(text)).toEqual([
			{ kind: "qualified", table: "Product", name: "Lifetime Net Sales" },
			{ kind: "call", name: "DIVIDE" },
			{ kind: "call", name: "SUMX" },
			{ kind: "call", name: "FILTER" },
			{ kind: "table", name: "Product" },
			{ kind: "qualified", table: "Product", name: "Lifetime Net Sales" },
			{ kind: "qualified", table: "Product", name: "Lifetime Net Sales" },
			{ kind: "call", name: "SUM" },
			{ kind: "qualified", table: "Product", name: "Lifetime Net Sales" },
			{ kind: "call", name: "SWITCH" },
			{ kind: "call", name: "TRUE" },
			{ kind: "call", name: "ISBLANK" },
		]);
	});

	it("reads the new customers measure", () => {
		const text = [
			"VAR _start = MIN ( 'Date'[Date] )",
			"VAR _end = MAX ( 'Date'[Date] )",
			"RETURN",
			"    CALCULATE (",
			"        [Active Customers],",
			"        KEEPFILTERS ( Customer[First Order Date] >= _start && Customer[First Order Date] <= _end )",
			"    )",
		].join("\n");
		expect(daxReferences(text)).toEqual([
			{ kind: "call", name: "MIN" },
			{ kind: "qualified", table: "Date", name: "Date" },
			{ kind: "call", name: "MAX" },
			{ kind: "qualified", table: "Date", name: "Date" },
			{ kind: "call", name: "CALCULATE" },
			{ kind: "bracket", name: "Active Customers" },
			{ kind: "call", name: "KEEPFILTERS" },
			{ kind: "qualified", table: "Customer", name: "First Order Date" },
			{ kind: "qualified", table: "Customer", name: "First Order Date" },
		]);
	});
});
