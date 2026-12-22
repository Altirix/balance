/**
 * One home per function (rule 2, "Fix at the shared cause"). jscpd only sees copies of 70 tokens
 * and more, so a small rule written again elsewhere passes it: "today in this time zone" stood in
 * three places, and two of them could come to disagree. In the shipped code (`apps/*` and
 * `packages/*`) no function may be
 *
 * - a copy: the same body as another one, whatever its name and its variables' names;
 * - a namesake: a top-level function of an app with the name of one that a package offers
 *   (exports from its `src/index.ts`).
 *
 * There is no list of exceptions. Run: pnpm copies:check
 */
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import ts from 'typescript';
import { newReport, type Git, type Report } from './shared';

const SHIPPED = /^(?:apps|packages)\/[^/]+\/src\/.*\.tsx?$/;

/**
 * Smallest function, in syntax nodes, that counts as a copy. Below it two functions look alike by
 * chance (`(a) => setSomething({ ...a, b })`), above it they say the same rule.
 */
const MIN_NODES = 16;

export interface FunctionInfo {
  file: string;
  line: number;
  name: string;
  /** The body with its own names numbered in order, or null when it is too small to compare. */
  shape: string | null;
  topLevel: boolean;
  exported: boolean;
}

type FunctionNode =
  ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** The names a function makes itself (parameters, variables), each with its number. */
function ownNames(fn: FunctionNode): Map<string, string> {
  const names = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    const makesName =
      ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isBindingElement(node);
    if (makesName && ts.isIdentifier(node.name) && !names.has(node.name.text))
      names.set(node.name.text, `own${names.size}`);
    ts.forEachChild(node, visit);
  };
  visit(fn);
  return names;
}

/** True for the `b` of `a.b`, `{ b: 1 }` and `{ b }`: a name of the data, not of a variable. */
function isPropertyName(node: ts.Identifier): boolean {
  const { parent } = node;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    ts.isShorthandPropertyAssignment(parent)
  );
}

/** `{ return x; }` as `x`, so both ways to write a one-line function compare as one. */
function bodyOf(fn: FunctionNode): ts.Node | undefined {
  const { body } = fn;
  if (body === undefined || !ts.isBlock(body) || body.statements.length !== 1) return body;
  const [only] = body.statements;
  return only !== undefined && ts.isReturnStatement(only) ? (only.expression ?? body) : body;
}

/** What a node says beyond its kind and its children: a literal's text, or which `!x` or `-x`. */
function detailOf(node: ts.Node, names: ReadonlyMap<string, string>): string {
  if (ts.isIdentifier(node))
    return isPropertyName(node) ? node.text : (names.get(node.text) ?? node.text);
  if (ts.isLiteralExpression(node) || ts.isTemplateLiteralToken(node))
    return JSON.stringify(node.text);
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
    return String(node.operator);
  return '';
}

/** A function's parameters and body as text that ignores types, layout and its own names. */
function shapeOf(fn: FunctionNode): string | null {
  const names = ownNames(fn);
  const out: string[] = [];
  let nodes = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return;
    nodes++;
    out.push(`(${node.kind} ${detailOf(node, names)}`);
    ts.forEachChild(node, visit);
    out.push(')');
  };
  fn.parameters.forEach(visit);
  const body = bodyOf(fn);
  if (body !== undefined) visit(body);
  return nodes < MIN_NODES ? null : out.join('');
}

/** The function a declaration names: `function f() {}`, a method, or `const f = () => {}`. */
function namedFunction(node: ts.Node): { name: string; fn: FunctionNode } | null {
  if (ts.isFunctionDeclaration(node) && node.name !== undefined && node.body !== undefined)
    return { name: node.name.text, fn: node };
  if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && node.body !== undefined)
    return { name: node.name.text, fn: node };
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return null;
  const value = node.initializer;
  if (value === undefined || !(ts.isArrowFunction(value) || ts.isFunctionExpression(value)))
    return null;
  return { name: node.name.text, fn: value };
}

/** Every named function of one source file. */
export function functionsOf(file: string, text: string): FunctionInfo[] {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found: FunctionInfo[] = [];
  const visit = (node: ts.Node): void => {
    const named = namedFunction(node);
    if (named !== null) {
      const statement = ts.isVariableDeclaration(node) ? node.parent.parent : node;
      const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
      found.push({
        file,
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        name: named.name,
        shape: shapeOf(named.fn),
        topLevel: statement.parent === source,
        exported: modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const where = (f: FunctionInfo) => `${f.file}:${f.line} ${f.name}`;

/** The functions with one body, a list for each body that more than one has. */
export function copiesIn(functions: readonly FunctionInfo[]): string[][] {
  const byShape = new Map<string, FunctionInfo[]>();
  for (const f of functions)
    if (f.shape !== null) byShape.set(f.shape, [...(byShape.get(f.shape) ?? []), f]);
  return [...byShape.values()].filter((same) => same.length > 1).map((same) => same.map(where));
}

/** `file name` of each name that the packages' `src/index.ts` files offer, through re-exports. */
export function offeredIn(sources: ReadonlyMap<string, string>): Set<string> {
  const offered = new Set<string>();
  /** Offers the names of `file`: those in `only`, or every one it exports. */
  const visit = (file: string, only: readonly string[] | null): void => {
    const text = sources.get(file);
    if (text === undefined) return;
    if (only === null) offered.add(file);
    else for (const name of only) offered.add(`${file} ${name}`);
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    for (const node of source.statements) {
      if (!ts.isExportDeclaration(node) || node.moduleSpecifier === undefined) continue;
      if (!ts.isStringLiteral(node.moduleSpecifier)) continue;
      const target = posix.join(posix.dirname(file), node.moduleSpecifier.text);
      const { exportClause } = node;
      const named = exportClause !== undefined && ts.isNamedExports(exportClause);
      const names = named
        ? exportClause.elements.map((e) => (e.propertyName ?? e.name).text)
        : null;
      for (const path of [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`])
        visit(path, names);
    }
  };
  for (const file of sources.keys())
    if (/^packages\/[^/]+\/src\/index\.ts$/.test(file)) visit(file, null);
  return offered;
}

/** The app functions named like a function that a package offers, each with that one. */
export function namesakesIn(
  functions: readonly FunctionInfo[],
  offered: ReadonlySet<string>,
): string[][] {
  const isOffered = (f: FunctionInfo) =>
    f.topLevel && f.exported && (offered.has(f.file) || offered.has(`${f.file} ${f.name}`));
  const shared = new Map(functions.filter(isOffered).map((f) => [f.name, f]));
  return functions.flatMap((f) => {
    const home = f.file.startsWith('apps/') && f.topLevel ? shared.get(f.name) : undefined;
    return home === undefined ? [] : [[where(f), where(home)]];
  });
}

export function copiesCheck(git: Git): Report {
  const report = newReport('One home per function (rule 2)');
  const listed = git.run(['ls-files']);
  if (listed === null) throw new Error('git ls-files failed');
  const sources = new Map(
    listed
      .split('\n')
      .filter((file) => SHIPPED.test(file))
      .map((file) => [file, readFileSync(resolve(git.root, file), 'utf8')]),
  );
  const functions = [...sources].flatMap(([file, text]) => functionsOf(file, text));
  report.lines.push(`Functions compared: ${functions.length} in ${sources.size} files.`);
  const list = (places: readonly string[]) => places.map((p) => `\n    ${p}`).join('');
  for (const same of copiesIn(functions))
    report.errors.push(
      `The same function is written ${same.length} times. Keep one, export it, and use it from ` +
        `the others (a rule about the data belongs in packages/core):${list(same)}`,
    );
  for (const pair of namesakesIn(functions, offeredIn(sources)))
    report.errors.push(
      'An app has its own function with the name of a shared one. Use the shared one, or name ' +
        `what this one does differently:${list(pair)}`,
    );
  return report;
}
