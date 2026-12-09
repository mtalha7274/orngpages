import type { Project } from '@repo/shared';
import { Mail, QrCode, Share } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { LiveAddress } from './LiveAddress';

/** Brand marks (Simple Icons), drawn in the theme's colour like the rest of the menu. */
const BRAND_PATHS = {
  whatsapp:
    'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z',
  facebook:
    'M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z',
  x: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
  linkedin:
    'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
} as const;

function BrandIcon({ name }: { name: keyof typeof BRAND_PATHS }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="size-4">
      <path d={BRAND_PATHS[name]} />
    </svg>
  );
}

function Tile({
  label,
  icon,
  href,
  onClick,
  pressed,
}: {
  label: string;
  icon: ReactNode;
  href?: string;
  onClick?: () => void;
  pressed?: boolean;
}) {
  const className =
    'flex pressable flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-[11px] font-medium text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground aria-pressed:bg-foreground/[0.06] aria-pressed:text-foreground';
  const face = (
    <>
      <span className="flex size-9 items-center justify-center rounded-full bg-foreground/[0.07] text-foreground ring-1 ring-foreground/[0.06]">
        {icon}
      </span>
      {label}
    </>
  );
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {face}
    </a>
  ) : (
    <button type="button" aria-pressed={pressed} onClick={onClick} className={className}>
      {face}
    </button>
  );
}

/**
 * The top bar's Share button: the live address to copy or open, the places owners post it (WhatsApp, Facebook, X,
 * LinkedIn, email, the phone's own share sheet) and a QR code. Before the first publish it says how to get a link.
 */
export function ShareMenu({
  project,
  compact = false,
  className,
}: {
  project: Project;
  compact?: boolean;
  /** Extra classes for the Share button (the builder's top bar makes it smaller). */
  className?: string;
}) {
  const [showQr, setShowQr] = useState(false);
  const url =
    project.customDomain && project.liveUrl ? `https://${project.customDomain}` : project.liveUrl;
  const text = `${project.name} has a new website! Take a look:`;
  const canShareNatively = typeof navigator !== 'undefined' && 'share' in navigator;

  return (
    <Popover onOpenChange={(open) => !open && setShowQr(false)}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="glass"
          size={compact ? 'icon' : 'sm'}
          aria-label="Share"
          className={cn(!compact && 'gap-1.5', className)}
        >
          <Share aria-hidden />
          {!compact && 'Share'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-80 gap-4 p-4">
        {url ? (
          <>
            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-2 font-semibold">
                Share your project
                <span className="flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-soft-foreground">
                  <span aria-hidden className="size-1.5 rounded-full bg-success" />
                  Live
                </span>
              </p>
              <LiveAddress url={url} />
            </div>

            <div className="grid grid-cols-4 gap-1">
              <Tile
                label="WhatsApp"
                icon={<BrandIcon name="whatsapp" />}
                href={`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`}
              />
              <Tile
                label="Facebook"
                icon={<BrandIcon name="facebook" />}
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
              />
              <Tile
                label="X"
                icon={<BrandIcon name="x" />}
                href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`}
              />
              <Tile
                label="LinkedIn"
                icon={<BrandIcon name="linkedin" />}
                href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`}
              />
              <Tile
                label="Email"
                icon={<Mail aria-hidden className="size-4" />}
                href={`mailto:?subject=${encodeURIComponent(`${project.name}'s new website`)}&body=${encodeURIComponent(`${text} ${url}`)}`}
              />
              <Tile
                label="QR code"
                icon={<QrCode aria-hidden className="size-4" />}
                pressed={showQr}
                onClick={() => setShowQr((value) => !value)}
              />
              {canShareNatively && (
                <Tile
                  label="More"
                  icon={<Share aria-hidden className="size-4" />}
                  onClick={() =>
                    void navigator.share({ title: project.name, text, url }).catch(() => undefined)
                  }
                />
              )}
            </div>

            {showQr && (
              <div className="flex animate-in flex-col items-center gap-2 duration-300 fade-in slide-in-from-top-1">
                <div className="rounded-xl bg-white p-3">
                  <QRCodeSVG value={url} size={140} />
                </div>
                <p className="text-xs text-muted-foreground">
                  Customers scan it to open your project.
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 py-2 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-foreground/[0.07]">
              <Share aria-hidden className="size-4" />
            </span>
            <p className="font-semibold">Not live yet</p>
            <p className="text-xs text-muted-foreground">
              Publish your project to get a link you can share anywhere.
            </p>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
