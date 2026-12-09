import type { IntakeAnswers, SiteSettings } from '@repo/shared';

/** Maps completed intake answers onto the structured facts `SiteSettings` is the source of truth for (B4.3.2). */
export function intakeToSiteSettings(intake: IntakeAnswers, previous: SiteSettings): SiteSettings {
  return {
    ...previous,
    businessName: intake.businessName,
    ...(intake.contact.phone ? { phone: intake.contact.phone } : {}),
    ...(intake.contact.email ? { email: intake.contact.email } : {}),
    ...(intake.contact.address ? { address: intake.contact.address } : {}),
    ...(intake.serviceArea ? { serviceArea: intake.serviceArea } : {}),
    ...(intake.socials ? { socials: { ...previous.socials, ...intake.socials } } : {}),
    // TODO(B6): once assets exist, verify `logoAssetId` belongs to this project before trusting it.
    ...(intake.logoAssetId ? { logo: { assetId: intake.logoAssetId } } : {}),
  };
}
