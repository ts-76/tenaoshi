import { exportTokens, type TokenFile } from './export.js';
import { buildTheme } from './generate.js';
import { exportProject } from './project.js';

const button = `import type { ComponentPropsWithoutRef } from 'react';
import './button.css';

export function Button({
  type = 'button',
  className = '',
  ...props
}: ComponentPropsWithoutRef<'button'>) {
  return <button type={type} className={('tn-button ' + className).trim()} {...props} />;
}
`;

const styles = `@import './tokens.css';

.tn-button {
  min-height: 2.75rem;
  padding: 0.625rem 1rem;
  border: 1px solid var(--color-text);
  border-radius: 0.5rem;
  background: var(--color-action);
  color: var(--color-on-action);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.tn-button:focus-visible {
  outline: 3px solid var(--color-text);
  outline-offset: 3px;
}

.tn-button:disabled {
  cursor: not-allowed;
  border-style: dashed;
  background: var(--color-surface);
  color: var(--color-text);
}
`;

const example = `import { useState } from 'react';
import { Button } from './Button';

export function Example() {
  const [dark, setDark] = useState(false);
  return (
    <div
      data-theme={dark ? 'dark' : 'light'}
      style={{ background: 'var(--color-surface)', color: 'var(--color-text)', padding: '2rem' }}
    >
      <Button aria-pressed={dark} onClick={() => setDark(!dark)}>
        Dark mode
      </Button>
    </div>
  );
}
`;

const readme = `# Design system starter

Copy these files into a new directory in a React + TypeScript app with the
automatic JSX runtime and CSS imports (for example, Vite). Keep existing
files intact. Import { Example } from './Example' and render <Example />
to toggle the theme.

Import { Button } from './Button' for a native button with a default type
of "button". Supply a visible label and use type="submit" for form submission.
Button loads button.css, which imports tokens.css. The tokens apply to :root
by default. Set data-theme="dark" or data-theme="light" on a container to
switch its descendants. Check for conflicting global CSS variable names
before integrating into an existing app.

To edit the palette, restore design-system.json in Tenaoshi and export CSS
again. Review changes to tokens.css before replacing it.
`;

/** Returns a standalone starter in memory. Save the files together in a new directory. */
export function scaffoldDesignSystem(brand: string): TokenFile[] {
  const plan = { entries: [], usage: null, step: null, skipped: 0, limited: false };
  const tokens = buildTheme(plan, [], brand);
  return [
    exportProject(plan, tokens),
    ...exportTokens(plan, tokens, 'css'),
    { name: 'Button.tsx', content: button },
    { name: 'button.css', content: styles },
    { name: 'Example.tsx', content: example },
    { name: 'README.md', content: readme },
  ];
}
