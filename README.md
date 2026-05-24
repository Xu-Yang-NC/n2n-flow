# N2N Flow

N2N Flow is a small React + Vite app for building, inspecting, and running node-to-node AI workflows in the browser.

Each workflow is defined as a graph of nodes and edges. Nodes can be:

- `input` nodes that provide starting context
- `llm` nodes that build prompts and stream model output
- `tool` nodes that run custom async code
- `result` nodes that collect final output

The app auto-discovers workflows from `src/workflows/*/main.ts` and renders them as runnable graphs in the UI.

## Why this exists

This project started from a simple goal: build AI workflows as code while keeping the visibility that visual workflow builders provide.

Tools like n8n and Coze are useful for designing workflows visually, and some of them support self-hosting, APIs, or custom code. This project chooses a different tradeoff: keep the workflow definition in the app's own codebase first, so the workflow can be versioned, reviewed, tested, and eventually moved toward a backend API without making a visual workflow platform the source of truth.

At the same time, N2N Flow keeps the visibility that makes visual tools pleasant to use. Each node has a runtime surface for inspecting its input, prompt, output, and event history, making it easier to build and debug AI workflows without giving up code ownership.

## What the app does

- Loads workflows from the filesystem without a manual registry step in the workflow folder
- Runs workflow nodes in graph order
- Supports manual input or connected upstream input per node
- Streams mock output by default for quick iteration
- Supports OpenAI-compatible model endpoints for live runs
- Lets you run a full graph or individual nodes
- Shows resolved input, prompt preview, runtime output, and event history
- Persists canvas position and zoom per workflow in browser local storage

## Included workflows

The repo currently includes:

- `Real Example Travel Planner`: a location-first travel workflow that fetches live weather and source-backed destination research before generating a one-week tourist plan

## Tech stack

- React 19
- TypeScript
- Vite
- `lucide-react` for icons

There is no backend server in this repo. Tool nodes call external APIs directly from the browser when implemented that way.

## Getting started

### Prerequisites

- Node.js 20+ recommended
- `pnpm`

### Install dependencies

```bash
pnpm install
```

### Start the dev server

```bash
pnpm dev
```

By default Vite is started on `127.0.0.1`. Open the URL shown in the terminal.

### Build for production

```bash
pnpm build
```

### Preview the production build

```bash
pnpm preview
```

## Project structure

```text
src/
  App.tsx                 Main workflow studio UI
  main.tsx                React entrypoint
  styles.css              App styles
  workflow-registry.ts    Workflow auto-discovery and normalization
  engine/
    runner.ts             LLM streaming runner
    settings.ts           Default API settings
    types.ts              Workflow and runtime types
    workflow.ts           Graph helpers and execution planning
  workflows/
    <workflow-name>/
      main.ts             Workflow definition
      nodes/              Node definitions and tool implementations
```

## How workflows are loaded

Workflow folders live under `src/workflows/`.

Each workflow should export a `WorkflowDefinition` from its `main.ts`. The app discovers these files automatically through `src/workflow-registry.ts`, so adding a new workflow folder is usually enough to make it appear in the dropdown after a reload.

If a workflow does not explicitly define input and result boundary nodes, the runtime adds them automatically so the graph can be run consistently.

## How to add a workflow

1. Create a folder such as `src/workflows/my-workflow/`
2. Add `main.ts` that exports a `workflow`
3. Add node files under `src/workflows/my-workflow/nodes/`
4. Define nodes and edges
5. Refresh the app to pick up the new workflow

Minimal example:

```ts
import type { WorkflowDefinition } from "../../engine/types";
import { firstNode } from "./nodes/first";
import { secondNode } from "./nodes/second";

export const workflow: WorkflowDefinition = {
  id: "my-workflow",
  name: "My Workflow",
  folder: "my-workflow",
  description: "A simple two-step workflow.",
  nodes: [firstNode, secondNode],
  edges: [
    {
      id: "first-to-second",
      from: "first",
      to: "second",
      label: "input",
    },
  ],
};

export default workflow;
```

Example node:

```ts
import type { WorkflowNodeDefinition } from "../../../engine/types";

export const firstNode: WorkflowNodeDefinition = {
  id: "first",
  title: "First Node",
  role: "Draft an initial response.",
  file: "src/workflows/my-workflow/nodes/first.ts",
  defaultModel: "gpt-4.1-mini",
  defaultInputMode: "manual",
  manualInput: "Start here.",
  systemPrompt: "You are a helpful assistant.",
  position: { x: 0, y: 0 },
  buildPrompt: (input) => `Respond to:\n${input}`,
};
```

## Runtime modes

Each LLM node can run in one of two modes:

- `mock`: streams a fake response for UI and workflow testing
- `openai-compatible`: sends a real request to a chat-completions-style endpoint

Default settings live in `src/engine/settings.ts`.

## Development notes

- The graph executes in topological order based on node edges
- Tool nodes use `runTool(...)` instead of the LLM streaming runner
- Workflow canvas layout is derived from each node's `position`
- The workflow picker is populated from discovered workflow folders at startup

## Scripts

```bash
pnpm dev
pnpm build
pnpm preview
```
