import { activeTab } from '../tabs';

describe('activeTab', () => {
  it.each([
    ['/', 'index'],
    ['/recipes/new', 'index'],
    ['/recipes/edit/abc', 'index'],
    ['/menu', 'menu'],
    ['/menu/dish/abc', 'menu'],
    ['/grocery-list', 'grocery-list'],
    ['/settings', 'settings'],
  ])('%s belongs to %s', (pathname, name) => {
    expect(activeTab(pathname)?.name).toBe(name);
  });

  it('has no active tab outside the areas', () => {
    expect(activeTab('/chef')).toBeUndefined();
    expect(activeTab('/menus')).toBeUndefined();
  });
});
