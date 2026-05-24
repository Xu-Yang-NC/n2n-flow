import type { WorkflowNodeDefinition } from "../../../engine/types";
import { currentDateContext, realExampleApi, realExampleModel } from "./shared";

export const tourPlanNode: WorkflowNodeDefinition = {
  id: "tour-plan",
  title: "One-Week Tourist Plan",
  role: "Combine destination, weather, places, and food into a one-week itinerary.",
  file: "src/workflows/example-flow/nodes/tour-plan.ts",
  defaultModel: realExampleModel,
  defaultInputMode: "connected",
  manualInput: "",
  systemPrompt:
    "You are a meticulous travel planner. Build a realistic one-week tourist itinerary from the upstream live weather and source-backed destination research. Use the fetched place and food details as the source of truth for named attractions, neighborhoods, foods, and drinks. Avoid overstuffed days, include transit logic, and provide weather-aware alternatives.",
  position: { x: 2, y: 0.5 },
  api: realExampleApi,
  buildPrompt: (input) =>
    `Current local date: ${currentDateContext()}

Upstream workflow context:
${input}

Create a one-week tourist plan. Return:
- a short trip strategy
- a day-by-day itinerary with morning, afternoon, evening, and food focus
- weather-aware swaps for rainy, very hot, very cold, or windy days
- booking and verification checklist
- packing list
- source links used
- final assumptions and risks`,
};
