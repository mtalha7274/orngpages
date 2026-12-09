// PREVIEW-PLAN V1.3: the select and edit tools for the real-URL preview, added to the server-rendered page. Served by
// the preview host only; published sites never load it.
import { startPreviewAgent } from './preview-agent';

startPreviewAgent(document, { attach: true });
