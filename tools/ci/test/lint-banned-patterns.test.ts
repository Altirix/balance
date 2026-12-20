import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Proof for the banned patterns (eslint/banned-patterns.js, developer guide 10.2). Each snippet
// is linted as a file of the web app with the real config. The probe does not exist, so the
// type-aware rules read it in a default project (see lint-purity.test.ts for why one ESLint).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const WEB_FILE = resolve(ROOT, 'apps/web/src/probe-banned.tsx');
const PROBES = [relative(ROOT, WEB_FILE)];
const linter = new ESLint({
  cwd: ROOT,
  overrideConfig: {
    files: PROBES,
    languageOptions: { parserOptions: { projectService: { allowDefaultProject: PROBES } } },
  },
});

async function rulesHit(code: string): Promise<string[]> {
  const [result] = await linter.lintText(code, { filePath: WEB_FILE });
  const messages = result?.messages ?? [];
  // A parse error has no rule: it would pass every "allows" test without linting anything.
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.ruleId ?? 'none');
}

// Stand-ins, so a snippet needs no import that is itself banned.
const STATE = 'declare function useState<T>(initial: T): [T, (next: T) => void];\n';

// The first lint builds the type program, and the first JSX snippet loads the React types: seconds
// each, more on a busy runner. Pay both once here, for every describe in the file and any order,
// so a single test never runs into its timeout.
beforeAll(async () => {
  await rulesHit('export const Warm = () => <b className="warm" />;');
}, 120_000);

describe('banned patterns', () => {
  it.each([
    ['useEffect', "import { useEffect } from 'react';"],
    ['useState', "import { useState } from 'react';"],
    ['useMemo', "import { useMemo } from 'react';"],
    ['useCallback', "import { useCallback } from 'react';"],
    ['axios', "import axios from 'axios';"],
  ])('refuses an import of %s', async (_, code) => {
    expect(await rulesHit(code)).toContain('no-restricted-imports');
  });

  it('refuses a React hook reached through the namespace', async () => {
    const code =
      "import * as React from 'react';\nexport const use = () => React.useMemo(() => 1, []);";
    expect(await rulesHit(code)).toContain('no-restricted-syntax');
  });

  it('refuses two boolean states in one component', async () => {
    const code = `${STATE}export function Sheet() {
      const [open] = useState(false);
      const [busy] = useState(false);
      return <p>{String(open || busy)}</p>;
    }`;
    expect(await rulesHit(code)).toContain('react-risk/no-boolean-state-flags');
  });

  it('allows one boolean state beside a state of another type', async () => {
    const code = `${STATE}export function Sheet() {
      const [open] = useState(false);
      const [step] = useState<'pick' | 'confirm'>('pick');
      return <p>{String(open) + step}</p>;
    }`;
    expect(await rulesHit(code)).not.toContain('react-risk/no-boolean-state-flags');
  });

  it('refuses fetch in the web app outside src/api', async () => {
    expect(await rulesHit("export const load = () => fetch('/x');")).toContain(
      'no-restricted-globals',
    );
  });

  it('refuses window.fetch in the web app', async () => {
    expect(await rulesHit("export const load = () => window.fetch('/x');")).toContain(
      'no-restricted-properties',
    );
  });

  it('refuses a promise left floating, even behind void', async () => {
    expect(await rulesHit('void Promise.resolve(1);\nexport {};')).toContain(
      '@typescript-eslint/no-floating-promises',
    );
  });

  it('refuses a component defined inside another', async () => {
    const code = `export function List() {
      const Row = () => <li>row</li>;
      return <ul><Row /></ul>;
    }`;
    expect(await rulesHit(code)).toContain('@eslint-react/no-nested-component-definitions');
  });

  it('refuses the array index as a key', async () => {
    const code = `export function List({ names }: { names: string[] }) {
      return <ul>{names.map((name, i) => <li key={i}>{name}</li>)}</ul>;
    }`;
    expect(await rulesHit(code)).toContain('@eslint-react/no-array-index-key');
  });

  it('refuses a number on the left of && in JSX', async () => {
    const code = `export function Count({ count }: { count: number }) {
      return <p>{count && <b>items</b>}</p>;
    }`;
    expect(await rulesHit(code)).toContain('@eslint-react/no-leaked-conditional-rendering');
  });

  it('refuses a default export', async () => {
    expect(await rulesHit('export default function Page() { return null; }')).toContain(
      'no-restricted-exports',
    );
  });

  it('refuses a direct DOM query', async () => {
    expect(await rulesHit("export const find = () => document.querySelector('#x');")).toContain(
      'no-restricted-syntax',
    );
  });

  it('refuses any', async () => {
    expect(await rulesHit('export const x: any = 1;')).toContain(
      '@typescript-eslint/no-explicit-any',
    );
  });

  it('refuses an as assertion', async () => {
    expect(await rulesHit('export const x = JSON.parse("1") as number;')).toContain(
      '@typescript-eslint/consistent-type-assertions',
    );
  });

  it('allows as const', async () => {
    expect(await rulesHit("export const kinds = ['a', 'b'] as const;")).toEqual([]);
  });
});

describe('prop drilling', () => {
  const chain = (leafUse: string) => `
    function Leaf({ label }: { label: string }) { return ${leafUse}; }
    function Middle({ label }: { label: string }) { return <Leaf label={label} />; }
    export function Top({ label }: { label: string }) { return <Middle label={label} />; }`;

  it('refuses a prop handed down three levels', async () => {
    expect(await rulesHit(chain('<b>{label}</b>'))).toContain('react-risk/no-prop-drilling');
  });

  it('allows a prop handed down two levels', async () => {
    const code = `
      function Leaf({ label }: { label: string }) { return <b>{label}</b>; }
      export function Middle({ label }: { label: string }) { return <Leaf label={label} />; }`;
    expect(await rulesHit(code)).not.toContain('react-risk/no-prop-drilling');
  });

  it('follows a prop renamed on the way down', async () => {
    const code = `
      function Leaf({ text }: { text: string }) { return <b>{text}</b>; }
      function Middle({ label }: { label: string }) { return <Leaf text={label} />; }
      export function Top({ title }: { title: string }) { return <Middle label={title} />; }`;
    expect(await rulesHit(code)).toContain('react-risk/no-prop-drilling');
  });

  it('follows a prop read as props.name', async () => {
    const code = `
      function Leaf(props: { label: string }) { return <b>{props.label}</b>; }
      function Middle(props: { label: string }) { return <Leaf label={props.label} />; }
      export function Top(props: { label: string }) { return <Middle label={props.label} />; }`;
    expect(await rulesHit(code)).toContain('react-risk/no-prop-drilling');
  });

  it('allows markup props such as className through wrapper parts', async () => {
    const code = `
      function Leaf({ className }: { className: string }) { return <b className={className} />; }
      function Middle({ className }: { className: string }) { return <Leaf className={className} />; }
      export function Top({ className }: { className: string }) { return <Middle className={className} />; }`;
    expect(await rulesHit(code)).not.toContain('react-risk/no-prop-drilling');
  });
});

describe('the escape hatch', () => {
  it('allows a banned pattern behind a disable that gives a reason', async () => {
    const code =
      '// eslint-disable-next-line no-restricted-exports -- the tool loads a default export\nexport default 1;';
    expect(await rulesHit(code)).toEqual([]);
  });

  it('refuses a disable without a reason', async () => {
    const code = '// eslint-disable-next-line no-restricted-exports\nexport default 1;';
    expect(await rulesHit(code)).toContain('@eslint-community/eslint-comments/require-description');
  });

  it('refuses a disable of every rule', async () => {
    const code = '/* eslint-disable -- everything */\nexport default 1;';
    expect(await rulesHit(code)).toContain(
      '@eslint-community/eslint-comments/no-unlimited-disable',
    );
  });
});
