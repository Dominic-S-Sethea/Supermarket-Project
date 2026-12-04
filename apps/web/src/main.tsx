import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts.ts";
import "./styles/pm-tokens-and-themes.css";
import "./styles/pm-shell-and-modules.css";
import "./index.css";
import "./styles/token-bridge.css";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { UndoProvider } from "./hooks/useUndo";
import { ThemeProvider } from "./theme/ThemeProvider";

const CustomerDisplayView = lazy(() =>
  import("./views/CustomerDisplayView").then((m) => ({ default: m.CustomerDisplayView }))
);

const isCustomerDisplay =
  typeof window !== "undefined" &&
  window.location.pathname.replace(/\/+$/, "") === "/customer-display";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary scope={isCustomerDisplay ? "Customer Display" : "SupermarketOS"}>
      <ThemeProvider>
        <UndoProvider>
          {isCustomerDisplay ? (
            <Suspense
              fallback={
                <div className="pm-auth-shell login-shell">
                  <div className="panel">Loading Customer Display...</div>
                </div>
              }
            >
              <CustomerDisplayView />
            </Suspense>
          ) : (
            <App />
          )}
        </UndoProvider>
      </ThemeProvider>
    </ErrorBoundary>
  </StrictMode>
);

