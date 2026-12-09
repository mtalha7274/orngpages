import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';

/**
 * BUILDER-QUALITY-PLAN BQ11.10: a 24 px button keeps its look but gets a 40 px tall tap area on touch screens. Only
 * taller, not wider: these buttons sit in tight rows (a table's page buttons 2 px apart), where a wider area would
 * take its neighbour's taps.
 */
const TOUCH_AREA =
  'pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2';

/**
 * Every button that isn't the primary one (outline, secondary, glass) is glass: a see-through fill, a thin light edge
 * (its own border, so there's no gap between edge and fill) and the page blurred a little behind it, no shadow. Only
 * the main action of a screen carries color. Tokens: `--neutral-button*` in src/styles/globals.css.
 */
const NEUTRAL_BUTTON =
  'border-neutral-button-edge bg-neutral-button text-foreground backdrop-blur-md hover:border-neutral-button-edge-hover hover:bg-neutral-button-hover aria-expanded:bg-neutral-button-hover';

const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-sm font-semibold whitespace-nowrap transition-[transform,background-color,border-color,color,box-shadow] duration-500 ease-spring outline-none select-none focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/20 active:duration-100 active:not-aria-[haspopup]:scale-[0.95] disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:transition-transform [&_svg]:duration-500 [&_svg]:ease-spring [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The signature blue, filled (the Publish button set the look): white words, a lighter blue edge inside and a
        // soft glow. Tokens: `--signature*` in src/styles/globals.css.
        default:
          'border-signature-edge bg-signature text-signature-foreground shadow-signature hover:bg-signature-hover hover:shadow-signature-hover aria-expanded:bg-signature-hover',
        outline: NEUTRAL_BUTTON,
        secondary: NEUTRAL_BUTTON,
        // No surface until hovered, then the same glass tint.
        ghost:
          'hover:bg-glass-button-hover hover:text-foreground aria-expanded:bg-glass-button-hover aria-expanded:text-foreground',
        destructive:
          'bg-destructive/10 text-destructive hover:bg-destructive/18 focus-visible:border-destructive/40 focus-visible:ring-destructive/20',
        link: 'text-primary underline decoration-pebble decoration-2 underline-offset-4 hover:decoration-primary active:scale-100',
        glass: NEUTRAL_BUTTON,
        // The signature blue as tinted glass, for a selected or highlighted state. Tokens: `--signature-soft*`.
        'signature-soft':
          'border-signature-soft-ring bg-signature-soft text-signature-soft-foreground shadow-signature-soft backdrop-blur-xl backdrop-saturate-150 hover:bg-signature-soft-hover aria-expanded:bg-signature-soft-hover',
      },
      size: {
        default:
          'h-9 gap-1.5 px-4.5 has-data-[icon=inline-end]:pr-3.5 has-data-[icon=inline-start]:pl-3.5',
        xs: `${TOUCH_AREA} h-6 gap-1 px-3 text-xs has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5 [&_svg:not([class*='size-'])]:size-3`,
        sm: "h-8 gap-1 px-3.5 text-[0.8125rem] has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-11 gap-2 px-6 text-[0.9375rem] has-data-[icon=inline-end]:pr-5 has-data-[icon=inline-start]:pl-5',
        icon: 'size-9',
        'icon-xs': `${TOUCH_AREA} size-6 [&_svg:not([class*='size-'])]:size-3`,
        'icon-sm': 'size-8',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
