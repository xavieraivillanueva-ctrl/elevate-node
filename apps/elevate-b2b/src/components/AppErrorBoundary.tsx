import React from 'react'
import { isChunkLoadError, triggerStaleChunkReload } from '../lib/chunkRecovery'
import { reportElevateEvent } from '../lib/elevateTelemetry'

interface AppErrorBoundaryProps {
  sourceApp: 'b2b' | 'b2c'
  children: React.ReactNode
}

interface AppErrorBoundaryState {
  hasError: boolean
  isReloading: boolean
}

export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    isReloading: false,
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      isReloading: isChunkLoadError(error),
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (isChunkLoadError(error) && triggerStaleChunkReload()) {
      return
    }

    const msg = String(error?.message || 'React Render Error').trim()
    void reportElevateEvent({
      eventType: 'client_error',
      severity: 'error',
      sourceApp: this.props.sourceApp,
      section: typeof window !== 'undefined' ? window.location.pathname + window.location.search : '',
      subject: msg.slice(0, 150),
      message: `${msg}\n\nURL: ${typeof window !== 'undefined' ? window.location.href : ''}${
        error?.stack ? `\n\nStack:\n${error.stack.slice(0, 1000)}` : ''
      }`,
      metadata: {
        type: 'react_error_boundary',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        componentStack: info?.componentStack?.slice(0, 800) || '',
      },
    })
  }

  handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload()
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children
    }

    const isDark = this.props.sourceApp === 'b2b'

    if (isDark) {
      return (
        <div className="min-h-screen bg-[#0B0C10] text-white flex items-center justify-center p-6">
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#12141C] p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-[#D8B25A]/15 border border-[#D8B25A]/35 text-[#F4D584] flex items-center justify-center mx-auto text-lg font-bold">
              !
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-bold text-white">
                {this.state.isReloading ? 'Actualizando aplicación...' : 'Ocurrió un error inesperado'}
              </h1>
              <p className="text-xs text-[#9AA3B8] leading-relaxed">
                Ocurrió un error inesperado o se actualizó la aplicación. Recarga para continuar con la versión más reciente.
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full py-3 rounded-xl bg-[#D8B25A] hover:bg-[#E8C875] text-[#0B0C10] text-xs font-bold transition cursor-pointer"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="min-h-screen bg-[#F7F9FC] text-[#0A1628] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-3xl border border-[#0A1628]/10 bg-white p-6 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 rounded-2xl bg-[#0A1628] text-[#F4D584] flex items-center justify-center mx-auto text-lg font-bold">
            !
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-bold text-[#0A1628]">
              {this.state.isReloading ? 'Actualizando aplicación...' : 'Ocurrió un error inesperado'}
            </h1>
            <p className="text-xs text-[#5C6D85] leading-relaxed">
              Ocurrió un error inesperado o se actualizó la aplicación. Recarga para continuar con la versión más reciente.
            </p>
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="w-full py-3 rounded-xl bg-[#0A1628] hover:opacity-95 text-[#F4D584] text-xs font-bold transition cursor-pointer"
          >
            Recargar aplicación
          </button>
        </div>
      </div>
    )
  }
}
