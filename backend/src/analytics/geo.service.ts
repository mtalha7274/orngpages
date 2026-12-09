import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import maxmind, { type CountryResponse, type Reader } from 'maxmind';
import { AppConfigService } from '../config/app-config.service';

/**
 * ANALYTICS-SEO-PLAN AS2.2: a visitor's country, never stored with anything else about them. On `*.orng.site` only
 * Cloudflare reaches us (H1.12), so its `CF-IPCountry` header is trusted. Custom domains come straight to Caddy, where
 * a visitor could send that header themselves, so there the IP is looked up in a local DB-IP Lite file (CC BY 4.0)
 * when `GEOIP_COUNTRY_DB` names one. Without it, those visits count as "Unknown".
 */
@Injectable()
export class GeoService implements OnModuleInit {
  private readonly logger = new Logger(GeoService.name);
  private reader: Reader<CountryResponse> | null = null;

  constructor(private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    const path = this.config.get('analytics').GEOIP_COUNTRY_DB;
    if (!path) {
      return;
    }
    try {
      this.reader = await maxmind.open<CountryResponse>(path);
    } catch (error) {
      this.logger.warn(
        `geoip.unavailable path=${path} error=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** A two-letter country code, or `null` when it isn't known. */
  country(input: { ip: string; cfCountry?: string; platformHost: boolean }): string | null {
    if (input.platformHost) {
      const code = input.cfCountry?.toUpperCase();
      // XX: unknown; T1: Tor.
      return code && /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : null;
    }
    try {
      return this.reader?.get(input.ip)?.country?.iso_code ?? null;
    } catch {
      return null;
    }
  }
}
