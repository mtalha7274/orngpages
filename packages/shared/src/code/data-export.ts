/** CODE-EXPORT-PLAN CE6.1: the project's data, downloadable from Project → Settings. */

/** `md`: the shared log with the owner's AI (MCP-FIRST-PLAN MF4.7), as Markdown. */
export type DataExportFormat = 'csv' | 'json' | 'md';

export type DataExportKind = 'leads' | 'orders' | 'collection' | 'users' | 'log';

export interface DataExportItem {
  /** `leads`, `orders`, `users`, `log` or `collection:<name>`. */
  id: string;
  kind: DataExportKind;
  label: string;
  /** Rows the download holds (live data). */
  count: number;
  /** One download per format: an API path (under `/api/v1`) and the file name it saves as. */
  downloads: { format: DataExportFormat; path: string; filename: string }[];
}

export interface DataExportListDto {
  items: DataExportItem[];
}
