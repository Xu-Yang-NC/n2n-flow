import type { ApiCallSettings } from "../../../engine/types";
import { workflowLocalEnv } from "virtual:workflow-local-env";

export const realExampleModel = "gemma-4-e4b";

export const realExampleApi = {
  mode: "openai-compatible",
  endpoint: "http://localhost:1234/v1/chat/completions",
  apiKey: workflowLocalEnv["example-flow"]?.LLM_TOKEN ?? "",
  model: realExampleModel,
  temperature: 0.35,
  stream: true,
} satisfies Partial<ApiCallSettings>;

export function currentDateContext() {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "full",
  }).format(new Date());
}
