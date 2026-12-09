import { Markdown, useRecord } from '@orngpages/site-kit';

export default function Recipe() {
  const recipe = useRecord('recipes');
  const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients.map(String) : [];
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <a href="/" className="text-sm text-muted-foreground">
        All recipes
      </a>
      <h1 className="mt-3 font-heading text-3xl font-semibold">{recipe.title}</h1>
      {recipe.summary ? <p className="mt-2 text-muted-foreground">{recipe.summary}</p> : null}
      {recipe.photo ? (
        <img
          src={recipe.photo}
          alt={recipe.title}
          className="mt-6 aspect-[4/3] w-full rounded-xl object-cover"
        />
      ) : null}
      <p className="mt-4 text-sm text-muted-foreground">
        {[
          recipe.minutes ? recipe.minutes + ' min' : null,
          recipe.serves ? 'Serves ' + recipe.serves : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <h2 className="mt-8 font-heading text-xl font-semibold">Ingredients</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5">
        {ingredients.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <h2 className="mt-8 font-heading text-xl font-semibold">Method</h2>
      <div className="mt-3">
        <Markdown text={recipe.method ?? ''} />
      </div>
    </main>
  );
}
