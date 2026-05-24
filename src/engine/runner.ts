import type { ApiCallSettings, WorkflowNodeDefinition } from "./types";

type StreamNodeOptions = {
  input: string;
  systemPrompt: string;
  settings: ApiCallSettings;
  signal: AbortSignal;
  onChunk: (chunk: string) => void;
};

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(resolve, ms);

    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timeout);
        reject(new DOMException("Run aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

async function runMockStream(
  node: WorkflowNodeDefinition,
  input: string,
  systemPrompt: string,
  settings: ApiCallSettings,
  signal: AbortSignal,
  onChunk: (chunk: string) => void,
) {
  const prompt = node.buildPrompt(input);
  const chunks = [
    `${node.title} using ${settings.model}\n\n`,
    `System:\n${systemPrompt}\n\n`,
    `Input summary:\n${input.trim() || "No input supplied."}\n\n`,
    `Generated prompt:\n${prompt}\n\n`,
    "Debug trace:\n",
    "- resolved graph inputs\n",
    "- prepared model call payload\n",
    "- streamed response chunks into the node output\n\n",
    "Result:\n",
    `A ${node.role.toLowerCase()} response is ready for connected downstream nodes.`,
  ];

  for (const chunk of chunks) {
    signal.throwIfAborted();
    await wait(140, signal);
    onChunk(chunk);
  }
}

function getDeltaFromOpenAIEvent(event: unknown) {
  if (!event || typeof event !== "object") {
    return "";
  }

  const choices = (event as { choices?: unknown[] }).choices;
  const firstChoice = Array.isArray(choices) ? choices[0] : undefined;

  if (firstChoice && typeof firstChoice === "object") {
    const delta = (firstChoice as { delta?: { content?: string } }).delta;
    const message = (firstChoice as { message?: { content?: string } }).message;

    return delta?.content ?? message?.content ?? "";
  }

  const outputText = (event as { output_text?: string }).output_text;
  return typeof outputText === "string" ? outputText : "";
}

async function runOpenAICompatibleStream(
  node: WorkflowNodeDefinition,
  input: string,
  systemPrompt: string,
  settings: ApiCallSettings,
  signal: AbortSignal,
  onChunk: (chunk: string) => void,
) {
  if (!settings.apiKey.trim()) {
    throw new Error("API key is required for OpenAI-compatible calls.");
  }

  const response = await fetch(settings.endpoint, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify({
      model: settings.model,
      temperature: settings.temperature,
      stream: settings.stream,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: node.buildPrompt(input) },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`API call failed (${response.status}): ${body}`);
  }

  if (!settings.stream || !response.body) {
    const json = await response.json();
    const text = getDeltaFromOpenAIEvent(json);
    onChunk(text || JSON.stringify(json, null, 2));
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    signal.throwIfAborted();
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();

      if (!trimmed.startsWith("data:")) {
        continue;
      }

      const data = trimmed.slice(5).trim();

      if (!data || data === "[DONE]") {
        continue;
      }

      const event = JSON.parse(data);
      const chunk = getDeltaFromOpenAIEvent(event);

      if (chunk) {
        onChunk(chunk);
      }
    }
  }
}

export async function streamNode(
  node: WorkflowNodeDefinition,
  options: StreamNodeOptions,
) {
  const { input, systemPrompt, settings, signal, onChunk } = options;

  if (settings.mode === "mock") {
    await runMockStream(node, input, systemPrompt, settings, signal, onChunk);
    return;
  }

  await runOpenAICompatibleStream(
    node,
    input,
    systemPrompt,
    settings,
    signal,
    onChunk,
  );
}
