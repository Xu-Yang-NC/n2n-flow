import type {
  ResolvedInputSource,
  RuntimeNode,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNodeDefinition,
  WorkflowNodeKind,
} from "./types";
import { createNodeApiSettings } from "./settings";

export const WORKFLOW_INPUT_NODE_ID = "__workflow_input";
export const WORKFLOW_RESULT_NODE_ID = "__workflow_result";

export function getNodeKind(node: WorkflowNodeDefinition): WorkflowNodeKind {
  return node.kind ?? "llm";
}

export function isInputNode(node: WorkflowNodeDefinition) {
  return getNodeKind(node) === "input";
}

export function isLlmNode(node: WorkflowNodeDefinition) {
  return getNodeKind(node) === "llm";
}

export function isToolNode(node: WorkflowNodeDefinition) {
  return getNodeKind(node) === "tool";
}

export function isResultNode(node: WorkflowNodeDefinition) {
  return getNodeKind(node) === "result";
}

function getInitialWorkflowInput(sourceNodes: WorkflowNodeDefinition[]) {
  const sourceInputs = sourceNodes
    .map((node) => ({
      title: node.title,
      input: node.manualInput.trim(),
    }))
    .filter((node) => node.input);

  if (sourceInputs.length === 0) {
    return "";
  }

  if (sourceInputs.length === 1) {
    return sourceInputs[0].input;
  }

  return sourceInputs
    .map((node) => `### ${node.title}\n${node.input}`)
    .join("\n\n");
}

export function withBoundaryNodes(workflow: WorkflowDefinition) {
  if (workflow.nodes.length === 0) {
    return workflow;
  }

  const hasInputNode = workflow.nodes.some(isInputNode);
  const hasResultNode = workflow.nodes.some(isResultNode);

  if (hasInputNode && hasResultNode) {
    return workflow;
  }

  const sourceNodes = workflow.nodes.filter(
    (node) => getIncomingEdges(node.id, workflow.edges).length === 0,
  );
  const sinkNodes = workflow.nodes.filter(
    (node) => getOutgoingEdges(node.id, workflow.edges).length === 0,
  );
  const maxX = Math.max(...workflow.nodes.map((node) => node.position.x), 0);
  const inputNode: WorkflowNodeDefinition = {
    id: WORKFLOW_INPUT_NODE_ID,
    kind: "input",
    title: "Workflow Input",
    role: "Provide the starting input for the graph.",
    file: "runtime://workflow/input",
    defaultModel: "",
    defaultInputMode: "manual",
    manualInput: getInitialWorkflowInput(sourceNodes),
    systemPrompt: "",
    position: { x: 0, y: 0 },
    buildPrompt: (input) => input,
  };
  const resultNode: WorkflowNodeDefinition = {
    id: WORKFLOW_RESULT_NODE_ID,
    kind: "result",
    title: "Final Result",
    role: "Collect the terminal outputs from the graph.",
    file: "runtime://workflow/result",
    defaultModel: "",
    defaultInputMode: "connected",
    manualInput: "",
    systemPrompt: "",
    position: { x: maxX + (hasInputNode ? 1 : 2), y: 0 },
    buildPrompt: (input) => input,
  };
  const boundaryInputEdges = hasInputNode
    ? []
    : sourceNodes.map((node) => ({
        id: `${WORKFLOW_INPUT_NODE_ID}-to-${node.id}`,
        from: WORKFLOW_INPUT_NODE_ID,
        to: node.id,
        label: "input",
      }));
  const boundaryResultEdges = hasResultNode
    ? []
    : sinkNodes.map((node) => ({
        id: `${node.id}-to-${WORKFLOW_RESULT_NODE_ID}`,
        from: node.id,
        to: WORKFLOW_RESULT_NODE_ID,
        label: "result",
      }));
  const wrappedNodes = workflow.nodes.map((node) => {
    if (isInputNode(node) || isResultNode(node)) {
      return node;
    }

    return {
      ...node,
      defaultInputMode: sourceNodes.some((source) => source.id === node.id)
        ? "connected"
        : node.defaultInputMode,
      position: hasInputNode
        ? node.position
        : { ...node.position, x: node.position.x + 1 },
    };
  });

  return {
    ...workflow,
    nodes: [
      ...(hasInputNode ? [] : [inputNode]),
      ...wrappedNodes,
      ...(hasResultNode ? [] : [resultNode]),
    ],
    edges: [
      ...boundaryInputEdges,
      ...workflow.edges,
      ...boundaryResultEdges,
    ],
  } satisfies WorkflowDefinition;
}

export function createRuntimeNodes(
  definitions: WorkflowNodeDefinition[] = [],
): RuntimeNode[] {
  return definitions.map((node) => ({
    id: node.id,
    inputMode: node.defaultInputMode,
    manualInput: node.manualInput,
    systemPrompt: node.systemPrompt,
    output: isInputNode(node) ? node.manualInput : "",
    status: "idle",
    settings: createNodeApiSettings(node),
  }));
}

export function getIncomingEdges(nodeId: string, edges: WorkflowEdge[] = []) {
  return edges.filter((edge) => edge.to === nodeId);
}

export function getOutgoingEdges(nodeId: string, edges: WorkflowEdge[] = []) {
  return edges.filter((edge) => edge.from === nodeId);
}

export function getRuntimeNode(nodeId: string, runtimeNodes: RuntimeNode[]) {
  return runtimeNodes.find((node) => node.id === nodeId);
}

export function getNodeDefinition(
  nodeId: string,
  definitions: WorkflowNodeDefinition[] = [],
) {
  return definitions.find((node) => node.id === nodeId);
}

export function resolveInputSources(
  nodeId: string,
  runtimeNodes: RuntimeNode[],
  definitions: WorkflowNodeDefinition[] = [],
  edges: WorkflowEdge[] = [],
  outputOverrides: Record<string, string> = {},
): ResolvedInputSource[] {
  return getIncomingEdges(nodeId, edges).flatMap((edge) => {
    const sourceDefinition = getNodeDefinition(edge.from, definitions);
    const sourceRuntime = getRuntimeNode(edge.from, runtimeNodes);

    if (!sourceDefinition || !sourceRuntime) {
      return [];
    }

    const output =
      outputOverrides[sourceDefinition.id] ??
      (isInputNode(sourceDefinition)
        ? sourceRuntime.output || sourceRuntime.manualInput
        : sourceRuntime.output);

    return {
      edgeId: edge.id,
      edgeLabel: edge.label,
      nodeId: sourceDefinition.id,
      title: sourceDefinition.title,
      output,
      status: sourceRuntime.status,
    };
  });
}

export function resolveNodeInput(
  nodeId: string,
  runtimeNodes: RuntimeNode[],
  definitions: WorkflowNodeDefinition[] = [],
  edges: WorkflowEdge[] = [],
  outputOverrides: Record<string, string> = {},
) {
  const runtimeNode = getRuntimeNode(nodeId, runtimeNodes);
  const incomingSources = resolveInputSources(
    nodeId,
    runtimeNodes,
    definitions,
    edges,
    outputOverrides,
  );

  if (!runtimeNode) {
    return "";
  }

  if (runtimeNode.inputMode === "manual" || incomingSources.length === 0) {
    return runtimeNode.manualInput;
  }

  return incomingSources
    .map((source) => {
      const label = source.edgeLabel ? ` via ${source.edgeLabel}` : "";
      const output = source.output.trim() || "No output yet.";
      return `### ${source.title}${label}\n${output}`;
    })
    .join("\n\n");
}

export function getExecutionPlan(
  definitions: WorkflowNodeDefinition[] = [],
  edges: WorkflowEdge[] = [],
) {
  const nodeIds = new Set(definitions.map((node) => node.id));
  const validEdges = edges.filter(
    (edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to),
  );
  const indegree = new Map(definitions.map((node) => [node.id, 0]));
  const outgoing = new Map<string, WorkflowEdge[]>();

  for (const edge of validEdges) {
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  }

  const ordered: WorkflowNodeDefinition[] = [];
  const queue = definitions.filter((node) => indegree.get(node.id) === 0);

  while (queue.length > 0) {
    const node = queue.shift();

    if (!node) {
      continue;
    }

    ordered.push(node);

    for (const edge of outgoing.get(node.id) ?? []) {
      const nextDegree = (indegree.get(edge.to) ?? 0) - 1;
      indegree.set(edge.to, nextDegree);

      if (nextDegree === 0) {
        const nextNode = definitions.find((candidate) => candidate.id === edge.to);

        if (nextNode) {
          queue.push(nextNode);
        }
      }
    }
  }

  if (ordered.length !== definitions.length) {
    const orderedIds = new Set(ordered.map((node) => node.id));
    ordered.push(...definitions.filter((node) => !orderedIds.has(node.id)));
  }

  return ordered;
}
