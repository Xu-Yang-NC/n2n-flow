export type NodeStatus = "idle" | "streaming" | "complete" | "error";

export type NodeInputMode = "manual" | "connected";

export type WorkflowNodeKind = "input" | "llm" | "result" | "tool";

export type ApiMode = "mock" | "openai-compatible";

export type WorkflowNodePosition = {
  x: number;
  y: number;
};

export type WorkflowInputFormField = {
  name: string;
  label: string;
  type?: "date" | "select" | "text" | "textarea";
  options?: Array<{
    label: string;
    value: string;
  }>;
  placeholder?: string;
  helperText?: string;
  required?: boolean;
};

export type WorkflowInputForm = {
  fields: WorkflowInputFormField[];
};

export type ApiCallSettings = {
  mode: ApiMode;
  endpoint: string;
  apiKey: string;
  model: string;
  temperature: number;
  stream: boolean;
};

export type WorkflowEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
};

export type WorkflowNodeDefinition = {
  id: string;
  kind?: WorkflowNodeKind;
  title: string;
  role: string;
  file: string;
  defaultModel: string;
  defaultInputMode: NodeInputMode;
  manualInput: string;
  systemPrompt: string;
  position: WorkflowNodePosition;
  inputForm?: WorkflowInputForm;
  api?: Partial<ApiCallSettings>;
  buildPrompt: (input: string) => string;
  runTool?: (
    input: string,
    options: {
      signal: AbortSignal;
    },
  ) => Promise<string>;
};

export type WorkflowDefinition = {
  id: string;
  name: string;
  folder: string;
  description?: string;
  nodes: WorkflowNodeDefinition[];
  edges: WorkflowEdge[];
};

export type WorkflowModule = {
  default?: WorkflowDefinition;
  workflow?: WorkflowDefinition;
  workflowNodes?: WorkflowNodeDefinition[];
  workflowEdges?: WorkflowEdge[];
  workflowName?: string;
  workflowDescription?: string;
};

export type RuntimeNode = {
  id: string;
  inputMode: NodeInputMode;
  manualInput: string;
  systemPrompt: string;
  output: string;
  status: NodeStatus;
  error?: string;
  elapsedMs?: number;
  settings: ApiCallSettings;
};

export type ResolvedInputSource = {
  edgeId: string;
  edgeLabel?: string;
  nodeId: string;
  title: string;
  output: string;
  status: NodeStatus;
};

export type WorkflowEvent = {
  id: string;
  nodeId: string;
  type: "start" | "chunk" | "complete" | "error" | "abort";
  message: string;
  time: string;
};
