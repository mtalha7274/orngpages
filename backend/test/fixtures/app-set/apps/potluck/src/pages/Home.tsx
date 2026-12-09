import { useState } from 'react';
import { useLiveQuery, useMutation } from '@orngpages/site-kit';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

const COURSES = ['Main', 'Side', 'Salad', 'Dessert', 'Drinks'] as const;
type Course = (typeof COURSES)[number];

export default function Home() {
  const { records, loading } = useLiveQuery('dishes', { sort: 'course', limit: 100 });
  const add = useMutation('dishes');
  const [guest, setGuest] = useState('');
  const [dish, setDish] = useState('');
  const [course, setCourse] = useState<Course>('Main');
  const [vegetarian, setVegetarian] = useState(false);

  return (
    <main className="mx-auto max-w-xl space-y-8 px-4 py-10">
      <header>
        <h1 className="font-heading text-3xl font-semibold">Elm Street Potluck</h1>
        <p className="mt-1 text-muted-foreground">
          Saturday, 5pm, at number 14. Add what you're bringing.
        </p>
      </header>
      <form
        className="space-y-4 rounded-xl border border-border p-4"
        onSubmit={async (event) => {
          event.preventDefault();
          await add.create({ guest, dish, course, vegetarian });
          setDish('');
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="guest">Your name</Label>
            <Input
              id="guest"
              required
              value={guest}
              onChange={(event) => setGuest(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="dish">Dish</Label>
            <Input
              id="dish"
              required
              value={dish}
              onChange={(event) => setDish(event.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Course">
          {COURSES.map((name) => (
            <Button
              key={name}
              type="button"
              size="sm"
              variant={course === name ? 'default' : 'outline'}
              onClick={() => setCourse(name)}
            >
              {name}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={vegetarian}
            onChange={(event) => setVegetarian(event.target.checked)}
          />
          Vegetarian
        </label>
        <Button type="submit" className="w-full" disabled={add.pending}>
          {add.pending ? 'Adding' : "I'm bringing this"}
        </Button>
      </form>
      {COURSES.map((name) => {
        const dishes = records.filter((record) => record.course === name);
        return (
          <section key={name} aria-label={name}>
            <h2 className="mb-2 text-sm font-semibold">
              {name} <span className="text-muted-foreground">({dishes.length})</span>
            </h2>
            {loading ? null : dishes.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody yet.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {dishes.map((record) => (
                  <li key={record.id} className="flex items-center justify-between px-4 py-3">
                    <span>
                      <span className="font-medium">{record.dish}</span>
                      <span className="text-muted-foreground"> from {record.guest}</span>
                    </span>
                    {record.vegetarian ? <Badge variant="secondary">Veg</Badge> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </main>
  );
}
