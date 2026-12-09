// Vendor bundle for the sandboxed preview iframe: the server vendor plus the preview agent.
// oxlint-disable-next-line import/no-unassigned-import -- the server vendor installs the globals this extends
import './vendor-server';
import { startPreviewAgent } from './preview-agent';

startPreviewAgent();
