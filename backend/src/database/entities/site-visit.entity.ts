import { Column, Entity, PrimaryColumn } from 'typeorm';

/** EXPERIENCE-PLAN U5.2: page views per site, day and page. Counted by the sites host with no cookies and no
 * visitor data: just a number. */
@Entity('site_visits')
export class SiteVisitEntity {
  @PrimaryColumn('uuid')
  projectId!: string;

  @PrimaryColumn({ type: 'date' })
  day!: string;

  @PrimaryColumn('text')
  path!: string;

  @Column({ type: 'int', default: 0 })
  visits!: number;
}
