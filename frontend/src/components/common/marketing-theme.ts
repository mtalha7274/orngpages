import { createContext, useContext } from 'react';

/** True under `MarketingShell`: the public pages and the account pages that share their look. */
export const MarketingThemeContext = createContext(false);

/**
 * `marketing` when the caller sits under `MarketingShell`. Dialogs, sheets, menus and tooltips render in a portal at
 * the end of <body>, outside the shell, so they add the class themselves to keep its tokens instead of the app's
 * light/dark theme.
 */
export function useMarketingClass(): string | undefined {
  return useContext(MarketingThemeContext) ? 'marketing' : undefined;
}
