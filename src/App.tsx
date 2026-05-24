import {
  AlertTriangle,
  ArrowRight,
  Braces,
  Bug,
  Cable,
  Check,
  CircleStop,
  Copy,
  FileCode2,
  GitBranch,
  LoaderCircle,
  Move,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Route,
  Settings2,
  Sparkles,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  createRuntimeNodes,
  getExecutionPlan,
  getIncomingEdges,
  getNodeDefinition,
  getNodeKind,
  getOutgoingEdges,
  getRuntimeNode,
  isInputNode,
  isLlmNode,
  isResultNode,
  isToolNode,
  resolveInputSources,
  resolveNodeInput,
} from "./engine/workflow";
import { streamNode } from "./engine/runner";
import type {
  ApiCallSettings,
  NodeInputMode,
  RuntimeNode,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowInputForm,
  WorkflowInputFormField,
  WorkflowNodeDefinition,
  WorkflowNodePosition,
  WorkflowEvent,
} from "./engine/types";
import { workflowFolders as bundledWorkflowFolders } from "./workflow-registry";

type ApiDraft = ApiCallSettings & {
  systemPrompt: string;
};

function nowLabel() {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date());
}

function createEvent(
  nodeId: string,
  type: WorkflowEvent["type"],
  message: string,
): WorkflowEvent {
  return {
    id: `${nodeId}-${type}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    nodeId,
    type,
    message,
    time: nowLabel(),
  };
}

function classNames(...values: Array<string | false | undefined>) {
  return values.filter(Boolean).join(" ");
}

type WorkflowCatalogListener = (workflows: WorkflowDefinition[]) => void;

const workflowCatalogListeners = new Set<WorkflowCatalogListener>();
let latestWorkflowFolders = bundledWorkflowFolders;

if (import.meta.hot) {
  import.meta.hot.accept("./workflow-registry", (module) => {
    if (!module) {
      return;
    }

    latestWorkflowFolders = module.workflowFolders;
    workflowCatalogListeners.forEach((listener) =>
      listener(latestWorkflowFolders),
    );
  });
}

const initialWorkflow = bundledWorkflowFolders[0];
const CANVAS_PADDING = 32;
const NODE_CARD_WIDTH = 380;
const NODE_CARD_HEIGHT = 700;
const NODE_X_STEP = 430;
const NODE_Y_STEP = 720;
const MIN_CANVAS_WIDTH = 980;
const MIN_CANVAS_HEIGHT = 760;
const MIN_CANVAS_ZOOM = 0.55;
const MAX_CANVAS_ZOOM = 1.65;
const CANVAS_ZOOM_STEP = 0.1;
const CANVAS_VIEW_STORAGE_KEY = "n2n-flow.canvas-view.v1";

type CanvasNodePositions = Record<string, WorkflowNodePosition>;

type StoredCanvasView = {
  positions?: CanvasNodePositions;
  zoom?: number;
};

type StoredCanvasViews = Record<string, StoredCanvasView>;

type NodeDragState = {
  nodeId: string;
  pointerId: number;
  startNode: WorkflowNodePosition;
  startPointer: WorkflowNodePosition;
};

function createCanvasPositions(
  nodes: WorkflowNodeDefinition[],
): CanvasNodePositions {
  return Object.fromEntries(
    nodes.map((node) => [
      node.id,
      {
        x: CANVAS_PADDING + node.position.x * NODE_X_STEP,
        y: CANVAS_PADDING + node.position.y * NODE_Y_STEP,
      },
    ]),
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isCanvasPosition(value: unknown): value is WorkflowNodePosition {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y)
  );
}

function readFormValues(input: string) {
  try {
    const parsed: unknown = input.trim() ? JSON.parse(input) : {};

    return isRecord(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).map(([key, value]) => [
            key,
            typeof value === "string" ? value : String(value ?? ""),
          ]),
        )
      : {};
  } catch {
    return {};
  }
}

function writeFormValues(
  currentInput: string,
  fieldName: string,
  fieldValue: string,
  fields: WorkflowInputFormField[],
) {
  const nextValues = readFormValues(currentInput);
  nextValues[fieldName] = fieldValue;

  for (const field of fields) {
    nextValues[field.name] ??= "";
  }

  return JSON.stringify(nextValues, null, 2);
}

function readStoredCanvasViews(): StoredCanvasViews {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const stored = window.localStorage.getItem(CANVAS_VIEW_STORAGE_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : {};

    return isRecord(parsed) ? (parsed as StoredCanvasViews) : {};
  } catch {
    return {};
  }
}

function writeStoredCanvasView(
  workflowId: string,
  canvasView: Required<StoredCanvasView>,
) {
  if (!workflowId || typeof window === "undefined") {
    return;
  }

  try {
    const storedViews = readStoredCanvasViews();
    storedViews[workflowId] = canvasView;
    window.localStorage.setItem(
      CANVAS_VIEW_STORAGE_KEY,
      JSON.stringify(storedViews),
    );
  } catch {
    // Browsers can reject localStorage writes in private or restricted contexts.
  }
}

function getStoredWorkflowCanvasView(
  workflowId: string,
  nodes: WorkflowNodeDefinition[],
) {
  const positions = createCanvasPositions(nodes);
  const storedView = readStoredCanvasViews()[workflowId];
  const storedPositions = isRecord(storedView?.positions)
    ? storedView.positions
    : {};
  const storedZoom = storedView?.zoom;

  for (const node of nodes) {
    const storedPosition = storedPositions[node.id];

    if (isCanvasPosition(storedPosition)) {
      positions[node.id] = {
        x: Math.max(0, Math.round(storedPosition.x)),
        y: Math.max(0, Math.round(storedPosition.y)),
      };
    }
  }

  return {
    positions,
    zoom:
      typeof storedZoom === "number" && Number.isFinite(storedZoom)
        ? clamp(storedZoom, MIN_CANVAS_ZOOM, MAX_CANVAS_ZOOM)
        : 1,
  };
}

function createWorkflowCodeSignature(
  workflowId: string,
  nodes: WorkflowNodeDefinition[],
  edges: WorkflowEdge[],
) {
  return JSON.stringify({
    workflowId,
    nodes: nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      title: node.title,
      role: node.role,
      file: node.file,
      defaultModel: node.defaultModel,
      defaultInputMode: node.defaultInputMode,
      manualInput: node.manualInput,
      systemPrompt: node.systemPrompt,
      position: node.position,
      api: node.api,
      inputForm: node.inputForm,
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      label: edge.label,
    })),
  });
}

function getRunButtonLabel(node: WorkflowNodeDefinition) {
  if (isInputNode(node)) {
    return "Set Input";
  }

  if (isResultNode(node)) {
    return "Collect Result";
  }

  if (isToolNode(node)) {
    return "Run Tool";
  }

  return "Run Node";
}

function getNodeFileLabel(node: WorkflowNodeDefinition, workflowFolder: string) {
  if (!isLlmNode(node)) {
    return node.title;
  }

  return node.file.replace(`src/workflows/${workflowFolder}/nodes/`, "");
}

export default function App() {
  const initialWorkflowId = initialWorkflow?.id ?? "";
  const [availableWorkflows, setAvailableWorkflows] = useState(
    bundledWorkflowFolders,
  );
  const [canvasRefreshKey, setCanvasRefreshKey] = useState(0);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(
    initialWorkflowId,
  );
  const selectedWorkflow =
    availableWorkflows.find((workflow) => workflow.id === selectedWorkflowId) ??
    availableWorkflows[0];
  const activeWorkflowFolder = selectedWorkflow?.folder ?? "";
  const workflowNodes = selectedWorkflow?.nodes ?? [];
  const workflowEdges = selectedWorkflow?.edges ?? [];
  const [runtimeNodes, setRuntimeNodes] = useState<RuntimeNode[]>(() =>
    createRuntimeNodes(initialWorkflow?.nodes ?? []),
  );
  const [nodePositions, setNodePositions] = useState<CanvasNodePositions>(() =>
    getStoredWorkflowCanvasView(initialWorkflowId, initialWorkflow?.nodes ?? [])
      .positions,
  );
  const [canvasZoom, setCanvasZoom] = useState(
    () =>
      getStoredWorkflowCanvasView(initialWorkflowId, initialWorkflow?.nodes ?? [])
        .zoom,
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    null,
  );
  const [settingsNodeId, setSettingsNodeId] = useState<string | null>(null);
  const [copiedOutputNodeId, setCopiedOutputNodeId] = useState<string | null>(
    null,
  );
  const [workspacePanelOpen, setWorkspacePanelOpen] = useState(true);
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [dragState, setDragState] = useState<NodeDragState | null>(null);
  const controllersRef = useRef(new Map<string, AbortController>());
  const workflowCodeSignature = createWorkflowCodeSignature(
    selectedWorkflowId,
    workflowNodes,
    workflowEdges,
  );
  const workflowCodeSignatureRef = useRef(workflowCodeSignature);

  const selectedNode = selectedNodeId
    ? getNodeDefinition(selectedNodeId, workflowNodes)
    : undefined;
  const selectedRuntime = selectedNodeId
    ? getRuntimeNode(selectedNodeId, runtimeNodes)
    : undefined;
  const selectedInput = selectedNodeId
    ? resolveNodeInput(selectedNodeId, runtimeNodes, workflowNodes, workflowEdges)
    : "";
  const selectedSources = selectedNodeId
    ? resolveInputSources(
        selectedNodeId,
        runtimeNodes,
        workflowNodes,
        workflowEdges,
      )
    : [];
  const selectedIncoming = selectedNodeId
    ? getIncomingEdges(selectedNodeId, workflowEdges)
    : [];
  const selectedOutgoing = selectedNodeId
    ? getOutgoingEdges(selectedNodeId, workflowEdges)
    : [];
  const isRunning = runtimeNodes.some((node) => node.status === "streaming");
  const runningCount = runtimeNodes.filter(
    (node) => node.status === "streaming",
  ).length;
  const errorCount = runtimeNodes.filter((node) => node.status === "error")
    .length;
  const completedCount = runtimeNodes.filter(
    (node) => node.status === "complete",
  ).length;
  const progressValue =
    workflowNodes.length > 0
      ? Math.round((completedCount / workflowNodes.length) * 100)
      : 0;
  const hasWorkflowFolders = availableWorkflows.length > 0;
  const hasWorkflow = Boolean(selectedWorkflow && workflowNodes.length > 0);
  const debugPanelOpen = Boolean(selectedNode && selectedRuntime);
  const workflowDescription =
    selectedWorkflow?.description ??
    "Compose, inspect, and run graph-connected agent workflows.";
  const canvasBounds = useMemo(() => {
    const positionedNodes = workflowNodes
      .map((node) => nodePositions[node.id])
      .filter((position): position is WorkflowNodePosition => Boolean(position));
    const maxX = Math.max(
      ...positionedNodes.map((position) => position.x + NODE_CARD_WIDTH),
      MIN_CANVAS_WIDTH - CANVAS_PADDING,
    );
    const maxY = Math.max(
      ...positionedNodes.map((position) => position.y + NODE_CARD_HEIGHT),
      MIN_CANVAS_HEIGHT - CANVAS_PADDING,
    );

    return {
      width: Math.ceil(maxX + CANVAS_PADDING),
      height: Math.ceil(maxY + CANVAS_PADDING),
    };
  }, [nodePositions, workflowNodes]);
  const modelOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...workflowNodes.map((node) => node.defaultModel),
          ...workflowNodes.flatMap((node) =>
            node.api?.model ? [node.api.model] : [],
          ),
          ...runtimeNodes.map((node) => node.settings.model),
        ]),
      )
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [runtimeNodes, workflowNodes],
  );

  const settingsNode = useMemo(() => {
    if (!settingsNodeId) {
      return null;
    }

    const definition = getNodeDefinition(settingsNodeId, workflowNodes);
    const runtime = getRuntimeNode(settingsNodeId, runtimeNodes);

    return definition && runtime ? { definition, runtime } : null;
  }, [runtimeNodes, settingsNodeId, workflowNodes]);

  useEffect(() => {
    function handleWorkflowCatalogUpdate(nextWorkflows: WorkflowDefinition[]) {
      setAvailableWorkflows(nextWorkflows);

      if (!nextWorkflows.some((workflow) => workflow.id === selectedWorkflowId)) {
        setSelectedWorkflowId(nextWorkflows[0]?.id ?? "");
      }
    }

    workflowCatalogListeners.add(handleWorkflowCatalogUpdate);

    return () => {
      workflowCatalogListeners.delete(handleWorkflowCatalogUpdate);
    };
  }, [selectedWorkflowId]);

  useEffect(() => {
    if (workflowCodeSignatureRef.current === workflowCodeSignature) {
      return;
    }

    workflowCodeSignatureRef.current = workflowCodeSignature;
    abortRunningNodes();
    setRuntimeNodes((current) => {
      const currentById = new Map(current.map((node) => [node.id, node]));

      return createRuntimeNodes(workflowNodes).map(
        (node) => currentById.get(node.id) ?? node,
      );
    });
    setNodePositions((current) => {
      const storedPositions = getStoredWorkflowCanvasView(
        selectedWorkflowId,
        workflowNodes,
      ).positions;

      return Object.fromEntries(
        workflowNodes.map((node) => [
          node.id,
          current[node.id] ?? storedPositions[node.id],
        ]),
      );
    });
    setSelectedNodeId((current) =>
      current && workflowNodes.some((node) => node.id === current)
        ? current
        : null,
    );
    setSettingsNodeId((current) =>
      current && workflowNodes.some((node) => node.id === current)
        ? current
        : null,
    );
    setEvents((current) =>
      [createEvent("workflow", "abort", "Workflow code refreshed"), ...current]
        .slice(0, 12),
    );
  }, [selectedWorkflowId, workflowCodeSignature, workflowNodes]);

  useEffect(() => {
    if (!hasWorkflow) {
      return;
    }

    writeStoredCanvasView(selectedWorkflowId, {
      positions: nodePositions,
      zoom: canvasZoom,
    });
  }, [canvasZoom, hasWorkflow, nodePositions, selectedWorkflowId]);

  useEffect(() => {
    if (!dragState) {
      return;
    }

    const activeDrag = dragState;

    function updateDragPosition(clientX: number, clientY: number) {
      const deltaX = (clientX - activeDrag.startPointer.x) / canvasZoom;
      const deltaY = (clientY - activeDrag.startPointer.y) / canvasZoom;

      setNodePositions((current) => ({
        ...current,
        [activeDrag.nodeId]: {
          x: Math.max(0, Math.round(activeDrag.startNode.x + deltaX)),
          y: Math.max(0, Math.round(activeDrag.startNode.y + deltaY)),
        },
      }));
    }

    function handlePointerMove(event: PointerEvent) {
      if (event.pointerId !== activeDrag.pointerId) {
        return;
      }

      event.preventDefault();
      updateDragPosition(event.clientX, event.clientY);
    }

    function handlePointerEnd(event: PointerEvent) {
      if (event.pointerId === activeDrag.pointerId) {
        setDragState(null);
      }
    }

    function handleMouseMove(event: MouseEvent) {
      event.preventDefault();
      updateDragPosition(event.clientX, event.clientY);
    }

    function handleMouseEnd() {
      setDragState(null);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseEnd);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseEnd);
    };
  }, [canvasZoom, dragState]);

  function pushEvent(
    nodeId: string,
    type: WorkflowEvent["type"],
    message: string,
  ) {
    setEvents((current) =>
      [createEvent(nodeId, type, message), ...current].slice(0, 12),
    );
  }

  function updateRuntimeNode(
    nodeId: string,
    updater: (node: RuntimeNode) => RuntimeNode,
  ) {
    setRuntimeNodes((current) =>
      current.map((node) => (node.id === nodeId ? updater(node) : node)),
    );
  }

  function setInputMode(nodeId: string, inputMode: NodeInputMode) {
    updateRuntimeNode(nodeId, (node) => ({ ...node, inputMode }));
  }

  function setManualInput(nodeId: string, manualInput: string) {
    const definition = getNodeDefinition(nodeId, workflowNodes);

    updateRuntimeNode(nodeId, (node) => {
      if (definition && isInputNode(definition)) {
        return {
          ...node,
          manualInput,
          output: manualInput,
          status: "idle",
          elapsedMs: undefined,
        };
      }

      return { ...node, manualInput };
    });
  }

  function setInputFormValue(
    nodeId: string,
    form: WorkflowInputForm,
    fieldName: string,
    fieldValue: string,
  ) {
    const runtime = getRuntimeNode(nodeId, runtimeNodes);

    setManualInput(
      nodeId,
      writeFormValues(runtime?.manualInput ?? "", fieldName, fieldValue, form.fields),
    );
  }

  async function copyOutput(nodeId: string, output: string) {
    if (!output) {
      return;
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(output);
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = output;
        textArea.setAttribute("readonly", "");
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.append(textArea);
        textArea.select();
        document.execCommand("copy");
        textArea.remove();
      }

      setCopiedOutputNodeId(nodeId);
      window.setTimeout(() => {
        setCopiedOutputNodeId((current) =>
          current === nodeId ? null : current,
        );
      }, 1400);
    } catch {
      pushEvent(nodeId, "error", "Could not copy output to clipboard");
    }
  }

  function abortRunningNodes() {
    controllersRef.current.forEach((controller) => controller.abort());
    controllersRef.current.clear();
  }

  function switchWorkflow(workflowId: string) {
    const nextWorkflow = availableWorkflows.find(
      (workflow) => workflow.id === workflowId,
    );
    const nextNodes = nextWorkflow?.nodes ?? [];
    const nextEdges = nextWorkflow?.edges ?? [];
    const nextCanvasView = getStoredWorkflowCanvasView(workflowId, nextNodes);

    abortRunningNodes();
    workflowCodeSignatureRef.current = createWorkflowCodeSignature(
      workflowId,
      nextNodes,
      nextEdges,
    );
    setSelectedWorkflowId(workflowId);
    setRuntimeNodes(createRuntimeNodes(nextNodes));
    setNodePositions(nextCanvasView.positions);
    setCanvasZoom(nextCanvasView.zoom);
    setSelectedNodeId(null);
    setSettingsNodeId(null);
    setEvents([]);
  }

  function refreshWorkflowCode() {
    abortRunningNodes();
    setAvailableWorkflows(latestWorkflowFolders);

    const nextWorkflow =
      latestWorkflowFolders.find(
        (workflow) => workflow.id === selectedWorkflowId,
      ) ?? latestWorkflowFolders[0];

    if (!nextWorkflow) {
      setSelectedWorkflowId("");
      setRuntimeNodes([]);
      setNodePositions({});
      setSelectedNodeId(null);
      setSettingsNodeId(null);
      setEvents([]);
      setCanvasRefreshKey((current) => current + 1);
      return;
    }

    const nextCanvasView = getStoredWorkflowCanvasView(
      nextWorkflow.id,
      nextWorkflow.nodes,
    );

    workflowCodeSignatureRef.current = createWorkflowCodeSignature(
      nextWorkflow.id,
      nextWorkflow.nodes,
      nextWorkflow.edges,
    );
    setSelectedWorkflowId(nextWorkflow.id);
    setRuntimeNodes(createRuntimeNodes(nextWorkflow.nodes));
    setNodePositions(nextCanvasView.positions);
    setCanvasZoom(nextCanvasView.zoom);
    setSelectedNodeId(null);
    setSettingsNodeId(null);
    setEvents((current) =>
      [createEvent("workflow", "abort", "Workflow files refreshed"), ...current]
        .slice(0, 12),
    );
    setCanvasRefreshKey((current) => current + 1);
  }

  function resetOutputs() {
    abortRunningNodes();
    setRuntimeNodes((current) =>
      current.map((node) => {
        const definition = getNodeDefinition(node.id, workflowNodes);

        return {
          ...node,
          output: definition && isInputNode(definition) ? node.manualInput : "",
          status: "idle",
          error: undefined,
          elapsedMs: undefined,
        };
      }),
    );
    pushEvent("workflow", "abort", "Workflow reset");
  }

  function stopNode(nodeId: string) {
    controllersRef.current.get(nodeId)?.abort();
    controllersRef.current.delete(nodeId);
  }

  async function runNodeById(nodeId: string, inputOverride?: string) {
    const definition = getNodeDefinition(nodeId, workflowNodes);
    const runtime = getRuntimeNode(nodeId, runtimeNodes);

    if (!definition || !runtime || runtime.status === "streaming") {
      return { ok: false, output: "" };
    }

    const controller = new AbortController();
    const startedAt = performance.now();
    const input =
      inputOverride ??
      resolveNodeInput(nodeId, runtimeNodes, workflowNodes, workflowEdges);
    let output = "";
    controllersRef.current.set(nodeId, controller);
    pushEvent(nodeId, "start", `${definition.title} started`);

    if (isInputNode(definition) || isResultNode(definition)) {
      const elapsedMs = Math.round(performance.now() - startedAt);
      const output = isInputNode(definition) ? runtime.manualInput : input;

      setRuntimeNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                output,
                status: "complete",
                error: undefined,
                elapsedMs,
              }
            : node,
        ),
      );
      controllersRef.current.delete(nodeId);
      pushEvent(nodeId, "complete", `${definition.title} completed`);
      return { ok: true, output };
    }

    if (isToolNode(definition)) {
      if (!definition.runTool) {
        controllersRef.current.delete(nodeId);
        const message = `${definition.title} has no tool runner configured.`;
        updateRuntimeNode(nodeId, (node) => ({
          ...node,
          status: "error",
          error: message,
        }));
        pushEvent(nodeId, "error", `${definition.title} errored`);
        return { ok: false, output: "" };
      }

      setRuntimeNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                output: "",
                status: "streaming",
                error: undefined,
                elapsedMs: undefined,
              }
            : node,
        ),
      );

      try {
        output = await definition.runTool(input, {
          signal: controller.signal,
        });

        const elapsedMs = Math.round(performance.now() - startedAt);
        setRuntimeNodes((current) =>
          current.map((node) =>
            node.id === nodeId
              ? {
                  ...node,
                  output,
                  status: "complete",
                  elapsedMs,
                }
              : node,
          ),
        );
        pushEvent(nodeId, "complete", `${definition.title} completed`);
        return { ok: true, output };
      } catch (error) {
        const aborted =
          error instanceof DOMException && error.name === "AbortError";
        setRuntimeNodes((current) =>
          current.map((node) =>
            node.id === nodeId
              ? {
                  ...node,
                  status: aborted ? "idle" : "error",
                  error: aborted
                    ? undefined
                    : error instanceof Error
                      ? error.message
                      : "Unknown tool error",
                }
              : node,
          ),
        );
        pushEvent(
          nodeId,
          aborted ? "abort" : "error",
          aborted
            ? `${definition.title} stopped`
            : `${definition.title} errored`,
        );
        return { ok: false, output };
      } finally {
        controllersRef.current.delete(nodeId);
      }
    }

    setRuntimeNodes((current) =>
      current.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              output: "",
              status: "streaming",
              error: undefined,
              elapsedMs: undefined,
            }
          : node,
      ),
    );

    try {
      await streamNode(definition, {
        input,
        systemPrompt: runtime.systemPrompt,
        settings: runtime.settings,
        signal: controller.signal,
        onChunk: (chunk) => {
          output += chunk;
          setRuntimeNodes((current) =>
            current.map((node) =>
              node.id === nodeId
                ? {
                    ...node,
                    output: node.output + chunk,
                  }
                : node,
            ),
          );
        },
      });

      const elapsedMs = Math.round(performance.now() - startedAt);
      setRuntimeNodes((current) =>
        current.map((node) =>
          node.id === nodeId ? { ...node, status: "complete", elapsedMs } : node,
        ),
      );
      pushEvent(nodeId, "complete", `${definition.title} completed`);
      return { ok: true, output };
    } catch (error) {
      const aborted =
        error instanceof DOMException && error.name === "AbortError";
      setRuntimeNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                status: aborted ? "idle" : "error",
                error: aborted
                  ? undefined
                  : error instanceof Error
                    ? error.message
                    : "Unknown run error",
              }
            : node,
        ),
      );
      pushEvent(
        nodeId,
        aborted ? "abort" : "error",
        aborted ? `${definition.title} stopped` : `${definition.title} errored`,
      );
      return { ok: false, output };
    } finally {
      controllersRef.current.delete(nodeId);
    }
  }

  async function runWorkflow() {
    const outputs: Record<string, string> = {};

    for (const definition of getExecutionPlan(workflowNodes, workflowEdges)) {
      const runtime = getRuntimeNode(definition.id, runtimeNodes);
      const inputOverride =
        runtime?.inputMode === "connected"
          ? resolveNodeInput(
              definition.id,
              runtimeNodes,
              workflowNodes,
              workflowEdges,
              outputs,
            )
          : undefined;
      const result = await runNodeById(definition.id, inputOverride);

      if (!result.ok) {
        break;
      }

      outputs[definition.id] = result.output;
    }
  }

  function applySettings(nodeId: string, draft: ApiDraft) {
    updateRuntimeNode(nodeId, (node) => ({
      ...node,
      systemPrompt: draft.systemPrompt,
      settings: {
        mode: draft.mode,
        endpoint: draft.endpoint,
        apiKey: draft.apiKey,
        model: draft.model,
        temperature: draft.temperature,
        stream: draft.stream,
      },
    }));

    setSettingsNodeId(null);
  }

  function zoomCanvas(delta: number) {
    setCanvasZoom((current) =>
      clamp(
        Number((current + delta).toFixed(2)),
        MIN_CANVAS_ZOOM,
        MAX_CANVAS_ZOOM,
      ),
    );
  }

  function resetCanvasView() {
    const positions = createCanvasPositions(workflowNodes);

    setNodePositions(positions);
    setCanvasZoom(1);
    writeStoredCanvasView(selectedWorkflowId, {
      positions,
      zoom: 1,
    });
  }

  function startNodeDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
  ) {
    const startNode = nodePositions[nodeId];

    if (!startNode) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragState({
      nodeId,
      pointerId: event.pointerId,
      startNode,
      startPointer: { x: event.clientX, y: event.clientY },
    });
    setSelectedNodeId(nodeId);
  }

  function dragNode(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
  }

  function stopNodeDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    setDragState(null);
  }

  return (
    <div className="app-shell">
      <datalist id="llm-model-options">
        {modelOptions.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Workflow size={20} />
          </span>
          <div>
            <h1>N2N Flow</h1>
            <p>Workflow operations studio</p>
          </div>
        </div>
        <div className="topbar-actions">
          {hasWorkflowFolders && (
            <label className="workflow-picker">
              <span>Workflow</span>
              <select
                value={selectedWorkflowId}
                onChange={(event) => switchWorkflow(event.target.value)}
                disabled={isRunning}
              >
                {availableWorkflows.map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>
                    {workflow.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="run-meter" aria-label="Workflow progress">
            <div>
              <span>{completedCount}</span>
              <small>of {workflowNodes.length}</small>
            </div>
            <div className="run-progress" aria-hidden="true">
              <span style={{ width: `${progressValue}%` }} />
            </div>
          </div>
          <button
            className="button secondary"
            onClick={resetOutputs}
            disabled={isRunning || !hasWorkflow}
            type="button"
          >
            <RefreshCw size={16} />
            Reset
          </button>
          <button
            className="button secondary"
            onClick={refreshWorkflowCode}
            disabled={isRunning}
            title="Reload workflow code"
            type="button"
          >
            <RefreshCw size={16} />
            Refresh Workflows
          </button>
          <button
            className="button primary"
            onClick={runWorkflow}
            disabled={isRunning || !hasWorkflow}
            type="button"
          >
            {isRunning ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Play size={16} />
            )}
            Run Graph
          </button>
        </div>
      </header>

      {!hasWorkflow ? (
        <EmptyWorkflowPage
          hasWorkflowFolders={hasWorkflowFolders}
          selectedFolder={selectedWorkflow?.folder}
        />
      ) : (
        <main
          className={classNames(
            "workspace",
            !workspacePanelOpen && "workspace-left-collapsed",
            !debugPanelOpen && "workspace-right-collapsed",
          )}
        >
          {workspacePanelOpen && (
            <aside className="left-rail">
              <div className="rail-section">
                <div className="rail-title panel-title">
                  <span>
                    <Workflow size={16} />
                    Workspace
                  </span>
                  <button
                    className="icon-button compact"
                    onClick={() => setWorkspacePanelOpen(false)}
                    title="Hide workspace panel"
                    type="button"
                  >
                    <PanelLeftClose size={16} />
                  </button>
                </div>
                <div className="workflow-card">
                  <strong>{selectedWorkflow?.name ?? "Workflow"}</strong>
                  <p>{workflowDescription}</p>
                  <div className="workflow-stats">
                    <span>
                      <b>{workflowNodes.length}</b>
                      Nodes
                    </span>
                    <span>
                      <b>{workflowEdges.length}</b>
                      Edges
                    </span>
                    <span>
                      <b>{progressValue}%</b>
                      Done
                    </span>
                  </div>
                </div>
              </div>

              <div className="rail-section">
                <div className="rail-title">
                  <FileCode2 size={16} />
                  Code & Runtime
                </div>
                <button
                  className={classNames("file-pill", selectedNodeId === null && "active")}
                  onClick={() => setSelectedNodeId(null)}
                  type="button"
                >
                  <Route size={14} />
                  {`src/workflows/${activeWorkflowFolder}/main.ts`}
                </button>
                {workflowNodes.map((node) => (
                  <button
                    className={classNames(
                      "file-pill",
                      selectedNodeId === node.id && "active",
                    )}
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    type="button"
                  >
                    <Braces size={14} />
                    {getNodeFileLabel(node, activeWorkflowFolder)}
                  </button>
                ))}
              </div>

              <div className="rail-section">
                <div className="rail-title">
                  <Cable size={16} />
                  Connections
                </div>
                <div className="connection-list">
                  {workflowEdges.map((edge) => {
                    const from = getNodeDefinition(edge.from, workflowNodes);
                    const to = getNodeDefinition(edge.to, workflowNodes);

                    return (
                      <button
                        className="connection-row"
                        key={edge.id}
                        onClick={() => setSelectedNodeId(edge.to)}
                        type="button"
                      >
                        <span>{from?.title ?? edge.from}</span>
                        <span className="connection-arrow">
                          <ArrowRight size={13} />
                        </span>
                        <strong>{to?.title ?? edge.to}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rail-section">
                <div className="rail-title">
                  <Bug size={16} />
                  Events
                </div>
                <div className="event-list">
                  {events.length === 0 ? (
                    <p className="muted">No runs yet.</p>
                  ) : (
                    events.map((event) => (
                      <div className="event-row" key={event.id}>
                        <span className={classNames("event-dot", event.type)} />
                        <div>
                          <strong>{event.message}</strong>
                          <small>{event.time}</small>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </aside>
          )}

          {!workspacePanelOpen && (
            <aside
              aria-label="Workspace panel collapsed"
              className="left-rail-collapsed"
            >
              <button
                className="icon-button compact"
                onClick={() => setWorkspacePanelOpen(true)}
                title="Show workspace panel"
                type="button"
              >
                <PanelLeftOpen size={16} />
              </button>
            </aside>
          )}

          <section
            className="canvas-wrap"
            aria-label="Workflow canvas"
            key={canvasRefreshKey}
          >
            <div className="canvas-toolbar">
              <div className="canvas-heading">
                <span className="eyebrow">Workflow Canvas</span>
                <h2>{selectedWorkflow?.name ?? "Graph-defined agent chain"}</h2>
                <p>{workflowDescription}</p>
              </div>
              <div className="canvas-toolbar-actions">
                <div className="canvas-status-grid" aria-label="Workflow status">
                  <div>
                    <span>Running</span>
                    <strong>{runningCount}</strong>
                  </div>
                  <div>
                    <span>Complete</span>
                    <strong>{completedCount}</strong>
                  </div>
                  <div>
                    <span>Errors</span>
                    <strong>{errorCount}</strong>
                  </div>
                </div>
                <div className="zoom-controls" aria-label="Canvas zoom">
                  <button
                    className="icon-button compact"
                    onClick={() => zoomCanvas(-CANVAS_ZOOM_STEP)}
                    title="Zoom out"
                    type="button"
                  >
                    <ZoomOut size={15} />
                  </button>
                  <span>{Math.round(canvasZoom * 100)}%</span>
                  <button
                    className="icon-button compact"
                    onClick={() => zoomCanvas(CANVAS_ZOOM_STEP)}
                    title="Zoom in"
                    type="button"
                  >
                    <ZoomIn size={15} />
                  </button>
                  <button
                    className="button secondary reset-view-button"
                    onClick={resetCanvasView}
                    type="button"
                  >
                    <RefreshCw size={15} />
                    Reset View
                  </button>
                </div>
              </div>
            </div>

            <div className="node-lane">
              <div
                className="canvas-scaled-space"
                style={{
                  width: canvasBounds.width * canvasZoom,
                  height: canvasBounds.height * canvasZoom,
                }}
              >
                <div
                  className="canvas-surface"
                  onClick={() => setSelectedNodeId(null)}
                  style={{
                    width: canvasBounds.width,
                    height: canvasBounds.height,
                    transform: `scale(${canvasZoom})`,
                  }}
                >
                  <svg
                    aria-hidden="true"
                    className="canvas-edges"
                    viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
                  >
                    <defs>
                      <marker
                        id="canvas-arrow"
                        markerHeight="10"
                        markerUnits="strokeWidth"
                        markerWidth="10"
                        orient="auto"
                        refX="9"
                        refY="5"
                      >
                        <path d="M 0 0 L 10 5 L 0 10 z" />
                      </marker>
                      <marker
                        id="canvas-arrow-active"
                        markerHeight="10"
                        markerUnits="strokeWidth"
                        markerWidth="10"
                        orient="auto"
                        refX="9"
                        refY="5"
                      >
                        <path d="M 0 0 L 10 5 L 0 10 z" />
                      </marker>
                    </defs>
                    {workflowEdges.map((edge) => {
                      const fromPosition = nodePositions[edge.from];
                      const toPosition = nodePositions[edge.to];

                      if (!fromPosition || !toPosition) {
                        return null;
                      }

                      const startX = fromPosition.x + NODE_CARD_WIDTH;
                      const startY = fromPosition.y + NODE_CARD_HEIGHT / 2;
                      const endX = toPosition.x;
                      const endY = toPosition.y + NODE_CARD_HEIGHT / 2;
                      const controlOffset = Math.max(
                        120,
                        Math.abs(endX - startX) * 0.45,
                      );
                      const active =
                        selectedNodeId === edge.from || selectedNodeId === edge.to;
                      const path = `M ${startX} ${startY} C ${
                        startX + controlOffset
                      } ${startY}, ${endX - controlOffset} ${endY}, ${endX} ${endY}`;
                      const labelX = startX + (endX - startX) / 2;
                      const labelY = startY + (endY - startY) / 2 - 14;
                      const labelWidth = edge.label
                        ? Math.max(46, edge.label.length * 7 + 18)
                        : 0;

                      return (
                        <g
                          className={classNames("canvas-edge", active && "active")}
                          key={edge.id}
                        >
                          <path
                            className="canvas-edge-path"
                            d={path}
                            markerEnd={
                              active
                                ? "url(#canvas-arrow-active)"
                                : "url(#canvas-arrow)"
                            }
                          />
                          {edge.label && (
                            <g className="canvas-edge-label">
                              <rect
                                height="22"
                                rx="6"
                                width={labelWidth}
                                x={labelX - labelWidth / 2}
                                y={labelY - 14}
                              />
                              <text x={labelX} y={labelY}>
                                {edge.label}
                              </text>
                            </g>
                          )}
                        </g>
                      );
                    })}
                  </svg>

                  {workflowNodes.map((node) => {
                    const runtime = getRuntimeNode(node.id, runtimeNodes);
                    const incoming = getIncomingEdges(node.id, workflowEdges);
                    const outgoing = getOutgoingEdges(node.id, workflowEdges);
                    const input = resolveNodeInput(
                      node.id,
                      runtimeNodes,
                      workflowNodes,
                      workflowEdges,
                    );
                    const sources = resolveInputSources(
                      node.id,
                      runtimeNodes,
                      workflowNodes,
                      workflowEdges,
                    );

                    if (!runtime) {
                      return null;
                    }

                    const selected = selectedNodeId === node.id;
                    const streaming = runtime.status === "streaming";
                    const inputNode = isInputNode(node);
                    const llmNode = isLlmNode(node);
                    const resultNode = isResultNode(node);
                    const hasConnectedInputs = incoming.length > 0;
                    const nodeIndex = workflowNodes.findIndex(
                      (item) => item.id === node.id,
                    );
                    const position = nodePositions[node.id] ?? {
                      x: CANVAS_PADDING + nodeIndex * NODE_X_STEP,
                      y: CANVAS_PADDING,
                    };

                    return (
                      <article
                        className={classNames(
                          "node-card",
                          inputNode && "input-node",
                          resultNode && "result-node",
                          incoming.length > 1 && "merge-node",
                          outgoing.length > 1 && "branch-node",
                          selected && "selected",
                          streaming && "disabled",
                        )}
                        key={node.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedNodeId(node.id);
                        }}
                        style={{
                          left: position.x,
                          top: position.y,
                        }}
                      >
                        <div className="node-header">
                          <div>
                            <div className="node-kicker">
                              Step {nodeIndex + 1}
                              <span>{getNodeFileLabel(node, activeWorkflowFolder)}</span>
                            </div>
                            <h3>{node.title}</h3>
                          </div>
                          <div className="node-header-actions">
                            <button
                              aria-label={`Move ${node.title}`}
                              className="icon-button compact node-drag-button"
                              onClick={(event) => event.stopPropagation()}
                              onPointerCancel={stopNodeDrag}
                              onPointerDown={(event) =>
                                startNodeDrag(event, node.id)
                              }
                              onPointerMove={dragNode}
                              onPointerUp={stopNodeDrag}
                              title="Move node"
                              type="button"
                            >
                              <Move size={15} />
                            </button>
                            <span
                              className={classNames("status-pill", runtime.status)}
                            >
                              {runtime.status === "streaming" && (
                                <LoaderCircle className="spin" size={14} />
                              )}
                              {runtime.status === "complete" && <Check size={14} />}
                              {runtime.status === "error" && (
                                <AlertTriangle size={14} />
                              )}
                              {runtime.status}
                            </span>
                          </div>
                        </div>

                        <p className="node-role">{node.role}</p>

                    <div className="node-badges">
                      <span>{getNodeKind(node)}</span>
                      <span>
                        <GitBranch size={13} />
                        In {incoming.length}
                      </span>
                      <span>
                        <Cable size={13} />
                        Out {outgoing.length}
                      </span>
                    </div>

                    {llmNode && (
                      <div className="control-row">
                        <label>
                          LLM model
                          <input
                            list="llm-model-options"
                            value={runtime.settings.model}
                            onChange={(event) =>
                              updateRuntimeNode(node.id, (current) => ({
                                ...current,
                                settings: {
                                  ...current.settings,
                                  model: event.target.value,
                                },
                              }))
                            }
                            disabled={streaming}
                          />
                        </label>
                        <div className="segmented" aria-label="Input mode">
                          <button
                            className={
                              runtime.inputMode === "manual" ? "active" : ""
                            }
                            onClick={() => setInputMode(node.id, "manual")}
                            disabled={streaming}
                            type="button"
                          >
                            Manual
                          </button>
                          <button
                            className={
                              runtime.inputMode === "connected" ? "active" : ""
                            }
                            onClick={() => setInputMode(node.id, "connected")}
                            disabled={streaming || !hasConnectedInputs}
                            type="button"
                          >
                            Graph
                          </button>
                        </div>
                      </div>
                    )}

                    {inputNode && node.inputForm ? (
                      <InputNodeForm
                        form={node.inputForm}
                        value={runtime.manualInput}
                        onChange={(fieldName, fieldValue) =>
                          setInputFormValue(
                            node.id,
                            node.inputForm as WorkflowInputForm,
                            fieldName,
                            fieldValue,
                          )
                        }
                        disabled={streaming}
                      />
                    ) : inputNode ? (
                      <label className="stacked-label">
                        Starting input
                        <textarea
                          value={runtime.manualInput}
                          onChange={(event) =>
                            setManualInput(node.id, event.target.value)
                          }
                          disabled={streaming}
                        />
                      </label>
                    ) : resultNode ? (
                      <div className="debug-block">
                        <div className="debug-label">Collected result</div>
                        <pre>{input || "Waiting for terminal node output."}</pre>
                      </div>
                    ) : runtime.inputMode === "manual" || !hasConnectedInputs ? (
                      <label className="stacked-label">
                        Input
                        <textarea
                          value={runtime.manualInput}
                          onChange={(event) =>
                            setManualInput(node.id, event.target.value)
                          }
                          disabled={streaming}
                        />
                      </label>
                    ) : (
                      <div className="debug-block">
                        <div className="debug-label">Merged input</div>
                        <pre>{input || "Waiting for connected node output."}</pre>
                      </div>
                    )}

                    {sources.length > 0 && (
                      <div className="source-list">
                        {sources.map((source) => (
                          <span className="source-chip" key={source.edgeId}>
                            {source.title}
                            {source.edgeLabel ? ` / ${source.edgeLabel}` : ""}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="debug-block output-block">
                      <div className="debug-label">
                        <span>Output</span>
                        <button
                          aria-label={`Copy ${node.title} output`}
                          className={classNames(
                            "icon-button compact copy-output-button",
                            copiedOutputNodeId === node.id && "copied",
                          )}
                          disabled={!runtime.output}
                          onClick={(event) => {
                            event.stopPropagation();
                            void copyOutput(node.id, runtime.output);
                          }}
                          title={
                            copiedOutputNodeId === node.id
                              ? "Copied"
                              : "Copy output"
                          }
                          type="button"
                        >
                          {copiedOutputNodeId === node.id ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                      </div>
                      <pre>{runtime.output || "No output yet."}</pre>
                    </div>

                    {runtime.error && (
                      <div className="error-line">{runtime.error}</div>
                    )}

                    <footer className="node-actions">
                      {llmNode ? (
                        <button
                          className="icon-button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSettingsNodeId(node.id);
                          }}
                          title="API settings"
                          type="button"
                        >
                          <Settings2 size={16} />
                        </button>
                      ) : (
                        <span />
                      )}
                      {streaming ? (
                        <button
                          className="button danger"
                          onClick={(event) => {
                            event.stopPropagation();
                            stopNode(node.id);
                          }}
                          type="button"
                        >
                          <CircleStop size={16} />
                          Stop
                        </button>
                      ) : (
                        <button
                          className="button secondary"
                          onClick={(event) => {
                            event.stopPropagation();
                            void runNodeById(node.id);
                          }}
                          type="button"
                        >
                          <Play size={16} />
                          {getRunButtonLabel(node)}
                        </button>
                      )}
                    </footer>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {selectedNode && selectedRuntime && (
          <aside className="inspector">
              <>
                <div className="inspector-head">
                  <span className="eyebrow">Debug</span>
                  <h2>{selectedNode.title}</h2>
                </div>

                <div className="metric-grid">
                  <div>
                    <span>Type</span>
                    <strong>{getNodeKind(selectedNode)}</strong>
                  </div>
                  {isLlmNode(selectedNode) && (
                    <>
                      <div>
                        <span>Mode</span>
                        <strong>{selectedRuntime.settings.mode}</strong>
                      </div>
                      <div>
                        <span>Model</span>
                        <strong>{selectedRuntime.settings.model}</strong>
                      </div>
                    </>
                  )}
                  <div>
                    <span>Latency</span>
                    <strong>
                      {selectedRuntime.elapsedMs
                        ? `${selectedRuntime.elapsedMs}ms`
                        : "--"}
                    </strong>
                  </div>
                  <div>
                    <span>Incoming</span>
                    <strong>{selectedIncoming.length}</strong>
                  </div>
                  <div>
                    <span>Outgoing</span>
                    <strong>{selectedOutgoing.length}</strong>
                  </div>
                </div>

                <div className="inspector-section">
                  <div className="debug-label standalone">Sources</div>
                  <div className="source-list roomy">
                    {selectedSources.length === 0 ? (
                      <span className="source-chip empty">Manual entry</span>
                    ) : (
                      selectedSources.map((source) => (
                        <span className="source-chip" key={source.edgeId}>
                          {source.title}
                          {source.edgeLabel ? ` / ${source.edgeLabel}` : ""}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {isLlmNode(selectedNode) && (
                  <label className="stacked-label inspector-label">
                    System prompt
                    <textarea
                      value={selectedRuntime.systemPrompt}
                      onChange={(event) =>
                        updateRuntimeNode(selectedNode.id, (node) => ({
                          ...node,
                          systemPrompt: event.target.value,
                        }))
                      }
                      disabled={selectedRuntime.status === "streaming"}
                    />
                  </label>
                )}

                <div className="debug-block inspector-block">
                  <div className="debug-label">Resolved input</div>
                  <pre>{selectedInput || "No input resolved."}</pre>
                </div>

                {isLlmNode(selectedNode) && (
                  <>
                    <div className="debug-block inspector-block">
                      <div className="debug-label">Prompt preview</div>
                      <pre>{selectedNode.buildPrompt(selectedInput)}</pre>
                    </div>

                    <button
                      className="button primary wide"
                      onClick={() => setSettingsNodeId(selectedNode.id)}
                      disabled={selectedRuntime.status === "streaming"}
                      type="button"
                    >
                      <Settings2 size={16} />
                      API Call
                    </button>
                  </>
                )}
              </>
          </aside>
          )}
        </main>
      )}

      {settingsNode && (
        <ApiSettingsDialog
          key={settingsNode.definition.id}
          modelOptionsId="llm-model-options"
          nodeTitle={settingsNode.definition.title}
          draft={{
            ...settingsNode.runtime.settings,
            systemPrompt: settingsNode.runtime.systemPrompt,
          }}
          onCancel={() => setSettingsNodeId(null)}
          onSave={(draft) => applySettings(settingsNode.definition.id, draft)}
        />
      )}
    </div>
  );
}

function InputNodeForm(props: {
  form: WorkflowInputForm;
  value: string;
  onChange: (fieldName: string, fieldValue: string) => void;
  disabled: boolean;
}) {
  const values = readFormValues(props.value);

  return (
    <div className="input-form">
      {props.form.fields.map((field) => (
        <label className="stacked-label" key={field.name}>
          {field.label}
          {field.type === "textarea" ? (
            <textarea
              value={values[field.name] ?? ""}
              onChange={(event) => props.onChange(field.name, event.target.value)}
              disabled={props.disabled}
              placeholder={field.placeholder}
              required={field.required}
            />
          ) : field.type === "select" ? (
            <select
              value={values[field.name] ?? field.options?.[0]?.value ?? ""}
              onChange={(event) => props.onChange(field.name, event.target.value)}
              disabled={props.disabled}
              required={field.required}
            >
              {field.options?.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={field.type ?? "text"}
              value={values[field.name] ?? ""}
              onChange={(event) => props.onChange(field.name, event.target.value)}
              disabled={props.disabled}
              placeholder={field.placeholder}
              required={field.required}
            />
          )}
          {field.helperText && <span className="field-help">{field.helperText}</span>}
        </label>
      ))}
    </div>
  );
}

function EmptyWorkflowPage(props: {
  hasWorkflowFolders: boolean;
  selectedFolder?: string;
}) {
  const title = props.hasWorkflowFolders
    ? "Selected workflow has no nodes"
    : "No workflow folders found";
  const message = props.hasWorkflowFolders
    ? `The "${props.selectedFolder}" folder is loaded, but it has no registered nodes.`
    : "Create a folder with a main.ts workflow module and the studio will load it automatically.";

  return (
    <main className="empty-workspace">
      <section className="empty-panel">
        <span className="empty-icon">
          <Workflow size={30} />
        </span>
        <span className="eyebrow">No Workflow Loaded</span>
        <h2>{title}</h2>
        <p>
          {message} The app shell no longer imports a fixed workflow path, so an
          empty workflow area stays on this page instead of failing at startup.
        </p>
        <div className="empty-grid">
          <div>
            <strong>Nodes</strong>
            <span>src/workflows/name/nodes/*.ts</span>
          </div>
          <div>
            <strong>Edges</strong>
            <span>export workflow in main.ts</span>
          </div>
          <div>
            <strong>Switch</strong>
            <span>Use the folder picker after one is found</span>
          </div>
        </div>
      </section>
    </main>
  );
}

function ApiSettingsDialog(props: {
  nodeTitle: string;
  modelOptionsId: string;
  draft: ApiDraft;
  onCancel: () => void;
  onSave: (draft: ApiDraft) => void;
}) {
  const [draft, setDraft] = useState(props.draft);

  function update<K extends keyof ApiDraft>(key: K, value: ApiDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section
        aria-labelledby="api-settings-title"
        className="modal"
        role="dialog"
      >
        <header className="modal-header">
          <div>
            <span className="eyebrow">API Call</span>
            <h2 id="api-settings-title">{props.nodeTitle}</h2>
          </div>
          <button
            className="icon-button"
            onClick={props.onCancel}
            title="Close"
            type="button"
          >
            <X size={18} />
          </button>
        </header>

        <div className="form-grid">
          <label>
            Mode
            <select
              value={draft.mode}
              onChange={(event) =>
                update("mode", event.target.value as ApiDraft["mode"])
              }
            >
              <option value="mock">Mock stream</option>
              <option value="openai-compatible">OpenAI-compatible</option>
            </select>
          </label>
          <label>
            Model
            <input
              list={props.modelOptionsId}
              value={draft.model}
              onChange={(event) => update("model", event.target.value)}
            />
          </label>
          <label>
            Endpoint
            <input
              value={draft.endpoint}
              onChange={(event) => update("endpoint", event.target.value)}
            />
          </label>
          <label>
            API key
            <input
              value={draft.apiKey}
              onChange={(event) => update("apiKey", event.target.value)}
              placeholder="Stored in this browser session"
              type="password"
            />
          </label>
          <label>
            Temperature
            <input
              max="1"
              min="0"
              step="0.05"
              type="number"
              value={draft.temperature}
              onChange={(event) =>
                update("temperature", Number(event.target.value))
              }
            />
          </label>
          <label className="checkbox-row">
            <input
              checked={draft.stream}
              onChange={(event) => update("stream", event.target.checked)}
              type="checkbox"
            />
            Stream response
          </label>
        </div>

        <label className="stacked-label">
          System prompt
          <textarea
            className="tall"
            value={draft.systemPrompt}
            onChange={(event) => update("systemPrompt", event.target.value)}
          />
        </label>

        <footer className="modal-actions">
          <button
            className="button secondary"
            onClick={props.onCancel}
            type="button"
          >
            Cancel
          </button>
          <button
            className="button primary"
            onClick={() => props.onSave(draft)}
            type="button"
          >
            <Sparkles size={16} />
            Save
          </button>
        </footer>
      </section>
    </div>
  );
}
