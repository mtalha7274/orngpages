import { IMAGE_HOSTS, type OwnerRecord } from '@repo/shared/app';
import { useMutation } from '@tanstack/react-query';
import { Camera, ImagePlus, LoaderCircle } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { uploadImage, validateImageFile } from '@/features/assets/upload';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { updateRecords } from './api';
import { undoToast } from './ProductSheet';

/** BUILDER-ENHANCEMENTS EN19: a stock photo (the AI's pick from Pexels), not one the owner added. */
export function isStockPhoto(src: unknown): boolean {
  if (typeof src !== 'string') {
    return false;
  }
  try {
    return IMAGE_HOSTS.includes(new URL(src).hostname);
  } catch {
    return false;
  }
}

/** A product's first photo, or undefined. */
export function firstPhoto(product: OwnerRecord): string | undefined {
  return Array.isArray(product.images) ? (product.images[0] as string | undefined) : undefined;
}

/** The new photo goes first; stock photos left behind it go too, so the product shows only the owner's own. */
export function withOwnPhoto(images: unknown, url: string): string[] {
  const rest = Array.isArray(images) ? (images.slice(1) as unknown[]) : [];
  return [
    url,
    ...rest.filter((src): src is string => typeof src === 'string' && !isStockPhoto(src)),
  ];
}

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

/**
 * EN19: adding or replacing a product's photo in one step from the product list. Returns what the list needs: the
 * file picker to render once, `choose` for a photo button, and drop handlers for a product's row.
 */
export function useProductPhoto(projectId: string, onSaved: () => void) {
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<OwnerRecord | null>(null);
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set());
  const [dropping, setDropping] = useState<string | null>(null);

  const mark = (id: string, on: boolean) =>
    setUploading((previous) => {
      const next = new Set(previous);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });

  const save = useMutation({
    mutationFn: async ({ product, file }: { product: OwnerRecord; file: File }) => {
      const asset = await uploadImage(projectId, file, 'UPLOAD');
      if (!asset.url) {
        throw new Error('no url');
      }
      return updateRecords(projectId, 'products', {
        changes: [{ id: product.id, values: { images: withOwnPhoto(product.images, asset.url) } }],
      });
    },
    onMutate: ({ product }) => mark(product.id, true),
    onSettled: (_result, _error, { product }) => mark(product.id, false),
    onSuccess: (result) => {
      onSaved();
      undoToast(projectId, 'Photo saved', result.changeSetId, onSaved);
    },
    onError: (error) => {
      onSaved();
      toast.error(isApiError(error) ? error.message : "That photo didn't upload. Try again.");
    },
  });

  const send = (product: OwnerRecord, file: File | undefined) => {
    if (!file) {
      return;
    }
    const problem = validateImageFile(file, 'UPLOAD');
    if (problem) {
      toast.error(problem);
      return;
    }
    save.mutate({ product, file });
  };

  return {
    uploading,
    dropping,
    choose: (product: OwnerRecord) => {
      target.current = product;
      input.current?.click();
    },
    rowDrop: (product: OwnerRecord) => ({
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!hasFiles(event)) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDropping(product.id);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropping((current) => (current === product.id ? null : current));
        }
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!hasFiles(event)) {
          return;
        }
        event.preventDefault();
        setDropping(null);
        send(product, event.dataTransfer.files[0]);
      },
    }),
    picker: (
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          if (target.current) {
            send(target.current, event.target.files?.[0]);
          }
          event.target.value = '';
        }}
      />
    ),
  };
}

/** The photo in a product's row: tap it to add or replace the photo; a row a file is dragged over lights it up. */
export function ProductPhotoButton({
  name,
  image,
  uploading,
  dropping,
  onChoose,
}: {
  name: string;
  image: string | undefined;
  uploading: boolean;
  dropping: boolean;
  onChoose: () => void;
}) {
  const label = image ? `Replace the photo of ${name}` : `Add a photo of ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={image ? 'Replace photo' : 'Add photo'}
      disabled={uploading}
      onClick={onChoose}
      className={cn(
        'group/photo relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-mist transition-shadow duration-200 focus-visible:outline-2 focus-visible:outline-ring',
        dropping && 'ring-2 ring-signature ring-offset-1 ring-offset-background',
      )}
    >
      {image ? (
        <img src={image} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        <ImagePlus aria-hidden className="size-3.5 text-muted-foreground" />
      )}
      <span
        aria-hidden
        className={cn(
          'absolute inset-0 flex items-center justify-center bg-foreground/45 text-background transition-opacity duration-200',
          uploading || dropping
            ? 'opacity-100'
            : 'opacity-0 group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100',
          !image && !uploading && !dropping && 'hidden',
        )}
      >
        {uploading ? (
          <LoaderCircle className="size-3.5 animate-spin" />
        ) : (
          <Camera className="size-3.5" />
        )}
      </span>
    </button>
  );
}
