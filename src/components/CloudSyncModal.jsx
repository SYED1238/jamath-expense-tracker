import React, { useEffect, useState } from 'react';
import {
  CloudOff, Copy, KeyRound, LogOut, RefreshCw, ShieldCheck, Upload, Users, X,
} from 'lucide-react';
import { supabaseConfigured } from '../lib/supabase.js';
import DurationPicker from './DurationPicker.jsx';
import { defaultJourneyName, localDateString, normalizeDurationDays } from '../lib/accounting.js';
import {
  createCloudJourney,
  getUserUniqueId,
  joinCloudJourney,
  listJourneyMembers,
  listMyJourneys,
  migrateLocalDataToCloud,
  regenerateInviteCode,
  signOutUser,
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
  requirePinConfirm,
}) {
  const initialDuration = normalizeDurationDays(localData?.durationDays);
  const [journeys, setJourneys] = useState([]);
  const [members, setMembers] = useState([]);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [newDurationDays, setNewDurationDays] = useState(initialDuration);
  const [newStartDate, setNewStartDate] = useState(localData?.startDate || localDateString());
  const [newJourneyName, setNewJourneyName] = useState(localData?.journeyName || defaultJourneyName(initialDuration));
  const [nameTouched, setNameTouched] = useState(false);
  const [uploadLocal, setUploadLocal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const handleDurationPick = (value) => {
    setNewDurationDays(value);
    if (!nameTouched && value !== '') {
      setNewJourneyName(defaultJourneyName(value));
    }
  };

  const accountUniqueId = getUserUniqueId(user);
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

  const handleCreateJourney = async () => {
    setError('');
    setFeedback('');
    const parsedDays = Number(newDurationDays);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 365) {
      setError('Enter a journey duration between 1 and 365 days.');
      return;
    }
    if (!newStartDate) {
      setError('Pick the Day 1 start date for your journey calendar.');
      return;
    }
    setBusy(true);
    try {
      const created = await createCloudJourney({
        name: newJourneyName.trim() || defaultJourneyName(parsedDays),
        startDate: newStartDate,
        durationDays: parsedDays,
        travellers: localData?.travellers || 24,
        displayName: user?.user_metadata?.display_name || accountUniqueId || 'Admin',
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
      setError('Enter the invite code.');
      return;
    }
    setBusy(true);
    try {
      const joined = await joinCloudJourney({
        inviteCode: inviteCodeInput.trim(),
        displayName: user?.user_metadata?.display_name || accountUniqueId || 'Member',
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

  const runRegenCode = async () => {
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

  const handleRegenCode = () => {
    if (!activeJourney?.id) return;
    if (requirePinConfirm) {
      requirePinConfirm({
        title: 'Regenerate invite code?',
        description: 'The current invite code will stop working immediately. Verify your Unique ID and 4-digit PIN to continue.',
        confirmLabel: 'Regenerate code',
        onConfirm: runRegenCode,
      });
    } else {
      runRegenCode();
    }
  };

  const runRoleChange = async (memberId, role) => {
    setError('');
    try {
      await updateMemberRole(memberId, role);
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, role } : m)));
      onNotify?.('Member role updated.');
    } catch (err) {
      setError(err.message || 'Could not update role.');
    }
  };

  const handleRoleChange = (member, role) => {
    if (role === member.role) return;
    if (requirePinConfirm) {
      requirePinConfirm({
        title: 'Change member role?',
        description: `Change ${member.display_name}'s role from ${member.role} to ${role}. Verify your Unique ID and 4-digit PIN to confirm.`,
        confirmLabel: 'Update role',
        onConfirm: () => runRoleChange(member.id, role),
      });
    } else {
      runRoleChange(member.id, role);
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
            <h2>{!supabaseConfigured ? 'Cloud not configured' : activeJourney ? 'Cloud Sync Active' : 'Connect a journey'}</h2>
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
              <li>Run <code>0001_initial_schema.sql</code>, <code>0002_khidmat_hisab.sql</code>, <code>0003_activate_supabase.sql</code>, and <code>0004_journey_duration.sql</code> in the Supabase SQL Editor.</li>
              <li>Disable <b>Confirm email</b> in Supabase Authentication → Providers → Email.</li>
              <li>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in your hosting environment (and local <code>.env</code>).</li>
              <li>Redeploy / rebuild the app to enable compulsory Unique ID + PIN accounts.</li>
            </ol>
          </div>
        ) : (
          <div className="cloud-body">
            <div className="cloud-account-row">
              <div>
                <b>{user?.user_metadata?.display_name || accountUniqueId}</b>
                <small>ID: @{accountUniqueId}</small>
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
                        onChange={(e) => handleRoleChange(m, e.target.value)}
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
              <DurationPicker
                durationDays={newDurationDays}
                onDurationChange={handleDurationPick}
                startDate={newStartDate}
                onStartDateChange={setNewStartDate}
                disabled={busy}
                requireStartDate
              />
              <label className="field">
                <span>Journey name</span>
                <input
                  value={newJourneyName}
                  onChange={(e) => { setNameTouched(true); setNewJourneyName(e.target.value); }}
                />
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
