import type {
  GitHubConfig,
  RemoteProjectCheckState,
  SyncDisplayInfo,
} from '../types/sync';
import { formatRelativeDateEs } from '../utils/formatters';
import {
  checkRemoteProjectStatus,
  normalizeRepoTargetKey,
} from './githubSync';

export const AUTO_CHECK_COOLDOWN_MS = 30_000;
const MAX_BATCH_CONCURRENCY = 3;

const statusCache = new Map<string, RemoteProjectCheckState>();
const inFlightChecks = new Map<string, Promise<RemoteProjectCheckState>>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeRemoteSyncStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getRemoteSyncState(
  projectId: string,
  expectedTargetKey?: string
): RemoteProjectCheckState | undefined {
  const entry = statusCache.get(projectId);
  if (!entry) return undefined;
  if (expectedTargetKey && entry.targetKey !== expectedTargetKey) {
    return undefined;
  }
  return entry;
}

export function clearRemoteSyncState(projectId?: string): void {
  if (projectId) {
    statusCache.delete(projectId);
    inFlightChecks.delete(projectId);
  } else {
    statusCache.clear();
    inFlightChecks.clear();
  }
  notifyListeners();
}

export function recordVerifiedSync(
  projectId: string,
  config: GitHubConfig,
  commitSha: string,
  message = 'Sincronizado desde este equipo'
): void {
  const targetKey = normalizeRepoTargetKey(config);
  const checkedAt = new Date().toISOString();
  statusCache.set(projectId, {
    projectId,
    targetKey,
    checking: false,
    outcome: 'ok',
    commit: {
      sha: commitSha,
      shortSha: commitSha.slice(0, 7),
      message,
      date: checkedAt,
    },
    checkedAt,
    errorMessage: undefined,
  });
  notifyListeners();
}

export function isCheckFresh(
  state: RemoteProjectCheckState | undefined,
  cooldownMs = AUTO_CHECK_COOLDOWN_MS
): boolean {
  if (!state?.checkedAt) return false;
  const age = Date.now() - new Date(state.checkedAt).getTime();
  return Number.isFinite(age) && age >= 0 && age < cooldownMs;
}

export async function verifyProjectRemoteStatus(
  projectId: string,
  config: GitHubConfig,
  options?: { force?: boolean; cooldownMs?: number }
): Promise<RemoteProjectCheckState> {
  const targetKey = normalizeRepoTargetKey(config);
  const current = statusCache.get(projectId);

  if (
    !options?.force &&
    current &&
    current.targetKey === targetKey &&
    !current.checking &&
    isCheckFresh(current, options?.cooldownMs ?? AUTO_CHECK_COOLDOWN_MS)
  ) {
    return current;
  }

  const inFlightKey = `${projectId}::${targetKey}`;
  const existingPromise = inFlightChecks.get(inFlightKey);
  if (existingPromise) {
    return existingPromise;
  }

  statusCache.set(projectId, {
    projectId,
    targetKey,
    checking: true,
    outcome: current?.targetKey === targetKey ? current.outcome : undefined,
    commit: current?.targetKey === targetKey ? current.commit : undefined,
    checkedAt: current?.targetKey === targetKey ? current.checkedAt : undefined,
    errorMessage: undefined,
  });
  notifyListeners();

  const promise = (async () => {
    const result = await checkRemoteProjectStatus(config, projectId);
    const nextState: RemoteProjectCheckState = {
      ...result,
      checking: false,
    };
    // Avoid overwriting a newer targetKey check if config changed mid-flight
    const latest = statusCache.get(projectId);
    if (!latest || latest.targetKey === targetKey) {
      statusCache.set(projectId, nextState);
      notifyListeners();
    }
    inFlightChecks.delete(inFlightKey);
    return nextState;
  })();

  inFlightChecks.set(inFlightKey, promise);
  return promise;
}

export async function verifyProjectsRemoteStatusBatch(
  entries: Array<{ projectId: string; config: GitHubConfig }>,
  options?: { force?: boolean; cooldownMs?: number }
): Promise<void> {
  if (entries.length === 0) return;
  let index = 0;

  const workers = Array.from(
    { length: Math.min(MAX_BATCH_CONCURRENCY, entries.length) },
    async () => {
      while (index < entries.length) {
        const currentIndex = index++;
        const entry = entries[currentIndex];
        if (!entry) break;
        await verifyProjectRemoteStatus(entry.projectId, entry.config, options);
      }
    }
  );

  await Promise.all(workers);
}

export interface DeriveSyncDisplayParams {
  isConfigured: boolean;
  targetChanged?: boolean;
  hasLocalChanges: boolean;
  isFirstPush?: boolean;
  lastSyncSha?: string;
  remoteState?: RemoteProjectCheckState;
}

export function deriveSyncDisplayInfo({
  isConfigured,
  targetChanged = false,
  hasLocalChanges,
  isFirstPush = false,
  lastSyncSha,
  remoteState,
}: DeriveSyncDisplayParams): SyncDisplayInfo {
  if (!isConfigured) {
    return {
      status: 'unconfigured',
      label: 'Sincronizar GitHub',
      shortLabel: 'Sin vincular',
      description: 'Configurá un repositorio y token para respaldar este proyecto.',
      isRemoteAhead: false,
      isVerifiedSynced: false,
      hasConflict: false,
    };
  }

  if (targetChanged) {
    return {
      status: 'target_changed',
      label: 'Destino nuevo',
      shortLabel: 'Destino nuevo',
      description:
        'El repositorio o rama cambió respecto a la última sincronización.',
      isRemoteAhead: false,
      isVerifiedSynced: false,
      hasConflict: false,
      checkedAt: remoteState?.checkedAt,
    };
  }

  if (remoteState?.checking) {
    return {
      status: 'checking',
      label: 'Verificando...',
      shortLabel: 'Verificando...',
      description: 'Consultando el último commit del proyecto en GitHub.',
      isRemoteAhead: false,
      isVerifiedSynced: false,
      hasConflict: false,
      checkedAt: remoteState.checkedAt,
      remoteCommit: remoteState.commit,
    };
  }

  if (remoteState?.outcome === 'ok' && remoteState.commit) {
    const remoteCommit = remoteState.commit;
    const remoteDiffers = !lastSyncSha || remoteCommit.sha !== lastSyncSha;

    if (remoteDiffers) {
      const when = remoteCommit.date
        ? formatRelativeDateEs(remoteCommit.date)
        : '';
      const commitSummary = when
        ? `Commit ${remoteCommit.shortSha} (${when}): ${remoteCommit.message}`
        : `Commit ${remoteCommit.shortSha}: ${remoteCommit.message}`;

      if (hasLocalChanges) {
        return {
          status: 'conflict',
          label: 'Cambios en ambos lados',
          shortLabel: 'Conflicto',
          description: `Hay modificaciones locales y también novedades en GitHub. ${commitSummary}`,
          isRemoteAhead: true,
          isVerifiedSynced: false,
          hasConflict: true,
          checkedAt: remoteState.checkedAt,
          remoteCommit,
        };
      }

      return {
        status: 'remote_ahead',
        label: 'Cambios en GitHub',
        shortLabel: 'Cambios en GitHub',
        description: `Hay una versión más reciente en el repositorio. ${commitSummary}`,
        isRemoteAhead: true,
        isVerifiedSynced: false,
        hasConflict: false,
        checkedAt: remoteState.checkedAt,
        remoteCommit,
      };
    }

    if (hasLocalChanges) {
      return {
        status: 'local_pending',
        label: isFirstPush ? 'Sin publicar' : 'Cambios locales',
        shortLabel: isFirstPush ? 'Sin publicar' : 'Cambios locales',
        description:
          'Tenés modificaciones locales sin subir. El remoto no tiene commits nuevos.',
        isRemoteAhead: false,
        isVerifiedSynced: false,
        hasConflict: false,
        checkedAt: remoteState.checkedAt,
        remoteCommit,
      };
    }

    const checkedRel = remoteState.checkedAt
      ? formatRelativeDateEs(remoteState.checkedAt)
      : 'recién';
    return {
      status: 'synced_verified',
      label: 'Al día · Verificado',
      shortLabel: 'Al día · Verificado',
      description: `Coincide con GitHub (commit ${remoteCommit.shortSha}). Verificado ${checkedRel}.`,
      isRemoteAhead: false,
      isVerifiedSynced: true,
      hasConflict: false,
      checkedAt: remoteState.checkedAt,
      remoteCommit,
    };
  }

  if (remoteState?.outcome === 'missing') {
    if (hasLocalChanges || !lastSyncSha) {
      return {
        status: 'local_pending',
        label: 'Sin publicar',
        shortLabel: 'Sin publicar',
        description:
          'Este proyecto todavía no aparece en la rama configurada de GitHub.',
        isRemoteAhead: false,
        isVerifiedSynced: false,
        hasConflict: false,
        checkedAt: remoteState.checkedAt,
      };
    }
    return {
      status: 'unverified',
      label: 'Sin cambios locales',
      shortLabel: 'No hallado en remoto',
      description:
        'No se encontró la carpeta de este proyecto en GitHub. Verificá la rama o subilo nuevamente.',
      isRemoteAhead: false,
      isVerifiedSynced: false,
      hasConflict: false,
      checkedAt: remoteState.checkedAt,
      errorMessage:
        'No se encontró la carpeta de este proyecto en el repositorio o rama configurada.',
    };
  }

  if (remoteState?.outcome === 'error') {
    const errorMsg =
      remoteState.errorMessage || 'No se pudo consultar GitHub en este momento.';
    if (hasLocalChanges) {
      return {
        status: 'local_pending',
        label: isFirstPush ? 'Sin publicar' : 'Cambios locales',
        shortLabel: isFirstPush ? 'Sin publicar' : 'Cambios locales',
        description: `Hay cambios locales sin subir. No se pudo verificar el remoto: ${errorMsg}`,
        isRemoteAhead: false,
        isVerifiedSynced: false,
        hasConflict: false,
        checkedAt: remoteState.checkedAt,
        errorMessage: errorMsg,
      };
    }
    return {
      status: 'unverified',
      label: 'Sin cambios locales',
      shortLabel: 'Sin cambios locales',
      description: `No se pudo verificar con GitHub: ${errorMsg}`,
      isRemoteAhead: false,
      isVerifiedSynced: false,
      hasConflict: false,
      checkedAt: remoteState.checkedAt,
      errorMessage: errorMsg,
    };
  }

  if (hasLocalChanges) {
    return {
      status: 'local_pending',
      label: isFirstPush ? 'Sin publicar' : 'Cambios locales',
      shortLabel: isFirstPush ? 'Sin publicar' : 'Cambios locales',
      description: isFirstPush
        ? 'Proyecto local todavía sin publicar en GitHub.'
        : 'Hay modificaciones locales pendientes de subir a GitHub.',
      isRemoteAhead: false,
      isVerifiedSynced: false,
      hasConflict: false,
    };
  }

  return {
    status: 'unverified',
    label: 'Sin cambios locales',
    shortLabel: 'Sin cambios locales',
    description:
      'No hay cambios locales desde la última sincronización. Todavía no se verificó con GitHub en esta sesión.',
    isRemoteAhead: false,
    isVerifiedSynced: false,
    hasConflict: false,
  };
}
