/**
 * Every query on a group's rows names the group. An ID that a client chose is no proof of the
 * group: another group can hold the same one (Fable review S3). This reads the server's code for
 * queries on the tables that have a `groupId`, and finds the ones that no `groupId` narrows down.
 */
import ts from 'typescript';

export interface GroupQuery {
  file: string;
  /** The function the query is in. */
  within: string;
  table: string;
  /** Whether its condition names a group. */
  scoped: boolean;
}

const NARROWS = new Set(['where', 'innerJoin', 'leftJoin']);
const READS_ROWS = new Set(['from', 'update', 'delete']);

const sourceOf = (file: string, text: string): ts.SourceFile =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

function visitAll(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => visitAll(child, visit));
}

/** The tables with a `groupId` column, as SQL name by the name the code uses. */
export function groupTablesOf(file: string, text: string): Map<string, string> {
  const tables = new Map<string, string>();
  visitAll(sourceOf(file, text), (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return;
    const made = node.initializer;
    if (made === undefined || !ts.isCallExpression(made)) return;
    const [name, columns] = made.arguments;
    if (made.expression.getText() !== 'pgTable' || name === undefined || columns === undefined)
      return;
    const ofGroup =
      ts.isObjectLiteralExpression(columns) &&
      columns.properties.some((column) => column.name?.getText() === 'groupId');
    if (ofGroup && ts.isStringLiteral(name)) tables.set(node.name.text, name.text);
  });
  return tables;
}

/** What a name stands for where it is used: the nearest variable or function of that name. */
function declarationOf(use: ts.Identifier): ts.Node | null {
  for (let at: ts.Node = use; !ts.isSourceFile(at);) {
    at = at.parent;
    if (!ts.isBlock(at) && !ts.isSourceFile(at)) continue;
    for (const statement of at.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === use.text)
        return statement;
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find(
        (declared) => ts.isIdentifier(declared.name) && declared.name.text === use.text,
      );
      if (found !== undefined) return found.initializer ?? null;
    }
  }
  return null;
}

/** Whether a condition compares a `groupId` column, itself or through what it names. */
function namesGroup(condition: ts.Node, tables: ReadonlyMap<string, string>): boolean {
  const seen = new Set<ts.Node>();
  const search = (root: ts.Node): boolean => {
    if (seen.has(root)) return false;
    seen.add(root);
    let found = false;
    visitAll(root, (node) => {
      if (found) return;
      if (ts.isPropertyAccessExpression(node))
        found = node.name.text === 'groupId' && isColumnOwner(node.expression, tables);
      else if (ts.isIdentifier(node)) {
        const declared = declarationOf(node);
        found = declared !== null && search(declared);
      }
    });
    return found;
  };
  return search(condition);
}

/** A table, or a function's parameter `table` that stands for one. */
function isColumnOwner(node: ts.Expression, tables: ReadonlyMap<string, string>): boolean {
  if (!ts.isIdentifier(node)) return false;
  return tables.has(node.text) || node.text === 'table';
}

/** The calls of one query chain: `db.select().from(a).where(b)` gives all three. */
function chainOf(node: ts.CallExpression): ts.CallExpression[] {
  let top: ts.Node = node;
  while (
    ts.isPropertyAccessExpression(top.parent) ||
    (ts.isCallExpression(top.parent) && top.parent.expression === top)
  )
    top = top.parent;
  const calls: ts.CallExpression[] = [];
  for (let at = top; ;) {
    if (ts.isCallExpression(at)) {
      calls.push(at);
      at = at.expression;
    } else if (ts.isPropertyAccessExpression(at)) at = at.expression;
    else return calls;
  }
}

const methodOf = (call: ts.CallExpression): string =>
  ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : '';

function functionAround(node: ts.Node): string {
  let name = '';
  for (let at = node; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at))
      name = at.name?.getText() ?? name;
    else if (
      ts.isVariableDeclaration(at) &&
      at.initializer !== undefined &&
      ts.isArrowFunction(at.initializer)
    )
      name = at.name.getText();
  }
  return name;
}

/** The queries of one file on the rows of `tables`. */
export function groupQueriesOf(
  file: string,
  text: string,
  tables: ReadonlyMap<string, string>,
): GroupQuery[] {
  const queries: GroupQuery[] = [];
  const add = (node: ts.Node, table: string, scoped: boolean): void => {
    queries.push({ file, within: functionAround(node), table, scoped });
  };
  visitAll(sourceOf(file, text), (node) => {
    if (ts.isCallExpression(node) && READS_ROWS.has(methodOf(node))) {
      const [target] = node.arguments;
      if (target === undefined || !ts.isIdentifier(target) || !tables.has(target.text)) return;
      const conditions = chainOf(node).filter((call) => NARROWS.has(methodOf(call)));
      const scoped = conditions.some((call) =>
        call.arguments.some((condition) => namesGroup(condition, tables)),
      );
      add(node, target.text, scoped);
    } else if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === 'sql') {
      const written = node.template.getText();
      const [, ...conditions] = written.split(/\bwhere\b/i);
      for (const [name, sqlName] of tables) {
        const target = String.raw`\b(from|update|join)\s+("?${sqlName}\b|\$\{${name}\})`;
        if (new RegExp(target, 'i').test(written))
          add(node, name, /\bgroup_id\b|\bgroupId\b/.test(conditions.join()));
      }
    }
  });
  return queries;
}
