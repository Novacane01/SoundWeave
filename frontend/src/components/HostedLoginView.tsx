import React, { useState } from "react";
import { Lock, LogIn } from "lucide-react";
import { api } from "../api";
import type { HostedUser } from "../types";

interface HostedLoginViewProps {
  onSignedIn: (user: HostedUser) => void;
}

export const HostedLoginView: React.FC<HostedLoginViewProps> = ({ onSignedIn }) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = username.trim();
    if (!u || !password) {
      setError("Enter both your username and passphrase.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.loginHosted(u, password);
      if (res.user) {
        onSignedIn(res.user);
      } else {
        setError("Sign-in succeeded without a listener profile. Try again.");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Invalid username or passphrase.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="hosted-login-shell">
      <div className="hosted-login-card card">
        <div className="hosted-login-brand">
          <img
            src="/logo-lockup.png"
            alt="SoundWeave"
            className="hosted-login-logo"
            width={640}
            height={414}
            decoding="async"
          />
          <h1 className="hosted-login-title">Sign in to SoundWeave</h1>
          <p className="hosted-login-sub">
            Private invite-only studio. Sign in to open your private listening history and optional Spotify connection.
          </p>
        </div>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="hosted-login-form">
          <div className="hosted-login-field">
            <label htmlFor="hosted-username" className="hosted-login-label">
              Username
            </label>
            <input
              id="hosted-username"
              type="text"
              className="input"
              autoComplete="username"
              autoFocus
              placeholder="e.g. alice"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className="hosted-login-field">
            <label htmlFor="hosted-password" className="hosted-login-label">
              Passphrase
            </label>
            <input
              id="hosted-password"
              type="password"
              className="input"
              autoComplete="current-password"
              placeholder="Enter your invite passphrase"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary hosted-login-submit"
            disabled={submitting || !username.trim() || !password}
          >
            <LogIn size={15} aria-hidden="true" />
            {submitting ? "Signing in…" : "Enter SoundWeave"}
          </button>
        </form>

        <div className="hosted-login-footnote">
          <Lock size={12} aria-hidden="true" />
          <span>Invite-only access · Ask the host if you need a passphrase reset.</span>
        </div>
      </div>
    </main>
  );
};
