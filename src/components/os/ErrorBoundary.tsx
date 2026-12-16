import React from 'react';
import { AlertTriangle, RotateCcw, RotateCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  details: string;
  showDetails: boolean;
}

const PREFERENCE_KEYS_TO_RESET = [
  'lernos_settings_v1',
  'lernos_dismissed_mappe_suggestions_v1',
  'lernos_ai_tutor_history_v1',
];

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      details: '',
      showDetails: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    const rawMsg = error?.message || String(error || 'Unbekannter Anwendungsfehler');
    const rawStack = typeof error?.stack === 'string' ? error.stack : '';
    return {
      hasError: true,
      message: rawMsg,
      details: rawStack.split('\n').slice(0, 6).join('\n'),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('$coolZz.HooD ErrorBoundary:', error, info.componentStack);
    const componentSnippet = (info?.componentStack || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 4)
      .join(' > ');
    if (componentSnippet) {
      this.setState((prev) => ({
        details: prev.details
          ? `${prev.details}\n\nKomponente: ${componentSnippet}`
          : `Komponente: ${componentSnippet}`,
      }));
    }
  }

  private handleReload = async () => {
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('serviceWorker' in navigator && window.location.hostname !== 'appassets.lernos.local') {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // best effort cache cleanup
    }
    window.location.reload();
  };

  private handleResetPrefsAndReload = async () => {
    try {
      for (const key of PREFERENCE_KEYS_TO_RESET) {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
    await this.handleReload();
  };

  render() {
    if (this.state.hasError) {
      const msg = this.state.message || '';
      const isPermissionErr =
        msg.includes('Missing or insufficient permissions') ||
        msg.includes('permission-denied');
      const isChunkErr =
        /failed to fetch dynamically imported module|loading chunk|importing a module script failed/i.test(
          msg
        );

      let friendly = 'Es ist ein unerwarteter Fehler aufgetreten.';
      if (isPermissionErr) {
        friendly =
          'Cloud-Zugriff verweigert. Bitte melde dich mit deinem verifizierten Google-Konto erneut an.';
      } else if (isChunkErr) {
        friendly =
          'Ein App-Modul konnte nach dem Update nicht geladen werden. Ein kurzer Neuladen-Reset behebt den Cache.';
      }

      return (
        <div className="min-h-screen w-full bg-slate-950 text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4 text-center shadow-xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-semibold text-white">$coolZz.HooD Hinweis</h1>
            <p className="text-sm text-slate-300 leading-relaxed">{friendly}</p>

            {msg && (
              <div className="rounded-xl bg-slate-950/90 border border-slate-800 px-3 py-2 text-left space-y-1.5">
                <div className="text-[11px] font-mono text-rose-300 break-words">
                  {msg}
                </div>
                {this.state.details && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        this.setState((prev) => ({ showDetails: !prev.showDetails }))
                      }
                      className="text-[10px] text-slate-400 hover:text-slate-200 underline cursor-pointer"
                    >
                      {this.state.showDetails ? 'Details ausblenden' : 'Technische Details'}
                    </button>
                    {this.state.showDetails && (
                      <pre className="text-[10px] font-mono text-slate-400 whitespace-pre-wrap break-all max-h-28 overflow-y-auto pt-1 border-t border-slate-800/80">
                        {this.state.details}
                      </pre>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void this.handleReload()}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
                <span>App neu laden</span>
              </button>

              <button
                type="button"
                onClick={() => void this.handleResetPrefsAndReload()}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Ansicht zurücksetzen</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
