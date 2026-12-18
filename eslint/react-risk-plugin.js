// Custom React rules that no published plugin covers (developer guide 10.2, "Banned patterns").
// Both rules are type-aware: they need `parserOptions.projectService`.
//
//   no-boolean-state-flags   one component keeps two or more boolean states
//   no-prop-drilling         a prop is handed down more than two levels

import ts from 'typescript';

/** The component name of a function node, or undefined when it does not look like a component. */
function componentName(node) {
  if (node.id?.name) return node.id.name;
  let parent = node.parent;
  // memo(function ...) and forwardRef((props, ref) => ...) keep the name of their declarator.
  while (parent?.type === 'CallExpression') parent = parent.parent;
  if (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') {
    return parent.id.name;
  }
  return undefined;
}

const isComponentName = (name) => name !== undefined && /^[A-Z]/.test(name);

const FUNCTION_NODES = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'];

/** The innermost function that holds `node` (ESTree). */
function enclosingFunction(node) {
  let current = node.parent;
  while (current && !FUNCTION_NODES.includes(current.type)) current = current.parent;
  return current;
}

const isUseStateCall = (node) =>
  (node.callee.type === 'Identifier' && node.callee.name === 'useState') ||
  (node.callee.type === 'MemberExpression' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'useState');

/** True when every member of `type` is `true`, `false` or `boolean`. */
function isBooleanType(type) {
  if (type.isUnion()) return type.types.every(isBooleanType);
  return (type.flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0;
}

const noBooleanStateFlags = {
  meta: {
    type: 'suggestion',
    docs: { description: 'One component keeps at most one boolean state.' },
    schema: [],
    messages: {
      flags:
        '{{name}} keeps more than one boolean state. Model the states as one value (a union such as "idle" | "saving" | "error"), so impossible pairs cannot happen.',
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const checker = services.program.getTypeChecker();
    const seen = new Map();
    return {
      CallExpression(node) {
        if (!isUseStateCall(node)) return;
        const fn = enclosingFunction(node);
        if (!fn) return;
        const name = componentName(fn);
        const tuple = checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node));
        const [value] = checker.isTupleType(tuple) ? checker.getTypeArguments(tuple) : [];
        if (!value || !isBooleanType(value)) return;
        const count = (seen.get(fn) ?? 0) + 1;
        seen.set(fn, count);
        if (count > 1)
          context.report({ node, messageId: 'flags', data: { name: name ?? 'This hook' } });
      },
    };
  },
};

// ---- Prop drilling -------------------------------------------------------------------------

/** The function of a component declaration (TS AST), unwrapping memo(...) and forwardRef(...). */
function componentFunction(declaration) {
  if (!declaration) return undefined;
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  if (ts.isVariableDeclaration(declaration)) {
    let init = declaration.initializer;
    while (init && ts.isCallExpression(init)) init = init.arguments[0];
    if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) return init;
  }
  return undefined;
}

/**
 * The props a component function reads straight from its first parameter: local name -> prop
 * name for `{ a, b: c }`, or the parameter name for `props` (read as `props.a`).
 */
function propBindings(fn) {
  const param = fn.parameters[0];
  if (!param) return { names: new Map(), propsName: undefined };
  if (ts.isIdentifier(param.name)) return { names: new Map(), propsName: param.name.text };
  const names = new Map();
  if (ts.isObjectBindingPattern(param.name)) {
    for (const element of param.name.elements) {
      if (element.dotDotDotToken || !ts.isIdentifier(element.name)) continue;
      const prop = element.propertyName ?? element.name;
      if (ts.isIdentifier(prop)) names.set(element.name.text, prop.text);
    }
  }
  return { names, propsName: undefined };
}

/** The prop name an attribute value forwards, or undefined when it is not a plain pass-through. */
function forwardedProp(expression, bindings) {
  if (!expression) return undefined;
  if (ts.isIdentifier(expression)) return bindings.names.get(expression.text);
  if (
    bindings.propsName &&
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === bindings.propsName
  ) {
    return expression.name.text;
  }
  return undefined;
}

/**
 * Every place a component function hands one of its own props, unchanged, to another component:
 * { from: prop it received, to: prop name on the child, tag: the child's tag name, attribute }.
 * Props given to DOM elements (lower-case tags) are uses, not forwards.
 */
function forwards(fn) {
  const bindings = propBindings(fn);
  const found = [];
  const visit = (node) => {
    // A nested function has its own props; it is checked on its own.
    if (node !== fn.body && ts.isFunctionLike(node) && componentFunction(node.parent) === node) {
      return;
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
      const element = node.parent.parent;
      const tag = element.tagName;
      const isComponent = ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text);
      const value = node.initializer;
      const expression = value && ts.isJsxExpression(value) ? value.expression : undefined;
      const from = forwardedProp(expression, bindings);
      if (isComponent && from) found.push({ from, to: node.name.text, tag, attribute: node });
    }
    ts.forEachChild(node, visit);
  };
  if (fn.body) visit(fn.body);
  return found;
}

// Props that wrapper parts pass to the part they wrap by design: markup hooks, not data.
const WRAPPER_PROPS = new Set(['children', 'className', 'style', 'id', 'ref', 'key']);
const isWrapperProp = (name) => WRAPPER_PROPS.has(name) || /^(aria|data)-/.test(name);

/** The component function a JSX tag names, across files. */
function resolveComponent(checker, tag) {
  let symbol = checker.getSymbolAtLocation(tag);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return componentFunction(symbol?.valueDeclaration ?? symbol?.declarations?.[0]);
}

const noPropDrilling = {
  meta: {
    type: 'suggestion',
    docs: { description: 'A prop is handed down at most two levels.' },
    schema: [],
    messages: {
      drilled:
        'Prop "{{prop}}" is handed down more than two levels (here to {{child}}, then to {{grandchild}}). Read it where it is used: from a store in src/state, a context, or by passing the child in as children.',
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const checker = services.program.getTypeChecker();
    const check = (node) => {
      if (!isComponentName(componentName(node))) return;
      const fn = services.esTreeNodeToTSNodeMap.get(node);
      for (const edge of forwards(fn)) {
        if (isWrapperProp(edge.to)) continue;
        const child = resolveComponent(checker, edge.tag);
        if (!child) continue;
        const next = forwards(child).find((f) => f.from === edge.to);
        if (!next) continue;
        context.report({
          node: services.tsNodeToESTreeNodeMap.get(edge.attribute),
          messageId: 'drilled',
          data: { prop: edge.from, child: edge.tag.text, grandchild: next.tag.text },
        });
      }
    };
    return Object.fromEntries(FUNCTION_NODES.map((type) => [type, check]));
  },
};

export const reactRiskPlugin = {
  meta: { name: 'react-risk' },
  rules: {
    'no-boolean-state-flags': noBooleanStateFlags,
    'no-prop-drilling': noPropDrilling,
  },
};
