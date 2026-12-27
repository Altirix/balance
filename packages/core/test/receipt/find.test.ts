import { describe, expect, it } from 'vitest';
import { findItems, itemHasText, itemWithWords } from '../../src/index';

const RECEIPT = [
  ['SEMI SKM MLK 2L', '£1.45'],
  ['CHKN BRST FLT', '£7.50'],
  ['CHKN THGH', '£4.20'],
  ['WHLML BRD', '£1.60'],
  ['ORNG JCE', '£2.85'],
  ['TOMS ON VINE', '£2.10'],
  ['BEST BUTTER', '£3.00'],
  ['COCA COLA', '£1.99'],
  ['KTCHNROLL', '£3.15'],
  ['CRÈME BRÛLÉE', '£3.85'],
].map(([name = '', price = '']) => ({ name, price }));

const found = (query: string) => findItems(RECEIPT, query).map((at) => RECEIPT[at]?.name);

describe('findItems', () => {
  it.each([
    ['chicken breast', 'CHKN BRST FLT'],
    ['semi-skimmed milk', 'SEMI SKM MLK 2L'],
    ['wholemeal bread', 'WHLML BRD'],
    ['orange juice', 'ORNG JCE'],
    ['tomatoes', 'TOMS ON VINE'],
    ['kitchen roll', 'KTCHNROLL'],
    ['cocacola', 'COCA COLA'],
    ['creme', 'CRÈME BRÛLÉE'],
  ])('finds the shorthand of "%s"', (query, name) => {
    expect(found(query)).toEqual([name]);
  });

  it('finds an item saved in full by its shorthand', () => {
    expect(findItems([{ name: 'Chicken breast', price: '£7.50' }], 'chkn brst')).toEqual([0]);
  });

  it('finds a shorthand before the word is typed to its end', () => {
    expect(found('chick')).toEqual(['CHKN BRST FLT', 'CHKN THGH']);
  });

  it('puts the word itself before a shorthand of it', () => {
    const items = ['CHKN SOUP', 'CHICKEN PIE'].map((name) => ({ name, price: '' }));
    expect(findItems(items, 'chicken')).toEqual([1, 0]);
  });

  it('finds a price read off the paper', () => {
    expect(found('2.85')).toEqual(['ORNG JCE']);
  });

  it('does not take another word for a shorthand', () => {
    expect(found('breast')).toEqual(['CHKN BRST FLT']);
    expect(findItems([{ name: 'POT', price: '' }], 'port')).toEqual([]);
  });

  it('takes a misread name only when no item has the word', () => {
    const misread = { name: 'CH1CKEN', price: '' };
    expect(findItems([misread], 'chicken')).toEqual([0]);
    expect(findItems([misread, { name: 'CHKN', price: '' }], 'chicken')).toEqual([1]);
  });

  it('finds nothing for no words, and nothing for a word no item has', () => {
    expect(found('  ')).toEqual([]);
    expect(found('£')).toEqual([]);
    expect(found('salmon')).toEqual([]);
  });
});

describe('itemHasText', () => {
  it('has every word of a longer text, in any order', () => {
    expect(itemHasText('CHKN BRST', 'breast chicken')).toBe(true);
    expect(itemHasText('CHKN BRST', 'chicken soup')).toBe(false);
  });

  it('takes one or two letters only as they are typed', () => {
    expect(itemHasText('CHKN BRST', 'br')).toBe(true);
    expect(itemHasText('CHKN BRST', 'ce')).toBe(false);
  });
});

describe('itemWithWords', () => {
  const names = ['CHKN SOUP', 'CHKN BRST', 'BREAD'];
  it('is the item with every word, else the first with any', () => {
    expect(itemWithWords(names, 'chicken breast')).toBe(1);
    expect(itemWithWords(names, 'dinner bread')).toBe(2);
    expect(itemWithWords(names, 'dinner')).toBe(-1);
    expect(itemWithWords(names, '')).toBe(-1);
  });
});
