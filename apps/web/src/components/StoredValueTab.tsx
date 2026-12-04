import { useCallback, useEffect, useRef, useState } from "react";
import type {
  StoredValueAccountDto,
  StoredValueAccountType,
  StoredValueLedgerEntryDto,
  StoredValueStatus,
  UserRole,
} from "@supermarket/shared/dtos";
import { formatMoney } from "@supermarket/shared/money";
import {
  Copy,
  CreditCard,
  Download,
  History,
  Lock,
  Plus,
  RefreshCw,
  Unlock,
  X,
} from "lucide-react";
import { apiGet, apiPatch, apiPost } from "../api";
import { SlideDrawer } from "./AccessibleDialog";

interface StoredValueSummary {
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

const STATUS_BADGE: Record<StoredValueStatus, string> = {
  active: "tag-green",
  frozen: "tag-amber",
  depleted: "tag-neutral",
  expired: "tag-red",
};

const TYPE_LABEL: Record<StoredValueAccountType, string> = {
  gift_card: "Gift Card",
  store_credit: "Store Credit",
  paper_voucher: "Paper Voucher",
};

function computeFallbackSummary(accounts: StoredValueAccountDto[]): StoredValueSummary {
  let activeAccounts = 0;
  let depletedAccounts = 0;
  let frozenAccounts = 0;
  let expiredAccounts = 0;
  let totalIssuedCents = 0;
  let totalRedeemedCents = 0;
  let outstandingLiabilityCents = 0;
  let breakageCents = 0;

  for (const a of accounts) {
    totalIssuedCents += Math.max(0, a.initialBalanceCents);
    totalRedeemedCents += Math.max(0, a.initialBalanceCents - a.currentBalanceCents);
    if (a.status === "active") {
      activeAccounts += 1;
      outstandingLiabilityCents += Math.max(0, a.currentBalanceCents);
    } else if (a.status === "frozen") {
      frozenAccounts += 1;
      outstandingLiabilityCents += Math.max(0, a.currentBalanceCents);
    } else if (a.status === "expired") {
      expiredAccounts += 1;
      breakageCents += Math.max(0, a.currentBalanceCents);
    } else if (a.status === "depleted") {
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

export function StoredValueTab({
  userRole = "owner",
  onFeedback,
  onError,
}: {
  userRole?: UserRole;
  onFeedback?: (msg: string) => void;
  onError?: (msg: string) => void;
}) {
  const canManage = userRole === "owner" || userRole === "manager";

  const [accounts, setAccounts] = useState<StoredValueAccountDto[]>([]);
  const [summary, setSummary] = useState<StoredValueSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // Issue form
  const [accountType, setAccountType] = useState<StoredValueAccountType>("gift_card");
  const [initialBalanceUsd, setInitialBalanceUsd] = useState("25.00");
  const [validDays, setValidDays] = useState("365");
  const [issueNote, setIssueNote] = useState("");
  const [issuedBanner, setIssuedBanner] = useState<{
    issuedCode: string;
    account: StoredValueAccountDto;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Ledger Drawer
  const [drawerAccount, setDrawerAccount] = useState<StoredValueAccountDto | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<StoredValueLedgerEntryDto[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [reloadUsd, setReloadUsd] = useState("10.00");

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;

  const loadAccounts = useCallback(
    async (filter = statusFilter, signal?: AbortSignal) => {
      setLoading(true);
      setLocalError(null);
      try {
        const qs =
          filter && filter !== "all" ? `?status=${encodeURIComponent(filter)}` : "";
        const res = await apiGet<{
          summary?: StoredValueSummary;
          accounts: StoredValueAccountDto[];
        }>(`/api/stored-value/accounts${qs}`, signal);
        if (signal?.aborted) return;
        setAccounts(res.accounts);
        setSummary(res.summary ?? computeFallbackSummary(res.accounts));
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          const msg =
            err instanceof Error ? err.message : "Failed loading stored-value accounts.";
          setLocalError(msg);
          onErrorRef.current?.(msg);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAccounts(statusFilter, controller.signal);
    return () => controller.abort();
  }, [statusFilter, loadAccounts]);

  const openLedgerDrawer = async (acct: StoredValueAccountDto) => {
    setDrawerAccount(acct);
    setLoadingLedger(true);
    setLedgerEntries([]);
    try {
      const res = await apiGet<{
        account?: StoredValueAccountDto;
        entries?: StoredValueLedgerEntryDto[];
        ledger?: StoredValueLedgerEntryDto[];
      }>(`/api/stored-value/accounts/${acct.id}/ledger`);
      if (res.account) setDrawerAccount(res.account);
      setLedgerEntries(res.entries ?? res.ledger ?? []);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed loading stored-value account ledger.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setLoadingLedger(false);
    }
  };

  const handleIssueAccount = async () => {
    if (!canManage || busyId) return;
    setLocalError(null);
    const parsedUsd = Number(initialBalanceUsd);
    const balanceCents = Math.round(parsedUsd * 100);
    if (!Number.isFinite(parsedUsd) || balanceCents < 1) {
      const msg = "Initial stored-value balance must be at least $0.01.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
      return;
    }
    const parsedDays = validDays.trim() ? Math.trunc(Number(validDays)) : undefined;
    if (parsedDays !== undefined && (!Number.isInteger(parsedDays) || parsedDays < 1)) {
      const msg = "Valid days must be a positive whole number.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
      return;
    }

    setBusyId("issue");
    try {
      const res = await apiPost<{
        issuedCode: string;
        account: StoredValueAccountDto;
      }>("/api/stored-value/accounts", {
        accountType,
        initialBalanceCents: balanceCents,
        validDays: parsedDays,
        note: issueNote.trim() || null,
      });
      setIssuedBanner(res);
      setCopiedCode(false);
      setIssueNote("");
      onFeedbackRef.current?.(
        `Issued ${TYPE_LABEL[res.account.accountType]} ${res.account.maskedCode} (${formatMoney(res.account.initialBalanceCents)}).`
      );
      await loadAccounts(statusFilter);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed issuing stored-value card.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleFreeze = async (acct: StoredValueAccountDto) => {
    if (!canManage || busyId) return;
    const nextStatus = acct.status === "frozen" ? "active" : "frozen";
    setBusyId(`status-${acct.id}`);
    setLocalError(null);
    try {
      const res = await apiPatch<{ account: StoredValueAccountDto }>(
        `/api/stored-value/accounts/${acct.id}/status`,
        { status: nextStatus }
      );
      onFeedbackRef.current?.(
        `${res.account.maskedCode} is now ${res.account.status}.`
      );
      if (drawerAccount?.id === acct.id) {
        setDrawerAccount(res.account);
      }
      await loadAccounts(statusFilter);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed updating stored-value card status.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleReload = async () => {
    if (!canManage || !drawerAccount || busyId) return;
    const parsedUsd = Number(reloadUsd);
    const amountCents = Math.round(parsedUsd * 100);
    if (!Number.isFinite(parsedUsd) || amountCents < 1) {
      onErrorRef.current?.("Reload amount must be at least $0.01.");
      return;
    }
    setBusyId(`reload-${drawerAccount.id}`);
    try {
      const res = await apiPost<{ account: StoredValueAccountDto }>(
        `/api/stored-value/accounts/${drawerAccount.id}/reload`,
        { amountCents }
      );
      setDrawerAccount(res.account);
      onFeedbackRef.current?.(
        `Reloaded ${res.account.maskedCode} (+${formatMoney(amountCents)}); new balance ${formatMoney(res.account.currentBalanceCents)}.`
      );
      await Promise.all([loadAccounts(statusFilter), openLedgerDrawer(res.account)]);
    } catch (err) {
      onErrorRef.current?.(
        err instanceof Error ? err.message : "Failed reloading stored-value account."
      );
    } finally {
      setBusyId(null);
    }
  };

  const effectiveSummary = summary ?? computeFallbackSummary(accounts);

  return (
    <div className="stack-md" style={{ gap: 20 }}>
      {/* Deferred Liability KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Active Accounts</div>
          <div className="kpi-value mono">{effectiveSummary.activeAccounts}</div>
          <div className="kpi-sub">
            {effectiveSummary.totalAccounts} total · {effectiveSummary.frozenAccounts} frozen
          </div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Total Issued</div>
          <div className="kpi-value mono">{formatMoney(effectiveSummary.totalIssuedCents)}</div>
          <div className="kpi-sub">Cumulative gift card &amp; store credit loads</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Total Redeemed</div>
          <div className="kpi-value mono" style={{ color: "var(--accent-primary-ink)" }}>
            {formatMoney(effectiveSummary.totalRedeemedCents)}
          </div>
          <div className="kpi-sub">Settled across POS checkouts</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Outstanding Liability</div>
          <div className="kpi-value mono" style={{ color: "var(--accent-amber-ink)" }}>
            {formatMoney(effectiveSummary.outstandingLiabilityCents)}
          </div>
          <div className="kpi-sub">Deferred revenue (active + frozen)</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Breakage</div>
          <div className="kpi-value mono">{formatMoney(effectiveSummary.breakageCents)}</div>
          <div className="kpi-sub">
            {effectiveSummary.expiredAccounts} expired unredeemed account(s)
          </div>
        </div>
      </div>

      {localError && !onError && (
        <div className="banner banner-red" role="alert">
          <span>{localError}</span>
        </div>
      )}

      {issuedBanner && (
        <div
          id="stored-value-issued-banner"
          className="banner banner-green"
          role="status"
          style={{ flexWrap: "wrap", gap: 10 }}
        >
          <div>
            <div>
              <strong>One-Time Issued Code ({TYPE_LABEL[issuedBanner.account.accountType]}):</strong>{" "}
              <code
                className="mono"
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  padding: "2px 8px",
                  borderRadius: 6,
                  background: "var(--bg-surface)",
                  border: "1px solid var(--accent-green-border)",
                }}
              >
                {issuedBanner.issuedCode}
              </code>{" "}
              <span className="mono">
                ({formatMoney(issuedBanner.account.initialBalanceCents)})
              </span>
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              Present or print this code for the shopper now. For security, PostgreSQL stores only an HMAC-SHA256 hash and masked{" "}
              <span className="mono">{issuedBanner.account.maskedCode}</span>.
            </div>
          </div>
          <div style={{ display: "inline-flex", gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  void navigator.clipboard.writeText(issuedBanner.issuedCode);
                  setCopiedCode(true);
                }
              }}
            >
              <Copy size={12} aria-hidden="true" /> {copiedCode ? "Copied" : "Copy Code"}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setIssuedBanner(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className={canManage ? "grid-asymmetric" : undefined}>
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <CreditCard
                  size={15}
                  aria-hidden="true"
                  style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
                />
                Stored-Value Accounts Register ({accounts.length})
              </h2>
              <p className="panel-desc">
                Hashed gift cards, store-credit refund balances, and paper vouchers with immutable balance ledger entries.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                id="sv-status-filter"
                aria-label="Filter stored-value accounts by status"
                className="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="frozen">Frozen</option>
                <option value="depleted">Depleted</option>
                <option value="expired">Expired</option>
              </select>
              <a
                id="export-stored-value-csv-link"
                className="btn btn-sm"
                href="/api/exports/stored-value-liability.csv"
                download={`supermarket-os-stored-value-liability-${new Date().toISOString().slice(0, 10)}.csv`}
              >
                <Download size={13} aria-hidden="true" /> Export Liability CSV
              </a>
              <button
                type="button"
                className="btn btn-sm"
                disabled={loading}
                onClick={() => void loadAccounts(statusFilter)}
              >
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
            </div>
          </div>

          <div className="table-wrap" role="region" aria-label="Stored-value accounts register" tabIndex={0}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Masked Code</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th className="text-right">Initial</th>
                  <th className="text-right">Balance</th>
                  <th>Expires</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && accounts.length === 0 ? (
                  <tr>
                    <td colSpan={7}>Loading stored-value accounts...</td>
                  </tr>
                ) : accounts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      style={{ textAlign: "center", color: "var(--ink-muted)", padding: "20px 12px" }}
                    >
                      No stored-value accounts match the selected filter.
                    </td>
                  </tr>
                ) : (
                  accounts.map((acct) => (
                    <tr key={acct.id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>
                          {acct.maskedCode}
                        </div>
                        {acct.note && (
                          <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            {acct.note}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className="tag tag-blue">{TYPE_LABEL[acct.accountType]}</span>
                      </td>
                      <td>
                        <span className={`tag mono ${STATUS_BADGE[acct.status]}`}>
                          {acct.status}
                        </span>
                      </td>
                      <td className="text-right mono">{formatMoney(acct.initialBalanceCents)}</td>
                      <td className="text-right mono" style={{ fontWeight: 700 }}>
                        {formatMoney(acct.currentBalanceCents)}
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        {acct.expiresAt
                          ? new Date(acct.expiresAt).toLocaleDateString()
                          : "No expiry"}
                      </td>
                      <td className="text-right">
                        <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void openLedgerDrawer(acct)}
                          >
                            <History size={12} aria-hidden="true" /> Ledger
                          </button>
                          {canManage && (acct.status === "active" || acct.status === "frozen") && (
                            <button
                              type="button"
                              className={`btn btn-sm ${acct.status === "active" ? "btn-amber" : "btn-primary"}`}
                              disabled={busyId !== null}
                              onClick={() => void handleToggleFreeze(acct)}
                            >
                              {acct.status === "frozen" ? (
                                <>
                                  <Unlock size={12} aria-hidden="true" /> Unfreeze
                                </>
                              ) : (
                                <>
                                  <Lock size={12} aria-hidden="true" /> Freeze
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {canManage && (
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  <Plus
                    size={15}
                    aria-hidden="true"
                    style={{ verticalAlign: "middle", marginRight: 6 }}
                  />
                  Issue Gift Card / Voucher
                </h2>
                <p className="panel-desc">
                  Generates a cryptographically random code stored strictly as a keyed SHA-256 hash.
                </p>
              </div>
            </div>

            <div className="stack-md" style={{ gap: 11 }}>
              <div className="field">
                <label htmlFor="sv-account-type-select">Account Type</label>
                <select
                  id="sv-account-type-select"
                  className="select"
                  value={accountType}
                  onChange={(e) => setAccountType(e.target.value as StoredValueAccountType)}
                  disabled={busyId !== null}
                >
                  <option value="gift_card">Gift Card (GC-XXXX)</option>
                  <option value="store_credit">Store Credit (SC-XXXX)</option>
                  <option value="paper_voucher">Paper Voucher (VC-XXXX)</option>
                </select>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label htmlFor="sv-initial-balance-input">Initial Balance ($ USD)</label>
                  <input
                    id="sv-initial-balance-input"
                    type="number"
                    min="0.01"
                    step="0.01"
                    className="input mono"
                    value={initialBalanceUsd}
                    onChange={(e) => setInitialBalanceUsd(e.target.value)}
                    disabled={busyId !== null}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sv-valid-days-input">Valid Days</label>
                  <input
                    id="sv-valid-days-input"
                    type="number"
                    min={1}
                    max={3650}
                    className="input mono"
                    value={validDays}
                    onChange={(e) => setValidDays(e.target.value)}
                    disabled={busyId !== null}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="sv-note-input">Issuance Note (Optional)</label>
                <input
                  id="sv-note-input"
                  className="input"
                  placeholder="e.g. Corporate gift, customer goodwill credit..."
                  value={issueNote}
                  onChange={(e) => setIssueNote(e.target.value)}
                  disabled={busyId !== null}
                />
              </div>

              <button
                id="sv-issue-btn"
                type="button"
                className="btn btn-primary"
                disabled={busyId !== null}
                onClick={() => void handleIssueAccount()}
              >
                <CreditCard size={14} aria-hidden="true" />{" "}
                {busyId === "issue" ? "Issuing Card..." : "Issue Gift Card / Voucher"}
              </button>
            </div>
          </section>
        )}
      </div>

      <SlideDrawer
        open={Boolean(drawerAccount)}
        onClose={() => setDrawerAccount(null)}
        labelledBy="sv-ledger-drawer-title"
      >
        {drawerAccount && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div>
                <h2 id="sv-ledger-drawer-title" style={{ margin: 0, fontSize: 18 }}>
                  Stored-Value Ledger · <span className="mono">{drawerAccount.maskedCode}</span>
                </h2>
                <p className="panel-desc">
                  {TYPE_LABEL[drawerAccount.accountType]} · Issued by {drawerAccount.issuedBy}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Close stored-value ledger drawer"
                onClick={() => setDrawerAccount(null)}
              >
                <X size={14} aria-hidden="true" /> Close
              </button>
            </div>

            <div className="totals-box">
              <div className="total-row">
                <span>Status</span>
                <span className={`tag mono ${STATUS_BADGE[drawerAccount.status]}`}>
                  {drawerAccount.status}
                </span>
              </div>
              <div className="total-row">
                <span>Initial Load</span>
                <span className="mono">{formatMoney(drawerAccount.initialBalanceCents)}</span>
              </div>
              <div className="total-row grand">
                <span>Current Balance</span>
                <span className="mono">{formatMoney(drawerAccount.currentBalanceCents)}</span>
              </div>
            </div>

            {canManage &&
              (drawerAccount.status === "active" || drawerAccount.status === "depleted") && (
                <div className="triage-box" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                  <div className="field" style={{ flex: 1, minWidth: 130 }}>
                    <label htmlFor="sv-reload-amount-input">Reload Amount ($ USD)</label>
                    <input
                      id="sv-reload-amount-input"
                      type="number"
                      min="0.01"
                      step="0.01"
                      className="input mono"
                      value={reloadUsd}
                      onChange={(e) => setReloadUsd(e.target.value)}
                      disabled={busyId !== null}
                    />
                  </div>
                  <button
                    id="sv-reload-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyId !== null}
                    onClick={() => void handleReload()}
                  >
                    <Plus size={13} aria-hidden="true" /> Reload Balance
                  </button>
                </div>
              )}

            <div className="table-wrap" role="region" aria-label="Stored-value balance ledger" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th className="text-right">Amount</th>
                    <th className="text-right">Balance After</th>
                    <th>Actor / Date</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingLedger ? (
                    <tr>
                      <td colSpan={4}>Loading ledger transactions...</td>
                    </tr>
                  ) : ledgerEntries.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: "center", color: "var(--ink-muted)", padding: 16 }}>
                        No ledger transactions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    ledgerEntries.map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <span className="tag tag-neutral mono">{entry.entryType}</span>
                          {entry.note && (
                            <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 2 }}>
                              {entry.note}
                            </div>
                          )}
                        </td>
                        <td className="text-right mono">
                          {entry.amountCents >= 0 ? "+" : ""}
                          {formatMoney(entry.amountCents)}
                        </td>
                        <td className="text-right mono" style={{ fontWeight: 700 }}>
                          {formatMoney(entry.balanceAfterCents)}
                        </td>
                        <td>
                          <div style={{ fontSize: 12 }}>{entry.actor}</div>
                          <div className="mono" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                            {new Date(entry.createdAt).toLocaleString()}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SlideDrawer>
    </div>
  );
}
