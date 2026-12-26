export interface BuildIdentity {
  version: string;
  sha?: string;
  clean: boolean;
}

export interface InstalledBuild extends BuildIdentity {
  local: boolean;
}

export interface PublishedVersion {
  version: string;
  sha?: string;
}

export interface MainVersion {
  sha: string;
  source?: string;
  relation: 'ahead' | 'same' | 'unknown';
}

export interface CheckResult<T> {
  value?: T;
  checkedAt?: number;
  attemptedAt?: number;
  previous?: boolean;
}

export type ProjectTechnology = 'vite' | 'astro' | 'next' | 'tailwind' | 'mcp';
export type ReleaseCategory = 'security' | 'breaking' | 'features' | 'improvements' | 'fixes';

export interface ReleaseNote {
  en: string;
  ja: string;
  prs: number[];
  feature?: string;
  targets?: ProjectTechnology[];
  migration?: true;
}

export interface Release {
  version: string;
  date: string;
  notes: Partial<Record<ReleaseCategory, ReleaseNote[]>>;
}

export interface UpdateReport {
  running?: BuildIdentity;
  installed?: InstalledBuild;
  restart: 'pending' | 'current' | 'unknown';
  update: 'available' | 'current' | 'ahead' | 'unknown';
  latest: CheckResult<PublishedVersion>;
  next?: CheckResult<PublishedVersion | null>;
  main: CheckResult<MainVersion>;
  history?: CheckResult<string[]>;
  releaseNotes?: CheckResult<Release[]>;
  projectTechnologies?: ProjectTechnology[];
}
