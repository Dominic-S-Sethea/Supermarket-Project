/**
 * Pure, browser-safe Stored-Value (Gift Cards, Store Credit & Paper Vouchers) helpers.
 * Zero Node.js or Zod runtime dependencies.
 */

export interface StoredValueSummaryInput {
  status: string;
  accountType?: string;
  initialBalanceCents: number;
  currentBalanceCents: number;
  /** Optional explicit total loaded cents (e.g. initial + reloads) if tracked by caller. */
  totalLoadedCents?: number;
  /** Optional explicit total redeemed cents if tracked by caller. */
  totalRedeemedCents?: number;
}

export interface StoredValueLiabilitySummary {
  totalAccounts: number;
  activeAccounts: number;
  depletedAccounts: number;
  frozenAccounts: number;
  expiredAccounts: number;
  totalIssuedCents: number;
  totalRedeemedCents: number;
  outstandingLiabilityCents: number;
  breakageCents: number;
}

/**
 * Normalize a gift card / store credit / voucher code so lookup and issuance always
 * hash identical canonical values regardless of case, whitespace, or hyphens.
 */
export function normalizeStoredValueCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, "");
}

/**
 * Format a non-sensitive masked display string (`****-LAST4`) from a code or last-4 suffix.
 */
export function maskStoredValueCode(last4: string): string {
  const cleaned = last4.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const suffix = cleaned.slice(-4).padStart(4, "*");
  return `****-${suffix}`;
}

function toSafeNonNegInt(val: number | undefined | null): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val));
}

/**
 * Aggregate deferred revenue liability, redemptions, and recognized breakage across stored-value accounts.
 */
export function computeStoredValueLiabilitySummary(
  accounts: readonly StoredValueSummaryInput[]
): StoredValueLiabilitySummary {
  let activeAccounts = 0;
  let depletedAccounts = 0;
  let frozenAccounts = 0;
  let expiredAccounts = 0;
  let totalIssuedCents = 0;
  let totalRedeemedCents = 0;
  let outstandingLiabilityCents = 0;
  let breakageCents = 0;

  for (const acct of accounts) {
    const initial = toSafeNonNegInt(acct.initialBalanceCents);
    const current = toSafeNonNegInt(acct.currentBalanceCents);
    const loaded =
      acct.totalLoadedCents !== undefined ? toSafeNonNegInt(acct.totalLoadedCents) : initial;
    const redeemed =
      acct.totalRedeemedCents !== undefined
        ? toSafeNonNegInt(acct.totalRedeemedCents)
        : Math.max(0, loaded - current);

    totalIssuedCents += loaded;
    totalRedeemedCents += redeemed;

    if (acct.status === "active") {
      activeAccounts += 1;
      outstandingLiabilityCents += current;
    } else if (acct.status === "frozen") {
      frozenAccounts += 1;
      outstandingLiabilityCents += current;
    } else if (acct.status === "expired") {
      expiredAccounts += 1;
      breakageCents += current;
    } else if (acct.status === "depleted") {
      depletedAccounts += 1;
    }
  }

  return {
    totalAccounts: accounts.length,
    activeAccounts,
    depletedAccounts,
    frozenAccounts,
    expiredAccounts,
    totalIssuedCents,
    totalRedeemedCents,
    outstandingLiabilityCents,
    breakageCents,
  };
}
