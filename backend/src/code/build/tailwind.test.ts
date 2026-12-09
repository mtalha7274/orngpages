import { describe, expect, it } from 'vitest';
import { tailwindCss, usesTailwind } from './tailwind';

const site = (styles: string, page = '') =>
  new Map([
    ['src/styles.css', styles],
    [
      'src/pages/Home.tsx',
      page ||
        'export default function Home() { return <section className="container grid gap-6 md:grid-cols-3 bg-primary text-primary-foreground rounded-lg font-heading hover:bg-accent text-4xl" />; }',
    ],
  ]);

describe('Tailwind in the site build (BQ3.1–BQ3.2)', () => {
  it('is on only when styles.css imports it', () => {
    expect(usesTailwind(site('@import "tailwindcss";'))).toBe(true);
    expect(usesTailwind(site('@tailwind base;\n@tailwind utilities;'))).toBe(true);
    expect(usesTailwind(site('.hero { color: red; }'))).toBe(false);
    expect(usesTailwind(new Map())).toBe(false);
  });

  it("compiles the classes the site uses, on the theme's tokens", async () => {
    const { css, diagnostics } = await tailwindCss(
      site('@import "tailwindcss";\n.hero{color:red}'),
    );
    expect(diagnostics).toEqual([]);
    expect(css).toContain('.bg-primary{background-color:var(--primary)}');
    expect(css).toContain('.text-primary-foreground{color:var(--primary-foreground)}');
    expect(css).toContain('.rounded-lg{border-radius:var(--radius-card)}');
    expect(css).toContain('.font-heading{font-family:var(--font-heading)}');
    expect(css).toMatch(/\.text-4xl\{font-size:2\.25rem/);
    expect(css).toMatch(/@media ?\(min-width:48rem\)\{\.md\\:grid-cols-3/);
    expect(css).toContain('--primary:var(--c-primary)');
    expect(css).toContain('.hero{color:red}');
    // Nesting is flattened for older browsers.
    expect(css).not.toMatch(/\{[^{}]*&/);
  });

  it("runs the site's @apply and @theme, and refuses remote imports and plugins", async () => {
    const applied = await tailwindCss(
      site(
        '@import "tailwindcss";\n@theme { --color-brand: #ff5500; }\n.btn-brand { @apply bg-brand px-4; }',
        'export default function Home() { return <p className="text-brand" />; }',
      ),
    );
    expect(applied.diagnostics).toEqual([]);
    expect(applied.css).toContain('.btn-brand{');
    expect(applied.css).toMatch(/\.text-brand\{color:var\(--color-brand\)\}/);

    const remote = await tailwindCss(
      site('@import "https://fonts.googleapis.com/css2?family=Baloo+2";\n@import "tailwindcss";'),
    );
    expect(remote.diagnostics[0]?.message).toMatch(/update_theme/);
    const plugin = await tailwindCss(site('@import "tailwindcss";\n@plugin "daisyui";'));
    expect(plugin.diagnostics[0]?.message).toMatch(/plugins/);
    const unknown = await tailwindCss(site('@import "tailwindcss";\n.x { @apply not-a-class; }'));
    expect(unknown.diagnostics[0]?.message).toMatch(/not-a-class/);
  });
});
