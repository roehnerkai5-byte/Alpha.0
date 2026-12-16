import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Download,
  FileArchive,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { downloadProtectedArchive } from '../../lib/downloadHelper';
import { AaaFolderPage } from './AaaFolderPage';
import { ApkBuilderHub, type LernOsTarget } from './ApkBuilderHub';
import { ApkDownloadSection, type ApkStatus } from './ApkDownloadSection';
import { LernOsLogo } from './LernOsLogo';

export type AdminTab = 'overview' | 'builder' | 'aaa' | 'release';

interface AdminStatusResponse {
  configured: boolean;
  needsSetup: boolean;
  envConfigured: boolean;
  authenticated: boolean;
}

interface AdminOverviewData {
  version: string;
  aaaCount: number;
  subscribersCount: number;
  subscribers: Array<{ email: string; createdAt: number }>;
  apks: Record<string, ApkStatus>;
}

interface AdminPortalViewProps {
  initialTab?: AdminTab;
  adminToken: string;
  onAdminTokenChange: (token: string) => void;
  apkStatus: ApkStatus;
  lernOsStatuses: Record<LernOsTarget, ApkStatus>;
  loadingStatus: boolean;
  staticHost: boolean;
  onStatusChanged: () => Promise<void>;
  onBackHome: () => void;
  onOpenLernOsMode: (target: LernOsTarget) => void;
}

export const AdminPortalView: React.FC<AdminPortalViewProps> = ({
  initialTab = 'overview',
  adminToken,
  onAdminTokenChange,
  apkStatus,
  lernOsStatuses,
  loadingStatus,
  staticHost,
  onStatusChanged,
  onBackHome,
  onOpenLernOsMode,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authStatus, setAuthStatus] = useState<AdminStatusResponse | null>(null);

  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [downloadingArchive, setDownloadingArchive] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  // Change password form (available when not locked by env var)
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMessage, setPwMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const loadAdminStatus = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const res = await fetch('/api/admin/status', {
        headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : undefined,
      });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        setAuthStatus(null);
        return;
      }
      const data = (await res.json()) as AdminStatusResponse;
      setAuthStatus(data);
      if (!data.authenticated && adminToken) {
        onAdminTokenChange('');
      }
    } catch {
      setAuthStatus(null);
    } finally {
      setCheckingAuth(false);
    }
  }, [adminToken, onAdminTokenChange]);

  useEffect(() => {
    void loadAdminStatus();
  }, [loadAdminStatus]);

  const loadOverview = useCallback(async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) {
        onAdminTokenChange('');
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as AdminOverviewData;
        setOverview(data);
      }
    } catch {
      // ignore network error
    }
  }, [adminToken, onAdminTokenChange]);

  useEffect(() => {
    if (adminToken && authStatus?.authenticated) {
      void loadOverview();
      void onStatusChanged();
    }
  }, [adminToken, authStatus?.authenticated, loadOverview, onStatusChanged]);

  const handleUnauthorized = useCallback(() => {
    onAdminTokenChange('');
    setAuthError('Sitzung abgelaufen. Bitte erneut anmelden.');
    void loadAdminStatus();
  }, [loadAdminStatus, onAdminTokenChange]);

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passwordInput.length < 6) {
      setAuthError('Das Passwort muss mindestens 6 Zeichen lang sein.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setAuthError('Die beiden Passwörter stimmen nicht überein.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Admin-Passwort konnte nicht gespeichert werden.');
      }
      setPasswordInput('');
      setConfirmPasswordInput('');
      onAdminTokenChange(data.token);
      setAuthStatus({
        configured: true,
        needsSetup: false,
        envConfigured: false,
        authenticated: true,
      });
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Einrichtung fehlgeschlagen.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passwordInput) {
      setAuthError('Bitte gib dein Admin-Passwort ein.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Anmeldung fehlgeschlagen.');
      }
      setPasswordInput('');
      onAdminTokenChange(data.token);
      setAuthStatus((prev) =>
        prev
          ? { ...prev, authenticated: true }
          : { configured: true, needsSetup: false, envConfigured: false, authenticated: true }
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falsches Passwort.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMessage(null);
    if (newPw.length < 6) {
      setPwMessage({
        type: 'err',
        text: 'Das neue Passwort muss mindestens 6 Zeichen lang sein.',
      });
      return;
    }
    setPwSaving(true);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ currentPassword: currentPw, nextPassword: newPw }),
      });
      if (res.status === 401) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setPwMessage({
          type: 'err',
          text: body.error || 'Aktuelles Passwort stimmt nicht.',
        });
        return;
      }
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Passwort konnte nicht geändert werden.');
      }
      setCurrentPw('');
      setNewPw('');
      setPwMessage({ type: 'ok', text: 'Admin-Passwort wurde aktualisiert.' });
    } catch (err) {
      setPwMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Änderung fehlgeschlagen.',
      });
    } finally {
      setPwSaving(false);
    }
  };

  const handleDownloadProtectedZip = async (url: string, fileName: string) => {
    setArchiveError(null);
    setDownloadingArchive(fileName);
    const res = await downloadProtectedArchive(url, fileName, {
      Authorization: `Bearer ${adminToken}`,
    });
    setDownloadingArchive(null);
    if (!res.ok && res.error) {
      setArchiveError(res.error);
    }
  };

  const handleLogout = () => {
    onAdminTokenChange('');
    setOverview(null);
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
  };

  const isAuthenticated = Boolean(adminToken && authStatus?.authenticated);

  return (
    <div className="min-h-screen hood-brick-surface text-slate-100 flex flex-col">
      {/* Top Bar — 3-Zone Contract */}
      <header className="sticky top-0 z-40 h-16 bg-[#07080c]/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-6xl mx-auto h-full px-5 sm:px-8 flex items-center justify-between gap-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBackHome();
            }}
            className="inline-flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <LernOsLogo size={32} />
            <span>$coolZz.HooD Admin</span>
          </a>

          {isAuthenticated && (
            <nav
              aria-label="Admin Navigation"
              className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400"
            >
              {(
                [
                  { id: 'overview', label: 'Übersicht' },
                  { id: 'builder', label: 'APK-Builder' },
                  { id: 'aaa', label: 'Ordner /aaa' },
                  { id: 'release', label: 'Portal-APK' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === tab.id
                      ? 'text-white underline underline-offset-4 decoration-sky-500'
                      : 'hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-2.5 shrink-0">
            {isAuthenticated && (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Abmelden</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Zur Startseite</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 sm:px-8 py-12">
        {checkingAuth ? (
          <div className="max-w-md mx-auto py-20 flex items-center justify-center gap-3 text-sm text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span>Sicherheitsstatus wird geprüft...</span>
          </div>
        ) : staticHost || !authStatus ? (
          <div className="max-w-lg mx-auto rounded-2xl bg-slate-900/70 border border-slate-800 p-7 space-y-4">
            <div className="flex items-center gap-3 text-white font-semibold">
              <Lock className="w-5 h-5 text-sky-400" />
              <span>Adminbereich auf statischem Hosting deaktiviert</span>
            </div>
            <p className="text-sm text-slate-400 leading-relaxed">
              Die passwortgeschützte Verwaltung für Build-Archive,{' '}
              <span className="font-mono-tabular text-slate-200">/aaa</span> und APK-Uploads
              ist nur mit aktivem $coolZz.HooD-Backend verfügbar. Alle $coolZz.HooD-Lernapps sind
              weiterhin normal nutzbar.
            </p>
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[42px] px-5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Zurück zu den $coolZz.HooD-Apps</span>
            </button>
          </div>
        ) : !isAuthenticated ? (
          /* PASSWORD SETUP OR LOGIN GATE */
          <div className="max-w-md mx-auto rounded-2xl bg-slate-900/70 border border-slate-800 p-7 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="w-11 h-11 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center">
                {authStatus.needsSetup ? (
                  <KeyRound className="w-5 h-5" />
                ) : (
                  <Lock className="w-5 h-5" />
                )}
              </div>
              <h1 className="text-2xl font-display font-bold text-white">
                {authStatus.needsSetup ? 'Admin-Passwort einrichten' : 'Admin-Anmeldung'}
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                {authStatus.needsSetup
                  ? 'Lege jetzt dein persönliches Admin-Passwort fest, um Build-Dateien, /aaa-Speicher, APK-Uploads und Abonnenten zu schützen.'
                  : 'Dieser Bereich enthält geschützte Build-Archive, APK-Uploads und Server-Verwaltung.'}
              </p>
            </div>

            <form
              onSubmit={authStatus.needsSetup ? handleSetupSubmit : handleLoginSubmit}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  {authStatus.needsSetup ? 'Neues Admin-Passwort' : 'Admin-Passwort'}
                </label>
                <input
                  id="admin-password"
                  type="password"
                  autoComplete={authStatus.needsSetup ? 'new-password' : 'current-password'}
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Mindestens 6 Zeichen"
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              {authStatus.needsSetup && (
                <div>
                  <label
                    htmlFor="admin-password-confirm"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Passwort wiederholen
                  </label>
                  <input
                    id="admin-password-confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    placeholder="Passwort bestätigen"
                    className="w-full h-11 px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>
              )}

              {authError && (
                <div className="rounded-xl bg-rose-950/60 border border-rose-800/70 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                {authSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Wird geprüft...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {authStatus.needsSetup ? 'Passwort speichern & öffnen' : 'Anmelden'}
                    </span>
                  </>
                )}
              </button>
            </form>
          </div>
        ) : (
          /* AUTHENTICATED ADMIN DASHBOARD */
          <div className="space-y-8">
            {/* Mobile Sub-Navigation */}
            <div className="flex md:hidden flex-wrap gap-2">
              {(
                [
                  { id: 'overview', label: 'Übersicht' },
                  { id: 'builder', label: 'APK-Builder' },
                  { id: 'aaa', label: 'Ordner /aaa' },
                  { id: 'release', label: 'Portal-APK' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-medium border cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-sky-600 border-sky-500 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === 'overview' && (
              <div className="space-y-8">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-sky-400">
                    Geschützte Systemverwaltung
                  </div>
                  <h1 className="text-3xl font-display font-bold text-white">
                    $coolZz.HooD Adminbereich
                  </h1>
                  <p className="text-sm text-slate-400 max-w-2xl">
                    Hier sind alle sensiblen Werkzeuge gebündelt: Quellcode- und Netlify-ZIPs,
                    der Ordner <span className="font-mono-tabular text-slate-200">/aaa</span>,
                    APK-Signatur-Uploads und Release-Abonnenten.
                  </p>
                </div>

                {/* Metric Summary Row */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                  <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-5 space-y-1">
                    <div className="text-xs text-slate-400">Aktive App-Version</div>
                    <div className="text-2xl font-display font-bold text-white font-mono-tabular">
                      v{overview?.version || '2.0.0-alpha'}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-5 space-y-1">
                    <div className="text-xs text-slate-400">Dateien in /aaa</div>
                    <div className="text-2xl font-display font-bold text-white font-mono-tabular">
                      {overview?.aaaCount ?? 0} Dateien
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-5 space-y-1">
                    <div className="text-xs text-slate-400">Release-Abonnenten</div>
                    <div className="text-2xl font-display font-bold text-white font-mono-tabular">
                      {overview?.subscribersCount ?? 0}
                    </div>
                  </div>
                </div>

                {/* Protected Deployment & Source Archives */}
                <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-6 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-semibold text-white">
                        Deploy- & Projekt-Archive
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Nur für Administratoren sichtbar und mit Sitzungstoken abrufbar.
                      </p>
                    </div>
                  </div>

                  {archiveError && (
                    <div className="rounded-xl bg-rose-950/60 border border-rose-800/70 px-4 py-3 text-xs text-rose-200">
                      {archiveError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <button
                      type="button"
                      disabled={downloadingArchive === 'lernos-github-repo.zip'}
                      onClick={() =>
                        void handleDownloadProtectedZip(
                          '/aaa/lernos-github-repo.zip',
                          'lernos-github-repo.zip'
                        )
                      }
                      className="rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 p-4 text-left space-y-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between">
                        <FileArchive className="w-5 h-5 text-sky-400" />
                        <Download className="w-4 h-4 text-slate-400" />
                      </div>
                      <div className="text-sm font-semibold text-white font-mono-tabular">
                        lernos-github-repo.zip
                      </div>
                      <div className="text-xs text-slate-400">
                        Komplettes Repository inklusive Workflows
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={downloadingArchive === 'lernos-netlify-dist.zip'}
                      onClick={() =>
                        void handleDownloadProtectedZip(
                          '/aaa/lernos-netlify-dist.zip',
                          'lernos-netlify-dist.zip'
                        )
                      }
                      className="rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 p-4 text-left space-y-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between">
                        <FileArchive className="w-5 h-5 text-emerald-400" />
                        <Download className="w-4 h-4 text-slate-400" />
                      </div>
                      <div className="text-sm font-semibold text-white font-mono-tabular">
                        lernos-netlify-dist.zip
                      </div>
                      <div className="text-xs text-slate-400">
                        Fertiger Web-Build (~12 MB, ohne Binär-APKs) für Netlify Drop
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={downloadingArchive === 'lernos-android-apks-builder.zip'}
                      onClick={() =>
                        void handleDownloadProtectedZip(
                          '/aaa/lernos-android-apks-builder.zip',
                          'lernos-android-apks-builder.zip'
                        )
                      }
                      className="rounded-xl bg-slate-950 hover:bg-slate-800/80 border border-slate-800 p-4 text-left space-y-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between">
                        <FileArchive className="w-5 h-5 text-teal-400" />
                        <Download className="w-4 h-4 text-slate-400" />
                      </div>
                      <div className="text-sm font-semibold text-white font-mono-tabular">
                        lernos-android-apks-builder.zip
                      </div>
                      <div className="text-xs text-slate-400">
                        Android-Gradle-Projekt für 4 APKs (Scanner, Tablet, Handy, Watch)
                      </div>
                    </button>
                  </div>
                </div>

                {/* Two-column Subscribers & Password Settings */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 rounded-2xl bg-slate-900/60 border border-slate-800 p-6 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <Mail className="w-4 h-4 text-sky-400" />
                      <span>Eingetragene Update-Abonnenten</span>
                    </div>
                    {!overview?.subscribers || overview.subscribers.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        Noch keine E-Mail-Adressen für Release-Hinweise eingetragen.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-800/80 max-h-56 overflow-y-auto">
                        {overview.subscribers.map((sub) => (
                          <div
                            key={sub.email}
                            className="py-2.5 flex items-center justify-between gap-4 text-xs"
                          >
                            <span className="font-mono-tabular text-slate-200 truncate">
                              {sub.email}
                            </span>
                            <span className="text-slate-500 font-mono-tabular shrink-0">
                              {new Date(sub.createdAt).toLocaleDateString('de-DE')}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-5 rounded-2xl bg-slate-900/60 border border-slate-800 p-6 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <KeyRound className="w-4 h-4 text-sky-400" />
                      <span>Admin-Passwort</span>
                    </div>

                    {authStatus.envConfigured ? (
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Das Passwort wird aktuell über das Server-Secret{' '}
                        <span className="font-mono-tabular text-slate-200">
                          ADMIN_PASSWORD
                        </span>{' '}
                        gesteuert.
                      </p>
                    ) : (
                      <form onSubmit={handleChangePassword} className="space-y-3">
                        <input
                          type="password"
                          required
                          value={currentPw}
                          onChange={(e) => setCurrentPw(e.target.value)}
                          placeholder="Aktuelles Passwort"
                          className="w-full h-10 px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                        />
                        <input
                          type="password"
                          required
                          value={newPw}
                          onChange={(e) => setNewPw(e.target.value)}
                          placeholder="Neues Passwort (mind. 6 Zeichen)"
                          className="w-full h-10 px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                        />
                        {pwMessage && (
                          <div
                            className={`text-xs flex items-center gap-1.5 ${
                              pwMessage.type === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {pwMessage.type === 'ok' && <Check className="w-3.5 h-3.5" />}
                            <span>{pwMessage.text}</span>
                          </div>
                        )}
                        <button
                          type="submit"
                          disabled={pwSaving}
                          className="min-h-[38px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          {pwSaving ? 'Wird gespeichert…' : 'Passwort ändern'}
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'builder' && (
              <ApkBuilderHub
                statuses={lernOsStatuses}
                onStatusChanged={onStatusChanged}
                onOpenAaaFolder={() => setActiveTab('aaa')}
                onOpenLernOsMode={onOpenLernOsMode}
                adminToken={adminToken}
                staticHost={staticHost}
                onUnauthorized={handleUnauthorized}
              />
            )}

            {activeTab === 'aaa' && (
              <AaaFolderPage
                embedded
                adminToken={adminToken}
                onBackHome={() => setActiveTab('overview')}
                onUnauthorized={handleUnauthorized}
              />
            )}

            {activeTab === 'release' && (
              <ApkDownloadSection
                isAdmin
                adminToken={adminToken}
                apkStatus={apkStatus}
                loadingStatus={loadingStatus}
                onStatusChanged={onStatusChanged}
                staticHost={staticHost}
                onUnauthorized={handleUnauthorized}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
};
