import type { IconName } from '@/components/icon';
import { es } from '@/i18n/es';

export type AppTab = Readonly<{
  /** The route's file name inside `(tabs)`. */
  name: string;
  href: '/' | '/menu' | '/grocery-list' | '/settings';
  title: string;
  icon: IconName;
  /** Screens outside the tabs that belong to this tab, by the start of their path. */
  section?: string;
}>;

/** The areas of the navigation bar, in order. */
export const TABS: readonly AppTab[] = [
  { name: 'index', href: '/', title: es.tabs.recipes, icon: 'book-open', section: '/recipes/' },
  { name: 'menu', href: '/menu', title: es.tabs.menu, icon: 'calendar-days', section: '/menu/' },
  {
    name: 'grocery-list',
    href: '/grocery-list',
    title: es.tabs.groceryList,
    icon: 'cart-shopping',
  },
  { name: 'settings', href: '/settings', title: es.tabs.settings, icon: 'gear' },
];

/** The tab a screen belongs to, or undefined for one outside every area (e.g. `/chef`). */
export function activeTab(pathname: string): AppTab | undefined {
  return TABS.find(
    ({ href, section }) =>
      pathname === href || (section !== undefined && pathname.startsWith(section)),
  );
}
