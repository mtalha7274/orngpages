// Bundle entry: inlined at the end of <body> on published pages, so the DOM is ready.
import { enhancePage } from './enhance';

// The visit beacon (ANALYTICS-SEO-PLAN AS2.1) is `countVisit` in `enhance.ts`.
enhancePage();
