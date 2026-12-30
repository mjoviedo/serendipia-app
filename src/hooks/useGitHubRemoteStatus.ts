import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../types/qda';
import type { GitHubConfig, RemoteProjectCheckState } from '../types/sync';
import {
  normalizeRepoTargetKey,
  resolveProjectGitHubConfig,
} from '../services/githubSync';
import {
  getRemoteSyncState,
  subscribeRemoteSyncStatus,
  verifyProjectRemoteStatus,
  verifyProjectsRemoteStatusBatch,
} from '../services/githubSyncStatus';

function useStatusVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    return subscribeRemoteSyncStatus(() => {
      setVersion((v) => v + 1);
    });
  }, []);
  return version;
}

export function useProjectGitHubStatus(
  projectId: string | undefined,
  config: GitHubConfig | null,
  options?: { enabled?: boolean; targetChanged?: boolean }
): {
  remoteState: RemoteProjectCheckState | undefined;
  verifyNow: (force?: boolean) => Promise<void>;
} {
  const enabled = options?.enabled ?? true;
  const targetChanged = options?.targetChanged ?? false;
  useStatusVersion();

  const targetKey = config ? normalizeRepoTargetKey(config) : undefined;
  const remoteState =
    projectId && targetKey ? getRemoteSyncState(projectId, targetKey) : undefined;

  const configRef = useRef(config);
  configRef.current = config;

  const verifyNow = useCallback(
    async (force = true) => {
      if (!projectId || !configRef.current || targetChanged) return;
      await verifyProjectRemoteStatus(projectId, configRef.current, { force });
    },
    [projectId, targetChanged]
  );

  // Verify on open / target change and when returning to the window
  useEffect(() => {
    if (!enabled || !projectId || !configRef.current || targetChanged) return;

    void verifyProjectRemoteStatus(projectId, configRef.current, {
      force: false,
    });

    const handleFocus = () => {
      if (document.visibilityState === 'hidden') return;
      if (!configRef.current) return;
      void verifyProjectRemoteStatus(projectId, configRef.current, {
        force: false,
      });
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [enabled, projectId, targetKey, targetChanged]);

  return { remoteState, verifyNow };
}

export function useProjectsListGitHubStatus(
  projects: Project[] | undefined,
  refreshToken = 0
): {
  getStateForProject: (
    projectId: string,
    targetKey?: string
  ) => RemoteProjectCheckState | undefined;
  isCheckingAny: boolean;
  hasAnyConfigured: boolean;
  verifyAll: (force?: boolean) => Promise<void>;
} {
  useStatusVersion();

  const entries = (projects ?? [])
    .map((project) => {
      const resolved = resolveProjectGitHubConfig(project.id);
      if (!resolved.config) return null;
      const targetKey = normalizeRepoTargetKey(resolved.config);
      const targetChanged = Boolean(
        resolved.lastSyncedTarget && resolved.lastSyncedTarget !== targetKey
      );
      if (targetChanged) return null;
      return { projectId: project.id, config: resolved.config, targetKey };
    })
    .filter(
      (
        item
      ): item is {
        projectId: string;
        config: GitHubConfig;
        targetKey: string;
      } => Boolean(item)
    );

  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const entriesSignature = entries
    .map((e) => `${e.projectId}:${e.targetKey}`)
    .sort()
    .join('|');

  const verifyAll = useCallback(async (force = true) => {
    const list = entriesRef.current;
    if (list.length === 0) return;
    await verifyProjectsRemoteStatusBatch(list, { force });
  }, []);

  useEffect(() => {
    if (!entriesSignature) return;
    void verifyProjectsRemoteStatusBatch(entriesRef.current, { force: false });

    const handleFocus = () => {
      if (document.visibilityState === 'hidden') return;
      void verifyProjectsRemoteStatusBatch(entriesRef.current, { force: false });
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [entriesSignature, refreshToken]);

  const isCheckingAny = entries.some((entry) =>
    Boolean(getRemoteSyncState(entry.projectId, entry.targetKey)?.checking)
  );

  const getStateForProject = useCallback(
    (projectId: string, targetKey?: string) =>
      getRemoteSyncState(projectId, targetKey),
    []
  );

  return {
    getStateForProject,
    isCheckingAny,
    hasAnyConfigured: entries.length > 0,
    verifyAll,
  };
}
