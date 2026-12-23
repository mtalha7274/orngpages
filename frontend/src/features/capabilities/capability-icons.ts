/**
 * Each capability's icon in the Project panel and the "Add capability" palette (one map, so the two always match), and
 * the panel's Settings and Integrations icons: VS Code's Material Icon Theme (`material-icon-theme`, MIT), the set the Code view's files
 * use. The theme has no chart, people or shop file icons, so the closest ones stand in (a plot for
 * Analytics, its "authors" for Users, the cart folder for Store).
 */
import type { CapabilityId } from '@repo/shared/app';
import authorsIcon from 'material-icon-theme/icons/authors.svg';
import databaseIcon from 'material-icon-theme/icons/database.svg';
import emailIcon from 'material-icon-theme/icons/email.svg';
import folderCartIcon from 'material-icon-theme/icons/folder-cart.svg';
import folderIcon from 'material-icon-theme/icons/folder.svg';
import pluginIcon from 'material-icon-theme/icons/folder-plugin.svg';
import gnuplotIcon from 'material-icon-theme/icons/gnuplot.svg';
import keyIcon from 'material-icon-theme/icons/key.svg';
import promptIcon from 'material-icon-theme/icons/prompt.svg';
import robotIcon from 'material-icon-theme/icons/robot.svg';
import searchIcon from 'material-icon-theme/icons/search.svg';
import settingsIcon from 'material-icon-theme/icons/settings.svg';

export const SETTINGS_ICON = settingsIcon;
export const INTEGRATIONS_ICON = pluginIcon;

export const CAPABILITY_ICONS: Record<CapabilityId, string> = {
  leads: emailIcon,
  analytics: gnuplotIcon,
  seo: searchIcon,
  chatbot: robotIcon,
  database: databaseIcon,
  users: authorsIcon,
  files: folderIcon,
  ai: promptIcon,
  secrets: keyIcon,
  store: folderCartIcon,
};
