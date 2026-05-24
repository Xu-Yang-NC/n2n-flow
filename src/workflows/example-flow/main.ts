import type { WorkflowDefinition } from "../../engine/types";
import { locationNode } from "./nodes/location";
import { placeFoodNode } from "./nodes/place-food";
import { tourPlanNode } from "./nodes/tour-plan";
import { weatherNode } from "./nodes/weather";

export const workflow: WorkflowDefinition = {
  id: "example-flow",
  name: "Real Example Travel Planner",
  folder: "example-flow",
  description:
    "A location-first travel workflow that fetches live weather and source-backed destination research before asking LM Studio for a one-week tourist plan.",
  nodes: [locationNode, weatherNode, placeFoodNode, tourPlanNode],
  edges: [
    {
      id: "location-to-weather",
      from: "location",
      to: "weather",
      label: "destination",
    },
    {
      id: "location-to-place-food",
      from: "location",
      to: "place-food",
      label: "destination",
    },
    {
      id: "location-to-tour-plan",
      from: "location",
      to: "tour-plan",
      label: "destination",
    },
    {
      id: "weather-to-tour-plan",
      from: "weather",
      to: "tour-plan",
      label: "forecast",
    },
    {
      id: "place-food-to-tour-plan",
      from: "place-food",
      to: "tour-plan",
      label: "places and food",
    },
  ],
};

export default workflow;
