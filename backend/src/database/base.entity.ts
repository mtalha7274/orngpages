import { BeforeInsert, CreateDateColumn, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { uuidv7 } from 'uuidv7';

/** UUIDv7 primary key (generated app-side, so it's available before insert) plus timestamps. */
export abstract class BaseEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}

/** For append-only tables: no `updatedAt`, rows are never modified after insert. */
export abstract class AppendOnlyEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
