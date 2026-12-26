import { statSync } from 'node:fs';
import { join } from 'node:path';
import { readProjectManifest, tailwindPackage, type ProjectTechnology } from '@tenaoshi/core';

const mcpConfigs = ['.mcp.json', '.cursor/mcp.json', '.github/mcp.json', '.vscode/mcp.json'];

export function migrationProject(root: string): ProjectTechnology[] {
  let dependencies: Record<string, unknown> = {};
  try {
    ({ dependencies } = readProjectManifest(join(root, 'package.json')));
  } catch {
    // Without a readable app manifest, these frameworks are unverified.
  }
  const declared = (name: string) =>
    Object.hasOwn(dependencies, name) && typeof dependencies[name] === 'string';
  const technologies: ProjectTechnology[] = [];
  if (declared('vite') || declared('vite-plus')) technologies.push('vite');
  if (declared('astro')) technologies.push('astro');
  if (declared('next')) technologies.push('next');
  // Resolve the dependency without loading the project's Tailwind configuration.
  if (declared('tailwindcss') || tailwindPackage(root)) technologies.push('tailwind');
  if (
    mcpConfigs.some((file) => {
      try {
        return statSync(join(root, file), { throwIfNoEntry: false })?.isFile();
      } catch {
        return false;
      }
    })
  ) {
    technologies.push('mcp');
  }
  return technologies;
}
