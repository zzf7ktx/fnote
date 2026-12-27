import { isTauriRuntime } from "../library/libraryService";

export const APP_VERSION = "1.1.0";
export const GITHUB_REPO = "zzf7ktx/fnote";
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const WEB_APP_URL = "https://ffnote.vercel.app";

export type AppPlatform = "android" | "windows" | "desktop" | "web";

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  sizeBytes: number;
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
    }>;
  };

  const latestVersion = (data.tag_name || APP_VERSION).replace(/^v/i, "");
  const allAssets: ReleaseAssetInfo[] = (data.assets || []).map((a) => ({
    name: a.name,
    downloadUrl: a.browser_download_url,
    sizeBytes: a.size || 0,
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
