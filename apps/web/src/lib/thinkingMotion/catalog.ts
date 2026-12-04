export type ThinkingVariantId =
  | "neural-nexus"
  | "quantum-core"
  | "code-synthesis"
  | "circuit-intelligence"
  | "holographic-cube"
  | "data-vortex"
  | "agent-swarm"
  | "cognitive-wave"
  | "logic-tree"
  | "token-matrix"
  | "neural-mesh"
  | "hex-agent-lattice"
  | "neural-ring-reactor"
  | "synaptic-starburst"
  | "asymmetric-neural-orbit"
  | "circuit-spark-chip"
  | "hex-brainwave"
  | "infinity-circuit"
  | "neural-circuit-crest"
  | "circuit-brain-seal";

export type ThinkingDimension = "2D" | "3D";
export type ThinkingPlacement = "chat" | "floating" | "canvas" | "fullscreen";
export type ThinkingState =
  | "idle"
  | "queued"
  | "thinking"
  | "running"
  | "tool-running"
  | "streaming"
  | "awaiting-approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "stale"
  | "blocked";

export interface ThinkingCatalogItem {
  id: ThinkingVariantId;
  name: string;
  dimension: ThinkingDimension;
  placement: ThinkingPlacement;
  description: string;
  primary: string;
  secondary: string;
  number: number;
  taskCategory: string;
  taskSummary: string;
}

const CATALOG_ROWS: ReadonlyArray<
  readonly [
    ThinkingVariantId,
    string,
    ThinkingDimension,
    ThinkingPlacement,
    string,
    string,
    string,
    string,
    string,
  ]
> = [
  [
    "neural-nexus",
    "Neural Nexus / Synapse Drive",
    "2D",
    "chat",
    "Cyan neural impulses travel along a layered network.",
    "#44e4ff",
    "#9b7dff",
    "General Chat",
    "Default AI chat & general assistant thinking",
  ],
  [
    "quantum-core",
    "Quantum Core / Flux Gyroscope",
    "3D",
    "fullscreen",
    "Three tilted counter-rotating energy orbits surround a faceted core.",
    "#9fb7ff",
    "#b487ff",
    "Deep Reasoning",
    "Deep reasoning, margin tradeoffs & root-cause analysis",
  ],
  [
    "code-synthesis",
    "Code Synthesis / Compiler Pulse",
    "2D",
    "chat",
    "Code-shaped strokes assemble and carry data through a terminal frame.",
    "#57edba",
    "#6da5ff",
    "Coding & Debugging",
    "Code patches, API endpoints, SQL queries & debugging",
  ],
  [
    "circuit-intelligence",
    "Circuit Intelligence / PCB Overdrive",
    "2D",
    "canvas",
    "Fast packets race on orthogonal PCB routes into a spark processor.",
    "#40f0df",
    "#718aff",
    "Architecture & Canvas",
    "Store workflow topologies & system architecture graphs",
  ],
  [
    "holographic-cube",
    "Holographic Cube / Tesseract Engine",
    "3D",
    "fullscreen",
    "Two perspective cubes rotate around a luminous intelligence core.",
    "#70d6ff",
    "#ab88ff",
    "UI/UX & 3D Boot",
    "UI/UX design, layout styling & visual studio previews",
  ],
  [
    "data-vortex",
    "Data Vortex / Singularity Stream",
    "3D",
    "fullscreen",
    "Dense spiral lanes funnel luminous data toward a central hub.",
    "#57dfff",
    "#ff9f65",
    "Data & Telemetry",
    "Sales velocity, ABC-XYZ analytics, forecasts & market basket KPIs",
  ],
  [
    "agent-swarm",
    "Agent Swarm / Collective Orbit",
    "3D",
    "canvas",
    "Orbiting satellite agents exchange packets with a central coordinator.",
    "#70ebff",
    "#dc8bff",
    "Multi-Agent Swarm",
    "Swarm coordination, subagent delegation & team runs",
  ],
  [
    "cognitive-wave",
    "Cognitive Wave / Resonance Field",
    "2D",
    "floating",
    "Layered traveling waves converge on a small intelligence spark.",
    "#65ebc9",
    "#6999ff",
    "Writing & Promos",
    "Promo bundles, store signage copy & product ideation",
  ],
  [
    "logic-tree",
    "Logic Tree / Branch Accelerator",
    "2D",
    "canvas",
    "A deterministic branching decision graph lights along active paths.",
    "#82a7ff",
    "#42e9ff",
    "Replenishment & Plans",
    "Purchase orders, FEFO checklists, staffing plans & receiving",
  ],
  [
    "token-matrix",
    "Token Matrix / Tensor Bloom",
    "2D",
    "chat",
    "A staggered matrix of softly energized cells sweeps diagonally.",
    "#64d9ff",
    "#a690ff",
    "Summaries & Tables",
    "Structured summaries, comparison matrices & ledger exports",
  ],
  [
    "neural-mesh",
    "Neural Mesh / Geodesic Cortex",
    "3D",
    "fullscreen",
    "A rotating spherical neural lattice carries traveling synapse packets.",
    "#4ce9ff",
    "#b284ff",
    "Cross-Department Synthesis",
    "Store-wide context synthesis across POS, catalog & operations",
  ],
  [
    "hex-agent-lattice",
    "Hex Agent Lattice / Hive Dispatch",
    "2D",
    "canvas",
    "Hex modules connect to the center and exchange staged signals.",
    "#62f2df",
    "#858dff",
    "Automation Pipelines",
    "Scheduled pipelines, inventory rules, triggers & alerts",
  ],
  [
    "neural-ring-reactor",
    "Neural Ring Reactor / Triple Flux",
    "2D",
    "floating",
    "Three counter-flowing node rings send signals through radial bridges.",
    "#54e4ff",
    "#e18bff",
    "Security & Approvals",
    "Auth checks, RBAC permissions, audit logs & PO/action approvals",
  ],
  [
    "synaptic-starburst",
    "Synaptic Starburst / Axon Surge",
    "2D",
    "chat",
    "Fast staggered signals sweep out along branching neural arms.",
    "#48ddff",
    "#8195ff",
    "Live Streaming",
    "Active token streaming & high-speed response emission",
  ],
  [
    "asymmetric-neural-orbit",
    "Asymmetric Neural Orbit / Cortex Drift",
    "3D",
    "floating",
    "An irregular spatial network rotates under an offset orbital stream.",
    "#5cdeff",
    "#b291ff",
    "Research & Discovery",
    "Catalog discovery, supplier OTIF lookup & anomaly investigation",
  ],
  [
    "circuit-spark-chip",
    "Circuit Spark Chip / Microcore",
    "2D",
    "chat",
    "A compact microprocessor and spark emblem route parallel packets.",
    "#40efd9",
    "#8987ff",
    "Tool & Store Queries",
    "Live SQL tool calls, inventory lookups & action staging",
  ],
  [
    "hex-brainwave",
    "Hex Brainwave / Cognitive Cell",
    "2D",
    "floating",
    "A brain-wave emblem inside a hex chip links six circuit terminals.",
    "#50e8ff",
    "#9180ff",
    "Floating Copilot",
    "Compact Store Manager AI Copilot drawer anywhere in the app",
  ],
  [
    "infinity-circuit",
    "Infinity Circuit / Recursive Loop",
    "2D",
    "chat",
    "A continuous infinity-shaped energy loop meets radial circuit lanes.",
    "#5be2ff",
    "#bb8cff",
    "Refactoring & Retries",
    "Ask again retries, iterative cleanup & reconciliation",
  ],
  [
    "neural-circuit-crest",
    "Neural Circuit Crest / Meridian",
    "2D",
    "canvas",
    "Four angular neural branches feed a rotating segmented ring.",
    "#5ee5ff",
    "#b684ff",
    "QA & Diagnostics",
    "Shift diagnostics, shrink alerts & AP 3-way discrepancy triage",
  ],
  [
    "circuit-brain-seal",
    "Circuit Brain Seal / Command Core",
    "2D",
    "fullscreen",
    "A circuit-brain seal coordinates four corner processor hubs.",
    "#4cddff",
    "#aa8cff",
    "Executive Briefings",
    "Morning risk briefings, margin erosion & store readiness",
  ],
];

export const THINKING_CATALOG: readonly ThinkingCatalogItem[] = Object.freeze(
  CATALOG_ROWS.map(
    (
      [id, name, dimension, placement, description, primary, secondary, taskCategory, taskSummary],
      idx,
    ) =>
      Object.freeze({
        id,
        name,
        dimension,
        placement,
        description,
        primary,
        secondary,
        number: idx + 1,
        taskCategory,
        taskSummary,
      }),
  ),
);

export const THINKING_PLACEMENTS: Readonly<Record<ThinkingPlacement, number>> = Object.freeze({
  chat: 32,
  floating: 64,
  canvas: 96,
  fullscreen: 280,
});

export const DEFAULT_PLACEMENT_VARIANTS: Readonly<Record<ThinkingPlacement, ThinkingVariantId>> =
  Object.freeze({
    chat: "neural-nexus",
    floating: "hex-brainwave",
    canvas: "circuit-intelligence",
    fullscreen: "holographic-cube",
  });

export const ACTIVE_THINKING_STATES: ReadonlySet<ThinkingState> = new Set<ThinkingState>([
  "thinking",
  "running",
  "tool-running",
  "streaming",
]);

export const THINKING_STATE_LABELS: Readonly<Record<ThinkingState, string>> = Object.freeze({
  idle: "Ready",
  queued: "Queued",
  thinking: "Working on your request",
  running: "Task running",
  "tool-running": "Tool running",
  streaming: "Receiving response",
  "awaiting-approval": "Awaiting approval",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  stale: "Connection stale",
  blocked: "Blocked",
});

const VARIANT_ID_SET: ReadonlySet<string> = new Set(THINKING_CATALOG.map((item) => item.id));

export function isValidThinkingVariantId(value: unknown): value is ThinkingVariantId {
  return typeof value === "string" && VARIANT_ID_SET.has(value);
}

export function getThinkingCatalogItem(id: ThinkingVariantId): ThinkingCatalogItem {
  return THINKING_CATALOG.find((item) => item.id === id) ?? THINKING_CATALOG[0]!;
}
