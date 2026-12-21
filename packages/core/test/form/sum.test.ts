import { describe, expect, it } from 'vitest';
import { readSum } from '../../src/index';

describe('a sum typed as an amount', () => {
  it.each([
    ['adds', '12.50+8', 'GBP', '20.50'],
    ['adds without floating point', '0.10+0.20', 'GBP', '0.30'],
    ['takes away', '20−3.25', 'GBP', '16.75'],
    ['goes below zero', '5−8', 'GBP', '-3.00'],
    ['starts from a minus', '-5+8', 'GBP', '3.00'],
    ['multiplies before it adds', '2+3×4.50', 'GBP', '15.50'],
    ['multiplies and divides from the left', '12÷4×3', 'GBP', '9.00'],
    ['rounds what a division leaves', '10÷3', 'GBP', '3.33'],
    ['rounds half away from zero', '0.05÷2', 'GBP', '0.03'],
    ['rounds the total once, not each part', '10÷3+10÷3+10÷3', 'GBP', '10.00'],
    ['keeps to the digits of the currency', '1000÷3', 'JPY', '333'],
    ['leaves out a mark that waits for its number', '12.50+', 'GBP', '12.50'],
    ['reads numbers half typed', '12.+.5', 'GBP', '12.50'],
  ])('%s: %s in %s', (_, text, currency, total) => {
    expect(readSum(text, currency)).toBe(total);
  });

  it.each([
    ['nothing typed', '', 'GBP'],
    ['a mark alone', '+', 'GBP'],
    ['two marks in a row', '5+×3', 'GBP'],
    ['a division by zero', '5÷0', 'GBP'],
    ['a number with too many digits', '1.234+1', 'GBP'],
    ['pennies in a currency without them', '1.5+1', 'JPY'],
    ['a total past the money limit', '99999999999.99+0.01', 'GBP'],
    ['a pasted page of digits', `${'1+'.repeat(100)}1`, 'GBP'],
  ])('has no total for %s', (_, text, currency) => {
    expect(readSum(text, currency)).toBeNull();
  });
});
