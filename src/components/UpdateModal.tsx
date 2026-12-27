import React, { useState } from "react";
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
  openExternalUrl,
  RELEASES_PAGE_URL,
  UpdateCheckResult,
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card update-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>FNote App Updates</h2>
            <p className="modal-subtitle">Installed version: v{APP_VERSION}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Close">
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
            <button type="button" className="btn-secondary" onClick={onRecheck} disabled={checking}>
              <RefreshCw size={13} className={checking ? "spin" : ""} /> Check Again
            </button>
            <button type="button" className="btn-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
