import { Paperclip } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';

/** A drag carrying files (not text or a link dragged out of the chat). */
function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

/**
 * Images and text files dropped anywhere on the chat panel or the new-project screen attach (FA1.3). Spread
 * `handlers` on the drop area and show `<DropOverlay />` while `dragging`.
 */
export function useFileDrop(onFiles: (files: FileList) => void) {
  const [dragging, setDragging] = useState(false);
  /** dragenter/dragleave fire for every child crossed; the overlay shows while this is above 0. */
  const depth = useRef(0);
  const handlers = {
    onDragEnter: (event: DragEvent) => {
      if (hasFiles(event)) {
        depth.current += 1;
        setDragging(true);
      }
    },
    onDragOver: (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }
    },
    onDragLeave: (event: DragEvent) => {
      if (hasFiles(event)) {
        depth.current = Math.max(0, depth.current - 1);
        setDragging(depth.current > 0);
      }
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) {
        return;
      }
      event.preventDefault();
      depth.current = 0;
      setDragging(false);
      onFiles(event.dataTransfer.files);
    },
  };
  return { dragging, handlers };
}

export function DropOverlay() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-2 z-20 flex animate-pop flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate/50 bg-background/90 text-center backdrop-blur-sm"
    >
      <Paperclip className="size-7 text-slate" />
      <p className="font-medium">Drop images or files to attach them</p>
      <p className="px-6 text-sm text-muted-foreground">
        Up to 4 images and 3 text files (.txt, .md, .csv, .json)
      </p>
    </div>
  );
}
