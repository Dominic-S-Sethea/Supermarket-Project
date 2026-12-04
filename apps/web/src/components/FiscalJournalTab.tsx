import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FiscalChainVerificationDto,
  FiscalJournalEntryDto,
} from "@supermarket/shared/dtos";
import { formatMoney } from "@supermarket/shared/money";
import {
  AlertOctagon,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { apiGet } from "../api";

export function FiscalJournalTab({
  onFeedback,
  onError,
}: {
  onFeedback?: (msg: string) => void;
  onError?: (msg: string) => void;
}) {
  const [entries, setEntries] = useState<FiscalJournalEntryDto[]>([]);
  const [registers, setRegisters] = useState<string[]>([]);
  const [registerFilter, setRegisterFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<FiscalChainVerificationDto | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;

  const loadJournal = useCallback(
    async (reg = registerFilter, signal?: AbortSignal) => {
      setLoading(true);
      setLocalError(null);
      try {
        const qs = new URLSearchParams({ limit: "200" });
        if (reg && reg !== "all") {
          qs.set("registerCode", reg);
        }
        const res = await apiGet<{
          entries?: FiscalJournalEntryDto[];
          registers?: string[];
        }>(`/api/fiscal/journal?${qs.toString()}`, signal);
        if (signal?.aborted) return;
        const list = res.entries ?? [];
        setEntries(list);
        if (Array.isArray(res.registers) && res.registers.length > 0) {
          setRegisters(res.registers);
        } else {
          const seen = Array.from(new Set(list.map((e) => e.registerCode))).sort();
          if (seen.length > 0) {
            setRegisters((prev) => Array.from(new Set([...prev, ...seen])).sort());
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          const msg =
            err instanceof Error ? err.message : "Failed loading tamper-evident fiscal journal.";
          setLocalError(msg);
          onErrorRef.current?.(msg);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [registerFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadJournal(registerFilter, controller.signal);
    return () => controller.abort();
  }, [registerFilter, loadJournal]);

  const handleVerifyChain = async () => {
    if (verifying) return;
    setVerifying(true);
    setLocalError(null);
    try {
      const qs =
        registerFilter && registerFilter !== "all"
          ? `?registerCode=${encodeURIComponent(registerFilter)}`
          : "";
      const res = await apiGet<FiscalChainVerificationDto>(`/api/fiscal/verify${qs}`);
      setVerifyResult(res);
      if (res.valid) {
        onFeedbackRef.current?.(
          `Fiscal hash chain INTACT (${res.totalEntries} entries across ${res.registersChecked} register(s)).`
        );
      } else {
        onErrorRef.current?.(
          `TAMPER ALERT: ${res.brokenRegisters.length} register chain(s) failed cryptographic verification.`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed verifying fiscal hash chain integrity.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setVerifying(false);
    }
  };

  const registerOptions = useMemo(() => {
    const set = new Set<string>(registers);
    for (const e of entries) set.add(e.registerCode);
    return Array.from(set).sort();
  }, [registers, entries]);

  const latestSeq = entries.reduce((max, e) => Math.max(max, e.fiscalSeq), 0);
  const csvHref =
    registerFilter !== "all"
      ? `/api/exports/fiscal-journal.csv?registerCode=${encodeURIComponent(registerFilter)}`
      : "/api/exports/fiscal-journal.csv";
  const jsonHref =
    registerFilter !== "all"
      ? `/api/exports/fiscal-journal.json?registerCode=${encodeURIComponent(registerFilter)}`
      : "/api/exports/fiscal-journal.json";

  return (
    <div className="stack-md" style={{ gap: 20 }}>
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Journal Entries</div>
          <div className="kpi-value mono">{entries.length}</div>
          <div className="kpi-sub">Append-only fiscal sequence rows</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Latest Sequence</div>
          <div className="kpi-value mono">{latestSeq > 0 ? `#${latestSeq}` : "—"}</div>
          <div className="kpi-sub">Monotonic per-register counter</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Registers Tracked</div>
          <div className="kpi-value mono">{registerOptions.length}</div>
          <div className="kpi-sub">Advisory-locked sequential writers</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Chain Verification</div>
          <div className="kpi-value">
            {verifyResult === null ? (
              <span className="tag tag-neutral">Not Checked</span>
            ) : verifyResult.valid ? (
              <span className="tag tag-green">INTACT</span>
            ) : (
              <span className="tag tag-red">TAMPER ALERT</span>
            )}
          </div>
          <div className="kpi-sub">
            {verifyResult
              ? `${verifyResult.totalEntries} checked · ${verifyResult.registersChecked} register(s)`
              : "SHA-256 chain + HMAC-SHA256 signature"}
          </div>
        </div>
      </div>

      {localError && !onError && (
        <div className="banner banner-red" role="alert">
          <span>{localError}</span>
        </div>
      )}

      {verifyResult &&
        (verifyResult.valid ? (
          <div id="fiscal-verify-banner" className="banner banner-green" role="status">
            <span>
              <CheckCircle2
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6 }}
              />
              <strong>INTACT:</strong> Verified{" "}
              <strong className="mono">{verifyResult.totalEntries}</strong> fiscal entry(ies) across{" "}
              <strong className="mono">{verifyResult.registersChecked}</strong> register(s) with zero
              sequence gaps, hash breaks, or signature mismatches.
            </span>
          </div>
        ) : (
          <div
            id="fiscal-verify-banner"
            className="banner banner-red"
            role="alert"
            style={{ flexDirection: "column", alignItems: "flex-start", gap: 6 }}
          >
            <div>
              <AlertOctagon
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6 }}
              />
              <strong>TAMPER ALERT:</strong> Fiscal hash chain verification failed across{" "}
              <strong className="mono">{verifyResult.brokenRegisters.length}</strong> register(s) (
              {verifyResult.totalEntries} entry(ies) audited).
            </div>
            {verifyResult.brokenRegisters.map((brk) => (
              <div key={brk.registerCode} className="mono" style={{ fontSize: 12 }}>
                Register <strong>{brk.registerCode}</strong>
                {brk.firstBrokenSeq !== null ? ` (first broken seq #${brk.firstBrokenSeq})` : ""}:{" "}
                {brk.errors.join(" | ")}
              </div>
            ))}
          </div>
        ))}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <ShieldCheck
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
              />
              Tamper-Evident POS Fiscal Hash Chain ({entries.length})
            </h2>
            <p className="panel-desc">
              Every sale, refund, and void is chained sequentially per register using canonical SHA-256 digests and HMAC-SHA256 fiscal signatures.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select
              id="fiscal-register-filter"
              aria-label="Filter fiscal journal by register"
              className="select"
              value={registerFilter}
              onChange={(e) => {
                setRegisterFilter(e.target.value);
                setVerifyResult(null);
              }}
            >
              <option value="all">All Registers</option>
              {registerOptions.map((reg) => (
                <option key={reg} value={reg}>
                  {reg}
                </option>
              ))}
            </select>
            <button
              id="fiscal-verify-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={verifying}
              onClick={() => void handleVerifyChain()}
            >
              <ShieldCheck size={13} aria-hidden="true" />{" "}
              {verifying ? "Verifying Chain..." : "Verify Chain Integrity"}
            </button>
            <a
              id="export-fiscal-csv-link"
              className="btn btn-sm"
              href={csvHref}
              download={`supermarket-os-fiscal-journal-${new Date().toISOString().slice(0, 10)}.csv`}
            >
              <Download size={13} aria-hidden="true" /> Export CSV
            </a>
            <a
              id="export-fiscal-json-link"
              className="btn btn-sm"
              href={jsonHref}
              download={`supermarket-os-fiscal-journal-${new Date().toISOString().slice(0, 10)}.json`}
            >
              <Download size={13} aria-hidden="true" /> Export JSON
            </a>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading}
              onClick={() => void loadJournal(registerFilter)}
            >
              <RefreshCw size={13} aria-hidden="true" /> Refresh
            </button>
          </div>
        </div>

        <div className="table-wrap" role="region" aria-label="Fiscal hash chain journal" tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Seq #</th>
                <th>Register</th>
                <th>Receipt #</th>
                <th>Kind</th>
                <th className="text-right">Total</th>
                <th>Prev Hash</th>
                <th>Entry Hash</th>
                <th>Sig</th>
              </tr>
            </thead>
            <tbody>
              {loading && entries.length === 0 ? (
                <tr>
                  <td colSpan={8}>Loading fiscal hash chain journal...</td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    style={{ textAlign: "center", color: "var(--ink-muted)", padding: "20px 12px" }}
                  >
                    No fiscal journal entries recorded for this filter yet.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>
                      #{entry.fiscalSeq}
                    </td>
                    <td className="mono">{entry.registerCode}</td>
                    <td>
                      <div className="mono" style={{ fontWeight: 600 }}>
                        {entry.receiptNo}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                        {new Date(entry.soldAt).toLocaleString()}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`tag mono ${
                          entry.kind === "sale"
                            ? "tag-green"
                            : entry.kind === "refund"
                              ? "tag-amber"
                              : "tag-red"
                        }`}
                      >
                        {entry.kind}
                      </span>
                    </td>
                    <td className="text-right mono" style={{ fontWeight: 700 }}>
                      {formatMoney(entry.totalCents)}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }} title={entry.prevEntryHash}>
                      {entry.prevEntryHash === "GENESIS"
                        ? "GENESIS"
                        : `${entry.prevEntryHash.slice(0, 12)}…`}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }} title={entry.entryHash}>
                      {entry.entryHash.slice(0, 12)}…
                    </td>
                    <td
                      className="mono"
                      style={{ fontSize: 11.5 }}
                      title={entry.fiscalSignature}
                    >
                      {entry.fiscalSignatureShort ?? entry.fiscalSignature.slice(0, 12)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
