import type { ApiCallSettings, WorkflowNodeDefinition } from "./types";

export const defaultApiSettings: ApiCallSettings = {
  mode: "mock",
  endpoint: "https://api.openai.com/v1/chat/completions",
  apiKey: "",
  model: "gpt-4.1-mini",
  temperature: 0.3,
  stream: true,
};

export function createNodeApiSettings(
  node: WorkflowNodeDefinition,
): ApiCallSettings {
  return {
    ...defaultApiSettings,
    ...node.api,
    model: node.api?.model ?? node.defaultModel ?? defaultApiSettings.model,
  };
}
