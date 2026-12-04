import {
  DEFAULT_PLACEMENT_VARIANTS,
  isValidThinkingVariantId,
  type ThinkingPlacement,
  type ThinkingState,
  type ThinkingVariantId,
} from "./catalog";
import type { ThinkingMotionPreferences } from "./preferences";

export interface ThinkingVariantResolution {
  variant: ThinkingVariantId;
  reason: string;
}

function resolveFromToolName(toolName: string): ThinkingVariantResolution {
  const lower = toolName.trim().toLowerCase();
  if (/(auth|oauth|passkey|rbac|permission|security|audit|approval|secret|propose|override)/.test(lower)) {
    return { variant: "neural-ring-reactor", reason: `Security / approval tool (${toolName})` };
  }
  if (/(patch|git|code|commit|diff|file|sql|lint|compile)/.test(lower)) {
    return { variant: "code-synthesis", reason: `Code / patch tool (${toolName})` };
  }
  if (/(canvas|diagram|wire|topology|circuit|graph)/.test(lower)) {
    return { variant: "circuit-intelligence", reason: `Canvas / architecture tool (${toolName})` };
  }
  if (/(swarm|subagent|agent|delegate)/.test(lower)) {
    return { variant: "agent-swarm", reason: `Multi-agent tool (${toolName})` };
  }
  if (/(workflow|automation|trigger|pipeline|cron|schedule|reorder|purchase_order|create_po)/.test(lower)) {
    return { variant: "hex-agent-lattice", reason: `Workflow / replenishment tool (${toolName})` };
  }
  if (/(test|qa|blocker|verify|diagnostic|probe|health|shift|cashier|anomaly|shrink|expiry|fefo)/.test(lower)) {
    return { variant: "neural-circuit-crest", reason: `Diagnostics / triage tool (${toolName})` };
  }
  if (/(metric|telemetry|analytics|search|query|export|import|scorecard|margin|forecast|basket|sales)/.test(lower)) {
    return { variant: "data-vortex", reason: `Analytics / lookup tool (${toolName})` };
  }
  return { variant: "circuit-spark-chip", reason: `Executing tool (${toolName})` };
}

function resolveFromPrompt(prompt: string): ThinkingVariantResolution | null {
  const lower = prompt.trim().toLowerCase();
  if (!lower) return null;

  if (/\b(security|auth|oauth|passkey|rbac|permission|audit|token|secret|vulnerability)\b/.test(lower)) {
    return { variant: "neural-ring-reactor", reason: "Security & access review" };
  }
  if (/\b(qa|test|testing|blocked|blocker|verify|verification|regression|triage|failure|bug|diagnostic|diagnose|underperforming|shrink|discrepancy)\b/.test(lower)) {
    return { variant: "neural-circuit-crest", reason: "QA, diagnostics & discrepancy triage" };
  }
  if (/\b(refactor|retry|recheck|iterate|loop|clean\s*up|polish|reconcil)/.test(lower)) {
    return { variant: "infinity-circuit", reason: "Iterative reconciliation & retry" };
  }
  if (/\b(code|patch|typescript|javascript|python|sql|api|route|endpoint|debug|compile|git|diff|function|component)\b/.test(lower)) {
    return { variant: "code-synthesis", reason: "Code & API synthesis" };
  }
  if (/\b(ui|ux|design|figma|theme|layout|css|glass|3d|mesh|model|logo|color|font|animation|motion)\b/.test(lower)) {
    return { variant: "holographic-cube", reason: "UI/UX & spatial design" };
  }
  if (/\b(swarm|multi-agent|subagent|delegate|coordinator|agents|team)\b/.test(lower)) {
    return { variant: "agent-swarm", reason: "Multi-agent coordination" };
  }
  if (/\b(automation|workflow|pipeline|trigger|cron|schedule|builder|webhook)\b/.test(lower)) {
    return { variant: "hex-agent-lattice", reason: "Automation & pipeline logic" };
  }
  if (/\b(architecture|canvas|diagram|topology|dependency|circuit|wire|node|edge)\b/.test(lower)) {
    return { variant: "circuit-intelligence", reason: "Architecture & dependency canvas" };
  }
  if (/\b(data|metric|metrics|analytics|telemetry|latency|quota|chart|count|stats|kpi|forecast|basket|sales|otif)\b/.test(lower)) {
    return { variant: "data-vortex", reason: "Retail analytics & demand analysis" };
  }
  if (/\b(summarize|summary|table|matrix|translate|extract|csv|json|import|export)\b/.test(lower)) {
    return { variant: "token-matrix", reason: "Summarization & structured matrix" };
  }
  if (/\b(plan|roadmap|milestone|sprint|kanban|backlog|task|tasks|checklist|due|purchase\s+order|reorder|stockout|fefo|receiving)\b/.test(lower)) {
    return { variant: "logic-tree", reason: "Replenishment & operational planning" };
  }
  if (/\b(all\s+projects|across\s+projects|cross[- ]project|workspace-wide|every\s+project|store-wide)\b/.test(lower)) {
    return { variant: "neural-mesh", reason: "Store-wide operational synthesis" };
  }
  if (/\b(priorities|priority|risk|release|readiness|briefing|status\s+report|executive|margin\s+erosion)\b/.test(lower)) {
    return { variant: "circuit-brain-seal", reason: "Priorities & risk briefing" };
  }
  if (/\b(research|discover|discovery|explore|compare|docs|documentation|search\s+web|investigate)\b/.test(lower)) {
    return { variant: "asymmetric-neural-orbit", reason: "Research & discovery" };
  }
  if (/\b(write|copy|draft\s+(?:note|doc|email|post)|brainstorm|naming|rename|explain|promo|combo|bundle)\b/.test(lower)) {
    return { variant: "cognitive-wave", reason: "Promo & ideation drafting" };
  }
  if (/\b(why|deep|complex|analyze|analysis|tradeoff|evaluate|reason)\b/.test(lower)) {
    return { variant: "quantum-core", reason: "Deep reasoning & analysis" };
  }
  if (/\b(mcp|tool|bridge|connector|cli|gemini|chatgpt|claude)\b/.test(lower)) {
    return { variant: "circuit-spark-chip", reason: "Connected tool & store query" };
  }

  return null;
}

export function resolveThinkingVariantForContext(input: {
  placement: ThinkingPlacement;
  state: ThinkingState;
  prompt?: string;
  toolName?: string;
  isRetry?: boolean;
  preferences: ThinkingMotionPreferences;
  variantOverride?: ThinkingVariantId;
}): ThinkingVariantResolution {
  if (isValidThinkingVariantId(input.variantOverride)) {
    return { variant: input.variantOverride, reason: "Preview selection" };
  }

  if (input.preferences.mode === "manual-global") {
    return { variant: input.preferences.globalVariant, reason: "Pinned globally" };
  }

  if (input.preferences.mode === "manual-per-placement") {
    return {
      variant: input.preferences.placementVariants[input.placement],
      reason: `Pinned for ${input.placement}`,
    };
  }

  if (input.isRetry) {
    return { variant: "infinity-circuit", reason: "Retrying previous turn" };
  }

  if (input.toolName?.trim()) {
    return resolveFromToolName(input.toolName);
  }
  if (input.state === "tool-running") {
    return { variant: "circuit-spark-chip", reason: "Executing workspace tool" };
  }

  if (input.prompt?.trim()) {
    const matched = resolveFromPrompt(input.prompt);
    if (matched) return matched;
  }

  if (input.state === "streaming") {
    return { variant: "synaptic-starburst", reason: "Streaming response" };
  }

  return {
    variant: DEFAULT_PLACEMENT_VARIANTS[input.placement],
    reason: `Default for ${input.placement}`,
  };
}
