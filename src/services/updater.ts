import { isTauriRuntime } from "../library/libraryService";

export const APP_VERSION = "1.5.0";
export const GITHUB_REPO = "zzf7ktx/fnote";
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const WEB_APP_URL = "https://ffnote.vercel.app";

export type AppPlatform = "android" | "windows" | "desktop" | "web";

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  sizeBytes: number;
  digest?: string | null;
}

export interface UpdateInstallProgress {
  pct: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseUrl: string;
  publishedAt: string | null;
  notes: string;
  platform: AppPlatform;
  recommendedAsset: ReleaseAssetInfo | null;
  allAssets: ReleaseAssetInfo[];
}

export function detectPlatform(): AppPlatform {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent || "";
  if (!isTauriRuntime()) return "web";
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua)) return "windows";
  return "desktop";
}

/**
 * Open an external download or GitHub Release URL reliably across:
 * - Windows Tauri Desktop (via tauri-plugin-opener -> system browser)
 * - Android Tauri APK (via tauri-plugin-opener -> Android ACTION_VIEW Intent)
 * - Web Browser (via window.open)
 */
export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch {
      // fall through to window.open fallback
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function parseVersionParts(v: string): [number, number, number] {
  const clean = v.trim().replace(/^v/i, "").split("-")[0];
  const parts = clean.split(".").map((n) => Number.parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseVersionParts(candidate);
  const b = parseVersionParts(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function pickRecommendedAsset(
  assets: ReleaseAssetInfo[],
  platform: AppPlatform
): ReleaseAssetInfo | null {
  if (assets.length === 0) return null;
  if (platform === "android") {
    return assets.find((a) => a.name.toLowerCase().endsWith(".apk")) ?? null;
  }
  if (platform === "windows") {
    return (
      assets.find((a) => a.name.toLowerCase().endsWith("-setup.exe")) ??
      assets.find((a) => a.name.toLowerCase().endsWith(".exe")) ??
      assets.find((a) => a.name.toLowerCase().endsWith(".msi")) ??
      null
    );
  }
  return null;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const platform = detectPlatform();
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });

  if (res.status === 404) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      hasUpdate: false,
      releaseName: `FNote v${APP_VERSION}`,
      releaseUrl: RELEASES_PAGE_URL,
      publishedAt: null,
      notes: "You are running the current release.",
      platform,
      recommendedAsset: null,
      allAssets: [],
    };
  }

  if (!res.ok) {
    throw new Error(`Could not check GitHub releases (${res.status})`);
  }

  const data = (await res.json()) as {
    tag_name?: string;
    name?: string;
    html_url?: string;
    published_at?: string;
    body?: string;
    assets?: Array<{
      name: string;
      browser_download_url: string;
      size: number;
      digest?: string | null;
    }>;
  };

  const latestVersion = (data.tag_name || APP_VERSION).replace(/^v/i, "");
  const allAssets: ReleaseAssetInfo[] = (data.assets || []).map((a) => ({
    name: a.name,
    downloadUrl: a.browser_download_url,
    sizeBytes: a.size || 0,
    digest: a.digest ?? null,
  }));

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: isNewerVersion(latestVersion, APP_VERSION),
    releaseName: data.name || `FNote v${latestVersion}`,
    releaseUrl: data.html_url || RELEASES_PAGE_URL,
    publishedAt: data.published_at || null,
    notes: (data.body || "").trim(),
    platform,
    recommendedAsset: pickRecommendedAsset(allAssets, platform),
    allAssets,
  };
}

interface AndroidUpdaterBridge {
  isAvailable: () => boolean;
  canInstallPackages: () => boolean;
  startUpdate: (url: string, fileName: string, expectedSha256: string) => void;
  cancelUpdate: () => void;
}

type AndroidUpdateEvent =
  | {
      type: "progress";
      pct: number;
      downloadedBytes: number;
      totalBytes: number;
      stage: string;
    }
  | { type: "done" }
  | { type: "error"; message: string };

declare global {
  interface Window {
    __FNOTE_ANDROID_UPDATER__?: AndroidUpdaterBridge;
    __fnoteAndroidUpdateEvent?: (event: AndroidUpdateEvent) => void;
  }
}

function getAndroidUpdaterBridge(): AndroidUpdaterBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = window.__FNOTE_ANDROID_UPDATER__;
  if (bridge && typeof bridge.isAvailable === "function" && bridge.isAvailable()) {
    return bridge;
  }
  return null;
}

export async function canSelfUpdateInApp(): Promise<boolean> {
  if (getAndroidUpdaterBridge()) return true;
  if (!isTauriRuntime()) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("app_can_self_update");
  } catch {
    return false;
  }
}

export async function installAppUpdateInPlace(
  asset: ReleaseAssetInfo,
  onProgress?: (p: UpdateInstallProgress) => void
): Promise<void> {
  const androidBridge = getAndroidUpdaterBridge();
  if (androidBridge) {
    return new Promise<void>((resolve, reject) => {
      window.__fnoteAndroidUpdateEvent = (ev) => {
        if (!ev) return;
        if (ev.type === "progress") {
          onProgress?.({
            pct: ev.pct,
            downloadedBytes: ev.downloadedBytes,
            totalBytes: ev.totalBytes,
            stage: ev.stage,
          });
        } else if (ev.type === "done") {
          delete window.__fnoteAndroidUpdateEvent;
          resolve();
        } else if (ev.type === "error") {
          delete window.__fnoteAndroidUpdateEvent;
          reject(new Error(ev.message || "Android update failed."));
        }
      };
      try {
        androidBridge.startUpdate(asset.downloadUrl, asset.name, asset.digest ?? "");
      } catch (err) {
        delete window.__fnoteAndroidUpdateEvent;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<UpdateInstallProgress>("app-update-progress", (ev) => {
    if (onProgress && ev.payload) {
      onProgress(ev.payload);
    }
  });
  try {
    await invoke("app_download_and_install_update", {
      url: asset.downloadUrl,
      fileName: asset.name,
      expectedSha256: asset.digest ?? null,
    });
  } finally {
    unlisten();
  }
}

export async function cancelAppUpdateInstall(): Promise<void> {
  const androidBridge = getAndroidUpdaterBridge();
  if (androidBridge) {
    try {
      androidBridge.cancelUpdate();
    } catch {
      // ignore
    }
    return;
  }
  if (!isTauriRuntime()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("app_cancel_update");
  } catch {
    // ignore
  }
}
