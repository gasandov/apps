import { pageWidth } from '../page-width';

describe('pageWidth', () => {
  it('uses the whole window on phones', () => {
    expect(pageWidth(390)).toBe(390);
    expect(pageWidth(767)).toBe(767);
  });

  it('uses two thirds of the window from 768 points up', () => {
    expect(pageWidth(768)).toBe(512);
    expect(pageWidth(1440)).toBe(960);
  });
});
