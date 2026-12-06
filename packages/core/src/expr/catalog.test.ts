import { expect, expectTypeOf, it } from "vite-plus/test";

import {
	col,
	defineCalculationItems,
	defineColumns,
	defineDateHierarchies,
	defineHierarchies,
	defineTables,
	entity,
	hierarchy,
	level,
	variation,
} from "./index.ts";
import type { ColumnExpression, EntityRef, HierarchyExpression, HierarchyLevelExpression } from "./index.ts";

const tables = defineTables({ sales: "Sales", time: "Time Intelligence" });

const columns = defineColumns(tables, { sales: { orderDate: "Order Date", region: "Region" } });

it("builds the same JSON as the field helpers", () => {
	const { hierarchies, levels } = defineHierarchies(tables, {
		sales: { calendar: { name: "Calendar", levels: { year: "Year" } } },
	});
	const { dateHierarchies, dateLevels } = defineDateHierarchies(columns, {
		sales: { orderDate: { variation: "Variation", hierarchy: "Date Hierarchy", levels: { year: "Year" } } },
	});
	const date = hierarchy(variation("Sales", "Variation", "Order Date"), "Date Hierarchy");

	expect(tables.time).toEqual(entity("Time Intelligence"));
	expect(columns.sales.region).toEqual(col("Sales", "Region"));
	expect(hierarchies.sales.calendar).toEqual(hierarchy("Sales", "Calendar"));
	expect(levels.sales.calendar.year).toEqual(level(hierarchy("Sales", "Calendar"), "Year"));
	expect(dateHierarchies.sales.orderDate).toEqual(date);
	expect(dateLevels.sales.orderDate.year).toEqual(level(date, "Year"));
	expect(defineCalculationItems(tables, { time: { ytd: "YTD" } })).toEqual({ time: { ytd: "YTD" } });
});

it("keeps the table of each field in its type", () => {
	const { levels } = defineHierarchies(tables, {
		sales: { calendar: { name: "Calendar", levels: { year: "Year" } } },
	});

	expectTypeOf(tables.sales).toEqualTypeOf<EntityRef<"Sales">>();
	expectTypeOf(columns.sales.region).toEqualTypeOf<ColumnExpression<EntityRef<"Sales">>>();
	expectTypeOf(levels.sales.calendar.year).toEqualTypeOf<
		HierarchyLevelExpression<HierarchyExpression<EntityRef<"Sales">>>
	>();
	expectTypeOf(defineCalculationItems(tables, { time: { ytd: "YTD" } }).time.ytd).toEqualTypeOf<"YTD">();
});
