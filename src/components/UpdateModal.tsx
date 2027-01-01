import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import {
  APP_VERSION,
  cancelAppUpdateInstall,
  canSelfUpdateInApp,
  installAppUpdateInPlace,
  openExternalUrl,
  RELEASES_PAGE_URL,
  UpdateCheckResult,
  UpdateInstallProgress,
} from "../services/updater";

interface UpdateModalProps {
  checking: boolean;
  error: string | null;
  result: UpdateCheckResult | null;
  onRecheck: () => void;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (!bytes) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  checking,
  error,
  result,
  onRecheck,
  onClose,
}) => {
  const [openingName, setOpeningName] = useState<string | null>(null);
  const [canSelfUpdate, setCanSelfUpdate] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installProgress, setInstallProgress] = useState<UpdateInstallProgress | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installNotice, setInstallNotice] = useState<string | null>(null);
  const isAndroid = result?.platform === "android";

  useEffect(() => {
    let active = true;
    void canSelfUpdateInApp().then((ok) => {
      if (active) setCanSelfUpdate(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleOpenLink = async (url: string, label: string) => {
    setOpeningName(label);
    try {
      await openExternalUrl(url);
    } finally {
      window.setTimeout(() => {
        setOpeningName((prev) => (prev === label ? null : prev));
      }, 1800);
    }
  };

  const handleInstallInPlace = async () => {
    if (!result?.recommendedAsset || installing) return;
    setInstalling(true);
    setInstallError(null);
    setInstallNotice(null);
    setInstallProgress({
      pct: 0,
      downloadedBytes: 0,
      totalBytes: result.recommendedAsset.sizeBytes || 0,
      stage: "Preparing update...",
    });
    try {
      await installAppUpdateInPlace(result.recommendedAsset, (p) => {
        setInstallProgress(p);
      });
      if (result.platform === "android") {
        setInstalling(false);
        setInstallProgress(null);
        setInstallNotice("Android installer opened — tap Update to finish installing.");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cancelled/i.test(msg)) {
        setInstallError(msg);
      }
      setInstalling(false);
      setInstallProgress(null);
    }
  };

  const handleCancelInstall = () => {
    void cancelAppUpdateInstall();
  };

  const handleSafeClose = () => {
    if (installing) return;
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={handleSafeClose}>
      <div className="modal-card update-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>FNote App Updates</h2>
            <p className="modal-subtitle">Installed version: v{APP_VERSION}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={handleSafeClose}
            disabled={installing}
            title="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body update-modal-body">
          {checking ? (
            <div className="update-state-box">
              <RefreshCw size={22} className="spin" />
              <strong>Checking GitHub Releases…</strong>
              <span>Looking for the latest FNote version</span>
            </div>
          ) : error ? (
            <div className="update-state-box is-error">
              <strong>Could not reach GitHub</strong>
              <span>{error}</span>
            </div>
          ) : result ? (
            <>
              <div className={`update-status-hero ${result.hasUpdate ? "has-update" : "up-to-date"}`}>
                <div className="update-hero-icon">
                  {result.hasUpdate ? <Sparkles size={22} /> : <CheckCircle2 size={22} />}
                </div>
                <div>
                  <strong>
                    {result.hasUpdate
                      ? `Update Available: v${result.latestVersion}`
                      : `You're up to date (v${result.currentVersion})`}
                  </strong>
                  <p>
                    {result.hasUpdate
                      ? `${result.releaseName} is ready to download and install.`
                      : result.publishedAt
                      ? `Latest release v${result.latestVersion} published ${new Date(
                          result.publishedAt
                        ).toLocaleDateString()}.`
                      : "You are running the latest version of FNote."}
                  </p>
                </div>
              </div>

              {result.recommendedAsset && result.hasUpdate && (
                <>
                  {canSelfUpdate ? (
                    installing ? (
                      <div className="update-install-progress">
                        <div className="update-install-progress-head">
                          <strong>{installProgress?.stage || "Downloading update..."}</strong>
                          <span>
                            {installProgress && installProgress.totalBytes > 0
                              ? `${formatSize(installProgress.downloadedBytes)} / ${formatSize(
                                  installProgress.totalBytes
                                )} · ${installProgress.pct}%`
                              : `${installProgress?.pct ?? 0}%`}
                          </span>
                        </div>
                        <div className="update-progress-track">
                          <div
                            className="update-progress-fill"
                            style={{ width: `${Math.max(2, installProgress?.pct ?? 0)}%` }}
                          />
                        </div>
                        <div className="update-install-progress-foot">
                          <span>
                            {isAndroid
                              ? "Follow the Android prompt to finish installing."
                              : "FNote will restart automatically once verified."}
                          </span>
                          {(installProgress?.pct ?? 0) < 97 && (
                            <button
                              type="button"
                              className="update-cancel-btn"
                              onClick={handleCancelInstall}
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="update-primary-wrap">
                        <button
                          type="button"
                          className="update-download-primary"
                          onClick={() => void handleInstallInPlace()}
                        >
                          <Sparkles size={16} />
                          {isAndroid
                            ? `Update App Now (v${result.latestVersion}${
                                result.recommendedAsset.sizeBytes > 0
                                  ? ` · ${formatSize(result.recommendedAsset.sizeBytes)}`
                                  : ""
                              })`
                            : `Update & Restart Now (v${result.latestVersion}${
                                result.recommendedAsset.sizeBytes > 0
                                  ? ` · ${formatSize(result.recommendedAsset.sizeBytes)}`
                                  : ""
                              })`}
                        </button>
                        <p className="update-install-note">
                          {isAndroid
                            ? "Downloads & installs in-place — Android may ask once to allow 'Install unknown apps' for FNote."
                            : "Downloads & upgrades in-place automatically — no need to uninstall or re-download HD models."}
                        </p>
                      </div>
                    )
                  ) : (
                    <button
                      type="button"
                      className="update-download-primary"
                      onClick={() =>
                        void handleOpenLink(
                          result.recommendedAsset!.downloadUrl,
                          result.recommendedAsset!.name
                        )
                      }
                    >
                      <Download size={16} />
                      {openingName === result.recommendedAsset.name
                        ? "Opening download in browser…"
                        : `Download ${result.recommendedAsset.name}${
                            result.recommendedAsset.sizeBytes > 0
                              ? ` (${formatSize(result.recommendedAsset.sizeBytes)})`
                              : ""
                          }`}
                    </button>
                  )}

                  {installNotice && (
                    <div className="update-install-notice">
                      <strong>{installNotice}</strong>
                    </div>
                  )}

                  {installError && (
                    <div className="update-install-error">
                      <strong>In-app update failed:</strong> {installError} You can retry above or
                      download the installer manually below.
                    </div>
                  )}
                </>
              )}

              {result.notes && (
                <div className="update-notes-wrap">
                  <span className="update-section-label">RELEASE NOTES</span>
                  <pre className="update-notes-box">{result.notes}</pre>
                </div>
              )}

              {result.allAssets.length > 0 && (
                <div className="update-assets-wrap">
                  <span className="update-section-label">
                    <Smartphone size={12} /> INSTALLERS (ANDROID &amp; WINDOWS)
                  </span>
                  <div className="update-assets-list">
                    {result.allAssets.map((asset) => (
                      <button
                        key={asset.name}
                        type="button"
                        className="update-asset-row"
                        onClick={() => void handleOpenLink(asset.downloadUrl, asset.name)}
                      >
                        <span className="update-asset-name">
                          {openingName === asset.name ? "Opening download…" : asset.name}
                        </span>
                        <span className="update-asset-meta">
                          {formatSize(asset.sizeBytes)} <Download size={13} />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="modal-footer review-modal-footer">
          <button
            type="button"
            className="admin-back-link"
            style={{
              marginTop: 0,
              background: "none",
              border: "none",
              padding: 0,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
            onClick={() =>
              void handleOpenLink(result?.releaseUrl || RELEASES_PAGE_URL, "releases")
            }
          >
            <ExternalLink size={13} /> All GitHub Releases
          </button>
          <div className="review-footer-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={onRecheck}
              disabled={checking || installing}
            >
              <RefreshCw size={13} className={checking ? "spin" : ""} /> Check Again
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={handleSafeClose}
              disabled={installing}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
