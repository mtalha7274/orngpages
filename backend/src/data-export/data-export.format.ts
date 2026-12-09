import { csvCell } from '../common/csv';

/** CE6.1: the most rows one download holds (well above any plan's records ceiling). */
export const MAX_EXPORT_ROWS = 50_000;

/** A CSV file: a BOM so spreadsheets read it as UTF-8, and every cell through the shared `csvCell` (CE6.3). */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** Columns from a list of objects: `first` in order, then every other key in the order first seen. */
export function columnsOf(rows: Record<string, unknown>[], first: string[]): string[] {
  const columns = new Set(first);
  for (const row of rows) {
    for (const key of Object.keys(row)) columns.add(key);
  }
  return [...columns];
}

export function objectsToCsv(rows: Record<string, unknown>[], first: string[]): string {
  const columns = columnsOf(rows, first);
  return toCsv(
    columns,
    rows.map((row) => columns.map((column) => row[column])),
  );
}

export interface ExportedUser {
  id: string;
  email: string;
  role: string;
  joinedAt: string | null;
}

/** A uuidv7's first 48 bits are its creation time in ms (accounts are keyed by uuidv7). */
function uuidv7Time(id: string): string | null {
  const hex = id.replaceAll('-', '');
  if (hex.length !== 32 || hex[12] !== '7') return null;
  const ms = Number.parseInt(hex.slice(0, 12), 16);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** An app account as exported: an allowlist of fields, so no hash, token or session ever leaves. */
export function exportedUser(value: unknown): ExportedUser | null {
  if (!value || typeof value !== 'object') return null;
  const { id, email, role } = value as Record<string, unknown>;
  if (typeof id !== 'string' || typeof email !== 'string') return null;
  return {
    id,
    email,
    role: typeof role === 'string' ? role : '',
    joinedAt: uuidv7Time(id),
  };
}

export const USER_COLUMNS: (keyof ExportedUser)[] = ['id', 'email', 'role', 'joinedAt'];

export function usersCsv(users: ExportedUser[]): string {
  return toCsv(
    ['ID', 'Email', 'Role', 'Joined'],
    users.map((user) => USER_COLUMNS.map((column) => user[column])),
  );
}

/** `My Shop` → `my-shop`, for file names. */
export function fileSlug(text: string): string {
  return (
    text
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-|-$/g, '')
      .slice(0, 40) || 'data'
  );
}
