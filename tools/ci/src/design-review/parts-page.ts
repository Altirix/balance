import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import ts from 'typescript';
import { REPO_ROOT } from '../config.js';
import { fromRoot, type PartsConfig } from './config.js';

/**
 * The shared parts page (docs/design/components.md): every part of docs/design/parts.json with what
 * it is, where it lives, its props read from the source, where screens use it, its spacing as
 * measured in the gallery, its pictures light and dark, and the screens that still copy it.
 * Written by `pnpm design:parts`; the test checks the committed page against this.
 */

interface PartComponent {
  name: string;
  file: string;
}

interface Part {
  id: string;
  name: string;
  board: string;
  what: string;
  components: PartComponent[];
  css: string[];
  measure: { label: string; selector: string; props: string[] }[];
  variants?: { file: string; class: string; why: string }[];
}

interface OneOff {
  file: string;
  class: string;
  part: string;
  followUp: string;
}

export interface PartsManifest {
  parts: Part[];
  oneOffs: OneOff[];
}

/** Measured values: part id → label → property → value, from the light gallery. */
export type PartSpecs = Record<string, Record<string, Record<string, string>>>;

export interface Prop {
  name: string;
  type: string;
  optional: boolean;
  doc: string;
}

const PICTURE_EXT = 'webp';
export const pictureName = (id: string, theme: 'light' | 'dark') => `${id}.${theme}.${PICTURE_EXT}`;
export const SPECS_FILE = 'specs.json';

export function loadPartsManifest(config: PartsConfig): PartsManifest {
  return JSON.parse(readFileSync(fromRoot(config.manifest), 'utf8')) as PartsManifest;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const cellText = (text: string) => oneLine(text).replace(/[\\|]/g, (c) => `\\${c}`);

function docOf(node: ts.Node): string {
  return ts
    .getJSDocCommentsAndTags(node)
    .filter(ts.isJSDoc)
    .map((d) => (typeof d.comment === 'string' ? d.comment : ''))
    .join(' ');
}

function membersOf(
  node: ts.InterfaceDeclaration | ts.TypeLiteralNode,
  source: ts.SourceFile,
): Prop[] {
  return node.members.filter(ts.isPropertySignature).map((m) => ({
    name: m.name.getText(source),
    type: m.type === undefined ? '' : oneLine(m.type.getText(source)),
    optional: m.questionToken !== undefined,
    doc: oneLine(docOf(m)),
  }));
}

/** The props of an exported function component, read from its first parameter's type. */
export function propsOf(file: string, name: string): Prop[] {
  const path = resolve(REPO_ROOT, file);
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const interfaces = new Map<string, ts.InterfaceDeclaration>();
  let fn: ts.FunctionDeclaration | undefined;
  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node)) interfaces.set(node.name.text, node);
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) fn = node;
  });
  const param = fn?.parameters[0];
  if (param?.type === undefined) return [];
  // An interface, with the members of the interfaces it extends from the same file first.
  const fromInterface = (iface: ts.InterfaceDeclaration): Prop[] => {
    const inherited = (iface.heritageClauses ?? []).flatMap((h) =>
      h.types.flatMap((t) => {
        const base = interfaces.get(t.expression.getText(source));
        return base === undefined ? [] : fromInterface(base);
      }),
    );
    return [...inherited, ...membersOf(iface, source)];
  };
  const fromType = (type: ts.TypeNode): Prop[] => {
    if (ts.isTypeLiteralNode(type)) return membersOf(type, source);
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap(fromType);
    if (ts.isTypeReferenceNode(type)) {
      const iface = interfaces.get(type.typeName.getText(source));
      return iface === undefined ? [] : fromInterface(iface);
    }
    return [];
  };
  const seen = new Set<string>();
  return fromType(param.type).filter((p) => !seen.has(p.name) && seen.add(p.name));
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const path = join(dir, f);
    return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(f) ? [path] : [];
  });
}

/** Source files (relative to `srcRoot`) that import `name` from `file`. */
export function usesOf(srcRoot: string, file: string, name: string, skip: RegExp): string[] {
  const target = resolve(REPO_ROOT, file).replace(/\.tsx?$/, '');
  const root = resolve(REPO_ROOT, srcRoot);
  return filesUnder(root)
    .filter((path) => !skip.test(relative(root, path)) && path.replace(/\.tsx?$/, '') !== target)
    .filter((path) =>
      [
        ...readFileSync(path, 'utf8').matchAll(
          /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'([^']+)'/g,
        ),
      ].some(
        (m) =>
          resolve(dirname(path), m[2] ?? '') === target &&
          (m[1] ?? '').split(',').some((n) => n.trim().split(/\s+as\s+/)[0] === name),
      ),
    )
    .map((path) => relative(root, path))
    .sort();
}

interface PartsPageInput {
  manifest: PartsManifest;
  specs: PartSpecs;
  /** `<id>.<theme>` of every picture in the pictures folder. */
  pictures: ReadonlySet<string>;
  /** Paths from the page's folder. */
  picturesPath: string;
  repoPath: string;
  width: number;
  props: (component: PartComponent) => Prop[];
  uses: (component: PartComponent) => string[];
}

const anchor = (part: Part) => `part-${part.id}`;

function propsTable(props: Prop[]): string[] {
  if (props.length === 0) return [];
  return [
    '| Prop | Type | |',
    '| --- | --- | --- |',
    ...props.map(
      (p) =>
        `| \`${p.name}${p.optional ? '?' : ''}\` | \`${cellText(p.type)}\` | ${cellText(p.doc)} |`,
    ),
    '',
  ];
}

/** "Card.tsx (screens/x, screens/y)" grouped by the folder under src. */
function usesLine(uses: string[]): string {
  if (uses.length === 0) return 'Not used by any screen yet.';
  const where = new Map<string, number>();
  for (const u of uses) {
    const parts = u.split('/');
    const key =
      parts[0] === 'screens' || parts[0] === 'features'
        ? parts.slice(0, 2).join('/')
        : (parts[0] ?? u);
    where.set(key, (where.get(key) ?? 0) + 1);
  }
  return `${uses.length} files: ${[...where].map(([k, n]) => (n > 1 ? `${k} (${n})` : k)).join(', ')}.`;
}

function partSection(part: Part, input: PartsPageInput): string[] {
  const out = [`## ${part.name}`, '', `<a id="${anchor(part)}"></a>`, '', part.what, ''];
  out.push(
    `Canvas board: **${part.board}** (page "Shared parts"). Classes: ${part.css.map((c) => `\`.${c}\``).join(', ')}.`,
    '',
  );
  const cells = (['light', 'dark'] as const).map((theme) =>
    input.pictures.has(`${part.id}.${theme}`)
      ? `<td><img src="${posix.join(input.picturesPath, pictureName(part.id, theme))}" width="${input.width}" alt="${part.name}, ${theme}"></td>`
      : `<td><em>No picture yet: run pnpm design:parts</em></td>`,
  );
  out.push('<table><tr><th>Light</th><th>Dark</th></tr>', `<tr>${cells.join('')}</tr></table>`, '');
  const spec = input.specs[part.id];
  if (spec !== undefined && Object.keys(spec).length > 0) {
    out.push('| Spacing | Measured in the app |', '| --- | --- |');
    for (const [label, values] of Object.entries(spec)) {
      out.push(
        `| ${label} | ${Object.entries(values)
          .map(([k, v]) => `${k} ${cellText(v)}`)
          .join(' · ')} |`,
      );
    }
    out.push('');
  }
  for (const c of part.components) {
    const link = posix.join(input.repoPath, c.file);
    out.push(
      `### \`${c.name}\``,
      '',
      `[${c.file.replace(/^apps\/web\/src\//, '')}](${link}). ${usesLine(input.uses(c))}`,
      '',
    );
    out.push(...propsTable(input.props(c)));
  }
  if (part.components.length === 0) {
    out.push('No component yet: screens write the classes above by hand.', '');
  }
  if ((part.variants ?? []).length > 0) {
    out.push('**Variants** (part of the design):', '');
    for (const v of part.variants ?? [])
      out.push(`- \`${v.file.replace(/^src\//, '')}\` \`.${v.class}\`: ${v.why}`);
    out.push('');
  }
  const follow = input.manifest.oneOffs.filter((o) => o.part === part.id);
  if (follow.length > 0) {
    out.push('**Follow-ups:** screens that copy or restyle this part instead of using it.', '');
    for (const o of follow)
      out.push(`- [ ] \`${o.file.replace(/^src\//, '')}\` \`.${o.class}\`: ${o.followUp}`);
    out.push('');
  }
  return out;
}

function partsPage(input: PartsPageInput): string {
  const { parts, oneOffs } = input.manifest;
  const lines = [
    '# Shared parts',
    '',
    '<!-- Written by `pnpm design:parts` from docs/design/parts.json and the component sources. Do not edit by hand. -->',
    '',
    'The modules every screen is built from, as they are in the app: what each is, where it lives, its props,',
    'where screens use it, its spacing, and the screens that still copy it. The design canvas has the same parts',
    'on its page "Shared parts" (one board per part), and that page is the reference: change a part there first,',
    'then here. Pictures come from the parts gallery (`apps/web/parts.html`, run `pnpm --filter @balance/web dev`',
    'and open `/parts.html`), which draws each part with the real components and CSS.',
    '',
    'New screen work uses these parts. `pnpm style:check` fails when a screen stylesheet restyles a part or adds',
    'its own chip, pill, tabs, avatar, notice or footer; the known ones are the follow-ups below',
    `(${oneOffs.length} now). Screens: [Board vs app](README.md).`,
    '',
    ...parts.map((p) => {
      const n = oneOffs.filter((o) => o.part === p.id).length;
      return `- [${p.name}](#${anchor(p)})${n === 0 ? '' : ` · ${n} follow-up${n === 1 ? '' : 's'}`}`;
    }),
    '',
  ];
  for (const part of parts) lines.push(...partSection(part, input));
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The page as it should read now, from the manifest, the sources and the committed pictures. */
export function expectedPartsPage(config: PartsConfig): string {
  const dir = fromRoot(config.picturesDir);
  const pageDir = dirname(fromRoot(config.page));
  const pictures = existsSync(dir)
    ? new Set(
        readdirSync(dir)
          .filter((f) => f.endsWith(`.${PICTURE_EXT}`))
          .map((f) => f.slice(0, -`.${PICTURE_EXT}`.length)),
      )
    : new Set<string>();
  const specsPath = join(dir, SPECS_FILE);
  const skip = new RegExp(config.usesSkip);
  return partsPage({
    manifest: loadPartsManifest(config),
    specs: existsSync(specsPath) ? (JSON.parse(readFileSync(specsPath, 'utf8')) as PartSpecs) : {},
    pictures,
    picturesPath: relative(pageDir, dir),
    repoPath: relative(pageDir, REPO_ROOT) || '.',
    width: config.width,
    props: (c) => propsOf(c.file, c.name),
    uses: (c) => usesOf(config.srcRoot, c.file, c.name, skip),
  });
}
