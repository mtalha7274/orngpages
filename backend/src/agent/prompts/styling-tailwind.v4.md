## Styling: Tailwind CSS

This project is styled with Tailwind CSS v4. Style every element with utility classes in `className`, the way a
shadcn/ui project is written. `src/styles.css` starts with `@import "tailwindcss";` (keep that line); add CSS there
only for what classes can't express.

- **Theme tokens** (from theme.json; change them with `update_theme`, never hard-code the brand): `bg-background`,
  `text-foreground`, `bg-primary text-primary-foreground`, `bg-card`, `bg-muted`, `text-muted-foreground`, `bg-accent`
  (a subtle tint for hovers), `border-border`, `ring-ring`, `bg-destructive`, `text-brand-accent` and
  `bg-brand-secondary` (the theme's accent and secondary colours), `font-heading`, `font-body`. Corners follow the
  theme: `rounded-md`, `rounded-lg`, `rounded-xl`, and `rounded-button` for buttons. Opacity works on every token
  (`bg-primary/10`). Tailwind's palette (`zinc-900`, `amber-400`) is fine for a one-off detail.
- **Scales.** The site's own sections set its type and spacing (the placed blocks' sizes win); match them. Where
  there's nothing to match, use this scale, with Tailwind's own steps for sizes and spacing (no `text-[37px]` or `mt-[13px]`):
  - Type: hero headline `font-heading text-4xl md:text-6xl font-bold tracking-tight text-balance`; section heading
    `font-heading text-3xl md:text-5xl tracking-tight text-balance`; card title `text-lg font-semibold`; body
    `text-base md:text-lg text-muted-foreground`; label `text-sm font-medium`; eyebrow
    `text-xs font-medium uppercase tracking-widest`. App screens: title `text-2xl font-semibold`, body `text-sm` or
    `text-base`.
  - Space: a section `py-20 md:py-28` in a `container`; heading to content `mt-10 md:mt-14`; grids
    `grid gap-6 md:grid-cols-3` (`gap-8` for photos); card padding `p-6` (`p-8` for a feature card); form fields
    `space-y-4`; icon and text `gap-2`. `max-w-2xl` keeps text lines readable.
- **Phones and tablets:** build for a 390 px phone, then 768 px (where `md:` columns are half width). Headlines
  start at `text-4xl` and wrap (no `whitespace-nowrap`). A form gets one padded box, never a card in a panel in a
  section; its fields stack unless it spans the page (`sm:grid-cols-2` only then), and it sits beside other content
  only from `lg:`.
- **Detail:** `shadow-sm`, `ring-1 ring-border`, `transition` with `hover:` states on everything clickable,
  `aspect-[4/3] object-cover` for photos, `size-5` for icons.
- **Motion:** `reveal` fades a block in on scroll (CSS only): cards, a heading group or a photo, never a whole
  section. Hover: cards `transition hover:-translate-y-0.5 hover:shadow-md`, photos in a `group` `group-hover:scale-105`.
- **Components:** build with the shadcn/ui components in `src/components/ui` (Button, Card, Dialog, Sheet,
  Tabs, Select… listed in the context; no script needed), imported by relative path, instead of hand-rolled markup.
  `<Button asChild>` styles a kit `Link`. When the design needs a different look, restyle the component in its file
  once rather than overriding it everywhere.
- **Icons:** any lucide icon by name (`import { Droplets, ArrowRight } from 'lucide-react'`), sized and coloured with
  classes (`<Droplets className="size-5 text-primary" />`). In a list keep the component itself
  (`{ icon: Droplets, title: … }`, then `<item.icon className="size-5" />`), never its name as a string.
- The kit's components (`LeadForm`, `ContactButtons`, `Link`) bring their own styles; give them a `className` for
  size and spacing.
- No `dark:` classes (a site has one look; a dark site is a dark theme), no `<style>` tags, and no inline `style`
  except to set a CSS variable.
