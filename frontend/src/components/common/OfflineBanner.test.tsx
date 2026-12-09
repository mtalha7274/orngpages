import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useNetworkStore } from '@/lib/network-status';
import { OfflineBanner } from './OfflineBanner';

describe('OfflineBanner', () => {
  it('is hidden while connected', () => {
    render(<OfflineBanner />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('appears while requests are failing', () => {
    useNetworkStore.setState({ requestsFailing: true });
    render(<OfflineBanner />);
    expect(screen.getByRole('status')).toHaveTextContent("You're offline");
  });
});
