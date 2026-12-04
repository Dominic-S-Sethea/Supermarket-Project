import {
  NAVIGATION_REGISTRY,
  canAccessSupermarketDestination,
  formatRequiredPermissionLabel,
  type NavigationDestination,
  type RequiredPermission,
  type SupermarketTabId,
} from "./navigationRegistry";

export type IntentResolutionStatus =
  | "MATCHED"
  | "PERMISSION_DENIED"
  | "MUTATION_REFUSED"
  | "NO_MATCH";

export interface ScoredDestinationMatch {
  destination: NavigationDestination;
  score: number;
  permitted: boolean;
}

export interface IntentResolutionResult {
  status: IntentResolutionStatus;
  query: string;
  normalizedTokens: string[];
  topMatch: NavigationDestination | null;
  matches: ScoredDestinationMatch[];
  requiredPermission?: RequiredPermission;
  message: string;
}

export interface ResolveIntentOptions {
  allowedTabs?: readonly SupermarketTabId[];
  userRole?: string | null;
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "at",
  "can",
  "do",
  "does",
  "find",
  "for",
  "from",
  "go",
  "guide",
  "help",
  "how",
  "i",
  "in",
  "is",
  "it",
  "locate",
  "me",
  "my",
  "navigate",
  "of",
  "on",
  "open",
  "please",
  "show",
  "take",
  "tell",
  "the",
  "to",
  "where",
  "which",
  "with",
]);

const EXPLICIT_MUTATION_VERB_PATTERN =
  /\b(?:delete|destroy|erase|purge|wipe|drop|revoke|approve|deny|reject|reset\s+all|submit|execute|kill|terminate|remove\s+all|change\s+pin\s+for\s+me)\b/i;

export function normalizeQueryTokens(rawQuery: string): string[] {
  const cleaned = rawQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim();
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const filtered = rawTokens.filter((tok) => !STOP_WORDS.has(tok));
  return filtered.length > 0 ? filtered : rawTokens;
}

function scoreDestination(
  destination: NavigationDestination,
  rawLower: string,
  tokens: string[],
): number {
  if (tokens.length === 0) return 0;

  const nameLower = destination.name.toLowerCase();
  const idLower = destination.id.toLowerCase();
  const categoryLower = destination.category.toLowerCase();
  const descLower = destination.description.toLowerCase();
  const keywordsLower = destination.keywords.map((k) => k.toLowerCase());
  const synonymsLower = destination.synonyms.map((s) => s.toLowerCase());

  let score = 0;

  if (idLower === rawLower || nameLower === rawLower) {
    score += 40;
  }

  for (const syn of synonymsLower) {
    if (rawLower.includes(syn)) {
      score += 22;
    }
  }

  for (const kw of keywordsLower) {
    if (rawLower.includes(kw)) {
      score += 16;
    }
  }

  let matchedTokenCount = 0;
  for (const token of tokens) {
    let tokenMatched = false;

    if (keywordsLower.some((kw) => kw === token)) {
      score += 12;
      tokenMatched = true;
    } else if (keywordsLower.some((kw) => kw.includes(token))) {
      score += 8;
      tokenMatched = true;
    }

    if (synonymsLower.some((syn) => syn.includes(token))) {
      score += 7;
      tokenMatched = true;
    }

    if (nameLower.includes(token)) {
      score += 9;
      tokenMatched = true;
    }

    if (idLower.includes(token)) {
      score += 6;
      tokenMatched = true;
    }

    if (categoryLower === token) {
      score += 4;
      tokenMatched = true;
    }

    if (descLower.includes(token)) {
      score += 3;
      tokenMatched = true;
    }

    if (tokenMatched) {
      matchedTokenCount += 1;
    }
  }

  if (matchedTokenCount === 0) {
    return 0;
  }

  if (tokens.length > 1 && matchedTokenCount === tokens.length) {
    score += 10;
  }

  return score;
}

/**
 * Deterministic Tier-1 local intent resolver (< 10 ms, zero selector synthesis).
 * Respects SupermarketOS `allowedTabs` (`ROLE_TABS`) and RBAC permissions.
 */
export function resolveNavigationIntent(
  query: string,
  roleOrOptions: string | ResolveIntentOptions | null | undefined = "owner",
): IntentResolutionResult {
  const options: ResolveIntentOptions =
    typeof roleOrOptions === "string" || roleOrOptions === null || roleOrOptions === undefined
      ? { userRole: roleOrOptions ?? "owner" }
      : roleOrOptions;

  const trimmed = query.trim();
  const rawLower = trimmed.toLowerCase();
  const normalizedTokens = normalizeQueryTokens(trimmed);

  if (!trimmed || normalizedTokens.length === 0) {
    return {
      status: "NO_MATCH",
      query: trimmed,
      normalizedTokens: [],
      topMatch: null,
      matches: [],
      message: "Enter a store view, feature, or question to start a guided tour.",
    };
  }

  if (EXPLICIT_MUTATION_VERB_PATTERN.test(rawLower)) {
    return {
      status: "MUTATION_REFUSED",
      query: trimmed,
      normalizedTokens,
      topMatch: null,
      matches: [],
      message:
        "Guided Navigation is strictly read-only: it shows where controls live, but never deletes, submits, or approves store actions.",
    };
  }

  const scored: ScoredDestinationMatch[] = NAVIGATION_REGISTRY.map((destination) => ({
    destination,
    score: scoreDestination(destination, rawLower, normalizedTokens),
    permitted: canAccessSupermarketDestination(destination, options),
  }))
    .filter((entry) => entry.score >= 6)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      status: "NO_MATCH",
      query: trimmed,
      normalizedTokens,
      topMatch: null,
      matches: [],
      message: `No guided destination matched “${trimmed}”. Try “POS”, “receiving”, “AP 3-way match”, “theme”, or “audit log”.`,
    };
  }

  const best = scored[0]!;
  if (!best.permitted) {
    const label = formatRequiredPermissionLabel(
      best.destination.permission,
      best.destination.tab === "any" ? undefined : best.destination.tab,
    );
    return {
      status: "PERMISSION_DENIED",
      query: trimmed,
      normalizedTokens,
      topMatch: best.destination,
      matches: scored.slice(0, 3),
      requiredPermission: best.destination.permission,
      message: `${best.destination.name} requires ${label}. Your current role (${options.userRole || "restricted"}) cannot access this area.`,
    };
  }

  return {
    status: "MATCHED",
    query: trimmed,
    normalizedTokens,
    topMatch: best.destination,
    matches: scored.filter((m) => m.permitted).slice(0, 3),
    message: `Ready to guide you to ${best.destination.name}.`,
  };
}
