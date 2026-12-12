import type { ChatCard, StockPhoto } from '@repo/shared/agent';
import { MICROS_PER_CREDIT } from '@repo/shared/plans';
import { unlockFollowUp } from '../../unlock';
import { AiKeyCard } from './AiKeyCard';
import { CodeLockedCard } from './CodeLockedCard';
import { DomainCard } from './DomainCard';
import { LinkCard } from './LinkCard';
import { edition } from '@/edition/registry';
import { PaymentRequiredCard } from './PaymentRequiredCard';
import { PublishCard } from './PublishCard';
import { StockPhotosCard } from './StockPhotosCard';

interface CardRendererProps {
  card: ChatCard;
  onUsePhoto: (photo: StockPhoto) => void;
  /** Picks up a job that ran out of credits partway; only on the latest reply. */
  onContinue?: () => void;
  /** Sends a message as the owner (the Unlock card's follow-up); only on the latest reply. */
  onSendText?: (text: string) => void;
  /** The owner's next message after this reply, if any (an Unlock card already used). */
  nextUserText?: string | null;
}

/** Dispatches a `card` event/`ui.cards` entry to its component; unknown kinds render nothing (F7.7.7). */
export function CardRenderer({
  card,
  onUsePhoto,
  onContinue,
  onSendText,
  nextUserText,
}: CardRendererProps) {
  switch (card.kind) {
    case 'publish':
      return <PublishCard url={card.url} publishedAt={card.publishedAt} />;
    case 'domain':
      return (
        <DomainCard
          hostname={card.hostname}
          status={card.status}
          records={card.records}
          guideUrl={card.guideUrl}
        />
      );
    case 'payment_required':
      return <PaymentRequiredCard priceLabel={card.priceLabel} features={card.features} />;
    case 'out_of_credits': {
      // OS1.3.7: the hosted product's card; a self-hosted install never meters credits.
      const OutOfCreditsCard = edition().billing?.OutOfCreditsCard;
      if (!OutOfCreditsCard) return null;
      return (
        <OutOfCreditsCard
          balanceMicros={card.balanceMicros ?? (card.balance ?? 0) * MICROS_PER_CREDIT}
          welcomeWithheld={card.welcomeWithheld}
          debtMicros={card.debtMicros}
          onContinue={card.resumable ? onContinue : undefined}
          resumable={card.resumable}
          ownerName={card.ownerName}
          memberLimit={card.memberLimit}
        />
      );
    }
    case 'stock_photos':
      return <StockPhotosCard photos={card.photos} onSelect={onUsePhoto} />;
    case 'link':
      return (
        <LinkCard
          url={card.url}
          host={card.host}
          title={card.title}
          description={card.description}
          colors={card.colors}
        />
      );
    case 'code_locked':
      return (
        <CodeLockedCard
          paths={card.paths}
          used={nextUserText === unlockFollowUp(card.paths)}
          onSendText={onSendText}
        />
      );
    case 'ai_key':
      return (
        <AiKeyCard
          name={card.name}
          monthlyCapCredits={card.monthlyCapCredits}
          requestedAt={card.requestedAt}
        />
      );
    default:
      if (import.meta.env.DEV) {
        console.warn('Unknown chat card kind', card);
      }
      return null;
  }
}
