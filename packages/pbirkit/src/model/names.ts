const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export const tableName = (name: string): string =>
	PLAIN.test(name) ? name : `'${name.replaceAll("'", "''")}'`;

export const bracket = (name: string): string => `[${name.replaceAll("]", "]]")}]`;

export const fieldName = (table: string, name: string): string => `${tableName(table)}${bracket(name)}`;
