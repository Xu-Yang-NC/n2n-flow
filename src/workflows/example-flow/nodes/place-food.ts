import type { WorkflowNodeDefinition } from "../../../engine/types";

// ---------------------------------------------------------------------------
// Wikivoyage API types
// ---------------------------------------------------------------------------

type WikiSearchResponse = {
  query?: {
    search?: Array<{
      title: string;
      snippet?: string;
    }>;
  };
};

type WikiSection = {
  index: string;
  level: string;
  line: string;
  anchor?: string;
};

type WikiSectionsResponse = {
  parse?: {
    title?: string;
    sections?: WikiSection[];
  };
};

type WikiTextResponse = {
  parse?: {
    title?: string;
    text?: string | { "*": string };
  };
};

type DOMParserConstructor = new () => DOMParser;

type GlobalWithOptionalRequire = typeof globalThis & {
  require?: (moduleName: string) => { DOMParser?: DOMParserConstructor };
};

// ---------------------------------------------------------------------------
// Structured listing
// ---------------------------------------------------------------------------

interface PlaceListing {
  name: string;
  altName?: string;
  address?: string;
  directions?: string;
  phone?: string;
  hours?: string;
  price?: string;
  description?: string;
  district?: string;
  category: string;
}

// ---------------------------------------------------------------------------
// Section targeting configuration
// ---------------------------------------------------------------------------

type SectionTarget = {
  title: string;
  patterns: RegExp[];
  category: string;
  limit: number;
  extractListings: boolean;
};

const wikivoyageApi = "https://en.wikivoyage.org/w/api.php";

const sectionTargets: SectionTarget[] = [
  {
    title: "Places to Visit",
    patterns: [/^See$/i, /^Do$/i],
    category: "See",
    limit: 16,
    extractListings: true,
  },
  {
    title: "Food",
    patterns: [/^Eat$/i],
    category: "Eat",
    limit: 12,
    extractListings: true,
  },
  {
    title: "Drinks and Nightlife",
    patterns: [/^Drink$/i],
    category: "Drink",
    limit: 8,
    extractListings: true,
  },
  {
    title: "Shopping and Markets",
    patterns: [/^Buy$/i],
    category: "Buy",
    limit: 6,
    extractListings: true,
  },
  {
    title: "Orientation",
    patterns: [/^Understand$/i, /^Districts$/i, /^Get around$/i],
    category: "Orientation",
    limit: 6,
    extractListings: false,
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractLocation(input: string): string {
  return input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("###"))
    .join(" ")
    .trim();
}

async function fetchWikiJson<T>(
  params: Record<string, string>,
  signal: AbortSignal
): Promise<T> {
  const url = new URL(wikivoyageApi);
  Object.entries({ format: "json", origin: "*", ...params }).forEach(
    ([key, value]) => url.searchParams.set(key, value)
  );
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Wikivoyage lookup failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

function getHtml(response: WikiTextResponse): string {
  const text = response.parse?.text;
  return typeof text === "string" ? text : text?.["*"] ?? "";
}

// ---------------------------------------------------------------------------
// DOMParser helper (works in browsers; Node.js needs a compatible parser)
// ---------------------------------------------------------------------------

function createDOMParser(): DOMParser {
  if (typeof DOMParser !== "undefined") {
    return new DOMParser();
  }

  const nodeRequire = (globalThis as GlobalWithOptionalRequire).require;
  if (nodeRequire) {
    try {
      const { DOMParser: NodeDOMParser } = nodeRequire("linkedom");

      if (NodeDOMParser) {
        return new NodeDOMParser();
      }
    } catch {
      // Fall through to the clearer error below.
    }
  }

  // Fallback for Node.js: try to use linkedom if a CommonJS loader exists.
  throw new Error(
    "DOMParser is not available. In Node.js, install 'linkedom'."
  );
}

// ---------------------------------------------------------------------------
// Parse Wikivoyage listing templates from rendered HTML
// ---------------------------------------------------------------------------

function getPageDocument(html: string): Document {
  const parser = createDOMParser();
  const doc = parser.parseFromString(html, "text/html");
  // Clean up scripts and other noise
  doc
    .querySelectorAll("script, style, noscript, sup.reference, .mw-editsection")
    .forEach((el) => el.remove());
  return doc;
}

function getHeadingElement(doc: Document, anchorId: string): Element | null {
  // Wikivoyage headings: <h2 id="See"><span class="mw-headline">See</span></h2>
  // or <div class="mw-heading mw-heading2"><h2 id="See">See</h2></div>
  const element = doc.getElementById(anchorId);
  if (!element) return null;
  // If the element is a span inside a heading, return the heading
  if (element.tagName === "SPAN" && element.classList.contains("mw-headline")) {
    return element.closest("h2, h3, h4, h5, h6");
  }
  // If it's the heading itself, return it
  if (/^H[2-6]$/.test(element.tagName)) {
    return element;
  }
  // Otherwise, look for the nearest heading ancestor or sibling
  return element.closest("h2, h3, h4, h5, h6");
}

function getNextHeadingOfSameOrHigherLevel(
  startElement: Element,
  level: number
): Element | null {
  // The heading might be wrapped in a div.mw-heading, so we need to
  // traverse the parent's siblings, not the heading's siblings directly.
  const parent = startElement.parentElement;
  if (!parent) return null;

  let current: Element | null = parent.nextElementSibling;
  while (current) {
    // Check if the current element is a heading wrapper or a raw heading
    const heading = current.matches("h2, h3, h4, h5, h6")
      ? current
      : current.querySelector("h2, h3, h4, h5, h6");

    if (heading) {
      const currentLevel = parseInt(heading.tagName.charAt(1), 10);
      if (currentLevel <= level) return heading;
    }
    current = current.nextElementSibling;
  }
  return null;
}

function extractListingsFromRange(
  doc: Document,
  startHeading: Element,
  endHeading: Element | null,
  category: string
): PlaceListing[] {
  const listings: PlaceListing[] = [];

  // The startHeading might be inside a div.mw-heading wrapper.
  // We need to start traversing from the wrapper (or the heading itself
  // if there's no wrapper).
  const startContainer = startHeading.parentElement?.classList.contains("mw-heading")
    ? startHeading.parentElement
    : startHeading;

  let current: Element | null = startContainer.nextElementSibling;
  while (current && current !== endHeading) {
    // Each listing is wrapped in <bdi class="vcard"> or similar
    const vcards = current.matches(".vcard")
      ? [current]
      : Array.from(current.querySelectorAll(".vcard"));

    for (const vcard of vcards) {
      const listing = parseVcard(vcard, category);
      if (listing) {
        listings.push(listing);
      }
    }
    current = current.nextElementSibling;
  }
  return listings;
}

function parseVcard(
  vcard: Element,
  category: string
): PlaceListing | null {
  // Name: <span class="fn org listing-name"> (may contain an <a> link)
  const nameEl = vcard.querySelector(".listing-name");
  if (!nameEl) return null;

  const name = (nameEl.textContent ?? "").trim();
  if (!name) return null;

  const altName =
    vcard.querySelector(".listing-alt")?.textContent?.trim() || undefined;
  const address =
    vcard.querySelector(".listing-address")?.textContent?.trim() || undefined;
  const directions =
    vcard.querySelector(".listing-directions")?.textContent?.trim() || undefined;
  const phone =
    vcard.querySelector(".listing-phone")?.textContent?.trim() || undefined;
  const hours =
    vcard.querySelector(".listing-hours")?.textContent?.trim() || undefined;
  const price =
    vcard.querySelector(".listing-price")?.textContent?.trim() || undefined;
  const description =
    vcard.querySelector(".listing-content")?.textContent?.trim() || undefined;

  // Guess district from nearest preceding h3/h4 heading
  const district = guessDistrict(vcard);

  return {
    name,
    altName,
    address,
    directions,
    phone,
    hours,
    price,
    description,
    district,
    category,
  };
}

function guessDistrict(element: Element): string | undefined {
  // Walk up through previous siblings and their ancestors to find a heading
  let current: Element | null = element.parentElement?.previousElementSibling ?? null;
  while (current) {
    const heading = current.matches("h3, h4")
      ? current
      : current.querySelector("h3, h4");
    if (heading) {
      return heading.textContent?.trim();
    }
    current = current.previousElementSibling;
  }
  return undefined;
}

function extractProseFromRange(
  doc: Document,
  startHeading: Element,
  endHeading: Element | null,
  limit: number
): string[] {
  const items: string[] = [];
  const startContainer = startHeading.parentElement?.classList.contains("mw-heading")
    ? startHeading.parentElement
    : startHeading;

  let current: Element | null = startContainer.nextElementSibling;
  while (current && current !== endHeading && items.length < limit) {
    if (current.tagName === "P") {
      const text = (current.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text.length > 50) {
        items.push(text.substring(0, 260));
      }
    } else if (current.tagName === "UL" || current.tagName === "OL") {
      const lis = current.querySelectorAll("li");
      for (const li of lis) {
        // Skip listing vcards in prose-only sections
        if (li.querySelector(".vcard")) continue;
        const text = (li.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text.length > 30) {
          items.push(text.substring(0, 260));
          if (items.length >= limit) break;
        }
      }
    }
    current = current.nextElementSibling;
  }
  return items;
}

// ---------------------------------------------------------------------------
// Section ID helper
// ---------------------------------------------------------------------------

function getSectionId(section: WikiSection): string {
  // The anchor field from the API should be used directly
  return section.anchor ?? section.line.replace(/[^\w\s]/g, "").replace(/\s+/g, "_");
}

// ---------------------------------------------------------------------------
// Main research runner
// ---------------------------------------------------------------------------

async function runPlaceFoodResearch(input: string, signal: AbortSignal) {
  const location = extractLocation(input);
  if (!location) {
    throw new Error("Enter a destination before running place and food research.");
  }

  // 1. Find Wikivoyage page
  const pageTitle = await (async () => {
    const searchRes = await fetchWikiJson<WikiSearchResponse>(
      {
        action: "query",
        list: "search",
        srsearch: location,
        srnamespace: "0",
        srlimit: "1",
      },
      signal
    );
    const title = searchRes.query?.search?.[0]?.title;
    if (!title) {
      throw new Error(`No Wikivoyage destination page found for "${location}".`);
    }
    return title;
  })();

  // 2. Get sections tree
  const sectionsRes = await fetchWikiJson<WikiSectionsResponse>(
    { action: "parse", page: pageTitle, prop: "sections", redirects: "1" },
    signal
  );
  const allSections = sectionsRes.parse?.sections ?? [];
  if (allSections.length === 0) {
    throw new Error("Wikivoyage page has no sections.");
  }

  // 3. Map section indices to their lines
  const sectionMap = new Map<string, WikiSection>();
  allSections.forEach((s) => sectionMap.set(s.index, s));

  // 4. Determine which section indices belong to each target
  const targetSectionIndices: Record<string, string[]> = {};

  for (const target of sectionTargets) {
    const matchingTop = allSections.filter(
      (s) =>
        target.patterns.some((p) => p.test(s.line)) &&
        s.level === "2" // top-level only
    );
    const indices: string[] = [];
    for (const top of matchingTop) {
      indices.push(top.index);
      // Add all children (index starts with top.index + ".")
      const prefix = top.index + ".";
      allSections.forEach((s) => {
        if (s.index.startsWith(prefix) && !indices.includes(s.index)) {
          indices.push(s.index);
        }
      });
    }
    targetSectionIndices[target.title] = indices;
  }

  // 5. Fetch full page HTML once
  const fullPageRes = await fetchWikiJson<WikiTextResponse>(
    { action: "parse", page: pageTitle, prop: "text", redirects: "1" },
    signal
  );
  const fullHtml = getHtml(fullPageRes);
  const doc = getPageDocument(fullHtml);

  // 6. Helper to get heading element for a section index
  const getSectionHeading = (index: string): Element | null => {
    const section = sectionMap.get(index);
    if (!section) return null;
    const anchorId = getSectionId(section);
    return getHeadingElement(doc, anchorId);
  };

  // 7. Process each target
  const sourceUrl = `https://en.wikivoyage.org/wiki/${encodeURIComponent(
    pageTitle.replace(/ /g, "_")
  )}`;

  let resultMarkdown = `# Live Place & Food Research

Source: Wikivoyage  
Fetched: ${new Date().toLocaleString()}  
Requested destination: ${location}  
Resolved page: ${pageTitle}  
Source URL: ${sourceUrl}

`;

  for (const target of sectionTargets) {
    const indices = targetSectionIndices[target.title] ?? [];
    if (indices.length === 0) {
      resultMarkdown += `## ${target.title}\nNo matching sections found.\n\n`;
      continue;
    }

    const allListings: PlaceListing[] = [];
    const allProse: string[] = [];

    for (const index of indices) {
      const heading = getSectionHeading(index);
      if (!heading) continue;

      const section = sectionMap.get(index);
      if (!section) continue;

      const level = parseInt(section.level, 10);
      const nextHeading = getNextHeadingOfSameOrHigherLevel(heading, level);

      if (target.extractListings) {
        const listings = extractListingsFromRange(
          doc,
          heading,
          nextHeading,
          target.category
        );
        allListings.push(...listings);
      } else {
        const prose = extractProseFromRange(
          doc,
          heading,
          nextHeading,
          target.limit
        );
        allProse.push(...prose);
      }
    }

    // Deduplicate and limit
    if (target.extractListings) {
      const seen = new Set<string>();
      const unique: PlaceListing[] = [];
      for (const l of allListings) {
        const key = l.name.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(l);
          if (unique.length >= target.limit) break;
        }
      }

      // Format
      resultMarkdown += `## ${target.title}\n`;
      if (unique.length === 0) {
        resultMarkdown += `No listing items found in "${indices
          .map((i) => sectionMap.get(i)?.line)
          .join(", ")}".\n\n`;
        continue;
      }

      // Highlight first 3 as "Must-See / Top Picks"
      const highlights = unique.slice(0, 3);
      resultMarkdown += `**Highlights:**\n`;
      for (const h of highlights) {
        resultMarkdown += `- **${h.name}**`;
        if (h.altName) resultMarkdown += ` (${h.altName})`;
        if (h.address) resultMarkdown += `, ${h.address}`;
        if (h.directions) resultMarkdown += ` (${h.directions})`;
        if (h.hours) resultMarkdown += ` — ${h.hours}`;
        resultMarkdown += `\n`;
      }
      resultMarkdown += `\n**All listings:**\n`;
      for (const l of unique) {
        resultMarkdown += `- **${l.name}**`;
        if (l.altName) resultMarkdown += ` (${l.altName})`;
        if (l.address || l.directions) {
          resultMarkdown += ` – ${[l.address, l.directions]
            .filter(Boolean)
            .join(" / ")}`;
        }
        if (l.hours || l.price) {
          resultMarkdown += ` (${[l.hours, l.price].filter(Boolean).join(", ")})`;
        }
        if (l.phone) {
          resultMarkdown += ` ☎ ${l.phone}`;
        }
        if (l.description) {
          resultMarkdown += ` – ${l.description.substring(0, 200)}`;
        }
        resultMarkdown += `\n`;
      }
      resultMarkdown += `\n`;
    } else {
      // Prose target
      const proseItems = allProse.slice(0, target.limit);
      resultMarkdown += `## ${target.title}\n`;
      if (proseItems.length === 0) {
        resultMarkdown += `No prose found.\n\n`;
      } else {
        resultMarkdown += proseItems.map((p) => `- ${p}`).join("\n");
        resultMarkdown += `\n\n`;
      }
    }
  }

  resultMarkdown += `\n---\n*Use only the source-backed details above for specific places, foods, and neighborhoods. Verify opening hours, reservations, closures, and events before the trip.*`;

  return resultMarkdown;
}

// ---------------------------------------------------------------------------
// Node definition
// ---------------------------------------------------------------------------

export const placeFoodNode: WorkflowNodeDefinition = {
  id: "place-food",
  kind: "tool",
  title: "Place & Food Research",
  role: "Fetch source-backed destination attractions, food, and drink notes.",
  file: "src/workflows/example-flow/nodes/place-food.ts",
  defaultModel: "",
  defaultInputMode: "connected",
  manualInput: "",
  systemPrompt: "",
  position: { x: 1, y: 1 },
  runTool: (input, options) => runPlaceFoodResearch(input, options.signal),
  buildPrompt: (input) =>
    `Fetch source-backed place and food research for this destination:\n${input}`,
};
