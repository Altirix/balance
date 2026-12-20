/// <reference lib="dom" />
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import type { Page } from 'playwright';
import ts from 'typescript';
import { readJson, REPO_ROOT } from '../config.js';
import { listenLocal } from '../static-server.js';
import { THEMES, type ReviewConfig, type Theme } from './config.js';
import { encoderPage, reportPictures, store, withBrowser } from './pictures.js';

/**
 * The shared parts page (docs/design/components.md): every part of docs/design/parts.json with what
 * it is, where it lives, its props read from the source, where screens use it, its spacing as
 * measured in the gallery (apps/web/parts.html), its pictures, and the screens that still copy it.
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

interface PartsManifest {
  parts: Part[];
  oneOffs: { file: string; class: string; part: string; followUp: string }[];
}

/** Measured values: part id → label → property → value, from the light gallery. */
type PartSpecs = Record<string, Record<string, Record<string, string>>>;

interface Prop {
  name: string;
  type: string;
  optional: boolean;
  doc: string;
}

type PartsConfig = ReviewConfig['parts'];

const pictureName = (id: string, theme: Theme) => `${id}.${theme}.webp`;
const SPECS_FILE = 'specs.json';

export const loadPartsManifest = (config: PartsConfig) => readJson<PartsManifest>(config.manifest);

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const cellText = (text: string) => oneLine(text).replace(/[\\|]/g, (c) => `\\${c}`);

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
  const members = (node: ts.InterfaceDeclaration | ts.TypeLiteralNode): Prop[] =>
    node.members.filter(ts.isPropertySignature).map((m) => ({
      name: m.name.getText(source),
      type: m.type === undefined ? '' : oneLine(m.type.getText(source)),
      optional: m.questionToken !== undefined,
      doc: oneLine(
        ts
          .getJSDocCommentsAndTags(m)
          .filter(ts.isJSDoc)
          .map((d) => (typeof d.comment === 'string' ? d.comment : ''))
          .join(' '),
      ),
    }));
  // An interface comes with the members of the interfaces it extends from the same file first.
  const fromInterface = (iface: ts.InterfaceDeclaration): Prop[] => [
    ...(iface.heritageClauses ?? []).flatMap((h) =>
      h.types.flatMap((t) => fromName(t.expression.getText(source))),
    ),
    ...members(iface),
  ];
  const fromName = (typeName: string): Prop[] => {
    const iface = interfaces.get(typeName);
    return iface === undefined ? [] : fromInterface(iface);
  };
  const fromType = (type: ts.TypeNode): Prop[] => {
    if (ts.isTypeLiteralNode(type)) return members(type);
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap(fromType);
    return ts.isTypeReferenceNode(type) ? fromName(type.typeName.getText(source)) : [];
  };
  const param = fn?.parameters[0]?.type;
  const seen = new Set<string>();
  return (param === undefined ? [] : fromType(param)).filter(
    (p) => !seen.has(p.name) && seen.add(p.name),
  );
}

function codeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const path = join(dir, f);
    return statSync(path).isDirectory() ? codeFiles(path) : /\.tsx?$/.test(f) ? [path] : [];
  });
}

/** Source files (relative to `srcRoot`) that import `name` from `file`. */
export function usesOf(srcRoot: string, file: string, name: string, skip: RegExp): string[] {
  const target = resolve(REPO_ROOT, file).replace(/\.tsx?$/, '');
  const root = resolve(REPO_ROOT, srcRoot);
  const imports = (path: string) =>
    [
      ...readFileSync(path, 'utf8').matchAll(
        /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'([^']+)'/g,
      ),
    ].some(
      ([, names = '', from = '']) =>
        resolve(dirname(path), from) === target &&
        names.split(',').some((n) => n.trim().split(/\s+as\s+/)[0] === name),
    );
  return codeFiles(root)
    .filter((path) => !skip.test(relative(root, path)) && path.replace(/\.tsx?$/, '') !== target)
    .filter(imports)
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
}

const anchor = (part: Part) => `part-${part.id}`;
const stripSrc = (file: string) => file.replace(/^src\//, '');

/** "N files: screens/x (2), features/y" grouped by the folder under src. */
function usesLine(uses: string[]): string {
  if (uses.length === 0) return 'Not used by any screen yet.';
  const where = new Map<string, number>();
  for (const u of uses) {
    const [top = u, sub] = u.split('/');
    const key = top === 'screens' || top === 'features' ? `${top}/${sub}` : top;
    where.set(key, (where.get(key) ?? 0) + 1);
  }
  return `${uses.length} files: ${[...where].map(([k, n]) => (n > 1 ? `${k} (${n})` : k)).join(', ')}.`;
}

function componentSection(
  c: PartComponent,
  input: PartsPageInput,
  skip: RegExp,
  srcRoot: string,
): string[] {
  const props = propsOf(c.file, c.name);
  const uses = usesLine(usesOf(srcRoot, c.file, c.name, skip));
  return [
    `### \`${c.name}\``,
    '',
    `[${c.file.replace(/^apps\/web\/src\//, '')}](${posix.join(input.repoPath, c.file)}). ${uses}`,
    '',
    ...(props.length === 0
      ? []
      : [
          '| Prop | Type | |',
          '| --- | --- | --- |',
          ...props.map(
            (p) =>
              `| \`${p.name}${p.optional ? '?' : ''}\` | \`${cellText(p.type)}\` | ${cellText(p.doc)} |`,
          ),
          '',
        ]),
  ];
}

function partSection(part: Part, input: PartsPageInput, config: PartsConfig): string[] {
  const skip = new RegExp(config.usesSkip);
  const cells = THEMES.map((theme) =>
    input.pictures.has(`${part.id}.${theme}`)
      ? `<td><img src="${posix.join(input.picturesPath, pictureName(part.id, theme))}" width="${input.width}" alt="${part.name}, ${theme}"></td>`
      : `<td><em>No picture yet: run pnpm design:parts</em></td>`,
  );
  const spec = Object.entries(input.specs[part.id] ?? {});
  const variants = part.variants ?? [];
  const follow = input.manifest.oneOffs.filter((o) => o.part === part.id);
  return [
    `## ${part.name}`,
    '',
    `<a id="${anchor(part)}"></a>`,
    '',
    part.what,
    '',
    `Canvas board: **${part.board}** (page "Shared parts"). Classes: ${part.css.map((c) => `\`.${c}\``).join(', ')}.`,
    '',
    '<table><tr><th>Light</th><th>Dark</th></tr>',
    `<tr>${cells.join('')}</tr></table>`,
    '',
    ...(spec.length === 0
      ? []
      : [
          '| Spacing | Measured in the app |',
          '| --- | --- |',
          ...spec.map(
            ([label, values]) =>
              `| ${label} | ${Object.entries(values)
                .map(([k, v]) => `${k} ${cellText(v)}`)
                .join(' · ')} |`,
          ),
          '',
        ]),
    ...part.components.flatMap((c) => componentSection(c, input, skip, config.srcRoot)),
    ...(part.components.length === 0
      ? ['No component yet: screens write the classes above by hand.', '']
      : []),
    ...(variants.length === 0
      ? []
      : [
          '**Variants** (part of the design):',
          '',
          ...variants.map((v) => `- \`${stripSrc(v.file)}\` \`.${v.class}\`: ${v.why}`),
          '',
        ]),
    ...(follow.length === 0
      ? []
      : [
          '**Follow-ups:** screens that copy or restyle this part instead of using it.',
          '',
          ...follow.map((o) => `- [ ] \`${stripSrc(o.file)}\` \`.${o.class}\`: ${o.followUp}`),
          '',
        ]),
  ];
}

/** The page as it should read now, from the manifest, the sources and the committed pictures. */
export function expectedPartsPage(config: PartsConfig): string {
  const dir = config.picturesDir;
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const input: PartsPageInput = {
    manifest: loadPartsManifest(config),
    specs: files.includes(SPECS_FILE) ? readJson(join(dir, SPECS_FILE)) : {},
    pictures: new Set(files.filter((f) => f.endsWith('.webp')).map((f) => f.slice(0, -5))),
    picturesPath: relative(dirname(config.page), dir),
    repoPath: relative(dirname(config.page), REPO_ROOT) || '.',
    width: config.width,
  };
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
    ...parts.flatMap((part) => partSection(part, input, config)),
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Starts `vite` in the web app on a free port, beside any `pnpm dev` already running. */
async function startGallery(webDir: string): Promise<{ url: string; stop: () => void }> {
  const probe = createServer();
  const port = await listenLocal(probe);
  await new Promise((done) => probe.close(done));
  const args = [
    'exec',
    'vite',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
    '--bypass-lock',
  ];
  const child = spawn('pnpm', args, { cwd: webDir, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise<string>((done, fail) => {
    let out = '';
    const timer = setTimeout(() => fail(new Error(`vite did not start:\n${out}`)), 60_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      // eslint-disable-next-line no-control-regex -- colour codes are what is removed
      const found = /Local:\s+(http:\/\/\S+)/.exec(out.replace(/\x1b\[[0-9;]*m/g, ''))?.[1];
      if (found === undefined) return;
      clearTimeout(timer);
      done(found);
    });
    child.on('exit', (code) => fail(new Error(`vite stopped (exit ${code}):\n${out}`)));
  });
  return { url, stop: () => child.kill() };
}

/** Each `measure` entry of the manifest, read from the open gallery. */
async function measure(page: Page, manifest: PartsManifest): Promise<PartSpecs> {
  const specs: PartSpecs = {};
  for (const part of manifest.parts)
    for (const { label, selector, props } of part.measure) {
      const values = await page.evaluate(
        ({ selector, props }) => {
          const el = document.querySelector(selector);
          const style = el && getComputedStyle(el);
          return style && Object.fromEntries(props.map((p) => [p, style.getPropertyValue(p)]));
        },
        { selector, props },
      );
      if (values === null) throw new Error(`${part.id}: nothing matches ${selector}`);
      (specs[part.id] ??= {})[label] = values;
    }
  return specs;
}

/** Backdrop kept round each part's frame in its picture (the gallery pads its column by as much). */
const ASSET_MARGIN = 16;

/** The picture of one part: focus first where it asks (`data-focus`), so focus rings show. */
async function partPicture(page: Page, id: string): Promise<Buffer> {
  const section = page.locator(`[data-part="${id}"]`);
  if ((await section.count()) === 0) throw new Error(`the gallery has no part "${id}"`);
  const clip = await section.evaluate((el, pad) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const target =
      el.querySelector<HTMLElement>('[data-focus]') ??
      el.querySelector<HTMLElement>('[data-focus-within] :is(a, button, input, select)');
    target?.focus({ focusVisible: true });
    const box = el.getBoundingClientRect();
    return {
      x: box.left + scrollX - pad,
      y: box.top + scrollY - pad,
      width: box.width + 2 * pad,
      height: box.height + 2 * pad,
    };
  }, ASSET_MARGIN);
  return page.screenshot({ clip, fullPage: true, animations: 'disabled' });
}

/**
 * `pnpm design:parts [--page-only]`: pictures of every part from the gallery, light and dark,
 * stored as WebP like `design:docs`, the `measure` entries into specs.json, then the page.
 */
export async function designParts(
  options: { pageOnly?: boolean },
  config: ReviewConfig,
): Promise<string> {
  const parts = config.parts;
  if (options.pageOnly === true) {
    writeFileSync(parts.page, expectedPartsPage(parts));
    return parts.page;
  }
  const manifest = loadPartsManifest(parts);
  const dir = parts.picturesDir;
  mkdirSync(dir, { recursive: true });
  const gallery = await startGallery(parts.webDir);
  let written = 0;
  try {
    await withBrowser(async (browser) => {
      // Asset mode: each part framed on a backdrop, as wide as the 390px phone column.
      const page = await browser.newPage({ viewport: { width: 424, height: 900 } });
      const encoder = await encoderPage(browser);
      for (const theme of THEMES) {
        await page.goto(`${gallery.url}${parts.gallery}?theme=${theme}&asset=1`);
        await page.waitForSelector('[data-part]');
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        if (theme === 'light') {
          const specs = await measure(page, manifest);
          writeFileSync(join(dir, SPECS_FILE), `${JSON.stringify(specs, null, 2)}\n`);
        }
        for (const part of manifest.parts) {
          const png = await partPicture(page, part.id);
          if (await store(encoder, png, join(dir, pictureName(part.id, theme)), config)) written++;
        }
      }
    });
  } finally {
    gallery.stop();
  }
  const wanted = new Set([
    SPECS_FILE,
    ...manifest.parts.flatMap((p) => THEMES.map((t) => pictureName(p.id, t))),
  ]);
  for (const file of readdirSync(dir)) if (!wanted.has(file)) rmSync(join(dir, file));
  writeFileSync(parts.page, expectedPartsPage(parts));
  reportPictures(
    parts.page,
    dir,
    readdirSync(dir),
    `${manifest.parts.length} parts, ${written} new pictures`,
    {
      max: parts.maxBytes,
      key: 'parts.maxBytes',
      digits: 2,
      what: 'part pictures',
    },
  );
  return parts.page;
}
