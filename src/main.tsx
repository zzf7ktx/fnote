import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { isTauriRuntime } from "./library/libraryService";
import "./styles/app.css";

const AdminPage = React.lazy(() =>
  import("./components/AdminPage").then((m) => ({ default: m.AdminPage }))
);

function isWebAdminRoute(): boolean {
  if (typeof window === "undefined") return false;
  // Admin page is strictly WEB-ONLY — never mounted inside the Tauri desktop app
  if (isTauriRuntime()) return false;
  const path = window.location.pathname.replace(/\/+$/, "");
  return path === "/admin" || window.location.hash === "#/admin";
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isWebAdminRoute() ? (
      <React.Suspense fallback={null}>
        <AdminPage />
      </React.Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
