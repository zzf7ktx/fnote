import React from "react";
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
                <a
                  href={result.recommendedAsset.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="update-download-primary"
                >
                  <Download size={16} />
                  Download {result.recommendedAsset.name}{" "}
                  {result.recommendedAsset.sizeBytes > 0
                    ? `(${formatSize(result.recommendedAsset.sizeBytes)})`
                    : ""}
                </a>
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
                      <a
                        key={asset.name}
                        href={asset.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="update-asset-row"
                      >
                        <span className="update-asset-name">{asset.name}</span>
                        <span className="update-asset-meta">
                          {formatSize(asset.sizeBytes)} <Download size={13} />
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="modal-footer review-modal-footer">
          <a
            href={result?.releaseUrl || RELEASES_PAGE_URL}
            target="_blank"
            rel="noreferrer"
            className="admin-back-link"
            style={{ marginTop: 0, display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <ExternalLink size={13} /> All GitHub Releases
          </a>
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
