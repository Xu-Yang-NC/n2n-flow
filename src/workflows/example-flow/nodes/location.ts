import type { WorkflowNodeDefinition } from "../../../engine/types";

export const locationNode: WorkflowNodeDefinition = {
  id: "location",
  kind: "input",
  title: "Location Input",
  role: "Provide the destination that the travel workflow should plan around.",
  file: "src/workflows/example-flow/nodes/location.ts",
  defaultModel: "",
  defaultInputMode: "manual",
  manualInput: "Kyoto, Japan",
  systemPrompt: "",
  position: { x: 0, y: 0.5 },
  buildPrompt: (input) => input,
};
