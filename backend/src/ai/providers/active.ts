import { openrouter as developmentProvider } from '../providers-dev/openrouter';
import { openrouter as productionProvider } from './openrouter';

/** All model calls share this provider. APP_ENV follows the config file selection: unset means dev.
 * Production plugins live here; development plugins live in providers-dev. Both use AI_API_KEY. */
export const AI_PROVIDER =
  process.env.APP_ENV === 'prod' ? productionProvider : developmentProvider;
