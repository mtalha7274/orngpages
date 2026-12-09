import type { ReactNode } from 'react';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { DESKTOP_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';

interface SideSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** One quiet line under the title. */
  description?: ReactNode;
  /** Actions that stay in view at the bottom while the body scrolls. */
  footer?: ReactNode;
  /** Room for a label beside each field (a table row's form), not above it. */
  wide?: boolean;
  children?: ReactNode;
}

/** Below the scrolling body, never over it, so it stays on the sheet's own glass. */
const footerClass = 'flex shrink-0 items-center gap-2 border-t border-foreground/10 px-4 py-3';

/** Sheet on desktop (right side), Drawer on mobile — both close on Esc and trap focus by default (F10.5.1). */
export function SideSheet({
  open,
  onOpenChange,
  title,
  description,
  footer,
  wide = false,
  children,
}: SideSheetProps) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);

  if (isDesktop) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          className={cn('flex w-full flex-col gap-0', wide ? 'sm:max-w-xl' : 'sm:max-w-md')}
        >
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer && <div className={footerClass}>{footer}</div>}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[85vh]">
        <DrawerHeader className="text-left">
          <DrawerTitle>{title}</DrawerTitle>
          {description && <DrawerDescription>{description}</DrawerDescription>}
        </DrawerHeader>
        <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
        {footer && <div className={footerClass}>{footer}</div>}
      </DrawerContent>
    </Drawer>
  );
}
