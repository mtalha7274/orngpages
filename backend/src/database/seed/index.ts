import { createHash } from 'node:crypto';
import {
  getSectionDefinition,
  SECTION_SCHEMA_VERSION,
  SECTION_TYPES,
  type Section,
  type SiteSettings,
} from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import type { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { createDataSource } from '../data-source';
import {
  DeploymentEntity,
  PageSectionEntity,
  ProjectEntity,
  ProjectHistoryEntity,
  UserEntity,
} from '../entities';

/**
 * Placeholder hashing for the dev-only seed user. B3.1.1 introduces the real argon2id hashing the auth
 * module uses at login; this only needs to produce *some* deterministic hash for a fixture that isn't
 * exercised by auth yet.
 */
function placeholderHash(password: string): string {
  return `seed-placeholder$${createHash('sha256').update(password).digest('hex')}`;
}

const DEMO_SITE_SETTINGS: SiteSettings = {
  businessName: 'Crystal Clear Pools',
  tagline: 'Sparkling pools, zero hassle',
  phone: '+1 512 555 0142',
  email: 'hello@crystalclearpools.example',
  address: {
    line1: '412 Lakeview Drive',
    city: 'Austin',
    region: 'TX',
    postalCode: '78701',
    country: 'US',
  },
  serviceArea: 'Greater Austin area',
  hours: [
    { day: 'mon', open: '08:00', close: '17:00', closed: false },
    { day: 'tue', open: '08:00', close: '17:00', closed: false },
    { day: 'wed', open: '08:00', close: '17:00', closed: false },
    { day: 'thu', open: '08:00', close: '17:00', closed: false },
    { day: 'fri', open: '08:00', close: '17:00', closed: false },
    { day: 'sat', open: '09:00', close: '13:00', closed: false },
    { day: 'sun', closed: true },
  ],
  socials: { instagram: 'https://instagram.com/crystalclearpools' },
};

function buildDemoSections(settings: SiteSettings): Section[] {
  return SECTION_TYPES.filter((type) => type !== 'gallery').map((type, order) => {
    const definition = getSectionDefinition(type);
    if (!definition.defaultContent) {
      throw new Error(`Section type "${type}" has no defaultContent factory`);
    }
    return {
      id: uuidv7(),
      order,
      isVisible: true,
      type,
      variant: definition.defaultVariant,
      content: definition.defaultContent(settings),
    } as Section;
  });
}

async function seedDemoProject(dataSource: DataSource): Promise<void> {
  const userRepo = dataSource.getRepository(UserEntity);
  const projectRepo = dataSource.getRepository(ProjectEntity);
  const sectionRepo = dataSource.getRepository(PageSectionEntity);
  const historyRepo = dataSource.getRepository(ProjectHistoryEntity);
  const deploymentRepo = dataSource.getRepository(DeploymentEntity);

  const existing = await projectRepo.findOne({ where: { slug: 'crystal-clear-pools' } });
  if (existing) {
    console.log('Demo project already seeded, skipping');
    return;
  }

  let user = await userRepo.findOne({ where: { email: 'owner@example.com' } });
  user ??= await userRepo.save(
    userRepo.create({
      email: 'owner@example.com',
      passwordHash: placeholderHash('password1234'),
      name: 'Jamie Rivera',
      emailVerifiedAt: new Date(),
    }),
  );

  const theme = THEME_PRESETS.find((preset) => preset.id === 'fresh-water')!.theme;
  const sections = buildDemoSections(DEMO_SITE_SETTINGS);
  const seo = { title: 'Crystal Clear Pools | Austin Pool Cleaning & Repair' };

  const project = await projectRepo.save(
    projectRepo.create({
      userId: user.id,
      name: DEMO_SITE_SETTINGS.businessName,
      slug: 'crystal-clear-pools',
      businessType: 'pool-spa',
      intakeAnswers: {},
      intakeCompletedAt: new Date(),
      theme,
      siteSettings: DEMO_SITE_SETTINGS,
      seo,
      contentVersion: 1,
      status: 'PUBLISHED',
      publishedAt: new Date(),
    }),
  );

  await sectionRepo.save(
    sections.map((section, index) =>
      sectionRepo.create({
        projectId: project.id,
        type: section.type,
        variant: section.variant,
        order: index,
        content: section.content,
        isVisible: section.isVisible,
      }),
    ),
  );

  await historyRepo.save([
    historyRepo.create({
      projectId: project.id,
      type: 'BRAND',
      content:
        '# Brand\n\n- Business: Crystal Clear Pools, pool cleaning & repair in Austin, TX\n- Vibe: trustworthy, friendly\n- Tone: warm, plain-spoken, never salesy\n- Words to avoid: "synergy", "best-in-class"\n',
    }),
    historyRepo.create({
      projectId: project.id,
      type: 'CONTENT',
      content:
        '# Business facts\n\n- Services: weekly cleaning, chemical balancing, equipment repair, pool openings/closings\n- Service area: Greater Austin\n- Goal: more phone calls\n',
    }),
    historyRepo.create({ projectId: project.id, type: 'CHANGELOG', content: '' }),
  ]);

  const deployment = await deploymentRepo.save(
    deploymentRepo.create({
      projectId: project.id,
      status: 'LIVE',
      contentVersion: 1,
      snapshot: {
        theme,
        siteSettings: DEMO_SITE_SETTINGS,
        seo,
        sections,
        schemaVersion: SECTION_SCHEMA_VERSION,
      },
      storagePrefix: `sites/${project.id}`,
      triggeredBy: 'SYSTEM',
      liveAt: new Date(),
    }),
  );
  await projectRepo.update(project.id, { activeDeploymentId: deployment.id });

  console.log(`Seeded demo project "${project.name}" (${project.id}) for ${user.email}`);
}

async function main(): Promise<void> {
  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    if (process.env.NODE_ENV !== 'production') {
      await seedDemoProject(dataSource);
    }
  } finally {
    await dataSource.destroy();
  }
}

main()
  .then(() => console.log('Seed complete'))
  .catch((error: unknown) => {
    console.error('Seed failed', error);
    process.exitCode = 1;
  });
