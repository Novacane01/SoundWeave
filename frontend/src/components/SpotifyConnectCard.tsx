import React, { useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api } from "../api";
import type { SpotifyConnectionStatus } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";

export interface SpotifyAuthNotice {
  kind: "success" | "error";
  message: string;
}

interface SpotifyConnectCardProps {
  status: SpotifyConnectionStatus | null;
  authNotice: SpotifyAuthNotice | null;
  onDismissNotice: () => void;
  onStatusChanged: (next: SpotifyConnectionStatus) => void;
  onClientIdSaved: () => void;
  hostedMode?: boolean;
  isHostedAdmin?: boolean;
}

function formatExpiry(seconds: number): string {
  if (seconds <= 0) return "Expired (auto-refreshes on next call)";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `~${mins}m until auto-refresh`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `~${hrs}h ${rem}m until auto-refresh` : `~${hrs}h until auto-refresh`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export const SpotifyConnectCard: React.FC<SpotifyConnectCardProps> = ({
  status,
  authNotice,
  onDismissNotice,
  onStatusChanged,
  onClientIdSaved,
  hostedMode = false,
  isHostedAdmin = true,
}) => {
  const [clientIdInput, setClientIdInput] = useState("");
  const [savingClientId, setSavingClientId] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);
  const [localMsg, setLocalMsg] = useState<SpotifyAuthNotice | null>(null);
  const [showSetupHelp, setShowSetupHelp] = useState(false);

  const redirectUri = status?.redirect_uri || "http://127.0.0.1:8000/api/spotify/callback";
  const account = status?.account || null;
  const hideDevSetupForFriend = Boolean(hostedMode && !isHostedAdmin);

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      setLocalMsg({ kind: "error", message: `Copy manually: ${redirectUri}` });
    }
  };

  const handleQuickSaveClientId = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = clientIdInput.trim();
    if (!trimmed) return;
    setSavingClientId(true);
    setLocalMsg(null);
    try {
      await api.saveSettings({ spotify_client_id: trimmed });
      setClientIdInput("");
      const updated = await api.getSpotifyStatus(false);
      onStatusChanged(updated);
      onClientIdSaved();
      setLocalMsg({ kind: "success", message: "Spotify Client ID saved locally. Ready to connect!" });
    } catch (err: unknown) {
      setLocalMsg({
        kind: "error",
        message: err instanceof Error ? err.message : "Failed to save Client ID.",
      });
    } finally {
      setSavingClientId(false);
    }
  };

  const handleConnect = async () => {
    setConnecting(true);
    setLocalMsg(null);
    onDismissNotice();
    try {
      const res = await api.startSpotifyAuth(window.location.origin);
      window.location.assign(res.authorize_url);
    } catch (err: unknown) {
      setConnecting(false);
      setLocalMsg({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not start Spotify authorization.",
      });
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setLocalMsg(null);
    try {
      const updated = await api.refreshSpotifyAuth();
      onStatusChanged(updated);
      setLocalMsg({ kind: "success", message: "Token refreshed and Spotify profile verified." });
    } catch (err: unknown) {
      setLocalMsg({
        kind: "error",
        message: err instanceof Error ? err.message : "Token refresh failed.",
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setLocalMsg(null);
    onDismissNotice();
    try {
      const updated = await api.disconnectSpotify();
      onStatusChanged(updated);
      setConfirmDisconnectOpen(false);
      setLocalMsg({ kind: "success", message: "Disconnected Spotify account and cleared local OAuth tokens." });
    } catch (err: unknown) {
      setLocalMsg({
        kind: "error",
        message: err instanceof Error ? err.message : "Failed to disconnect Spotify account.",
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const activeNotice = localMsg || authNotice;

  return (
    <div className="card" style={{ borderColor: status?.connected ? "rgba(52, 199, 123, 0.32)" : undefined }}>
      <div className="card-header">
        <div>
          <h3 className="card-title">
            <Link2 size={16} color="var(--accent)" /> Spotify Account Connection
          </h3>
          <p className="card-sub">
            Link your Spotify account via OAuth 2.0 (PKCE) to unlock live recent listening history, top tracks &amp; artists, and future gap-filling syncs.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {status?.connected ? (
            <span className="pill pill-emerald">
              <CheckCircle2 size={12} /> Connected
            </span>
          ) : (
            <span className="pill">Not Connected</span>
          )}
        </div>
      </div>

      {activeNotice && (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            padding: "10px 13px",
            borderRadius: 10,
            marginBottom: 14,
            fontSize: 12.5,
            background:
              activeNotice.kind === "success"
                ? "rgba(52, 199, 123, 0.1)"
                : "rgba(251, 113, 133, 0.12)",
            border:
              activeNotice.kind === "success"
                ? "1px solid rgba(52, 199, 123, 0.32)"
                : "1px solid rgba(251, 113, 133, 0.35)",
            color: activeNotice.kind === "success" ? "#86efac" : "#fda4af",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, lineHeight: 1.45 }}>
            {activeNotice.kind === "success" ? (
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            ) : (
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            )}
            <span>{activeNotice.message}</span>
          </div>
          <button
            className="btn"
            style={{ padding: "2px 8px", fontSize: 11 }}
            onClick={() => {
              setLocalMsg(null);
              onDismissNotice();
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {status?.connected && account ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 14,
              padding: "13px 15px",
              borderRadius: 12,
              background: "rgba(52, 199, 123, 0.06)",
              border: "1px solid rgba(52, 199, 123, 0.22)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 13 }}>
              {account.avatar_url ? (
                <img
                  src={account.avatar_url}
                  alt={account.display_name}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: "50%",
                    objectFit: "cover",
                    border: "2px solid rgba(52, 199, 123, 0.55)",
                    flexShrink: 0,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: "50%",
                    background: "var(--accent)",
                    color: "var(--accent-ink)",
                    display: "grid",
                    placeItems: "center",
                    fontWeight: 700,
                    fontSize: 18,
                    fontFamily: "var(--font-display)",
                    flexShrink: 0,
                  }}
                >
                  {account.display_name.slice(0, 1).toUpperCase()}
                </div>
              )}

              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600, fontSize: 15 }}>{account.display_name}</span>
                  <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                    @{account.spotify_user_id}
                  </span>
                  {account.product && (
                    <span className="pill pill-emerald" style={{ textTransform: "capitalize" }}>
                      {account.product}
                    </span>
                  )}
                  {account.country && <span className="pill">{account.country}</span>}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
                  Connected {formatDateTime(account.connected_at)} · {formatExpiry(account.expires_in_seconds)}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {account.profile_url && (
                <a
                  href={account.profile_url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ textDecoration: "none" }}
                >
                  <ExternalLink size={13} /> Open Profile
                </a>
              )}
              <button className="btn" onClick={handleRefresh} disabled={refreshing}>
                <RefreshCw size={13} /> {refreshing ? "Verifying..." : "Verify & Refresh"}
              </button>
              <button className="btn" onClick={handleConnect} disabled={connecting}>
                <Link2 size={13} /> {connecting ? "Redirecting..." : "Reconnect"}
              </button>
      <button
                type="button"
                className="btn btn-danger"
                onClick={() => setConfirmDisconnectOpen(true)}
                disabled={disconnecting}
              >
                <LogOut size={13} aria-hidden="true" /> {disconnecting ? "Disconnecting…" : "Disconnect"}
              </button>
              <ConfirmDialog
                open={confirmDisconnectOpen}
                onOpenChange={setConfirmDisconnectOpen}
                title="Disconnect Spotify account?"
                description="This removes your local Spotify OAuth tokens from your Personal Store. Your imported Static Export datasets stay untouched, and you can reconnect anytime."
                confirmLabel={disconnecting ? "Disconnecting…" : "Disconnect Spotify"}
                destructive
                busy={disconnecting}
                onConfirm={handleDisconnect}
              />
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              fontSize: 12,
              color: "var(--text-secondary)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <ShieldCheck size={14} color="var(--accent)" />
              <span>Granted read-only scopes:</span>
              {account.scopes.map((sc) => (
                <span key={sc} className="pill mono" style={{ fontSize: 10.5 }}>
                  {sc}
                </span>
              ))}
            </div>
            <span style={{ color: "var(--ink-muted)", fontSize: 11.5 }}>
              Tokens stay strictly in your local Personal Store
            </span>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {!status?.client_id_configured && !hideDevSetupForFriend && (
            <form
              onSubmit={handleQuickSaveClientId}
              style={{
                padding: "12px 14px",
                borderRadius: 10,
                background: "rgba(250, 204, 21, 0.06)",
                border: "1px solid rgba(250, 204, 21, 0.25)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600, color: "#fde047" }}>
                Step 1: Add your Spotify App Client ID
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                PKCE OAuth only needs your Spotify Client ID (no Client Secret required for login). Create a free app at{" "}
                <a
                  href="https://developer.spotify.com/dashboard"
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: "var(--accent-cyan)" }}
                >
                  developer.spotify.com/dashboard
                </a>{" "}
                and paste its Client ID here.
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  className="input mono"
                  style={{ flex: "1 1 260px" }}
                  placeholder="Paste Spotify Client ID..."
                  value={clientIdInput}
                  onChange={(e) => setClientIdInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingClientId || !clientIdInput.trim()}
                >
                  {savingClientId ? "Saving..." : "Save Client ID"}
                </button>
              </div>
            </form>
          )}

          {/* Redirect URI + Setup instructions (hidden for non-admin friends when server-managed) */}
          {hideDevSetupForFriend ? (
            <div
              style={{
                padding: "11px 14px",
                borderRadius: 10,
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-subtle)",
                fontSize: "var(--text-xs)",
                color: "var(--ink-secondary)",
                lineHeight: 1.5,
              }}
            >
              {status?.client_id_configured ? (
                <>
                  Spotify app credentials are managed by your host. If you&apos;ve been added to the host&apos;s Spotify allowlist, click <strong>Connect Spotify Account</strong> below—no developer setup needed.
                </>
              ) : (
                <>
                  Spotify app credentials are managed by your host admin and haven&apos;t been configured yet. You can still upload and explore your Static Export anytime.
                </>
              )}
            </div>
          ) : (
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 10,
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
                Redirect URI to whitelist in your Spotify Developer Dashboard
              </div>
              <button
                type="button"
                className="btn"
                style={{ padding: "4px 9px", fontSize: 11.5 }}
                onClick={() => setShowSetupHelp((v) => !v)}
              >
                {showSetupHelp ? "Hide Setup Tips" : "Setup Tips"}
              </button>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <code
                className="mono"
                style={{
                  flex: "1 1 280px",
                  padding: "7px 10px",
                  borderRadius: 8,
                  background: "rgba(8, 11, 15, 0.85)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: 12,
                  color: "var(--accent-cyan)",
                  overflowX: "auto",
                }}
              >
                {redirectUri}
              </code>
              <button type="button" className="btn" onClick={handleCopyRedirectUri}>
                {copiedUri ? <Check size={13} color="var(--accent)" /> : <Copy size={13} />}
                {copiedUri ? "Copied!" : "Copy URI"}
              </button>
            </div>

            {showSetupHelp && (
              <ul
                style={{
                  margin: "4px 0 0",
                  paddingLeft: 18,
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  lineHeight: 1.55,
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                }}
              >
                <li>
                  Spotify strictly requires <code className="mono">127.0.0.1</code> (not <code className="mono">localhost</code>) for local HTTP redirect URIs — paste the exact URI above into <strong>Edit Settings → Redirect URIs</strong> and click Save.
                </li>
                <li>
                  If your Spotify app is in <strong>Development Mode</strong>, make sure your Spotify account email is listed under <strong>User Management</strong> in the dashboard (and note Spotify requires an active Premium account for Dev Mode apps).
                </li>
                <li>
                  This app uses OAuth 2.0 with PKCE (<code className="mono">S256</code>) and stores your tokens only in your local Personal Store (<code className="mono">data/personal.db</code>) on your machine.
                </li>
              </ul>
            )}
          </div>
          )}

          {/* Scopes + Connect Action */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 5 }}>
                <ShieldCheck size={13} color="var(--accent)" /> Read-only permissions requested:
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(status?.required_scopes || []).map((item) => (
                  <span key={item.scope} className="pill mono" title={item.description} style={{ fontSize: 10.5 }}>
                    {item.scope}
                  </span>
                ))}
              </div>
            </div>

            <button
              className="btn btn-primary"
              style={{ padding: "9px 16px", fontSize: 13 }}
              onClick={handleConnect}
              disabled={connecting || !status?.client_id_configured}
              title={
                status?.client_id_configured
                  ? "Authorize with Spotify"
                  : "Save your Spotify Client ID above first"
              }
            >
              <Link2 size={15} />
              {connecting ? "Redirecting to Spotify..." : "Connect Spotify Account"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
