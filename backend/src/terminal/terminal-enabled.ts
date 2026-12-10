import type { AppConfigService } from '../config/app-config.service';
import type { EditionInfo } from '../edition/ports';

/** OS5: the install's settings ask for the Terminal: a single-owner install with `TERMINAL_ENABLED`. */
export function terminalConfigured(config: Pick<AppConfigService, 'get'>): boolean {
  const core = config.get('core');
  return core.SINGLE_OWNER && core.TERMINAL_ENABLED;
}

/**
 * OPEN-SOURCE-PLAN OS5: whether this install has the Terminal. Self-hosted only (the hosted edition never loads the
 * module, and can't be single-owner; OS5.4 brings a terminal there on sandbox servers), for a single owner, and only
 * when `TERMINAL_ENABLED`.
 */
export function terminalEnabled(
  config: Pick<AppConfigService, 'get'>,
  edition: EditionInfo,
): boolean {
  return edition.name === 'self-hosted' && terminalConfigured(config);
}
