import { describe, expect, it } from 'vitest';
import { wholeLines } from '../src/features/attachments/pdf-lines';

describe('whole printed lines of a PDF page', () => {
  it('joins the column cells of one printed line into one box', () => {
    const label = { x0: 50, y0: 100, x1: 200, y1: 120 };
    const amount = { x0: 500, y0: 102, x1: 560, y1: 121 };
    expect(wholeLines([amount, label])).toEqual([{ x0: 50, y0: 100, x1: 560, y1: 121 }]);
  });

  it('keeps lines that only touch apart, top to bottom', () => {
    const second = { x0: 50, y0: 118, x1: 300, y1: 138 };
    const first = { x0: 50, y0: 100, x1: 300, y1: 120 };
    expect(wholeLines([second, first])).toEqual([first, second]);
  });
});
