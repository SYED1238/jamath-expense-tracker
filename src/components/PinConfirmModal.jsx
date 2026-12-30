import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import {
  normalizeUniqueId,
  validatePin,
  validateUniqueId,
  verifyCredentialsForAction,
} from '../lib/cloudSync.js';

export default function PinConfirmModal({ user, request, onClose }) {
  const [uniqueId, setUniqueId] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setUniqueId('');
    setPin('');
    setShowPin(false);
    setBusy(false);
    setError('');
  }, [request]);

  if (!request) return null;

  const handleClose = () => {
    if (busy) return;
    setUniqueId('');
    setPin('');
    setError('');
    onClose?.();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    let validId;
    let validPin;
    try {
      validId = validateUniqueId(uniqueId);
      validPin = validatePin(pin);
    } catch (err) {
      setError(err.message || 'Enter your Unique ID and 4-digit PIN.');
      return;
    }

    setBusy(true);
    try {
      await verifyCredentialsForAction(user, validId, validPin);
      setUniqueId('');
      setPin('');
      const action = request.onConfirm;
      onClose?.();
      if (action) await action();
    } catch (err) {
      setError(err.message || 'Wrong Unique ID or 4-digit PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="overlay pin-confirm-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && handleClose()}
    >
      <section className="modal pin-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="pin-confirm-title">
        <header>
          <div>
            <small>SECURITY CHECK</small>
            <h2 id="pin-confirm-title">{request.title || 'Confirm your identity'}</h2>
          </div>
          <button type="button" className="icon" aria-label="Close" onClick={handleClose}>
            <X />
          </button>
        </header>

        {request.description && <p className="kh-confirm-copy">{request.description}</p>}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>Unique ID</span>
            <input
              type="text"
              required
              autoFocus
              value={uniqueId}
              onChange={(e) => setUniqueId(e.target.value.replace(/\s+/g, ''))}
              onBlur={() => setUniqueId((v) => normalizeUniqueId(v))}
              placeholder="Enter your Unique ID"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="username"
              maxLength={24}
            />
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
                autoComplete="current-password"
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

          {error && <div className="cloud-alert err">{error}</div>}

          <div className="modalActions">
            <button type="button" className="secondary" disabled={busy} onClick={handleClose}>
              Cancel
            </button>
            <button type="submit" className={request.danger ? 'primary kh-btn-danger' : 'primary'} disabled={busy}>
              <KeyRound size={15} />
              {busy ? 'Verifying…' : request.confirmLabel || 'Confirm'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
