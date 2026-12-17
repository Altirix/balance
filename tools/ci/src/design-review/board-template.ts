/** One board page for the template engine: its markup, its logic class and its props. */
export interface BoardPage {
  body: string;
  code: string;
  props: Record<string, unknown>;
}

/**
 * The canvas template engine, run inside the browser page (Playwright sends this function's
 * source, so it uses nothing from outside it). Fills `{{ }}` values from the board's logic,
 * repeats `<sc-for list as>`, keeps or drops `<sc-if value>` and draws `<dc-import name>` boards,
 * then appends the root board to the page body.
 */
export function fillBoard({
  registry,
  root,
}: {
  registry: Record<string, BoardPage>;
  root: string;
}): void {
  type Ctx = Record<string, unknown>;
  class DCLogic {
    props: Record<string, unknown>;
    constructor(props: Record<string, unknown>) {
      this.props = props;
    }
  }
  const evalExpr = (expr: string, ctx: Ctx): unknown => {
    try {
      return new Function('ctx', `with (ctx) { return (${expr}); }`)(ctx);
    } catch {
      return undefined;
    }
  };
  const text = (value: unknown) => (value == null ? '' : String(value as string));
  /** A whole `{{ x }}` gives x itself (a list, a flag); `{{ }}` inside text gives text. */
  const sub = (value: string, ctx: Ctx): unknown => {
    const whole = /^\s*\{\{\s*([\s\S]+?)\s*\}\}\s*$/.exec(value);
    if (whole !== null) return evalExpr(whole[1] as string, ctx);
    return value.replace(/\{\{\s*([\s\S]+?)\s*\}\}/g, (_, e: string) => text(evalExpr(e, ctx)));
  };
  const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const hasDefault = (v: unknown): v is { default: unknown } =>
    typeof v === 'object' && v !== null && 'default' in v;
  const defaults = (props: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(props)
        .filter(([k, v]) => !k.startsWith('$') && hasDefault(v))
        .map(([k, v]) => [k, (v as { default: unknown }).default]),
    );

  const walkFor = (node: Element, ctx: Ctx): void => {
    const list = (sub(node.getAttribute('list') ?? '', ctx) ?? []) as unknown[];
    const as = node.getAttribute('as') ?? 'item';
    const out = document.createDocumentFragment();
    list.forEach((item, index) => {
      for (const child of node.childNodes) {
        const copy = child.cloneNode(true);
        out.append(copy);
        walk(copy, { ...ctx, [as]: item, index });
      }
    });
    node.replaceWith(out);
  };
  const walkIf = (node: Element, ctx: Ctx): void => {
    if (!sub(node.getAttribute('value') ?? '', ctx)) {
      node.remove();
      return;
    }
    const kids = [...node.childNodes];
    node.replaceWith(...kids);
    for (const kid of kids) walk(kid, ctx);
  };
  const walkImport = (node: Element, ctx: Ctx): void => {
    const props: Ctx = {};
    for (const a of node.attributes) {
      if (a.name === 'name' || a.name === 'hint-size') continue;
      props[camel(a.name)] = a.value.includes('{{') ? sub(a.value, ctx) : a.value;
    }
    const [width = '', height] = (node.getAttribute('hint-size') ?? '').split(',');
    const box = document.createElement('div');
    if (width !== '') box.style.width = width;
    if (height !== undefined) box.style.height = height;
    box.append(render(node.getAttribute('name') ?? '', props));
    node.replaceWith(box);
  };
  const walkElement = (node: Element, ctx: Ctx): void => {
    for (const a of [...node.attributes]) {
      if (a.value.includes('{{')) node.setAttribute(a.name, text(sub(a.value, ctx)));
    }
    for (const child of [...node.childNodes]) walk(child, ctx);
  };
  const tags: Record<string, (node: Element, ctx: Ctx) => void> = {
    'sc-for': walkFor,
    'sc-if': walkIf,
    'dc-import': walkImport,
  };
  const walk = (node: Node, ctx: Ctx): void => {
    if (node instanceof Text) {
      if (node.nodeValue?.includes('{{') === true) node.nodeValue = text(sub(node.nodeValue, ctx));
      return;
    }
    if (!(node instanceof Element)) return;
    (tags[node.tagName.toLowerCase()] ?? walkElement)(node, ctx);
  };
  const render = (board: string, props: Ctx): DocumentFragment => {
    const page = registry[board];
    if (page === undefined) throw new Error(`no board ${board}`);
    const Component = new Function('DCLogic', `${page.code}\nreturn Component;`)(DCLogic) as new (
      p: Ctx,
    ) => { renderVals(): Ctx | undefined };
    const vals = new Component({ ...defaults(page.props), ...props }).renderVals() ?? {};
    const template = document.createElement('template');
    template.innerHTML = page.body;
    for (const child of [...template.content.childNodes]) walk(child, { ...props, ...vals });
    return template.content;
  };
  document.body.append(render(root, {}));
}
