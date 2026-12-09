import { describe, expect, it } from 'vitest';
import { formatDocumentTitle } from './use-document-title';

describe('formatDocumentTitle', () => {
  it('shows the page and the unread count', () => {
    expect(formatDocumentTitle('Builder')).toBe('Builder · OrngPages');
    expect(formatDocumentTitle('Builder', 2)).toBe('(2) Builder · OrngPages');
  });
});
