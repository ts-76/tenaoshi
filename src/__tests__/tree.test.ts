// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { describe, expect, test } from 'vite-plus/test';
import { buildComponentTree, getNestingPath } from '../../packages/core/src/tree.js';

describe('JSX Component Tree Parser', () => {
  test('should parse nested JSX elements into tree structures', () => {
    const code = `
      export function Page() {
        return (
          <div data-source="src/Page.tsx:4:11">
            <header data-source="src/Page.tsx:5:13">
              <h1 data-source="src/Page.tsx:6:15">Title</h1>
            </header>
            <main data-source="src/Page.tsx:8:13">
              <section data-source="src/Page.tsx:9:15">
                <Card.Body data-source="src/Page.tsx:10:17">Content</Card.Body>
              </section>
            </main>
          </div>
        );
      }
    `;

    const tree = buildComponentTree(code);

    expect(tree).toHaveLength(1);
    const root = tree[0];
    expect(root.name).toBe('div');
    expect(root.id).toBe('src/Page.tsx:4:11');
    expect(root.children).toHaveLength(2);

    const [header, main] = root.children;
    expect(header.name).toBe('header');
    expect(header.children).toHaveLength(1);
    expect(header.children[0].name).toBe('h1');

    expect(main.name).toBe('main');
    expect(main.children).toHaveLength(1);
    expect(main.children[0].name).toBe('section');
    expect(main.children[0].children).toHaveLength(1);
    expect(main.children[0].children[0].name).toBe('Card.Body');
  });

  test('should resolve selected element breadcrumb paths', () => {
    const code = `
      export function Panel() {
        return (
          <div data-source="App.tsx:1:1">
            <ul data-source="App.tsx:2:1">
              <li data-source="App.tsx:3:1">One</li>
              <li data-source="App.tsx:4:1">Two</li>
            </ul>
          </div>
        );
      }
    `;

    const tree = buildComponentTree(code);
    const path = getNestingPath(tree, 'App.tsx:4:1');

    expect(path).toEqual(['div', 'ul', 'li']);
  });

  test('should return empty array for non-existent selection id', () => {
    const code = `
      export function Panel() {
        return (
          <div data-source="App.tsx:1:1">
            <span>Text</span>
          </div>
        );
      }
    `;

    const tree = buildComponentTree(code);
    const path = getNestingPath(tree, 'unknown-id');

    expect(path).toEqual([]);
  });

  test('should extract image attributes and label for img elements', () => {
    const code = `
      export function Banner() {
        return (
          <div data-source="App.tsx:1:1">
            <img src="/assets/hero-banner.png" alt="Hero Banner" data-source="App.tsx:5:1" />
            <img src="/images/avatar.jpg" data-source="App.tsx:6:1" />
          </div>
        );
      }
    `;

    const tree = buildComponentTree(code);
    expect(tree).toHaveLength(1);
    const images = tree[0].children;
    expect(images).toHaveLength(2);
    expect(images[0].name).toBe('img');
    expect(images[0].alt).toBe('Hero Banner');
    expect(images[0].src).toBe('/assets/hero-banner.png');
    expect(images[0].imageLabel).toBe('Hero Banner');

    expect(images[1].name).toBe('img');
    expect(images[1].src).toBe('/images/avatar.jpg');
    expect(images[1].imageLabel).toBe('avatar.jpg');
  });

  test('should preserve text on text elements in tree nodes', () => {
    const code = `
      export function CTA() {
        return (
          <button className="btn-primary" data-source="App.tsx:7:1">
            <span>Start Free Trial</span>
          </button>
        );
      }
    `;

    const tree = buildComponentTree(code);
    expect(tree).toHaveLength(1);
    const btn = tree[0];
    expect(btn.name).toBe('button');
    expect(btn.children).toHaveLength(1);
    expect(btn.children[0].name).toBe('span');
    expect(btn.children[0].text).toBe('Start Free Trial');
  });
});
