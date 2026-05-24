import type { WorkflowDefinition, WorkflowModule } from "./engine/types";
import { withBoundaryNodes } from "./engine/workflow";
import { workflowFolderNames } from "virtual:workflow-folder-manifest";

const workflowModules = import.meta.glob<WorkflowModule>(
  ["./workflows/*/main.ts", "./workflow/main.ts"],
  {
    eager: true,
  },
);

function titleFromFolder(folder: string) {
  return folder
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function workflowFromModule(path: string, module: WorkflowModule) {
  const folder = path.startsWith("./workflow/")
    ? "workflow"
    : path.split("/")[2] ?? "workflow";
  const workflow = module.workflow ?? module.default;
  const nodes = workflow?.nodes ?? module.workflowNodes ?? [];
  const edges = workflow?.edges ?? module.workflowEdges ?? [];

  return withBoundaryNodes({
    id: workflow?.id ?? folder,
    name: workflow?.name ?? module.workflowName ?? titleFromFolder(folder),
    folder,
    description: workflow?.description ?? module.workflowDescription,
    nodes,
    edges,
  } satisfies WorkflowDefinition);
}

function emptyWorkflowFromFolder(folder: string) {
  return {
    id: folder,
    name: titleFromFolder(folder),
    folder,
    description: "Empty workflow folder",
    nodes: [],
    edges: [],
  } satisfies WorkflowDefinition;
}

const moduleWorkflows = Object.entries(workflowModules).map(([path, module]) =>
  workflowFromModule(path, module),
);
const workflowsByFolder = new Map(
  moduleWorkflows.map((workflow) => [workflow.folder, workflow]),
);
const discoveredFolders = new Set([
  ...workflowFolderNames,
  ...moduleWorkflows.map((workflow) => workflow.folder),
]);

export const workflowFolders = Array.from(discoveredFolders)
  .map((folder) => workflowsByFolder.get(folder) ?? emptyWorkflowFromFolder(folder))
  .sort((a, b) => a.name.localeCompare(b.name));
