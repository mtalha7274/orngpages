import type { StockPhoto } from '@repo/shared/agent';

interface StockPhotosCardProps {
  photos: StockPhoto[];
  onSelect: (photo: StockPhoto) => void;
}

/** Grid of stock photo choices; tapping one sends "Use this photo" (F7.7.6). */
export function StockPhotosCard({ photos, onSelect }: StockPhotosCardProps) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {photos.slice(0, 8).map((photo) => (
        <button
          key={photo.id}
          type="button"
          onClick={() => onSelect(photo)}
          className="group relative aspect-square overflow-hidden rounded-md border focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <img
            src={photo.url}
            alt={`By ${photo.photographer}`}
            loading="lazy"
            className="size-full object-cover transition-transform group-hover:scale-105"
          />
          <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 text-[10px] text-white opacity-0 group-hover:opacity-100">
            {photo.photographer}
          </span>
        </button>
      ))}
    </div>
  );
}
