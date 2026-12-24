import { paginate } from '../paginate';

const items = Array.from({ length: 25 }, (_, index) => index);

describe('paginate', () => {
  it('returns one page of the list', () => {
    expect(paginate(items, 2, 10)).toEqual({
      items: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
      page: 2,
      pageCount: 3,
    });
  });

  it('returns what is left on the last page', () => {
    expect(paginate(items, 3, 10).items).toEqual([20, 21, 22, 23, 24]);
  });

  it('has no extra page when the list fills the last one', () => {
    expect(paginate(items.slice(0, 20), 1, 10).pageCount).toBe(2);
  });

  it('moves a page out of range to the nearest one', () => {
    expect(paginate(items, 9, 10).page).toBe(3);
    expect(paginate(items, 0, 10).page).toBe(1);
  });

  it('gives an empty list one empty page', () => {
    expect(paginate([], 4, 10)).toEqual({ items: [], page: 1, pageCount: 1 });
  });
});
