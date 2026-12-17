import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from '@/components/theme-provider';
import { QueryProvider } from '@/lib/query-provider';
import { SessionInitializer } from '@/components/session-initializer';
import { AnalyticsGuard, AuthGuard, BoardGate, GuestGuard, ManagerGuard, NoGuestGuard, SuperAdminGuard } from '@/components/auth-guard';
import { SetupGuard } from '@/components/setup-guard';
import { AppLayout } from '@/components/app-layout';
import { LoginPage } from '@/features/auth';
import { SetupWizard } from '@/features/setup';
import { ErrorBoundary } from '@/components/error-boundary';
import { OfflineBanner } from '@/components/offline-banner';
import { VersionUpdateBanner } from '@/components/version-update-banner';
import {
    TaskBoardSkeleton,
    TablePageSkeleton,
    AnalyticsSkeleton,
    SettingsSkeleton,
    ProfileSkeleton,
    PageSkeleton,
} from '@/components/ui/page-skeleton';
import { Suspense } from 'react';
import { lazyWithRetry } from '@/lib/lazy-with-retry';

const TaskBoardPage = lazyWithRetry(() => import('@/features/task-board').then(m => ({ default: m.TaskBoardPage })));
const CorrectiveActionsPage = lazyWithRetry(() => import('@/features/corrective-actions/corrective-actions-page'));
const TodosPage = lazyWithRetry(() => import('@/features/todos/todos-page').then(m => ({ default: m.TodosPage })));
const KanbanPage = lazyWithRetry(() => import('@/features/kanban/kanban-page').then(m => ({ default: m.KanbanPage })));
const AnalyticsPage = lazyWithRetry(() => import('@/features/analytics').then(m => ({ default: m.AnalyticsPage })));

const TasksPage = lazyWithRetry(() => import('@/features/tasks').then(m => ({ default: m.TasksPage })));
const WizardPage = lazyWithRetry(() => import('@/features/tasks/wizard/wizard-page'));
const TaskDetailsPage = lazyWithRetry(() => import('@/features/tasks/task-details-page').then(m => ({ default: m.TaskDetailsPage })));
const EditTaskPage = lazyWithRetry(() => import('@/features/tasks/edit-task-page').then(m => ({ default: m.EditTaskPage })));
const TasksArchivePage = lazyWithRetry(() => import('@/features/tasks/pages/tasks-archive-page').then(m => ({ default: m.TasksArchivePage })));
const TaskTemplatesPage = lazyWithRetry(() => import('@/features/tasks/templates/templates-page').then(m => ({ default: m.TaskTemplatesPage })));
const EditTemplatePage = lazyWithRetry(() => import('@/features/tasks/templates/edit-template-page').then(m => ({ default: m.EditTemplatePage })));
const SettingsPage = lazyWithRetry(() => import('@/features/settings').then(m => ({ default: m.SettingsPage })));
const ExportSettingsPage = lazyWithRetry(() => import('@/features/settings/pages/export-settings-page').then(m => ({ default: m.ExportSettingsPage })));
const BackupSettingsPage = lazyWithRetry(() => import('@/features/settings/pages/backup-settings-page').then(m => ({ default: m.BackupSettingsPage })));
const ProfilePage = lazyWithRetry(() => import('@/features/profile').then(m => ({ default: m.ProfilePage })));
const AdminLayout = lazyWithRetry(() => import('@/features/admin/layouts/admin-layout').then(m => ({ default: m.AdminLayout })));
const AuditLogPage = lazyWithRetry(() => import('@/features/admin/pages/audit-log-page').then(m => ({ default: m.AuditLogPage })));

import { DynamicBranding } from '@/components/dynamic-branding';
import { useSystemHealth } from '@/hooks/use-system-health';
import { SystemUnavailablePage } from '@/components/system-unavailable-page';
import { Loader2 } from 'lucide-react';
import { Toaster } from '@/components/ui/sonner';

/**
 * App Component.
 *
 * STRICTLY ROUTING ONLY (per design.md rules).
 * Providers: Theme → Query → Session → Router
 */

function App() {
  const { status, checkHealth, isLoading } = useSystemHealth();

  // Show loading spinner while checking health to prevent cascading errors
  if (isLoading) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Show unavailable page if system is down
  if (status === 'unavailable') {
    return (
      <ThemeProvider defaultTheme="system">
        <SystemUnavailablePage onRetry={checkHealth} isRetrying={isLoading} />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider defaultTheme="system">
      <QueryProvider>
        <BrowserRouter>
          <SessionInitializer>
            <DynamicBranding />
            <OfflineBanner />
            <VersionUpdateBanner />
            <Toaster richColors position="top-right" />
            <Routes>
              {/* Setup wizard (first-time) */}
              <Route path="/setup" element={<SetupWizard />} />

              {/* Auth routes (guest only) */}
              <Route
                path="/login"
                element={
                  <SetupGuard>
                    <GuestGuard>
                      <LoginPage />
                    </GuestGuard>
                  </SetupGuard>
                }
              />

              {/* App routes (authenticated + setup complete) */}
              <Route
                element={
                  <AuthGuard>
                    <SetupGuard>
                      <AppLayout />
                    </SetupGuard>
                  </AuthGuard>
                }
              >
                <Route path="/corrective-actions" element={<NoGuestGuard><ErrorBoundary variant="section" context="Actions correctives"><Suspense fallback={<PageSkeleton />}><CorrectiveActionsPage /></Suspense></ErrorBoundary></NoGuestGuard>} />
                {/* Task Board = Main operational screen (LEGACY_AUDIT.md) */}
                <Route path="/" element={<BoardGate><ErrorBoundary variant="section" context="Tableau de bord"><Suspense fallback={<TaskBoardSkeleton />}><TaskBoardPage /></Suspense></ErrorBoundary></BoardGate>} />
                <Route path="/tasks" element={<BoardGate><ErrorBoundary variant="section" context="Tableau de bord"><Suspense fallback={<TaskBoardSkeleton />}><TaskBoardPage /></Suspense></ErrorBoundary></BoardGate>} />
                <Route path="/todos" element={<ErrorBoundary variant="section" context="Todos"><Suspense fallback={<TablePageSkeleton rows={4} />}><TodosPage /></Suspense></ErrorBoundary>} />

                <Route path="/kanban" element={<NoGuestGuard><ErrorBoundary variant="section" context="Kanban"><Suspense fallback={<TablePageSkeleton rows={4} />}><KanbanPage /></Suspense></ErrorBoundary></NoGuestGuard>} />

                <Route path="/analytics" element={<AnalyticsGuard><ErrorBoundary variant="section" context="Analytiques"><Suspense fallback={<AnalyticsSkeleton />}><AnalyticsPage /></Suspense></ErrorBoundary></AnalyticsGuard>} />

                {/* Task definitions — routes regroupées sous /task-definitions */}
                <Route path="/task-definitions" element={<NoGuestGuard><ErrorBoundary variant="section" context="Tâches"><Suspense fallback={<TablePageSkeleton />}><TasksPage /></Suspense></ErrorBoundary></NoGuestGuard>} />
                <Route path="/task-definitions/new" element={<NoGuestGuard><ErrorBoundary variant="section" context="Nouvelle tâche"><Suspense fallback={<PageSkeleton />}><WizardPage /></Suspense></ErrorBoundary></NoGuestGuard>} />
                <Route path="/task-definitions/templates/:id/edit" element={<ManagerGuard><ErrorBoundary variant="section" context="Modèle"><Suspense fallback={<PageSkeleton />}><EditTemplatePage /></Suspense></ErrorBoundary></ManagerGuard>} />
                <Route path="/task-definitions/templates" element={<ManagerGuard><ErrorBoundary variant="section" context="Modèles"><Suspense fallback={<TablePageSkeleton />}><TaskTemplatesPage /></Suspense></ErrorBoundary></ManagerGuard>} />
                <Route path="/task-definitions/archive" element={<NoGuestGuard><ErrorBoundary variant="section" context="Archives"><Suspense fallback={<TablePageSkeleton />}><TasksArchivePage /></Suspense></ErrorBoundary></NoGuestGuard>} />
                <Route path="/task-definitions/:id" element={<NoGuestGuard><ErrorBoundary variant="section" context="Détail tâche"><Suspense fallback={<PageSkeleton />}><TaskDetailsPage /></Suspense></ErrorBoundary></NoGuestGuard>} />
                <Route path="/task-definitions/:id/edit" element={<NoGuestGuard><ErrorBoundary variant="section" context="Édition tâche"><Suspense fallback={<PageSkeleton />}><EditTaskPage /></Suspense></ErrorBoundary></NoGuestGuard>} />

                <Route path="/exports" element={<NoGuestGuard><ErrorBoundary variant="section" context="Exports"><Suspense fallback={<SettingsSkeleton />}><ExportSettingsPage /></Suspense></ErrorBoundary></NoGuestGuard>} />
                <Route path="/backups" element={<SuperAdminGuard><ErrorBoundary variant="section" context="Sauvegardes"><Suspense fallback={<SettingsSkeleton />}><BackupSettingsPage /></Suspense></ErrorBoundary></SuperAdminGuard>} />

                {/* Settings with tab navigation (a manager only sees Security > Users) */}
                <Route path="/settings" element={<ManagerGuard><ErrorBoundary variant="section" context="Paramètres"><Suspense fallback={<SettingsSkeleton />}><SettingsPage /></Suspense></ErrorBoundary></ManagerGuard>} />

                {/* User Profile */}
                <Route path="/profile" element={<ErrorBoundary variant="section" context="Profil"><Suspense fallback={<ProfileSkeleton />}><ProfilePage /></Suspense></ErrorBoundary>} />

                {/* Admin Routes */}
                <Route path="/admin" element={<SuperAdminGuard><ErrorBoundary variant="section" context="Administration"><Suspense fallback={<TablePageSkeleton />}><AdminLayout /></Suspense></ErrorBoundary></SuperAdminGuard>}>
                  <Route index element={<Navigate to="/admin/audit" replace />} />
                  <Route path="audit" element={<Suspense fallback={<TablePageSkeleton />}><AuditLogPage /></Suspense>} />
                </Route>
              </Route>

              {/* Fallback */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </SessionInitializer>
        </BrowserRouter>
      </QueryProvider>
    </ThemeProvider>
  );
}

export default App;
