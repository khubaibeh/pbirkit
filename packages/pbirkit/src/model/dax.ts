export type DaxReference =
	| { readonly kind: "qualified"; readonly table: string; readonly name: string }
	| { readonly kind: "bracket"; readonly name: string }
	| { readonly kind: "table"; readonly name: string }
	| { readonly kind: "word"; readonly name: string }
	| { readonly kind: "call"; readonly name: string };

interface DaxToken {
	readonly kind: "qualified" | "spaced" | "bracket" | "table" | "word" | "call";
	readonly table: string | undefined;
	readonly name: string;
	readonly parameter: boolean;
}

const keywords = new Set([
	"VAR",
	"RETURN",
	"IN",
	"NOT",
	"AND",
	"OR",
	"TRUE",
	"FALSE",
	"ASC",
	"DESC",
	"DEFINE",
	"EVALUATE",
	"MEASURE",
	"COLUMN",
	"TABLE",
	"ORDER",
	"BY",
	"START",
	"AT",
	"FUNCTION",
	"BOOLEAN",
	"DOUBLE",
	"INTEGER",
	"INT64",
	"STRING",
	"CURRENCY",
	"DATETIME",
	"DECIMAL",
	"NUMERIC",
	"SCALAR",
	"VARIANT",
	"VAL",
	"EXPR",
	"ANYVAL",
	"ANYREF",
	"TABLEREF",
	"COLUMNREF",
	"MEASUREREF",
	"CALENDARREF",
]);

const isDigit = (char: string): boolean => char >= "0" && char <= "9";

const letterPattern = /\p{L}/u;
const digitPattern = /\p{N}/u;

const isIdentifierStart = (char: string): boolean => char === "_" || letterPattern.test(char);

const isIdentifierPart = (char: string): boolean => isIdentifierStart(char) || digitPattern.test(char);

const isSpace = (char: string): boolean => char === " " || char === "\t" || char === "\n" || char === "\r";

const skipSpaces = (text: string, index: number): number => {
	let cursor = index;
	while (cursor < text.length && isSpace(text.charAt(cursor))) cursor += 1;
	return cursor;
};

const skipBlanks = (text: string, index: number): number => {
	let cursor = index;
	while (cursor < text.length && (text.charAt(cursor) === " " || text.charAt(cursor) === "\t")) cursor += 1;
	return cursor;
};

const skipLine = (text: string, index: number): number => {
	const newline = text.indexOf("\n", index);
	return newline === -1 ? text.length : newline + 1;
};

const skipString = (text: string, index: number): number => {
	let cursor = index + 1;
	while (cursor < text.length) {
		if (text.charAt(cursor) !== '"') {
			cursor += 1;
			continue;
		}
		if (text.charAt(cursor + 1) === '"') {
			cursor += 2;
			continue;
		}
		return cursor + 1;
	}
	return text.length;
};

const skipNumber = (text: string, index: number): number => {
	let cursor = index;
	while (cursor < text.length && (isDigit(text.charAt(cursor)) || text.charAt(cursor) === ".")) cursor += 1;
	const exponent = text.charAt(cursor);
	if (exponent === "e" || exponent === "E") {
		let next = cursor + 1;
		if (text.charAt(next) === "+" || text.charAt(next) === "-") next += 1;
		if (isDigit(text.charAt(next))) {
			cursor = next;
			while (cursor < text.length && isDigit(text.charAt(cursor))) cursor += 1;
		}
	}
	return cursor;
};

const readQuoted = (text: string, index: number): { readonly name: string; readonly end: number } => {
	let name = "";
	let cursor = index + 1;
	while (cursor < text.length) {
		const char = text.charAt(cursor);
		if (char === "'") {
			if (text.charAt(cursor + 1) === "'") {
				name += "'";
				cursor += 2;
				continue;
			}
			return { name, end: cursor + 1 };
		}
		name += char;
		cursor += 1;
	}
	return { name, end: cursor };
};

const readBracket = (text: string, index: number): { readonly name: string; readonly end: number } => {
	let name = "";
	let cursor = index + 1;
	while (cursor < text.length) {
		const char = text.charAt(cursor);
		if (char === "]") {
			if (text.charAt(cursor + 1) === "]") {
				name += "]";
				cursor += 2;
				continue;
			}
			return { name, end: cursor + 1 };
		}
		name += char;
		cursor += 1;
	}
	return { name, end: cursor };
};

const scan = (text: string): ReadonlyArray<DaxToken> => {
	const tokens: DaxToken[] = [];
	let index = 0;
	while (index < text.length) {
		const char = text.charAt(index);
		const next = text.charAt(index + 1);
		if (isSpace(char)) {
			index += 1;
			continue;
		}
		if (char === "/" && next === "/") {
			index = skipLine(text, index);
			continue;
		}
		if (char === "-" && next === "-") {
			index = skipLine(text, index);
			continue;
		}
		if (char === "/" && next === "*") {
			const close = text.indexOf("*/", index + 2);
			index = close === -1 ? text.length : close + 2;
			continue;
		}
		if (char === '"') {
			index = skipString(text, index);
			continue;
		}
		if (isDigit(char) || (char === "." && isDigit(next))) {
			index = skipNumber(text, index);
			continue;
		}
		if (char === "'") {
			const quoted = readQuoted(text, index);
			const afterQuote = skipBlanks(text, quoted.end);
			if (text.charAt(afterQuote) === "[") {
				const bracket = readBracket(text, afterQuote);
				tokens.push({ kind: "qualified", table: quoted.name, name: bracket.name, parameter: false });
				index = bracket.end;
				continue;
			}
			tokens.push({ kind: "table", table: quoted.name, name: quoted.name, parameter: false });
			index = quoted.end;
			continue;
		}
		if (char === "[") {
			const bracket = readBracket(text, index);
			tokens.push({ kind: "bracket", table: undefined, name: bracket.name, parameter: false });
			index = bracket.end;
			continue;
		}
		if (isIdentifierStart(char)) {
			const start = index;
			let end = index;
			while (end < text.length && isIdentifierPart(text.charAt(end))) end += 1;
			const first = text.slice(start, end);
			if (text.charAt(end) === "[") {
				const bracket = readBracket(text, end);
				tokens.push({ kind: "qualified", table: first, name: bracket.name, parameter: false });
				index = bracket.end;
				continue;
			}
			let dottedEnd = end;
			let dottedName = first;
			while (text.charAt(dottedEnd) === "." && isIdentifierStart(text.charAt(dottedEnd + 1))) {
				const segmentStart = dottedEnd + 1;
				let segmentEnd = segmentStart;
				while (segmentEnd < text.length && isIdentifierPart(text.charAt(segmentEnd))) segmentEnd += 1;
				dottedName += `.${text.slice(segmentStart, segmentEnd)}`;
				dottedEnd = segmentEnd;
			}
			if (text.charAt(skipSpaces(text, dottedEnd)) === "(") {
				tokens.push({ kind: "call", table: undefined, name: dottedName, parameter: false });
				index = dottedEnd;
				continue;
			}
			const afterName = skipBlanks(text, end);
			if (text.charAt(afterName) === "[") {
				const bracket = readBracket(text, afterName);
				tokens.push({ kind: "spaced", table: first, name: bracket.name, parameter: false });
				index = bracket.end;
				continue;
			}
			const parameter = text.charAt(skipSpaces(text, end)) === ":";
			tokens.push({ kind: "word", table: undefined, name: first, parameter });
			index = end;
			continue;
		}
		index += 1;
	}
	return tokens;
};

const variablesOf = (tokens: ReadonlyArray<DaxToken>): ReadonlySet<string> => {
	const variables = new Set<string>();
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index];
		if (token === undefined) continue;
		if (token.kind !== "word" || token.name.toUpperCase() !== "VAR") continue;
		const variable = tokens[index + 1];
		if (variable !== undefined && variable.kind === "word") variables.add(variable.name.toUpperCase());
	}
	return variables;
};

export const daxReferences = (text: string): ReadonlyArray<DaxReference> => {
	const tokens = scan(text);
	const variables = variablesOf(tokens);
	const references: DaxReference[] = [];
	for (const token of tokens) {
		if (token.kind === "word") {
			const upper = token.name.toUpperCase();
			if (token.parameter || keywords.has(upper) || variables.has(upper)) continue;
			references.push({ kind: "word", name: token.name });
			continue;
		}
		if (token.kind === "qualified") {
			if (token.table === undefined) continue;
			references.push({ kind: "qualified", table: token.table, name: token.name });
			continue;
		}
		if (token.kind === "spaced") {
			if (token.table === undefined) continue;
			const upper = token.table.toUpperCase();
			if (keywords.has(upper) || variables.has(upper)) {
				references.push({ kind: "bracket", name: token.name });
				continue;
			}
			references.push({ kind: "qualified", table: token.table, name: token.name });
			continue;
		}
		if (token.kind === "bracket") {
			references.push({ kind: "bracket", name: token.name });
			continue;
		}
		if (token.kind === "table") {
			references.push({ kind: "table", name: token.name });
			continue;
		}
		references.push({ kind: "call", name: token.name });
	}
	return references;
};
