import type {
  ComponentPropsMap,
  EditableComponentDefinition,
  VisualPropertySchema,
} from "@supermarket/shared";

export const PROTECTED_PROPERTIES = [
  "__proto__",
  "constructor",
  "prototype",
  "customCss",
  "rawHtml",
  "dangerouslySetInnerHTML",
  "onClick",
  "auth",
  "rbac",
  "apiEndpoint",
] as const;

const PROTECTED_POS_PREFIXES = ["pos.", "pos_", "checkout.", "checkout_", "payment.", "payment_"];

export function isProtectedPosTarget(componentId: string): boolean {
  const lower = componentId.trim().toLowerCase();
  if (lower === "pos" || lower === "checkout") return true;
  return PROTECTED_POS_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

const COMMON_PROPERTIES: Record<string, VisualPropertySchema> = {
  density: {
    key: "density",
    label: "Density",
    type: "enum",
    defaultValue: "comfortable",
    options: ["compact", "comfortable", "spacious"],
    description: "Controls inner spacing rhythm of the component",
  },
  padding: {
    key: "padding",
    label: "Padding",
    type: "number",
    defaultValue: 16,
    min: 4,
    max: 40,
    unit: "px",
    description: "Container padding in pixels",
  },
  gap: {
    key: "gap",
    label: "Spacing Gap",
    type: "number",
    defaultValue: 12,
    min: 4,
    max: 32,
    unit: "px",
    description: "Gap between child elements in pixels",
  },
  borderRadius: {
    key: "borderRadius",
    label: "Corner Radius",
    type: "number",
    defaultValue: 12,
    min: 0,
    max: 28,
    unit: "px",
    description: "Border radius in pixels",
  },
  fontScale: {
    key: "fontScale",
    label: "Font Scale",
    type: "number",
    defaultValue: 1,
    min: 0.85,
    max: 1.25,
    description: "Relative typography scale multiplier",
  },
  surfaceStyle: {
    key: "surfaceStyle",
    label: "Surface Style",
    type: "enum",
    defaultValue: "default",
    options: ["default", "flat", "elevated", "glass", "outlined"],
    description: "Visual surface depth and treatment",
  },
  borderStyle: {
    key: "borderStyle",
    label: "Border Style",
    type: "enum",
    defaultValue: "default",
    options: ["default", "none", "subtle", "strong", "accent"],
    description: "Outline emphasis around the component",
  },
  accentColor: {
    key: "accentColor",
    label: "Accent Color",
    type: "color",
    defaultValue: "",
    description: "Optional #RRGGBB accent highlight color",
  },
  backgroundTint: {
    key: "backgroundTint",
    label: "Background Tint",
    type: "color",
    defaultValue: "",
    description: "Optional #RRGGBB subtle surface tint color",
  },
  emphasis: {
    key: "emphasis",
    label: "Emphasis",
    type: "enum",
    defaultValue: "normal",
    options: ["normal", "muted", "highlighted"],
    description: "Visual prominence relative to neighboring panels",
  },
};

const EXTRA_PROPERTIES: Record<string, VisualPropertySchema> = {
  progressBarHeight: {
    key: "progressBarHeight",
    label: "Progress Bar Height",
    type: "number",
    defaultValue: 10,
    min: 4,
    max: 24,
    unit: "px",
    description: "Height of progress bars or meters in pixels",
  },
  sidebarWidth: {
    key: "sidebarWidth",
    label: "Sidebar Width",
    type: "number",
    defaultValue: 256,
    min: 200,
    max: 360,
    unit: "px",
    description: "Width of navigation or drawer panel in pixels",
  },
  cardMinWidth: {
    key: "cardMinWidth",
    label: "Card / Column Min Width",
    type: "number",
    defaultValue: 260,
    min: 200,
    max: 420,
    unit: "px",
    description: "Minimum width for grid cards or metric tiles in pixels",
  },
  headerSticky: {
    key: "headerSticky",
    label: "Sticky Header",
    type: "boolean",
    defaultValue: false,
    description: "Keep the header pinned while scrolling",
  },
  stripedRows: {
    key: "stripedRows",
    label: "Striped Rows",
    type: "boolean",
    defaultValue: false,
    description: "Alternate subtle row shading for scannability",
  },
  labelPosition: {
    key: "labelPosition",
    label: "Label Position",
    type: "enum",
    defaultValue: "inline",
    options: ["inline", "above", "badge"],
    description: "Placement of status or metric labels",
  },
  showIcons: {
    key: "showIcons",
    label: "Show Icons",
    type: "boolean",
    defaultValue: true,
    description: "Show or hide decorative icons",
  },
};

function propsFor(...extraKeys: Array<keyof typeof EXTRA_PROPERTIES>): VisualPropertySchema[] {
  return [
    ...Object.values(COMMON_PROPERTIES),
    ...extraKeys.map((k) => EXTRA_PROPERTIES[k]!),
  ];
}

const REGISTRY_ENTRIES: EditableComponentDefinition[] = [
  {
    componentId: "shell.sidebar",
    label: "Navigation Sidebar",
    category: "shell",
    description: "Primary left store navigation rail and theme controls",
    properties: propsFor("sidebarWidth", "showIcons"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "shell.topbar",
    label: "Top Header Bar",
    category: "shell",
    description: "Global header strip with store status, alerts, and quick actions",
    properties: propsFor("headerSticky"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "shell.main",
    label: "Workspace Main Content",
    category: "shell",
    description: "Primary workspace viewport container framing active views",
    properties: propsFor(),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "overview.kpi-strip",
    label: "Overview KPI Strip",
    category: "overview",
    description: "Top store performance summary cards on Executive Overview",
    properties: propsFor("cardMinWidth", "labelPosition", "showIcons"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "overview.briefing",
    label: "Daily Executive Briefing",
    category: "overview",
    description: "AI morning briefing card and action bullet list",
    properties: propsFor("showIcons", "stripedRows"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "catalog.table",
    label: "Catalog & Multi-UOM Table",
    category: "catalog",
    description: "3,120+ SKU catalog search table and barcode inventory grid",
    properties: propsFor("headerSticky", "stripedRows"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "operations.panel",
    label: "Operations & FEFO Panel",
    category: "operations",
    description: "Receiving, PO, AP 3-way match, and FEFO expiry workspace panel",
    properties: propsFor("progressBarHeight", "stripedRows"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "loyalty.panel",
    label: "Loyalty & Promos Panel",
    category: "loyalty",
    description: "Customer loyalty, RFM segments, coupons, and stored-value panel",
    properties: propsFor("cardMinWidth", "labelPosition", "showIcons"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "forecasting.panel",
    label: "Forecasts & Basket AI Panel",
    category: "forecasting",
    description: "Demand forecasting and market-basket recommendation surface",
    properties: propsFor("progressBarHeight", "stripedRows"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
  {
    componentId: "copilot.drawer",
    label: "AI Copilot Drawer",
    category: "copilot",
    description: "Slide-over SupermarketOS AI Copilot conversation drawer",
    properties: propsFor("sidebarWidth", "showIcons"),
    protectedProperties: PROTECTED_PROPERTIES,
  },
];

const REGISTRY_MAP = new Map<string, EditableComponentDefinition>(
  REGISTRY_ENTRIES.map((entry) => [entry.componentId, entry])
);

export function listRegisteredComponents(): EditableComponentDefinition[] {
  return REGISTRY_ENTRIES;
}

export function getRegisteredComponent(componentId: string): EditableComponentDefinition | null {
  if (isProtectedPosTarget(componentId)) return null;
  return REGISTRY_MAP.get(componentId) ?? null;
}

export function getDefaultPropsForComponent(
  definition: EditableComponentDefinition
): ComponentPropsMap {
  const defaults: ComponentPropsMap = {};
  for (const prop of definition.properties) {
    defaults[prop.key] = prop.defaultValue;
  }
  return defaults;
}
