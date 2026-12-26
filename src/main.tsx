import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AdminPage } from "./components/AdminPage";
import { isTauriRuntime } from "./library/libraryService";
import "./styles/app.css";

function isWebAdminRoute(): boolean {
  if (typeof window === "undefined") return false;
  // Admin page is strictly WEB-ONLY — never mounted inside the Tauri desktop app
  if (isTauriRuntime()) return false;
  const path = window.location.pathname.replace(/\/+$/, "");
  return path === "/admin" || window.location.hash === "#/admin";
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isWebAdminRoute() ? <AdminPage /> : <App />}
  </React.StrictMode>
);
