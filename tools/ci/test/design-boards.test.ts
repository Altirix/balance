import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  boardPicture,
  boardProblems,
  boardSize,
  boardTheme,
  cutAttribute,
  lightOf,
  parseBoard,
  readBoards,
} from '../src/design-review/boards.js';
import { loadReviewConfig, type BoardsConfig } from '../src/design-review/config.js';
import { loadDesignFixture } from '../src/design-review/map.js';

const page = (props: string, body = '<div>Hi</div>') =>
  `<x-dc><helmet><style>a{}</style></helmet>${body}</x-dc><script ${props}>class X {}</script>`;

const windows = { phone: { width: 390, height: 900 }, desktop: { width: 1280, height: 1080 } };

const config = (extra: Partial<BoardsConfig> = {}): BoardsConfig => ({
  canvasDir: 'canvas',
  fonts: 'fonts.conf',
  chromium: '1.0',
  staleAbove: 0,
  ownSize: [],
  noDark: {},
  notBoards: {},
  retired: {},
  ...extra,
});

const sources = (sizes: Record<string, [number, number]>) =>
  new Map(
    Object.entries(sizes).map(([name, [width, height]]) => [
      name,
      parseBoard(
        page(`type="text/x-dc" data-props='{"$preview":{"width":${width},"height":${height}}}'`),
      ),
    ]),
  );

describe('board pages', () => {
  it('reads styles, markup, logic and a single-quoted $preview', () => {
    const source = parseBoard(
      page(`type="text/x-dc" data-props='{"$preview":{"width":390,"height":900}}'`),
    );
    expect(source.head).toBe('<style>a{}</style>');
    expect(source.body).toBe('<div>Hi</div>');
    expect(source.code).toBe('class X {}');
    expect(boardSize(source)).toEqual({ width: 390, height: 900 });
  });

  it('reads an HTML-escaped $preview written before the type', () => {
    const source = parseBoard(
      page(
        `data-props="{&quot;$preview&quot;:{&quot;width&quot;:1280,&quot;height&quot;:1080}}" type="text/x-dc"`,
      ),
    );
    expect(boardSize(source)).toEqual({ width: 1280, height: 1080 });
  });

  it('pairs dark boards with light ones, Main with BalancesDark', () => {
    expect(boardTheme('SettleUpDark')).toBe('dark');
    expect(boardTheme('Main')).toBe('light');
    expect(lightOf('SettleUpDark')).toBe('SettleUp');
    expect(lightOf('BalancesDark')).toBe('Main');
  });

  it('files a picture by theme and window', () => {
    expect(boardPicture('Main', windows.phone, 'b')).toBe(join('b', 'light', 'mobile', 'Main.png'));
    expect(boardPicture('DesktopDark', windows.desktop, 'b')).toBe(
      join('b', 'dark', 'desktop', 'DesktopDark.png'),
    );
  });
});

describe('board problems', () => {
  it('wants the phone or desktop window size unless a board keeps its own', () => {
    const boards = sources({
      Long: [390, 1500],
      LongDark: [390, 1500],
      Wide: [1280, 900],
      WideDark: [1280, 1080],
    });
    expect(boardProblems(boards, config(), windows)).toEqual([
      'Long is 390×1500, not 390×900 (or list it under ownSize)',
      'LongDark is 390×1500, not 390×900 (or list it under ownSize)',
      'Wide is 1280×900, not 1280×1080 (or list it under ownSize)',
    ]);
    expect(boardProblems(boards, config({ ownSize: ['Long*', 'Wide'] }), windows)).toEqual([]);
  });

  it('wants a dark board for every light one, and no stale lists', () => {
    const boards = sources({
      Main: [390, 900],
      Pay: [390, 900],
      PayDark: [390, 900],
      Alias: [390, 900],
    });
    expect(boardProblems(boards, config(), windows)).toEqual([
      'Main has no dark board BalancesDark (or list it under noDark)',
      'Alias has no dark board AliasDark (or list it under noDark)',
    ]);
    const lists = config({ noDark: { Main: '', Pay: '' }, notBoards: { Alias: '', Gone: '' } });
    expect(boardProblems(boards, lists, windows)).toEqual([
      'notBoards lists Gone, which is not on the canvas',
      'noDark lists Pay, which has a dark board now',
    ]);
  });
});

describe('board markup', () => {
  it('finds a quote inside a style that ends it early', () => {
    const cut = `<div style='color: red; font-family: 'Maple Mono', serif'>Hi</div>`;
    expect(cutAttribute(cut)).toContain("font-family: 'Maple Mono'");
  });

  it('passes quotes that are escaped or of the other kind', () => {
    const fine = [
      `<div style="font-family: &quot;Maple Mono&quot;, serif" role="note">Hi</div>`,
      `<div style="font-family: 'Maple Mono', serif">Hi</div>`,
      `<img alt="" src="data:image/svg+xml,%3Csvg width='1'%3E" />`,
    ].join('');
    expect(cutAttribute(fine)).toBeUndefined();
  });
});

describe('the canvas in the repository', () => {
  const review = loadReviewConfig();
  const dir = review.boards.canvasDir;
  const boards = readBoards(join(dir, 'boards'));

  it('has every board at the right size with a dark pair', () => {
    expect(boardProblems(boards, review.boards, loadDesignFixture().viewports)).toEqual([]);
  });

  it('lays out every board at its own size', () => {
    const layout = (
      JSON.parse(readFileSync(join(dir, 'canvas.json'), 'utf8')) as {
        boards: Record<string, { w: number; h: number }>;
      }
    ).boards;
    const wrong = [...boards].flatMap(([name, source]) => {
      const at = layout[`${name}.dc.html`];
      const size = boardSize(source);
      if (at === undefined) return [`${name} is not on canvas.json`];
      return size && (at.w !== size.width || at.h !== size.height)
        ? [`${name} is ${at.w}×${at.h} on canvas.json, ${size.width}×${size.height} on its page`]
        : [];
    });
    expect(wrong).toEqual([]);
  });
});
