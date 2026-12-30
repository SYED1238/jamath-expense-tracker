import React, { useEffect, useState } from 'react';
import {
  Cloud, CloudOff, Copy, KeyRound, LogOut, RefreshCw, ShieldCheck, Upload, Users, X,
} from 'lucide-react';
import { supabaseConfigured } from '../lib/supabase.js';
import {
  createCloudJourney,
  joinCloudJourney,
  listJourneyMembers,
  listMyJourneys,
  migrateLocalDataToCloud,
  regenerateInviteCode,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  updateMemberRole,
} from '../lib/cloudSync.js';

export default function CloudSyncModal({
  close,
  user,
  activeJourney,
  syncStatus,
  syncError,
  lastSyncedAt,
  localData,
  onSelectJourney,
  onRefresh,
  onSignedOut,
  onNotify,
}) {
  const [authMode, setAuthMode] = useState('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [journeys, setJourneys] = useState([]);
  const [members, setMembers] = useState([]);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [newJourneyName, setNewJourneyName] = useState(localData?.journeyName || '40-Day Jamath Journey');
  const [uploadLocal, setUploadLocal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const localCounts = {
    contributions: (localData?.contributions || []).length,
    expenses: (localData?.expenses || []).length,
    duties: (localData?.khidmatDuties || []).length,
    direct: (localData?.directKhidmatEntries || []).length,
  };
  const hasLocalRecords = localCounts.contributions + localCounts.expenses + localCounts.duties + localCounts.direct > 0;

  useEffect(() => {
    if (!user || !supabaseConfigured) return;
    let active = true;
    listMyJourneys()
      .then((rows) => { if (active) setJourneys(rows); })
      .catch((err) => { if (active) setError(err.message || 'Could not load cloud journeys.'); });
    return () => { active = false; };
  }, [user, activeJourney?.id]);

  useEffect(() => {
    if (!user || !activeJourney?.id || activeJourney.role !== 'admin') {
      setMembers([]);
      return;
    }
    let active = true;
    listJourneyMembers(activeJourney.id)
      .then((rows) => { if (active) setMembers(rows); })
      .catch(() => { if (active) setMembers([]); });
    return () => { active = false; };
  }, [user, activeJourney?.id, activeJourney?.role]);

  const handleAuth = async (event) => {
    event.preventDefault();
    setError('');
    setFeedback('');
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    try {
      if (authMode === 'signin') {
        await signInWithEmail(email, password);
        setFeedback('Signed in. Choose or create a cloud journey below.');
      } else {
        const res = await signUpWithEmail(email, password, displayName);
        if (!res.session) {
          setFeedback('Account created. Check your email inbox to confirm your address before signing in (or disable Confirm email in Supabase Auth settings).');
        } else {
          setFeedback('Account created and signed in.');
        }
      }
    } catch (err) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateJourney = async () => {
    setError('');
    setFeedback('');
    setBusy(true);
    try {
      const created = await createCloudJourney({
        name: newJourneyName.trim() || '40-Day Jamath Journey',
        startDate: localData?.startDate || null,
        travellers: localData?.travellers || 24,
        displayName: user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'Admin',
      });
      if (uploadLocal && hasLocalRecords) {
        try {
          await migrateLocalDataToCloud(created.id, localData);
          onNotify?.('Cloud journey created and local data uploaded.');
        } catch (migErr) {
          await onSelectJourney(created);
          setError(`Cloud journey created, but some local records failed to upload: ${migErr.message || 'unknown error'}. Do not create a duplicate journey.`);
          return;
        }
      } else {
        onNotify?.('Cloud journey created.');
      }
      await onSelectJourney(created);
      close();
    } catch (err) {
      setError(err.message || 'Could not create cloud journey.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinJourney = async () => {
    setError('');
    setFeedback('');
    if (!inviteCodeInput.trim()) {
      setError('Enter the 8-character invite code.');
      return;
    }
    setBusy(true);
    try {
      const joined = await joinCloudJourney({
        inviteCode: inviteCodeInput.trim(),
        displayName: user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'Member',
      });
      setInviteCodeInput('');
      onNotify?.(`Joined ${joined.name}.`);
      await onSelectJourney(joined);
      close();
    } catch (err) {
      setError(err.message || 'Could not join journey.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!activeJourney?.invite_code) return;
    try {
      await navigator.clipboard.writeText(activeJourney.invite_code);
      onNotify?.('Invite code copied.');
    } catch {
      setError('Could not copy invite code.');
    }
  };

  const handleRegenCode = async () => {
    if (!activeJourney?.id) return;
    setBusy(true);
    setError('');
    try {
      const code = await regenerateInviteCode(activeJourney.id);
      await onSelectJourney({ ...activeJourney, invite_code: code });
      onNotify?.('New invite code generated.');
    } catch (err) {
      setError(err.message || 'Could not regenerate code.');
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (memberId, role) => {
    setError('');
    try {
      await updateMemberRole(memberId, role);
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, role } : m)));
      onNotify?.('Member role updated.');
    } catch (err) {
      setError(err.message || 'Could not update role.');
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutUser();
      onSignedOut?.();
      close();
    } catch (err) {
      setError(err.message || 'Could not sign out.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="modal cloud-modal">
        <header>
          <div>
            <small>SUPABASE CLOUD SYNC</small>
            <h2>{!supabaseConfigured ? 'Cloud not configured' : !user ? 'Sign in to sync' : activeJourney ? 'Cloud Sync Active' : 'Connect a journey'}</h2>
          </div>
          <button className="icon" aria-label="Close" onClick={close}><X /></button>
        </header>

        {!supabaseConfigured ? (
          <div className="cloud-body">
            <div className="cloud-notice warn">
              <CloudOff size={18} />
              <div>
                <b>Supabase keys are missing in this build</b>
                <p>Data stays safely on this device only until environment variables are added and redeployed.</p>
              </div>
            </div>
            <ol className="cloud-steps">
              <li>Run <code>0001_initial_schema.sql</code>, <code>0002_khidmat_hisab.sql</code>, and <code>0003_activate_supabase.sql</code> in the Supabase SQL Editor.</li>
              <li>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in your hosting environment (and local <code>.env</code>).</li>
              <li>Redeploy / rebuild the app, then return here to sign in and upload your local records.</li>
            </ol>
          </div>
        ) : !user ? (
          <form className="cloud-body" onSubmit={handleAuth}>
            <div className="kh-segmented" role="tablist">
              <button type="button" role="tab" aria-selected={authMode === 'signin'} className={authMode === 'signin' ? 'active' : ''} onClick={() => { setAuthMode('signin'); setError(''); }}>Sign in</button>
              <button type="button" role="tab" aria-selected={authMode === 'signup'} className={authMode === 'signup' ? 'active' : ''} onClick={() => { setAuthMode('signup'); setError(''); }}>Create account</button>
            </div>
            {authMode === 'signup' && (
              <label className="field">
                <span>Your name</span>
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Ameer / Treasurer" />
              </label>
            )}
            <label className="field">
              <span>Email</span>
              <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            <label className="field">
              <span>Password</span>
              <input type="password" required minLength={6} autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimum 6 characters" />
            </label>
            <small className="kh-field-hint">
              Authentication protects your ledger with strict Row Level Security. Local records on this device can be uploaded after signing in.
            </small>
            {error && <div className="cloud-alert err">{error}</div>}
            {feedback && <div className="cloud-alert ok">{feedback}</div>}
            <div className="modalActions">
              <button type="button" className="secondary" onClick={close}>Stay local</button>
              <button type="submit" className="primary" disabled={busy}>
                <Cloud size={15} /> {busy ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            </div>
          </form>
        ) : (
          <div className="cloud-body">
            <div className="cloud-account-row">
              <div>
                <b>{user.user_metadata?.display_name || user.email}</b>
                <small>{user.email}</small>
              </div>
              <button type="button" className="secondary" disabled={busy} onClick={handleSignOut}>
                <LogOut size={14} /> Sign out
              </button>
            </div>

            {activeJourney && (
              <div className={`cloud-notice ${syncStatus === 'error' ? 'warn' : 'ok'}`}>
                <ShieldCheck size={18} />
                <div>
                  <b>{activeJourney.name}</b>
                  <p>
                    Role: <strong style={{ textTransform: 'capitalize' }}>{activeJourney.role}</strong>
                    {' · '}
                    {syncStatus === 'syncing' ? 'Syncing…' : syncStatus === 'offline' ? 'Offline (cached)' : syncStatus === 'error' ? 'Sync error' : 'Realtime synced'}
                    {lastSyncedAt ? ` · ${new Date(lastSyncedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''}
                  </p>
                  {syncError && <p className="cloud-err-inline">{syncError}</p>}
                </div>
                <button type="button" className="kh-icon-action" aria-label="Sync now" title="Sync now" onClick={onRefresh}>
                  <RefreshCw size={14} />
                </button>
              </div>
            )}

            {activeJourney?.role === 'admin' && activeJourney.invite_code && (
              <div className="cloud-card">
                <div className="cloud-card-head"><KeyRound size={14} /> Invite code for members</div>
                <div className="cloud-invite-row">
                  <code>{activeJourney.invite_code}</code>
                  <button type="button" className="secondary" onClick={handleCopyCode}><Copy size={13} /> Copy</button>
                  <button type="button" className="secondary" disabled={busy} onClick={handleRegenCode}><RefreshCw size={13} /></button>
                </div>
                <small className="kh-field-hint">New members join as read-only Viewers until you upgrade them below.</small>
              </div>
            )}

            {activeJourney?.role === 'admin' && members.length > 0 && (
              <div className="cloud-card">
                <div className="cloud-card-head"><Users size={14} /> Journey members ({members.length})</div>
                <div className="cloud-members">
                  {members.map((m) => (
                    <div className="cloud-member-row" key={m.id}>
                      <span>{m.display_name}{m.auth_user_id === user.id ? ' (You)' : ''}</span>
                      <select
                        value={m.role}
                        disabled={m.auth_user_id === user.id}
                        onChange={(e) => handleRoleChange(m.id, e.target.value)}
                      >
                        <option value="admin">Admin</option>
                        <option value="finance">Finance</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {journeys.length > 0 && (
              <div className="cloud-card">
                <div className="cloud-card-head">Your cloud journeys</div>
                <div className="cloud-journey-list">
                  {journeys.map((j) => (
                    <button
                      type="button"
                      key={j.id}
                      className={`cloud-journey-item ${activeJourney?.id === j.id ? 'active' : ''}`}
                      onClick={() => { onSelectJourney(j); close(); }}
                    >
                      <div>
                        <b>{j.name}</b>
                        <small style={{ textTransform: 'capitalize' }}>{j.role}</small>
                      </div>
                      <span>{activeJourney?.id === j.id ? 'Connected' : 'Open'}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="cloud-card">
              <div className="cloud-card-head"><Upload size={14} /> Start a new cloud journey</div>
              <label className="field">
                <span>Journey name</span>
                <input value={newJourneyName} onChange={(e) => setNewJourneyName(e.target.value)} />
              </label>
              {hasLocalRecords && (
                <label className="cloud-check">
                  <input type="checkbox" checked={uploadLocal} onChange={(e) => setUploadLocal(e.target.checked)} />
                  <span>
                    Upload existing local records ({localCounts.contributions} contrib., {localCounts.expenses} expenses, {localCounts.duties} Khidmat duties)
                  </span>
                </label>
              )}
              <button type="button" className="primary wide" disabled={busy} onClick={handleCreateJourney}>
                {busy ? 'Creating…' : 'Create cloud journey'}
              </button>
            </div>

            <div className="cloud-card">
              <div className="cloud-card-head">Join existing journey</div>
              <div className="cloud-invite-row">
                <input
                  value={inviteCodeInput}
                  onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter invite code"
                  maxLength={12}
                />
                <button type="button" className="secondary" disabled={busy} onClick={handleJoinJourney}>Join</button>
              </div>
            </div>

            {error && <div className="cloud-alert err">{error}</div>}
            {feedback && <div className="cloud-alert ok">{feedback}</div>}
          </div>
        )}
      </section>
    </div>
  );
}
