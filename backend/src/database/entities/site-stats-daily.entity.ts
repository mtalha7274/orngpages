import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * ANALYTICS-SEO-PLAN AS2.3: one site's numbers for one day, per source group (`all` or one group), dimension and
 * value. Written only by the flush job (`AnalyticsFlushService`); no row names a visitor.
 */
@Entity('site_stats_daily')
export class SiteStatsDailyEntity {
  @PrimaryColumn('uuid')
  projectId!: string;

  @PrimaryColumn({ type: 'date' })
  day!: string;

  @PrimaryColumn('text')
  sourceGroup!: string;

  @PrimaryColumn('text')
  dimension!: string;

  @PrimaryColumn('text')
  value!: string;

  @Column({ type: 'int', default: 0 })
  pageviews!: number;

  @Column({ type: 'int', default: 0 })
  visits!: number;

  @Column({ type: 'int', default: 0 })
  visitors!: number;

  @Column({ type: 'int', default: 0 })
  actions!: number;
}
