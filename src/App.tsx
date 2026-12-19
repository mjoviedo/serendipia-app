import React, { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProjectSelector } from './components/ProjectSelector';
import { ProjectWorkspace } from './components/ProjectWorkspace';
import { ThemeProvider } from './components/ThemeProvider';
import { ToastProvider } from './components/ToastProvider';

const ACTIVE_PROJECT_KEY = 'serendipia_active_project_id';

export default function App() {
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_PROJECT_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (activeProjectId) {
        window.localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
      } else {
        window.localStorage.removeItem(ACTIVE_PROJECT_KEY);
      }
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }, [activeProjectId]);

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          {activeProjectId ? (
            <ProjectWorkspace
              projectId={activeProjectId}
              onBackToProjects={() => setActiveProjectId(null)}
            />
          ) : (
            <ProjectSelector
              onOpenProject={(projectId) => setActiveProjectId(projectId)}
            />
          )}
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
