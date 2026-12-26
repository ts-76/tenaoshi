export interface ProjectHealthReport {
  doctor: ReturnType<typeof import('./project-doctor.js').diagnose>;
  editorPort: number;
  previewPort: number;
  previewListening: boolean;
  writable: 'yes' | 'no' | 'unverified';
  git: 'worktree' | 'none' | 'unverified';
  mcpAvailable: boolean;
  version?: string;
  environment?: {
    mode: 'hosted' | 'proxy';
    platform: NodeJS.Platform;
    nodeMajor: number;
  };
}
