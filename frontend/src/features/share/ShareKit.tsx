import { Download, MessageCircle, Printer, Share2 } from 'lucide-react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { useRef } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';

interface ShareKitProps {
  url: string;
  businessName: string;
  /** The site's main colour, for the images and poster. */
  color?: string;
  /** Show the big QR code (the success screen does; Home keeps it compact). */
  showQr?: boolean;
}

const INK = '#16181d';

function shareText(businessName: string, url: string): string {
  return `${businessName} has a new website! Take a look: ${url}`;
}

/** Wraps `text` to lines of at most `maxWidth` pixels in the canvas's current font. */
function wrap(context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (context.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) {
    lines.push(line);
  }
  return lines;
}

/** Draws the post (1080×1080) or story (1080×1920) image with the name, the address and the QR code. */
function renderImage(
  qr: HTMLCanvasElement,
  kind: 'post' | 'story',
  businessName: string,
  url: string,
  color: string,
): string {
  const width = 1080;
  const height = kind === 'post' ? 1080 : 1920;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';

  const top = kind === 'post' ? 150 : 420;
  context.font = '600 44px system-ui, sans-serif';
  context.fillText('Our new website is live', width / 2, top);
  context.font = '800 92px system-ui, sans-serif';
  const nameLines = wrap(context, businessName, width - 160).slice(0, 2);
  nameLines.forEach((line, index) => context.fillText(line, width / 2, top + 120 + index * 104));

  const qrSize = kind === 'post' ? 420 : 520;
  const qrTop = top + 120 + nameLines.length * 104;
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.roundRect((width - qrSize - 60) / 2, qrTop, qrSize + 60, qrSize + 60, 40);
  context.fill();
  context.drawImage(qr, (width - qrSize) / 2, qrTop + 30, qrSize, qrSize);

  context.fillStyle = '#ffffff';
  context.font = '600 46px system-ui, sans-serif';
  context.fillText(url.replace(/^https?:\/\//, ''), width / 2, qrTop + qrSize + 150);
  return canvas.toDataURL('image/png');
}

function download(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  link.click();
}

/**
 * EXPERIENCE-PLAN U2.3/U7.6: everything an owner needs to tell people about the site: WhatsApp and Facebook, a
 * ready Instagram post and story image, and a printable QR poster for the counter or window.
 */
export function ShareKit({ url, businessName, color = INK, showQr = true }: ShareKitProps) {
  const qrCanvas = useRef<HTMLCanvasElement>(null);
  const qrSvg = useRef<HTMLDivElement>(null);
  const text = shareText(businessName, url);
  const fileBase =
    businessName
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-|-$/g, '') || 'my-site';

  const saveImage = (kind: 'post' | 'story') => {
    if (!qrCanvas.current) {
      return;
    }
    download(
      renderImage(qrCanvas.current, kind, businessName, url, color),
      `${fileBase}-${kind}.png`,
    );
    toast(
      kind === 'post'
        ? 'Saved. Post it on Instagram with your link in the bio.'
        : 'Saved. Add it to your Instagram story with a link sticker.',
    );
  };

  const printPoster = () => {
    const svg = qrSvg.current?.innerHTML ?? '';
    const poster = window.open('', '_blank', 'width=800,height=1000');
    if (!poster) {
      toast.error('Allow pop-ups to print the poster.');
      return;
    }
    const safeName = businessName.replaceAll('<', '&lt;');
    const safeUrl = url.replace(/^https?:\/\//, '').replaceAll('<', '&lt;');
    poster.document
      .write(`<!doctype html><html><head><meta charset="utf-8"><title>${safeName}: QR poster</title>
<style>@page{size:A4;margin:0}body{margin:0;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;text-align:center;color:${INK}}
h1{font-size:44px;margin:0 24px 8px}p{font-size:22px;margin:0 0 36px;color:#555}.qr{padding:28px;border:6px solid ${color};border-radius:32px}.qr svg{width:340px;height:340px;display:block}.url{margin-top:28px;font-size:24px;font-weight:600}</style>
</head><body><h1>${safeName}</h1><p>Scan to visit our website, get in touch or book</p><div class="qr">${svg}</div><div class="url">${safeUrl}</div>
<script>window.onload=function(){window.print()}</script></body></html>`);
    poster.document.close();
  };

  return (
    <div className="flex flex-col gap-3">
      {showQr && (
        <div className="flex justify-center">
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border">
            <QRCodeSVG value={url} size={148} />
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 text-sm">{url}</span>
        <CopyButton value={url} variant="outline" size="sm" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button asChild variant="outline" size="sm">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle aria-hidden />
            WhatsApp
          </a>
        </Button>
        <Button asChild variant="outline" size="sm">
          <a
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Share2 aria-hidden />
            Facebook
          </a>
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => saveImage('post')}>
          <Download aria-hidden />
          Instagram post
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => saveImage('story')}>
          <Download aria-hidden />
          Instagram story
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="col-span-2"
          onClick={printPoster}
        >
          <Printer aria-hidden />
          Print a QR poster for your window or counter
        </Button>
      </div>
      {/* Sources for the images and the poster (not shown). */}
      <div aria-hidden className="hidden">
        <QRCodeCanvas ref={qrCanvas} value={url} size={1024} marginSize={1} />
        <div ref={qrSvg}>
          <QRCodeSVG value={url} size={340} marginSize={1} />
        </div>
      </div>
    </div>
  );
}
