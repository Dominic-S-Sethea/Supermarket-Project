import { useEffect, useRef, useState, type FormEvent } from "react";
import type { UserRole } from "@supermarket/shared/dtos";
import { Database, KeyRound, ShieldCheck } from "lucide-react";
import { apiPost } from "../api";
import type { ThemeId } from "../lib/theme";
import { ThemeSwitcher } from "./ThemeSwitcher";

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
}

const SHOW_DEMO_PERSONAS =
  import.meta.env.DEV &&
  import.meta.env.MODE === "development" &&
  import.meta.env.VITE_ENABLE_DEMO_LOGIN === "true";

const DEMO_PERSONAS: { label: string; role: string; username: string; pin: string }[] =
  SHOW_DEMO_PERSONAS
    ? [
        { label: "Owner", role: "Full Access + AI", username: "owner", pin: "1111" },
        { label: "Store Manager", role: "GRN, POs & AI", username: "manager", pin: "9999" },
        { label: "Accountant", role: "Audit, Z-Reports & Exports", username: "accountant", pin: "4444" },
        { label: "Cashier (Lane 01)", role: "POS & Shifts", username: "cashier1", pin: "1234" },
        { label: "Stock Clerk", role: "FEFO & Counts", username: "clerk1", pin: "2222" },
      ]
    : [];

export function LoginScreen({
  onLoggedIn,
  sessionNotice,
  apiHealthy = true,
  onRetryConnection,
  theme,
  onThemeChange,
}: {
  onLoggedIn: (user: SessionUser) => void;
  sessionNotice?: string | null;
  apiHealthy?: boolean;
  onRetryConnection?: () => void;
  theme?: ThemeId;
  onThemeChange?: (next: ThemeId) => void;
}) {
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"username" | "pin" | "both" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo?.(0, 0);
    }
    usernameRef.current?.focus();
  }, []);

  const focusField = (target: "username" | "pin", selectAll = false) => {
    if (typeof window === "undefined") return;
    window.requestAnimationFrame(() => {
      const el = target === "username" ? usernameRef.current : pinRef.current;
      el?.focus();
      if (selectAll) {
        el?.select();
      }
    });
  };

  const submitLogin = async (u = username, p = pin) => {
    const cleanUser = u.trim();
    const cleanPin = p.trim();
    if (!cleanUser) {
      setError("Enter your staff username.");
      setErrorField("username");
      focusField("username");
      return;
    }
    if (cleanPin.length < 4 || cleanPin.length > 64) {
      setError("Staff PIN or password must be 4 to 64 characters.");
      setErrorField("pin");
      focusField("pin", true);
      return;
    }
    setError(null);
    setErrorField(null);
    setSubmitting(true);
    try {
      const res = await apiPost<{ user: SessionUser }>("/api/auth/login", {
        username: cleanUser,
        pin: cleanPin,
      });
      onLoggedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
      setErrorField("both");
      focusField("pin", true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitLogin();
  };

  return (
    <div className="pm-auth-shell login-shell">
      <a href="#login-username" className="skip-link">
        Skip to sign-in form
      </a>
      <div className="pm-auth-orb pm-auth-orb-one" aria-hidden="true" />
      <div className="pm-auth-orb pm-auth-orb-two" aria-hidden="true" />

      <main className="pm-auth-card login-card">
        <header className="pm-auth-header">
          <div
            className="pm-auth-logo-wrap"
            style={{ padding: "18px 20px 16px", gap: 10 }}
          >
            <div
              className="brand-mark"
              aria-hidden="true"
              style={{ width: 46, height: 46, fontSize: 21 }}
            >
              S
            </div>
            <span className="pm-auth-wordmark">
              <span className="pm-auth-wordmark-title">SupermarketOS</span>
              <span className="pm-auth-wordmark-sub">Retail · POS · AI</span>
            </span>
          </div>

          <h1>Staff Sign-In</h1>
          <p>
            {SHOW_DEMO_PERSONAS
              ? "3,120+ SKU Retail Operations, Offline POS & Gemini AI Copilot — pick a local dev role or sign in."
              : "3,120+ SKU Retail Operations, Offline POS & Gemini AI Copilot"}
          </p>
        </header>

        <div
          style={{
            display: "flex",
            justifyContent: "center",
            marginTop: 14,
            marginBottom: 16,
          }}
        >
          <ThemeSwitcher
            theme={theme}
            onChange={onThemeChange}
            variant="surface"
          />
        </div>

        {!apiHealthy && (
          <div className="banner banner-amber" role="alert" style={{ marginBottom: 14 }}>
            <span>Store API is currently unreachable. Check LAN / server health before signing in.</span>
            {onRetryConnection && (
              <button type="button" className="btn btn-sm" onClick={onRetryConnection}>
                Retry
              </button>
            )}
          </div>
        )}

        {sessionNotice && !error && (
          <div className="banner banner-amber" role="status" style={{ marginBottom: 14 }}>
            {sessionNotice}
          </div>
        )}

        {error && (
          <div id="login-error-alert" className="banner banner-red" role="alert" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <form noValidate className="stack-md" style={{ gap: 12 }} onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-username">Username</label>
            <input
              ref={usernameRef}
              id="login-username"
              className="input"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) {
                  setError(null);
                  setErrorField(null);
                }
              }}
              autoComplete="username"
              placeholder="e.g. cashier1 or owner"
              aria-invalid={Boolean(error && (errorField === "username" || errorField === "both")) || undefined}
              aria-describedby={error ? "login-error-alert" : undefined}
              disabled={submitting}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="login-pin">Staff PIN / Password</label>
            <input
              ref={pinRef}
              id="login-pin"
              className="input mono"
              type="password"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                if (error) {
                  setError(null);
                  setErrorField(null);
                }
              }}
              autoComplete="current-password"
              placeholder="4–64 character staff PIN"
              aria-invalid={Boolean(error && (errorField === "pin" || errorField === "both")) || undefined}
              aria-describedby={error ? "login-error-alert" : undefined}
              disabled={submitting}
              minLength={4}
              maxLength={64}
              required
            />
          </div>
          <button
            id="login-submit-btn"
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
          >
            <KeyRound size={14} aria-hidden="true" /> {submitting ? "Signing in..." : "Sign In"}
          </button>
        </form>

        {SHOW_DEMO_PERSONAS && DEMO_PERSONAS.length > 0 && (
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border-hairline)" }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--ink-muted)", marginBottom: 8 }}>
              <ShieldCheck size={12} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 4 }} />
              LOCAL DEV DEMO ROLES
            </div>
            <div className="persona-grid">
              {DEMO_PERSONAS.map((p) => (
                <button
                  key={p.username}
                  type="button"
                  className="quick-sku-btn"
                  disabled={submitting}
                  onClick={() => {
                    setUsername(p.username);
                    setPin(p.pin);
                    void submitLogin(p.username, p.pin);
                  }}
                >
                  <strong style={{ fontSize: 12.5 }}>{p.label}</strong>
                  <span className="mono" style={{ fontSize: 11, color: "var(--ink-secondary)" }}>
                    {p.username} · {p.role}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <footer>
          <Database size={14} aria-hidden="true" />
          <span className="mono" style={{ fontSize: 11, letterSpacing: "0.06em" }}>
            POSTGRESQL LEDGER · OFFLINE POS CACHE · RBAC
          </span>
        </footer>
      </main>
    </div>
  );
}
