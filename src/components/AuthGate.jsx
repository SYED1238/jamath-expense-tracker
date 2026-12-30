import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import {
  normalizeUniqueId,
  signInWithUniqueId,
  signUpWithUniqueId,
  validatePin,
  validateUniqueId,
} from '../lib/cloudSync.js';

export default function AuthGate({ onAuthenticated }) {
  const [mode, setMode] = useState('signin');
  const [displayName, setDisplayName] = useState('');
  const [uniqueId, setUniqueId] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setNotice('');
    setPin('');
    setConfirmPin('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    let validId;
    let validPin;
    try {
      validId = validateUniqueId(uniqueId);
      validPin = validatePin(pin);
      if (mode === 'signup') {
        const validConfirm = validatePin(confirmPin);
        if (validPin !== validConfirm) {
          throw new Error('The two 4-digit PINs do not match.');
        }
      }
    } catch (err) {
      setError(err.message || 'Check your Unique ID and 4-digit PIN.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signin') {
        const user = await signInWithUniqueId(validId, validPin);
        setPin('');
        setConfirmPin('');
        onAuthenticated?.(user, { isNew: false });
      } else {
        const res = await signUpWithUniqueId(validId, validPin, displayName);
        if (res.needsConfirmEmail) {
          setNotice(
            'Account created, but Supabase "Confirm email" is still ON. Turn it off in Supabase → Authentication → Sign In / Providers → Email, delete this user in Authentication → Users, and create the account again.',
          );
          return;
        }
        setPin('');
        setConfirmPin('');
        onAuthenticated?.(res.user, { isNew: true });
      }
    } catch (err) {
      setError(err.message || 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-gate">
      <section className="auth-card" aria-label="Jamath Hisab sign in">
        <div className="auth-brand">
          <b>JH</b>
          <div>
            <small>JAMATH HISAB · SHARED LEDGER</small>
            <h1>{mode === 'signin' ? 'Sign in to continue' : 'Create your account'}</h1>
          </div>
        </div>
        <p className="auth-lead">
          An account is required to protect your shared fund. Use a Unique ID and a 4-digit numeric PIN — no email needed.
        </p>

        <div className="kh-segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            className={mode === 'signin' ? 'active' : ''}
            onClick={() => switchMode('signin')}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => switchMode('signup')}
          >
            Create account
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <label className="field">
              <span>Your name</span>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Syed / Ameer"
                autoComplete="name"
                maxLength={60}
              />
            </label>
          )}

          <label className="field">
            <span>Unique ID</span>
            <input
              type="text"
              required
              value={uniqueId}
              onChange={(e) => setUniqueId(e.target.value.replace(/\s+/g, ''))}
              onBlur={() => setUniqueId((v) => normalizeUniqueId(v))}
              placeholder="e.g. syed123"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="username"
              maxLength={24}
            />
            <small className="kh-field-hint">3–24 letters or numbers (._- allowed). No spaces.</small>
          </label>

          <label className="field">
            <span>4-digit PIN</span>
            <div className="pin-input-wrap">
              <input
                type={showPin ? 'text' : 'password'}
                required
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              />
              <button
                type="button"
                className="pin-eye-btn"
                aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                onClick={() => setShowPin((v) => !v)}
              >
                {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          {mode === 'signup' && (
            <label className="field">
              <span>Confirm 4-digit PIN</span>
              <div className="pin-input-wrap">
                <input
                  type={showPin ? 'text' : 'password'}
                  required
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Re-enter 4-digit PIN"
                  autoComplete="new-password"
                />
              </div>
            </label>
          )}

          {error && <div className="cloud-alert err">{error}</div>}
          {notice && <div className="cloud-alert warn-box">{notice}</div>}

          <button type="submit" className="primary wide auth-submit" disabled={busy}>
            <Lock size={15} />
            {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div className="auth-foot">
          <ShieldCheck size={15} />
          <span>
            Stays signed in on this phone. Re-enter your Unique ID and 4-digit PIN whenever you edit, void, delete, or change settings.
            {mode === 'signup' ? ' Remember your ID and PIN — there is no email reset.' : ''}
          </span>
        </div>
      </section>
    </div>
  );
}
