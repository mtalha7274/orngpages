import type { ReactNode } from 'react';

/** The account screens' title. It follows its container's alignment (left on forms, centered on notices). */
export function AuthHeading({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <div className="mb-8 space-y-2.5">
      <h1 tabIndex={-1} className="text-[2rem] leading-[1.1] outline-none sm:text-[2.25rem]">
        {title}
      </h1>
      {description && (
        <p className="text-[0.9375rem] leading-relaxed text-muted-foreground">{description}</p>
      )}
    </div>
  );
}
