// Project-relative file, with one-based source coordinates shared by graph nodes and reference sites.
export interface DependencyLocation {
  file: string;
  line: number;
  column: number;
}

export type DependencyKind =
  | 'import'
  | 're-export'
  | 'jsx'
  | 'stylesheet'
  | 'declaration'
  | 'override'
  | 'token'
  | 'route'
  | 'dynamic';

export interface DependencyNode {
  id: string;
  kind: 'module' | 'stylesheet' | 'declaration' | 'token' | 'route' | 'unresolved';
  label: string;
  location: DependencyLocation;
  absolute: string;
  route?: string;
}

export interface DependencyEdge {
  kind: DependencyKind;
  site: DependencyLocation;
  label?: string;
  status: 'candidate' | 'unverified';
}

export type DependencyDirection = 'dependencies' | 'dependents';

export const maxDependencyPath = 32;

export interface DependencyPathStep {
  id: string;
  direction: DependencyDirection;
  kind: DependencyKind;
}

export interface DependencyBranch {
  revision: number;
  node: DependencyNode;
  neighbors: { node: DependencyNode; edge: DependencyEdge }[];
  total: number;
  jsxReferences: number;
  limited: boolean;
  pathLength?: number;
}

export type DependencyQuery = {
  direction: DependencyDirection;
  kind?: DependencyKind;
  offset?: number;
} & (
  | { location: DependencyLocation; digest: string }
  | {
      id: string;
      revision: number;
      trail?: DependencyPathStep[];
    }
);
