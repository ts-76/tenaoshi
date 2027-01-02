import { tokenSuitsProperty, type planTokenMigration } from '@tenaoshi/design-system';

/** A source value and the variable the user picked for it. */
export type TokenPick = { key: string; name: string };
type Scan = Pick<ReturnType<typeof planTokenMigration>, 'sites' | 'targets'>;

/** Start from the values the user already picked, so that nothing has to be picked twice. */
export function startingSelection({ sites, targets }: Scan, chosen?: TokenPick[]) {
  const categories = new Map(targets.map((row) => [row.name, row.category]));
  // Values that share a token are separate picks. Aligning 13px must not touch 12px.
  const picked = new Set(chosen?.map(({ key, name }) => key + '\n' + name));
  return new Map(
    sites.flatMap(({ key, options, property, compound }, i): [number, number][] => {
      // Discover counts only whole declarations. Partial edits require a Migrate review.
      if (chosen && compound) return [];
      // Never infer consent for an ambiguous site, even before AI advice arrives.
      if (!chosen && options.length > 1) return [];
      const suited = options.filter(
        (name) =>
          (!chosen || picked.has(key + '\n' + name)) &&
          tokenSuitsProperty(name, categories.get(name) ?? '', property),
      );
      // Several matches need a decision. A use with another purpose stays as it is.
      return suited.length === 1 ? [[i, options.indexOf(suited[0])]] : [];
    }),
  );
}
