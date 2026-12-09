/**
 * BUILDER-QUALITY-PLAN BQ3.3: what the shadcn/ui-style components in a site's `src/components/ui` need: class merging
 * that knows Tailwind (`cn('px-4', className)` lets a caller's `px-8` win), variants (`cva`), and `asChild` (`Slot`).
 */
export { cn } from 'cn';
export { cva, type VariantProps } from 'class-variance-authority';
export { Slot } from '@radix-ui/react-slot';
