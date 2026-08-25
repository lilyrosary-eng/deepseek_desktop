import { useEffect, useState } from 'react'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import css from './PluginsSettingsSection.module.css'

const DSH_NPM_LATEST_URL = 'https://registry.npmjs.org/@deepseek-ai/dsh/latest'

interface NpmLatestResponse {
  version?: unknown
  homepage?: unknown
}

export interface AboutSettingsTabInjected {
  api: ConnectionHandle['api']
  handoffToAI: (text: string) => Promise<string>
}

export type AboutSettingsTabProps =
  PropsRuntime<'settings.plugins.tab'>
  & PropsLocale<'settings.plugins'>
  & { api: ConnectionHandle['api']; handoffToAI: (text: string) => Promise<string> }

interface AboutState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  current?: string
  latest?: string
  notesUrl?: string
  desktopVersion?: string
  runtimeSource?: string
  localOverlays?: string[]
}

interface TauriAboutInfo {
  desktop_version?: unknown
  dsh_version?: unknown
  runtime_source?: unknown
  local_overlays?: unknown
}

type BackupState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'done'; readonly path: string }
  | { readonly status: 'error'; readonly message: string }

interface UpdateConflict {
  package: string
  current_version: string
  target_version: string
  reason: string
}

interface UpdateAnalysis {
  target_version: string
  staging_path: string
  conflicts: UpdateConflict[]
}

type AnalysisState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'done'; readonly analysis: UpdateAnalysis }
  | { readonly status: 'error'; readonly message: string }

type ApplyState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'done'; readonly message: string }
  | { readonly status: 'error'; readonly message: string }

function newer(current: string, latest: string): boolean {
  const parse = (value: string): number[] => value.replace(/^v/, '').split(/[.-]/, 3).map(part => Number.parseInt(part, 10) || 0)
  const a = parse(current)
  const b = parse(latest)
  for (let i = 0; i < 3; i += 1) {
    if ((b[i] ?? 0) !== (a[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0)
  }
  return latest !== current
}

/** Read-only first-stage DSH version and update-check page. */
export function AboutSettingsTab({ t, api, handoffToAI }: AboutSettingsTabProps) {
  const [state, setState] = useState<AboutState>({ status: 'idle' })
  const [backup, setBackup] = useState<BackupState>({ status: 'idle' })
  const [analysis, setAnalysis] = useState<AnalysisState>({ status: 'idle' })
  const [apply, setApply] = useState<ApplyState>({ status: 'idle' })
  const [restore, setRestore] = useState<ApplyState>({ status: 'idle' })
  const [overwrite, setOverwrite] = useState<ApplyState>({ status: 'idle' })
  const [backups, setBackups] = useState<string[]>([])
  const [selectedOverwrite, setSelectedOverwrite] = useState<ReadonlySet<string>>(new Set())
  const [handoff, setHandoff] = useState<ApplyState>({ status: 'idle' })

  const backupRuntime = async (): Promise<void> => {
    const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
    const invoke = tauri?.core?.invoke ?? tauri?.invoke
    if (invoke === undefined) {
      setBackup({ status: 'error', message: t('about.backupUnavailable') })
      return
    }
    setBackup({ status: 'running' })
    try {
      const path = await invoke('backup-runtime')
      setBackup({ status: 'done', path: typeof path === 'string' ? path : String(path) })
    } catch (error) {
      setBackup({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const analyzeUpdate = async (): Promise<void> => {
    if (state.latest === undefined) return
    const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
    const invoke = tauri?.core?.invoke ?? tauri?.invoke
    if (invoke === undefined) {
      setAnalysis({ status: 'error', message: t('about.backupUnavailable') })
      return
    }
    setAnalysis({ status: 'running' })
    try {
      const result = await invoke('analyze-runtime-update', { targetVersion: state.latest }) as UpdateAnalysis
      setAnalysis({ status: 'done', analysis: result })
    } catch (error) {
      setAnalysis({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const applyUpdate = async (): Promise<void> => {
    if (analysis.status !== 'done') return
    const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
    const invoke = tauri?.core?.invoke ?? tauri?.invoke
    if (invoke === undefined) {
      setApply({ status: 'error', message: t('about.backupUnavailable') })
      return
    }
    setApply({ status: 'running' })
    try {
      const message = await invoke('apply-runtime-update', { targetVersion: analysis.analysis.target_version })
      setApply({ status: 'done', message: typeof message === 'string' ? message : String(message) })
    } catch (error) {
      setApply({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const restoreBackup = async (): Promise<void> => {
    const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
    const invoke = tauri?.core?.invoke ?? tauri?.invoke
    if (invoke === undefined) {
      setRestore({ status: 'error', message: t('about.backupUnavailable') })
      return
    }
    setRestore({ status: 'running' })
    try {
      const message = await invoke('restore-latest-runtime-backup')
      setRestore({ status: 'done', message: typeof message === 'string' ? message : String(message) })
    } catch (error) {
      setRestore({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const restoreBackupPath = async (path: string): Promise<void> => {
    const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
    const invoke = tauri?.core?.invoke ?? tauri?.invoke
    if (invoke === undefined) {
      setRestore({ status: 'error', message: t('about.backupUnavailable') })
      return
    }
    setRestore({ status: 'running' })
    try {
      const message = await invoke('restore-runtime-backup', { backupPath: path })
      setRestore({ status: 'done', message: typeof message === 'string' ? message : String(message) })
    } catch (error) {
      setRestore({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const overwriteUpdate = async (): Promise<void> => {
    if (analysis.status !== 'done') return
    const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
    const invoke = tauri?.core?.invoke ?? tauri?.invoke
    if (invoke === undefined) {
      setOverwrite({ status: 'error', message: t('about.backupUnavailable') })
      return
    }
    setOverwrite({ status: 'running' })
    try {
      const message = await invoke('apply-runtime-overwrite', {
        targetVersion: analysis.analysis.target_version,
        selectedPackages: [...selectedOverwrite],
      })
      setOverwrite({ status: 'done', message: typeof message === 'string' ? message : String(message) })
    } catch (error) {
      setOverwrite({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const doHandoff = async (): Promise<void> => {
    const lines = [
      '请帮我处理以下 DeepSeek 桌面/Harness 检测结果：',
      '',
      `桌面版本：${state.desktopVersion ?? state.current ?? t('about.unknown')}`,
      `当前 DSH：${state.current ?? t('about.unknown')}`,
      `最新 DSH：${state.latest ?? t('about.unknown')}`,
      ...state.runtimeSource !== undefined ? [`运行时来源：${state.runtimeSource}`] : [],
      ...state.localOverlays !== undefined && state.localOverlays.length > 0
        ? [`本地覆盖：${state.localOverlays.join(', ')}`]
        : [],
      ...analysis.status === 'done'
        ? [`目标 staging：${analysis.analysis.staging_path}`, `冲突：${analysis.analysis.conflicts.length}`,
          ...analysis.analysis.conflicts.map(c => `- ${c.package}: 当前 ${c.current_version} → 目标 ${c.target_version}（${c.reason}）`)]
        : [],
      ...analysis.status === 'error' ? [`分析错误：${analysis.message}`] : [],
      ...apply.status === 'done' ? [`升级结果：${apply.message}`] : [],
      ...apply.status === 'error' ? [`升级错误：${apply.message}`] : [],
      '',
      '请先查看结果，然后给出下一步建议或直接修复。',
    ]
    setHandoff({ status: 'running' })
    try {
      const message = await handoffToAI(lines.join('\n'))
      setHandoff({ status: 'done', message })
    } catch (error) {
      setHandoff({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const loadBackups = async (invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>): Promise<void> => {
    try {
      const list = await invoke('list-runtime-backups')
      if (Array.isArray(list)) setBackups(list.filter((item): item is string => typeof item === 'string'))
    } catch {
      // Backup listing is optional; failures leave the list empty.
    }
  }

  const check = async (): Promise<void> => {
    setState(current => ({ ...current, status: 'loading' }))
    try {
      const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }; invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI__
      const invoke = tauri?.core?.invoke ?? tauri?.invoke
      let desktopVersion: string | undefined
      let runtimeSource: string | undefined
      let localOverlays: string[] | undefined
      let current = ''
      if (invoke !== undefined) {
        try {
          const info = await invoke('get-about-info') as TauriAboutInfo
          desktopVersion = typeof info.desktop_version === 'string' ? info.desktop_version : undefined
          current = typeof info.dsh_version === 'string' ? info.dsh_version : ''
          runtimeSource = typeof info.runtime_source === 'string' ? info.runtime_source : undefined
          localOverlays = Array.isArray(info.local_overlays) ? info.local_overlays.filter((item): item is string => typeof item === 'string') : undefined
        } catch {
          // Non-Tauri deployment: fall back to host.describe below.
        }
        await loadBackups(invoke)
      }
      if (current === '') {
        const currentResponse = await api.host.describe({})
        if (!currentResponse.result.ok) throw new Error(currentResponse.result.error.message)
        current = currentResponse.result.value.version
      }
      const response = await fetch(DSH_NPM_LATEST_URL, { headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const remote = await response.json() as NpmLatestResponse
      if (typeof remote.version !== 'string' || remote.version.length === 0) throw new Error('latest version missing')
      setState({
        status: 'ready',
        current,
        latest: remote.version,
        ...typeof remote.homepage === 'string' ? { notesUrl: remote.homepage } : {},
        ...desktopVersion === undefined ? {} : { desktopVersion },
        ...runtimeSource === undefined ? {} : { runtimeSource },
        ...localOverlays === undefined ? {} : { localOverlays },
      })
    } catch {
      setState(current => ({ ...current, status: 'error' }))
    }
  }

  useEffect(() => { void check() }, [])

  const current = state.current ?? t('about.unknown')
  const latest = state.latest ?? t('about.unknown')
  const upToDate = state.current !== undefined && state.latest !== undefined && !newer(state.current, state.latest)

  return (
    <div className={css.about}>
      {state.desktopVersion !== undefined && <div className={css.aboutRow}><span>{t('about.desktopVersion')}</span><strong>{state.desktopVersion}</strong></div>}
      <div className={css.aboutRow}><span>{t('about.dshVersion')}</span><strong>{current}</strong></div>
      <div className={css.aboutRow}><span>{t('about.latestVersion')}</span><strong>{latest}</strong></div>
      {state.runtimeSource !== undefined && <div className={css.aboutRow}><span>{t('about.runtimeSource')}</span><strong>{state.runtimeSource}</strong></div>}
      {state.localOverlays !== undefined && (
        <div className={css.aboutRow}>
          <span>{t('about.localOverlays')}</span>
          <strong>{state.localOverlays.length === 0 ? t('about.none') : state.localOverlays.join(', ')}</strong>
        </div>
      )}
      {state.status === 'ready' && <p className={css.aboutStatus}>{upToDate ? t('about.upToDate') : t('about.updateAvailable')}</p>}
      {state.status === 'error' && <p className={css.aboutError}>{t('about.checkFailed')}</p>}
      <div className={css.aboutActions}>
        <button type="button" onClick={() => { void check() }} disabled={state.status === 'loading'}>
          {state.status === 'loading' ? t('about.checking') : t('about.check')}
        </button>
        <button type="button" onClick={() => { void backupRuntime() }} disabled={backup.status === 'running'}>
          {backup.status === 'running' ? t('about.backingUp') : t('about.backup')}
        </button>
        <button type="button" onClick={() => { void analyzeUpdate() }} disabled={state.latest === undefined || analysis.status === 'running'}>
          {analysis.status === 'running' ? t('about.analyzing') : t('about.analyze')}
        </button>
        <button type="button" onClick={() => { void applyUpdate() }} disabled={analysis.status !== 'done' || apply.status === 'running'}>
          {apply.status === 'running' ? t('about.applying') : t('about.apply')}
        </button>
        <button type="button" onClick={() => { void overwriteUpdate() }} disabled={analysis.status !== 'done' || overwrite.status === 'running'}>
          {overwrite.status === 'running' ? t('about.overwriting') : t('about.overwrite')}
        </button>
        <button type="button" onClick={() => { void restoreBackup() }} disabled={restore.status === 'running'}>
          {restore.status === 'running' ? t('about.restoring') : t('about.restore')}
        </button>
        <button type="button" onClick={() => { void doHandoff() }} disabled={handoff.status === 'running'}>
          {handoff.status === 'running' ? t('about.handoffRunning') : t('about.handoff')}
        </button>
        {state.notesUrl && <a href={state.notesUrl} target="_blank" rel="noreferrer">{t('about.releaseNotes')}</a>}
      </div>
      {backup.status === 'done' && <p className={css.aboutStatus}>{t('about.backupDone', { path: backup.path })}</p>}
      {backup.status === 'error' && <p className={css.aboutError}>{t('about.backupFailed', { message: backup.message })}</p>}
      {analysis.status === 'done' && analysis.analysis.conflicts.length === 0 && (
        <p className={css.aboutStatus}>{t('about.noConflicts')}</p>
      )}
      {analysis.status === 'done' && analysis.analysis.conflicts.length > 0 && (
        <div className={css.aboutConflicts}>
          <p className={css.aboutStatus}>{t('about.conflictsTitle', { count: analysis.analysis.conflicts.length })}</p>
          <ul className={css.aboutConflictList}>
            {analysis.analysis.conflicts.map(conflict => {
              const checked = selectedOverwrite.has(conflict.package)
              return (
                <li key={conflict.package} className={css.aboutConflictItem}>
                  <label className={css.aboutConflictCheck}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => {
                        const next = new Set(selectedOverwrite)
                        if (event.currentTarget.checked) next.add(conflict.package)
                        else next.delete(conflict.package)
                        setSelectedOverwrite(next)
                      }}
                    />
                    <span>{t('about.overwritePackage', { package: conflict.package })}</span>
                  </label>
                  <strong>{conflict.package}</strong>
                  <span>{t('about.conflictDetail', {
                    current: conflict.current_version,
                    target: conflict.target_version,
                    reason: conflict.reason,
                  })}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {analysis.status === 'error' && <p className={css.aboutError}>{t('about.analysisFailed', { message: analysis.message })}</p>}
      {apply.status === 'done' && <p className={css.aboutStatus}>{apply.message}</p>}
      {apply.status === 'error' && <p className={css.aboutError}>{t('about.applyFailed', { message: apply.message })}</p>}
      {overwrite.status === 'done' && <p className={css.aboutStatus}>{overwrite.message}</p>}
      {overwrite.status === 'error' && <p className={css.aboutError}>{t('about.overwriteFailed', { message: overwrite.message })}</p>}
      {restore.status === 'done' && <p className={css.aboutStatus}>{restore.message}</p>}
      {restore.status === 'error' && <p className={css.aboutError}>{t('about.restoreFailed', { message: restore.message })}</p>}
      {handoff.status === 'done' && <p className={css.aboutStatus}>{handoff.message}</p>}
      {handoff.status === 'error' && <p className={css.aboutError}>{t('about.handoffFailed', { message: handoff.message })}</p>}
      {backups.length > 0 && (
        <div className={css.aboutBackups}>
          <p className={css.aboutStatus}>{t('about.backups')}</p>
          <ul className={css.aboutBackupList}>
            {backups.map(path => (
              <li key={path} className={css.aboutBackupItem}>
                <span>{path}</span>
                <button type="button" onClick={() => { void restoreBackupPath(path) }} disabled={restore.status === 'running'}>
                  {restore.status === 'running' ? t('about.restoring') : t('about.restoreBackup')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className={css.aboutHint}>{t('about.updateComingSoon')}</p>
    </div>
  )
}
