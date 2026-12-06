export interface TmdlFile {
	readonly path: string;
	readonly text: string;
}

export interface Location {
	readonly path: string;
	readonly line: number;
}

export interface ObjectRef {
	readonly table: string;
	readonly name: string;
}

export interface Variation {
	readonly name: string;
	readonly hierarchy: ObjectRef | undefined;
	readonly isDefault: boolean;
}

export interface Column {
	readonly name: string;
	readonly at: Location;
	readonly hidden: boolean;
	readonly expression: string | undefined;
	readonly sortBy: string | undefined;
	readonly variations: ReadonlyArray<Variation>;
	readonly groupBy: ReadonlyArray<string>;
}

export interface Measure {
	readonly name: string;
	readonly at: Location;
	readonly hidden: boolean;
	readonly expressions: ReadonlyArray<string>;
}

export interface Level {
	readonly name: string;
	readonly at: Location;
	readonly column: string | undefined;
}

export interface Hierarchy {
	readonly name: string;
	readonly at: Location;
	readonly hidden: boolean;
	readonly levels: ReadonlyArray<Level>;
}

export interface Partition {
	readonly name: string;
	readonly at: Location;
	readonly kind: string | undefined;
	readonly source: string | undefined;
	readonly expressionSource: string | undefined;
}

export interface CalculationItem {
	readonly name: string;
	readonly at: Location;
	readonly expressions: ReadonlyArray<string>;
}

export interface Table {
	readonly name: string;
	readonly at: Location;
	readonly hidden: boolean;
	readonly autoDate: "local" | "template" | undefined;
	readonly columns: ReadonlyArray<Column>;
	readonly measures: ReadonlyArray<Measure>;
	readonly hierarchies: ReadonlyArray<Hierarchy>;
	readonly partitions: ReadonlyArray<Partition>;
	readonly calculationItems: ReadonlyArray<CalculationItem>;
	readonly daxExpressions: ReadonlyArray<string>;
	readonly mExpressions: ReadonlyArray<string>;
}

export interface Relationship {
	readonly name: string;
	readonly at: Location;
	readonly from: ObjectRef | undefined;
	readonly to: ObjectRef | undefined;
	readonly active: boolean;
}

export interface TablePermission {
	readonly table: string;
	readonly at: Location;
	readonly expression: string;
	readonly columns: ReadonlyArray<string>;
}

export interface Role {
	readonly name: string;
	readonly at: Location;
	readonly permissions: ReadonlyArray<TablePermission>;
}

export interface NamedExpression {
	readonly name: string;
	readonly at: Location;
	readonly text: string;
}

export interface PerspectiveTable {
	readonly table: string;
	readonly at: Location;
	readonly includeAll: boolean;
	readonly columns: ReadonlyArray<string>;
	readonly measures: ReadonlyArray<string>;
	readonly hierarchies: ReadonlyArray<string>;
}

export interface Perspective {
	readonly name: string;
	readonly at: Location;
	readonly tables: ReadonlyArray<PerspectiveTable>;
}

export interface Model {
	readonly tables: ReadonlyArray<Table>;
	readonly relationships: ReadonlyArray<Relationship>;
	readonly roles: ReadonlyArray<Role>;
	readonly expressions: ReadonlyArray<NamedExpression>;
	readonly functions: ReadonlyArray<NamedExpression>;
	readonly perspectives: ReadonlyArray<Perspective>;
}

interface SourceLine {
	readonly depth: number;
	readonly indent: string;
	readonly content: string;
}

interface ParsedHead {
	readonly keyword: string;
	readonly value: string | undefined;
	readonly name: string | undefined;
	readonly rest: string | undefined;
	readonly hasExpression: boolean;
}

interface NameParse {
	readonly name: string;
	readonly rest: string;
}

interface BodyResult {
	readonly body: string | undefined;
	readonly next: number;
}

interface RawNode {
	readonly at: Location;
	readonly depth: number;
	readonly keyword: string;
	readonly name: string | undefined;
	readonly value: string | undefined;
	readonly inline: string | undefined;
	readonly hasExpression: boolean;
	readonly body: string | undefined;
}

interface TreeNode {
	readonly raw: RawNode;
	readonly children: TreeNode[];
}

interface TableDraft {
	name: string;
	at: Location;
	hidden: boolean;
	autoDate: "local" | "template" | undefined;
	columns: Column[];
	measures: Measure[];
	hierarchies: Hierarchy[];
	partitions: Partition[];
	calculationItems: CalculationItem[];
	daxExpressions: string[];
	mExpressions: string[];
}

const STRUCTURAL_WORDS: ReadonlySet<string> = new Set([
	"measure",
	"column",
	"hierarchy",
	"level",
	"partition",
	"calculationitem",
	"calculationgroup",
	"annotation",
	"extendedproperty",
	"changedproperty",
	"variation",
	"kpi",
	"formatstringdefinition",
	"detailrowsdefinition",
	"defaultdetailrowsdefinition",
	"formatstringexpression",
	"noselectionexpression",
	"multipleoremptyselectionexpression",
	"sourceexpression",
	"pollingexpression",
	"ishidden",
	"isavailableinmdx",
	"isdefault",
	"isnameinferred",
	"iskey",
	"isunique",
	"isnullable",
	"isprivate",
	"tablepermission",
	"columnpermission",
	"lineagetag",
	"source",
	"mode",
]);

const TMDL_PROPERTIES: ReadonlySet<string> = new Set([
	"formatstring",
	"displayfolder",
	"lineagetag",
	"sourcelineagetag",
	"datatype",
	"summarizeby",
	"sourcecolumn",
	"sortbycolumn",
	"datacategory",
	"description",
	"mode",
	"querygroup",
	"expressionsource",
	"ishidden",
	"isnameinferred",
	"isdatatypeinferred",
	"iskey",
	"isunique",
	"isnullable",
	"isavailableinmdx",
	"isdefaultlabel",
	"isdefaultimage",
	"isdefault",
	"isprivate",
	"encodinghint",
	"alignment",
	"keepuniquerows",
	"displayordinal",
	"errormessage",
	"precedence",
	"ordinal",
	"column",
	"policytype",
	"relationship",
	"defaulthierarchy",
	"groupbycolumn",
	"kind",
	"includeall",
	"modelpermission",
]);

const FLAG_WORDS: ReadonlySet<string> = new Set([
	"ishidden",
	"isavailableinmdx",
	"isdefault",
	"isnameinferred",
	"iskey",
	"isunique",
	"isnullable",
	"isprivate",
	"includeall",
	"relatedcolumndetails",
	"refreshpolicy",
	"calculationgroup",
]);

const IGNORED_EXPRESSION_KEYWORDS: ReadonlySet<string> = new Set([
	"annotation",
	"extendedproperty",
	"changedproperty",
]);

const decodeName = (text: string): string => {
	const trimmed = text.trim();
	if (!trimmed.startsWith("'")) return trimmed;
	let result = "";
	let index = 1;
	while (index < trimmed.length) {
		const ch = trimmed[index];
		if (ch === undefined) break;
		if (ch === "'") {
			if (trimmed[index + 1] === "'") {
				result += "'";
				index += 2;
				continue;
			}
			return result;
		}
		result += ch;
		index += 1;
	}
	return result;
};

const optionalName = (text: string | undefined): string | undefined => {
	if (text === undefined) return undefined;
	const decoded = decodeName(text);
	return decoded.length === 0 ? undefined : decoded;
};

const optionalText = (value: string | undefined): string | undefined =>
	value === undefined || value.length === 0 ? undefined : value;

const decodeRef = (text: string | undefined): ObjectRef | undefined => {
	if (text === undefined) return undefined;
	const trimmed = text.trim();
	let inQuote = false;
	let dot = -1;
	let index = 0;
	while (index < trimmed.length) {
		const ch = trimmed[index];
		if (ch === undefined) break;
		if (ch === "'") {
			if (inQuote && trimmed[index + 1] === "'") {
				index += 2;
				continue;
			}
			inQuote = !inQuote;
			index += 1;
			continue;
		}
		if (ch === "." && !inQuote) {
			dot = index;
			break;
		}
		index += 1;
	}
	if (dot < 0) return undefined;
	const table = decodeName(trimmed.slice(0, dot));
	const name = decodeName(trimmed.slice(dot + 1));
	if (table.length === 0 || name.length === 0) return undefined;
	return { table, name };
};

const sourceLine = (line: string): SourceLine => {
	let tabs = 0;
	let spaces = 0;
	let index = 0;
	while (index < line.length) {
		const ch = line[index];
		if (ch === "\t") {
			tabs += 1;
			index += 1;
			continue;
		}
		if (ch === " ") {
			spaces += 1;
			index += 1;
			continue;
		}
		break;
	}
	return {
		depth: tabs + Math.floor(spaces / 4),
		indent: line.slice(0, index),
		content: line.slice(index).replace(/\s+$/, ""),
	};
};

const findNameEnd = (text: string): number => {
	let index = 0;
	while (index < text.length) {
		const ch = text[index];
		if (ch === undefined) break;
		if (ch === " " || ch === "\t" || ch === "=") return index;
		index += 1;
	}
	return index;
};

const parseName = (text: string): NameParse => {
	if (!text.startsWith("'")) {
		const end = findNameEnd(text);
		return { name: text.slice(0, end), rest: text.slice(end) };
	}
	let name = "";
	let index = 1;
	while (index < text.length) {
		const ch = text[index];
		if (ch === undefined) break;
		if (ch === "'") {
			if (text[index + 1] === "'") {
				name += "'";
				index += 2;
				continue;
			}
			return { name, rest: text.slice(index + 1) };
		}
		name += ch;
		index += 1;
	}
	return { name, rest: "" };
};

const parseHead = (content: string): ParsedHead | undefined => {
	const match = /^[A-Za-z][A-Za-z0-9_]*/.exec(content);
	const word = match === null ? "" : (match[0] ?? "");
	if (word.length === 0) return undefined;
	const keyword = word.toLowerCase();
	const remainder = content.slice(word.length).replace(/^\s+/, "");
	if (keyword === "ref" && !remainder.startsWith(":") && !remainder.startsWith("=")) {
		const kindEnd = findNameEnd(remainder);
		const kind = remainder.slice(0, kindEnd).toLowerCase();
		const name = parseName(remainder.slice(kindEnd).trim()).name;
		return {
			keyword,
			value: kind.length === 0 ? undefined : kind,
			name: name.length === 0 ? undefined : name,
			rest: undefined,
			hasExpression: false,
		};
	}
	if (remainder.startsWith(":")) {
		return {
			keyword,
			value: remainder.slice(1).trim(),
			name: undefined,
			rest: undefined,
			hasExpression: false,
		};
	}
	if (remainder.startsWith("=")) {
		return {
			keyword,
			value: undefined,
			name: undefined,
			rest: remainder.slice(1).trim(),
			hasExpression: true,
		};
	}
	if (remainder.length === 0) {
		return { keyword, value: undefined, name: undefined, rest: undefined, hasExpression: false };
	}
	const parsed = parseName(remainder);
	const tail = parsed.rest.replace(/^\s+/, "");
	if (tail.startsWith("=")) {
		return {
			keyword,
			value: undefined,
			name: parsed.name,
			rest: tail.slice(1).trim(),
			hasExpression: true,
		};
	}
	return {
		keyword,
		value: undefined,
		name: parsed.name,
		rest: undefined,
		hasExpression: false,
	};
};

const isTmdlLine = (content: string): boolean => {
	const match = /^[A-Za-z][A-Za-z0-9]*/.exec(content);
	if (match === null) return false;
	const word = (match[0] ?? "").toLowerCase();
	const rest = content.slice(match[0]?.length ?? 0).trim();
	if (rest.startsWith(":")) return TMDL_PROPERTIES.has(word);
	if (rest.length === 0) return FLAG_WORDS.has(word);
	return STRUCTURAL_WORDS.has(word);
};

const commonPrefix = (left: string, right: string): string => {
	const limit = Math.min(left.length, right.length);
	let index = 0;
	while (index < limit && left[index] === right[index]) index += 1;
	return left.slice(0, index);
};

const assembleBody = (lines: ReadonlyArray<SourceLine>): string => {
	let end = lines.length;
	while (end > 0) {
		const line = lines[end - 1];
		if (line !== undefined && line.content.length > 0) break;
		end -= 1;
	}
	let first = 0;
	while (first < end) {
		const line = lines[first];
		if (line !== undefined && line.content.length > 0) break;
		first += 1;
	}
	const kept = lines.slice(first, end);
	let prefix = "";
	let seen = false;
	for (const line of kept) {
		if (line.content.length === 0) continue;
		prefix = seen ? commonPrefix(prefix, line.indent) : line.indent;
		seen = true;
	}
	return kept
		.map((line) => (line.content.length === 0 ? "" : line.indent.slice(prefix.length) + line.content))
		.join("\n");
};

const fencedBody = (lines: ReadonlyArray<SourceLine>, start: number): BodyResult => {
	const collected: SourceLine[] = [];
	let index = start;
	while (index < lines.length) {
		const line = lines[index];
		if (line === undefined) break;
		index += 1;
		if (line.content === "```") break;
		collected.push(line);
	}
	return { body: assembleBody(collected), next: index };
};

const inlineBody = (
	lines: ReadonlyArray<SourceLine>,
	start: number,
	depth: number,
	rest: string,
): BodyResult => {
	const collected: SourceLine[] = [{ depth, indent: "", content: rest }];
	let index = start;
	while (index < lines.length) {
		const line = lines[index];
		if (line === undefined) break;
		if (line.content.length === 0) {
			collected.push(line);
			index += 1;
			continue;
		}
		if (line.depth <= depth + 1) break;
		collected.push(line);
		index += 1;
	}
	return { body: assembleBody(collected), next: index };
};

const multiLineBody = (lines: ReadonlyArray<SourceLine>, start: number, depth: number): BodyResult => {
	let index = start;
	while (index < lines.length) {
		const line = lines[index];
		if (line === undefined) break;
		if (line.content.length > 0) break;
		index += 1;
	}
	const first = lines[index];
	if (first === undefined || first.depth <= depth) return { body: undefined, next: index };
	const lenient = first.depth === depth + 1;
	const collected: SourceLine[] = [];
	while (index < lines.length) {
		const line = lines[index];
		if (line === undefined) break;
		if (line.content.length === 0) {
			collected.push(line);
			index += 1;
			continue;
		}
		if (line.depth <= depth) break;
		if (line.depth === depth + 1) {
			if (!lenient) break;
			if (isTmdlLine(line.content)) break;
			collected.push(line);
			index += 1;
			continue;
		}
		collected.push(line);
		index += 1;
	}
	return { body: assembleBody(collected), next: index };
};

const extractBody = (
	lines: ReadonlyArray<SourceLine>,
	start: number,
	depth: number,
	rest: string | undefined,
): BodyResult => {
	if (rest === undefined) return { body: undefined, next: start };
	if (rest === "```") return fencedBody(lines, start);
	if (rest.length > 0) return inlineBody(lines, start, depth, rest);
	return multiLineBody(lines, start, depth);
};

const readRawNodes = (file: TmdlFile): ReadonlyArray<RawNode> => {
	const normalized = file.text.startsWith("\uFEFF") ? file.text.slice(1) : file.text;
	const lines = normalized.split(/\r?\n/).map(sourceLine);
	const nodes: RawNode[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index];
		if (line === undefined) break;
		if (line.content.length === 0 || line.content.startsWith("///")) {
			index += 1;
			continue;
		}
		const head = parseHead(line.content);
		if (head === undefined) {
			index += 1;
			continue;
		}
		const extracted = extractBody(lines, index + 1, line.depth, head.hasExpression ? head.rest : undefined);
		nodes.push({
			at: { path: file.path, line: index + 1 },
			depth: line.depth,
			keyword: head.keyword,
			name: head.name,
			value: head.value,
			inline: head.rest,
			hasExpression: head.hasExpression,
			body: extracted.body,
		});
		index = extracted.next;
	}
	return nodes;
};

const buildTree = (nodes: ReadonlyArray<RawNode>): ReadonlyArray<TreeNode> => {
	const roots: TreeNode[] = [];
	const stack: TreeNode[] = [];
	for (const raw of nodes) {
		const node: TreeNode = { raw, children: [] };
		let top = stack[stack.length - 1];
		while (top !== undefined && top.raw.depth >= raw.depth) {
			stack.pop();
			top = stack[stack.length - 1];
		}
		if (top === undefined) roots.push(node);
		else top.children.push(node);
		stack.push(node);
	}
	return roots;
};

const firstChild = (node: TreeNode, keyword: string): TreeNode | undefined => {
	for (const child of node.children) {
		if (child.raw.keyword === keyword) return child;
	}
	return undefined;
};

const hasFlag = (node: TreeNode, keyword: string): boolean => {
	for (const child of node.children) {
		if (child.raw.keyword !== keyword) continue;
		if (child.raw.value === undefined) return true;
		if (child.raw.value.toLowerCase() === "true") return true;
	}
	return false;
};

const isHiddenNode = (node: TreeNode): boolean => hasFlag(node, "ishidden");

const isFalseValue = (node: TreeNode | undefined): boolean =>
	node !== undefined && node.raw.value !== undefined && node.raw.value.toLowerCase() === "false";

const projectColumn = (node: TreeNode): Column | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const sortByNode = firstChild(node, "sortbycolumn");
	const variations: Variation[] = [];
	for (const child of node.children) {
		if (child.raw.keyword !== "variation") continue;
		const variationName = optionalText(child.raw.name);
		if (variationName === undefined) continue;
		const hierarchyNode = firstChild(child, "defaulthierarchy");
		variations.push({
			name: variationName,
			hierarchy: hierarchyNode === undefined ? undefined : decodeRef(hierarchyNode.raw.value),
			isDefault: hasFlag(child, "isdefault"),
		});
	}
	const groupBy: string[] = [];
	const detailsNode = firstChild(node, "relatedcolumndetails");
	if (detailsNode !== undefined) {
		for (const child of detailsNode.children) {
			if (child.raw.keyword !== "groupbycolumn") continue;
			const groupName = optionalName(child.raw.value);
			if (groupName !== undefined) groupBy.push(groupName);
		}
	}
	return {
		name,
		at: node.raw.at,
		hidden: isHiddenNode(node),
		expression: node.raw.hasExpression ? optionalText(node.raw.body) : undefined,
		sortBy: sortByNode === undefined ? undefined : optionalName(sortByNode.raw.value),
		variations,
		groupBy,
	};
};

const pushBodyText = (target: string[], body: string | undefined): void => {
	const text = optionalText(body);
	if (text !== undefined) target.push(text);
};

const collectMeasureParts = (nodes: ReadonlyArray<TreeNode>, inKpi: boolean, target: string[]): void => {
	for (const child of nodes) {
		const keyword = child.raw.keyword;
		if (IGNORED_EXPRESSION_KEYWORDS.has(keyword)) continue;
		const nestedInKpi = inKpi || keyword === "kpi";
		const wanted = nestedInKpi || keyword === "formatstringdefinition" || keyword === "detailrowsdefinition";
		if (wanted && child.raw.hasExpression) pushBodyText(target, child.raw.body);
		collectMeasureParts(child.children, nestedInKpi, target);
	}
};

const projectMeasure = (node: TreeNode): Measure | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const expressions: string[] = [];
	if (node.raw.hasExpression) pushBodyText(expressions, node.raw.body);
	collectMeasureParts(node.children, false, expressions);
	return { name, at: node.raw.at, hidden: isHiddenNode(node), expressions };
};

const projectLevel = (node: TreeNode): Level | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const columnNode = firstChild(node, "column");
	return {
		name,
		at: node.raw.at,
		column: columnNode === undefined ? undefined : optionalName(columnNode.raw.value),
	};
};

const projectHierarchy = (node: TreeNode): Hierarchy | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const levels: Level[] = [];
	for (const child of node.children) {
		if (child.raw.keyword !== "level") continue;
		const level = projectLevel(child);
		if (level !== undefined) levels.push(level);
	}
	return { name, at: node.raw.at, hidden: isHiddenNode(node), levels };
};

const projectPartition = (node: TreeNode): Partition | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const sourceNode = firstChild(node, "source");
	const expressionSourceNode = firstChild(node, "expressionsource");
	const source =
		sourceNode !== undefined && sourceNode.raw.hasExpression ? optionalText(sourceNode.raw.body) : undefined;
	return {
		name,
		at: node.raw.at,
		kind: node.raw.hasExpression ? optionalText(node.raw.inline) : undefined,
		source,
		expressionSource:
			expressionSourceNode === undefined ? undefined : optionalName(expressionSourceNode.raw.value),
	};
};

const projectCalculationItem = (node: TreeNode): CalculationItem | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const expressions: string[] = [];
	if (node.raw.hasExpression) pushBodyText(expressions, node.raw.body);
	for (const child of node.children) {
		const keyword = child.raw.keyword;
		if (keyword !== "formatstringexpression" && keyword !== "formatstringdefinition") continue;
		if (child.raw.hasExpression) pushBodyText(expressions, child.raw.body);
	}
	return { name, at: node.raw.at, expressions };
};

const autoDateOf = (children: ReadonlyArray<TreeNode>): Table["autoDate"] => {
	let found: Table["autoDate"];
	for (const child of children) {
		if (child.raw.keyword !== "annotation") continue;
		if (child.raw.name === undefined) continue;
		const value = child.raw.hasExpression ? child.raw.body : child.raw.value;
		if (value === undefined || value.trim().toLowerCase() !== "true") continue;
		const name = child.raw.name.toLowerCase();
		if (name === "__pbi_localdatetable") return "local";
		if (name === "__pbi_templatedatetable") found = "template";
	}
	return found;
};

const createTableDraft = (
	name: string,
	at: Location,
	hidden: boolean,
	autoDate: Table["autoDate"],
): TableDraft => ({
	name,
	at,
	hidden,
	autoDate,
	columns: [],
	measures: [],
	hierarchies: [],
	partitions: [],
	calculationItems: [],
	daxExpressions: [],
	mExpressions: [],
});

const collectFormatStringBodies = (node: TreeNode, target: string[]): void => {
	for (const child of node.children) {
		if (child.raw.keyword !== "formatstringdefinition") continue;
		if (child.raw.hasExpression) pushBodyText(target, child.raw.body);
	}
};

const collectCalculationGroupDax = (node: TreeNode, target: string[]): void => {
	for (const child of node.children) {
		const keyword = child.raw.keyword;
		if (keyword !== "noselectionexpression" && keyword !== "multipleoremptyselectionexpression") continue;
		if (child.raw.hasExpression) pushBodyText(target, child.raw.body);
		collectFormatStringBodies(child, target);
	}
};

const collectRefreshPolicyM = (node: TreeNode, target: string[]): void => {
	for (const child of node.children) {
		const keyword = child.raw.keyword;
		if (keyword !== "sourceexpression" && keyword !== "pollingexpression") continue;
		if (child.raw.hasExpression) pushBodyText(target, child.raw.body);
	}
};

const fillTableDraft = (draft: TableDraft, children: ReadonlyArray<TreeNode>): void => {
	for (const child of children) {
		const keyword = child.raw.keyword;
		if (keyword === "column") {
			const column = projectColumn(child);
			if (column !== undefined) draft.columns.push(column);
			continue;
		}
		if (keyword === "measure") {
			const measure = projectMeasure(child);
			if (measure !== undefined) draft.measures.push(measure);
			continue;
		}
		if (keyword === "hierarchy") {
			const hierarchy = projectHierarchy(child);
			if (hierarchy !== undefined) draft.hierarchies.push(hierarchy);
			continue;
		}
		if (keyword === "partition") {
			const partition = projectPartition(child);
			if (partition !== undefined) draft.partitions.push(partition);
			continue;
		}
		if (keyword === "calculationgroup") {
			for (const item of child.children) {
				if (item.raw.keyword !== "calculationitem") continue;
				const calculationItem = projectCalculationItem(item);
				if (calculationItem !== undefined) draft.calculationItems.push(calculationItem);
			}
			collectCalculationGroupDax(child, draft.daxExpressions);
			continue;
		}
		if (keyword === "detailrowsdefinition" || keyword === "defaultdetailrowsdefinition") {
			if (child.raw.hasExpression) pushBodyText(draft.daxExpressions, child.raw.body);
			continue;
		}
		if (keyword === "refreshpolicy") {
			collectRefreshPolicyM(child, draft.mExpressions);
		}
	}
};

const projectTable = (node: TreeNode): TableDraft | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const draft = createTableDraft(name, node.raw.at, isHiddenNode(node), autoDateOf(node.children));
	fillTableDraft(draft, node.children);
	return draft;
};

const projectRefTable = (node: TreeNode): TableDraft | undefined => {
	if (node.raw.value !== "table") return undefined;
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const draft = createTableDraft(name, node.raw.at, isHiddenNode(node), autoDateOf(node.children));
	fillTableDraft(draft, node.children);
	return draft;
};

const projectRelationship = (node: TreeNode): Relationship | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const fromNode = firstChild(node, "fromcolumn");
	const toNode = firstChild(node, "tocolumn");
	const activeNode = firstChild(node, "isactive");
	return {
		name,
		at: node.raw.at,
		from: fromNode === undefined ? undefined : decodeRef(fromNode.raw.value),
		to: toNode === undefined ? undefined : decodeRef(toNode.raw.value),
		active: !isFalseValue(activeNode),
	};
};

const projectRole = (node: TreeNode): Role | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const permissions: TablePermission[] = [];
	for (const child of node.children) {
		if (child.raw.keyword !== "tablepermission") continue;
		const table = optionalText(child.raw.name);
		if (table === undefined) continue;
		const columns: string[] = [];
		for (const nested of child.children) {
			if (nested.raw.keyword !== "columnpermission") continue;
			const column = optionalText(nested.raw.name);
			if (column !== undefined) columns.push(column);
		}
		permissions.push({
			table,
			at: child.raw.at,
			expression: optionalText(child.raw.body) ?? "",
			columns,
		});
	}
	return { name, at: node.raw.at, permissions };
};

const projectPerspectiveTable = (node: TreeNode): PerspectiveTable | undefined => {
	const table = optionalText(node.raw.name);
	if (table === undefined) return undefined;
	const includeAllNode = firstChild(node, "includeall");
	const columns: string[] = [];
	const measures: string[] = [];
	const hierarchies: string[] = [];
	for (const child of node.children) {
		const keyword = child.raw.keyword;
		const childName = optionalText(child.raw.name);
		if (childName === undefined) continue;
		if (keyword === "perspectivecolumn") columns.push(childName);
		else if (keyword === "perspectivemeasure") measures.push(childName);
		else if (keyword === "perspectivehierarchy") hierarchies.push(childName);
	}
	return {
		table,
		at: node.raw.at,
		includeAll: includeAllNode !== undefined && !isFalseValue(includeAllNode),
		columns,
		measures,
		hierarchies,
	};
};

const projectPerspective = (node: TreeNode): Perspective | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	const tables: PerspectiveTable[] = [];
	for (const child of node.children) {
		if (child.raw.keyword !== "perspectivetable") continue;
		const table = projectPerspectiveTable(child);
		if (table !== undefined) tables.push(table);
	}
	return { name, at: node.raw.at, tables };
};

const projectNamedExpression = (node: TreeNode): NamedExpression | undefined => {
	const name = optionalText(node.raw.name);
	if (name === undefined) return undefined;
	return {
		name,
		at: node.raw.at,
		text: node.raw.hasExpression ? (node.raw.body ?? "") : "",
	};
};

const appendHierarchies = (target: Hierarchy[], source: ReadonlyArray<Hierarchy>): void => {
	for (const hierarchy of source) {
		const key = hierarchy.name.toLowerCase();
		const index = target.findIndex((item) => item.name.toLowerCase() === key);
		const existing = target[index];
		if (existing === undefined) {
			target.push(hierarchy);
			continue;
		}
		const known = new Set(existing.levels.map((level) => level.name.toLowerCase()));
		const added = hierarchy.levels.filter((level) => !known.has(level.name.toLowerCase()));
		target[index] = {
			...existing,
			hidden: existing.hidden || hierarchy.hidden,
			levels: [...existing.levels, ...added],
		};
	}
};

const appendTableMembers = (target: TableDraft, source: TableDraft): void => {
	target.hidden = target.hidden || source.hidden;
	target.autoDate = target.autoDate ?? source.autoDate;
	target.columns.push(...source.columns);
	target.measures.push(...source.measures);
	appendHierarchies(target.hierarchies, source.hierarchies);
	target.partitions.push(...source.partitions);
	target.calculationItems.push(...source.calculationItems);
	target.daxExpressions.push(...source.daxExpressions);
	target.mExpressions.push(...source.mExpressions);
};

const mergeTable = (drafts: Map<string, TableDraft>, refOnly: Set<string>, draft: TableDraft): void => {
	const key = draft.name.toLowerCase();
	const existing = drafts.get(key);
	if (existing === undefined) {
		drafts.set(key, draft);
		return;
	}
	if (refOnly.has(key)) {
		existing.at = draft.at;
		refOnly.delete(key);
	}
	appendTableMembers(existing, draft);
};

const mergeRefTable = (drafts: Map<string, TableDraft>, refOnly: Set<string>, draft: TableDraft): void => {
	const key = draft.name.toLowerCase();
	const existing = drafts.get(key);
	if (existing !== undefined) {
		appendTableMembers(existing, draft);
		return;
	}
	drafts.set(key, draft);
	refOnly.add(key);
};

export const parseModel = (files: ReadonlyArray<TmdlFile>): Model => {
	const drafts = new Map<string, TableDraft>();
	const refOnly = new Set<string>();
	const relationships: Relationship[] = [];
	const roles: Role[] = [];
	const expressions: NamedExpression[] = [];
	const functions: NamedExpression[] = [];
	const perspectives: Perspective[] = [];
	for (const file of files) {
		const roots = buildTree(readRawNodes(file));
		for (const root of roots) {
			const keyword = root.raw.keyword;
			if (keyword === "table") {
				const table = projectTable(root);
				if (table !== undefined) mergeTable(drafts, refOnly, table);
				continue;
			}
			if (keyword === "ref") {
				if (root.children.length === 0) continue;
				const table = projectRefTable(root);
				if (table !== undefined) mergeRefTable(drafts, refOnly, table);
				continue;
			}
			if (keyword === "perspective") {
				const perspective = projectPerspective(root);
				if (perspective !== undefined) perspectives.push(perspective);
				continue;
			}
			if (keyword === "relationship") {
				const relationship = projectRelationship(root);
				if (relationship !== undefined) relationships.push(relationship);
				continue;
			}
			if (keyword === "role") {
				const role = projectRole(root);
				if (role !== undefined) roles.push(role);
				continue;
			}
			if (keyword === "expression") {
				const expression = projectNamedExpression(root);
				if (expression !== undefined) expressions.push(expression);
				continue;
			}
			if (keyword === "function") {
				const fn = projectNamedExpression(root);
				if (fn !== undefined) functions.push(fn);
			}
		}
	}
	return {
		tables: [...drafts.values()],
		relationships,
		roles,
		expressions,
		functions,
		perspectives,
	};
};

export const isLocalDateTable = (table: Table): boolean => table.autoDate === "local";

export const isDateTableTemplate = (table: Table): boolean => table.autoDate === "template";

export const isAutoDateTable = (table: Table): boolean => table.autoDate !== undefined;
