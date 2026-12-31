import { useState } from 'react';
import type { FormEvent } from 'react';
import { ShieldCheck, Lock } from 'lucide-react';
import { api, setSessionToken } from '../api';
import type { AuthStatus } from '../types';
import { AtlasOrb } from './AtlasOrb';

interface AuthScreenProps {
  status: AuthStatus;
  onAuthenticated: (ownerName: string) => void;
}

export function AuthScreen({ status, onAuthenticated }: AuthScreenProps) {
  const [ownerName, setOwnerName] = useState(status.ownerName || 'Commander');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSetup = status.setupRequired;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (password.length < 6) {
        setError('Passcode must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passcodes do not match.');
        return;
      }
    } else if (!password.trim()) {
      setError('Enter your owner passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const result = isSetup
        ? await api.setupOwner(ownerName.trim() || 'Commander', password)
        : await api.login(password);
      setSessionToken(result.token);
      onAuthenticated(result.ownerName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#080808] flex flex-col lg:flex-row items-stretch">
      {/* Left visual identity panel */}
      <div className="hidden lg:flex lg:w-1/2 flex-col items-center justify-center border-r border-white/8 px-12 py-16">
        <AtlasOrb state="IDLE" size="lg" />
        <h1 className="mt-10 text-4xl font-semibold tracking-[0.22em] text-white">A.T.L.A.S.</h1>
        <p className="mt-3 max-w-md text-center text-sm leading-relaxed text-[#A0A0A0]">
          Advanced Tactical Learning &amp; Assistance System. Synchronized bilingual intelligence, voice, vision, persistent memory, and confirmation-gated actions.
        </p>
        <div className="mt-8 flex items-center gap-3 text-xs text-[#A0A0A0]">
          <span>SQLite WAL Storage</span>
          <span aria-hidden="true">·</span>
          <span>Owner Mode</span>
          <span aria-hidden="true">·</span>
          <span>Allowlisted Tools</span>
        </div>
      </div>

      {/* Right auth card */}
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center lg:hidden">
            <AtlasOrb state="IDLE" size="sm" />
            <h1 className="mt-4 text-2xl font-semibold tracking-[0.22em] text-white">A.T.L.A.S.</h1>
          </div>

          <div className="atlas-panel rounded-xl p-8">
            <div className="flex items-center gap-2.5 text-sm font-medium text-[#E32636]">
              {isSetup ? <ShieldCheck className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              <span>{isSetup ? 'First-Run Owner Setup' : 'Owner Verification'}</span>
            </div>

            <h2 className="mt-3 text-2xl font-semibold text-white">
              {isSetup ? 'Initialize your assistant' : `Welcome back, ${status.ownerName || 'Commander'}`}
            </h2>
            <p className="mt-2 text-sm text-[#A0A0A0]">
              {isSetup
                ? 'Set a local owner passcode to lock your conversations, memory, notes, and action controls. Your passcode is hashed on the server.'
                : status.usingEnvPasscode
                  ? 'Enter the owner passcode configured in your server environment to unlock A.T.L.A.S.'
                  : 'Enter your owner passcode to open a secure session.'}
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {isSetup && (
                <div>
                  <label htmlFor="owner-name" className="block text-xs font-medium text-[#A0A0A0] mb-1.5">
                    Preferred Name
                  </label>
                  <input
                    id="owner-name"
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Commander"
                    className="w-full rounded-lg border border-white/10 bg-[#080808] px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label htmlFor="owner-passcode" className="block text-xs font-medium text-[#A0A0A0] mb-1.5">
                  {isSetup ? 'Create Owner Passcode' : 'Owner Passcode'}
                </label>
                <input
                  id="owner-passcode"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  placeholder="Enter passcode"
                  className="w-full rounded-lg border border-white/10 bg-[#080808] px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                />
              </div>

              {isSetup && (
                <div>
                  <label htmlFor="confirm-passcode" className="block text-xs font-medium text-[#A0A0A0] mb-1.5">
                    Confirm Passcode
                  </label>
                  <input
                    id="confirm-passcode"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Re-enter passcode"
                    className="w-full rounded-lg border border-white/10 bg-[#080808] px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-[#E32636]/40 bg-[#E32636]/10 px-3.5 py-2.5 text-xs text-white">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-[#E32636] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#c81e2c] disabled:opacity-60"
              >
                {submitting ? 'Verifying...' : isSetup ? 'Initialize & Enter' : 'Unlock A.T.L.A.S.'}
              </button>
            </form>

            <p className="mt-6 text-xs leading-relaxed text-[#A0A0A0]">
              Session tokens remain in memory only and clear on sign-out or page refresh. Server secrets stay strictly on the backend.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
