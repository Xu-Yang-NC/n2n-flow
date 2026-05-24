/// <reference types="vite/client" />

declare module "virtual:workflow-folder-manifest" {
  export const workflowFolderNames: string[];
}

declare module "virtual:workflow-local-env" {
  export const workflowLocalEnv: Record<string, Record<string, string>>;
}
