import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { Component } from './connect-orngbot';

describe('old OrngBot sign-in links (ORNGBOT-AUTH-PLAN BS5.1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("send the browser to OrngBot's own sign-in page", () => {
    const replace = vi.fn<(url: string) => void>();
    vi.stubGlobal('location', { href: window.location.href, replace });
    render(<Component />);
    expect(replace).toHaveBeenCalledWith(`${env.VITE_ASSISTANT_APP_URL.replace(/\/$/, '')}/login`);
  });
});
