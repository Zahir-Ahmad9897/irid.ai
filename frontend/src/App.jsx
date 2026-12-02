import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { LocaleProvider } from './context/LocaleContext.jsx';
import { ToastProvider, NetworkBanner } from './components/ui.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Sidebar from './components/Sidebar.jsx';
import AppHeader from './components/AppHeader.jsx';
import AppFooter from './components/AppFooter.jsx';
import LoginPage from './pages/LoginPage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import { PublicFooter, PublicHeader } from './components/PublicSiteChrome.jsx';
const NotFoundPage = lazy(() => import('./pages/NotFoundPage.jsx'));
const AcademicWorkspace = lazy(() => import('./pages/AcademicWorkspace.jsx'));
const AccountRecoveryPage = lazy(() => import('./pages/AccountRecoveryPage.jsx'));
const TwoFactorPage = lazy(() => import('./pages/TwoFactorPage.jsx'));
const DashboardPage = lazy(() => import('./pages/DashboardPage.jsx'));
const MyTasksPage = lazy(() => import('./pages/MyTasksPage.jsx'));
const LogsPage = lazy(() => import('./pages/LogsPage.jsx'));
const IncidentsPage = lazy(() => import('./pages/IncidentsPage.jsx'));
const EnrollPage = lazy(() => import('./pages/EnrollPage.jsx'));
const BulkEnrollPage = lazy(() => import('./pages/BulkEnrollPage.jsx'));
const RecognizePage = lazy(() => import('./pages/RecognizePage.jsx'));
const LivePage = lazy(() => import('./pages/LivePage.jsx'));
const EdgeCamerasPage = lazy(() => import('./pages/EdgeCamerasPage.jsx'));
const EntitiesPage = lazy(() => import('./pages/EntitiesPage.jsx'));
const AdministrationPage = lazy(() => import('./pages/AdministrationPage.jsx'));
const SemesterSchedulingPage = lazy(() => import('./pages/SemesterSchedulingPage.jsx'));
const TeacherSchedulePage = lazy(() => import('./pages/TeacherSchedulePage.jsx'));
const GradebookPage = lazy(() => import('./pages/GradebookPage.jsx'));
const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage.jsx'));
const AttendancePage = lazy(() => import('./pages/AttendancePage.jsx'));
const ReportsPage = lazy(() => import('./pages/ReportsPage.jsx'));
const SignupPage = lazy(() => import('./pages/SignupPage.jsx'));
const TimetableProductPage = lazy(() => import('./pages/TimetableProductPage.jsx'));
const WelcomePage = lazy(() => import('./pages/WelcomePage.jsx'));
const InvoicePage = lazy(() => import('./pages/InvoicePage.jsx'));

const PAGE_TITLES = {
  '/login': 'Sign in', '/dashboard': 'Overview', '/tasks': 'My tasks', '/logs': 'Activity log', '/incidents': 'Security incidents',
  '/live': 'Live recognition', '/edge': 'Edge cameras', '/recognize': 'Image verification',
  '/enroll': 'Enroll identity', '/bulk-enroll': 'Bulk enrollment',
  '/entities': 'Students & faculty',
  '/attendance': 'Attendance', '/reports': 'Recognition report',
  '/administration': 'Administration',
  '/semester-scheduling': 'Semester scheduling',
  '/teaching': 'My teaching schedule',
  '/gradebook': 'Assessments', '/obe': 'Outcome based education', '/attendance-reports': 'Attendance reports',
  '/announcements': 'Announcements',
  '/signup': 'Request access', '/timetable': 'Auto timetable generator', '/welcome': 'Welcome',
};

function RouteMetadata() {
  const { pathname } = useLocation();
  useEffect(() => { document.title = `${PAGE_TITLES[pathname] || PAGE_TITLES[`/${pathname.split('/')[1]}`] || 'Smart Security & Management System'} | SSMS`; }, [pathname]);
  return null;
}

function RoleHome() {
  const { isPending, isAuthenticated, role } = useAuth();
  if (isPending) return <p role="status" className="p-lg text-body-sm text-on-surface-muted">Checking your access…</p>;
  if (!isAuthenticated) return <LandingPage />;
  return <Navigate to="/welcome" replace />;
}

function AppShell() {
  const { isAuthenticated } = useAuth();
  const { pathname } = useLocation();

  return (
    <div className="min-h-screen bg-background text-on-surface font-sans">
      <RouteMetadata />
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <NetworkBanner />
      {!isAuthenticated && <PublicHeader />}
      {isAuthenticated && <Sidebar />}
      {isAuthenticated && <AppHeader />}
      <main id="main-content" tabIndex="-1" className={isAuthenticated ? 'min-h-[calc(100vh-65px)] px-md pb-xl pt-20 lg:ml-52 lg:px-xl lg:pb-xl lg:pt-24 animate-fade-in' : ''}>
        <ErrorBoundary resetKey={pathname}>
        <Suspense fallback={<p role="status" className="p-lg text-body-sm text-on-surface-variant">Loading page…</p>}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/two-factor" element={<TwoFactorPage />} />
          <Route path="/account-security" element={<TwoFactorPage key="setup" setup />} />
          <Route path="/forgot-password" element={<AccountRecoveryPage key="request" />} />
          <Route path="/reset-password" element={<AccountRecoveryPage key="reset" mode="reset" />} />
          <Route path="/verify-email" element={<AccountRecoveryPage key="verify" mode="verify" />} />
          <Route path="/accept-invitation" element={<AccountRecoveryPage key="invitation" mode="invitation" />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/" element={<RoleHome />} />
          <Route path="/welcome" element={<ProtectedRoute roles={['super_admin','org_admin','department_admin','teacher','student','log_viewer','external_user']}><WelcomePage /></ProtectedRoute>} />
          <Route path="/tasks" element={<ProtectedRoute roles={['org_admin', 'department_admin', 'teacher', 'log_viewer']}><MyTasksPage /></ProtectedRoute>} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin']}>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route path="/incidents" element={<ProtectedRoute roles={['org_admin', 'department_admin', 'log_viewer']} module="security"><IncidentsPage /></ProtectedRoute>} />
          <Route
            path="/logs"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin', 'log_viewer']} module="security">
                <LogsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/live"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin']} module="security">
                <LivePage />
              </ProtectedRoute>
            }
          />
          <Route path="/edge" element={<ProtectedRoute roles={['org_admin', 'department_admin']} module="security"><EdgeCamerasPage /></ProtectedRoute>} />
          <Route
            path="/recognize"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin']} module="security">
                <RecognizePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/enroll"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin']}>
                <EnrollPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/bulk-enroll"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin']}>
                <BulkEnrollPage />
              </ProtectedRoute>
            }
          />
          <Route path="/administration" element={<ProtectedRoute roles={['super_admin', 'org_admin', 'department_admin']}><AdministrationPage /></ProtectedRoute>} />
          <Route path="/billing/invoices/:invoiceId" element={<ProtectedRoute roles={['super_admin', 'org_admin']}><InvoicePage /></ProtectedRoute>} />
          <Route path="/semester-scheduling" element={<ProtectedRoute roles={['org_admin']} module="attendance_beta"><SemesterSchedulingPage /></ProtectedRoute>} />
          <Route path="/teaching/*" element={<ProtectedRoute roles={['teacher']} module="attendance_beta"><TeacherSchedulePage /></ProtectedRoute>} />
          <Route path="/gradebook" element={<ProtectedRoute roles={['teacher', 'department_admin', 'org_admin']} module="assessments"><AcademicWorkspace module="assessments" /></ProtectedRoute>} />
          <Route path="/obe" element={<ProtectedRoute roles={['teacher','department_admin','org_admin']} module="obe"><AcademicWorkspace module="obe" /></ProtectedRoute>} />
          <Route path="/attendance-reports" element={<ProtectedRoute roles={['teacher','department_admin','org_admin']} module="attendance_beta"><AcademicWorkspace module="attendance" /></ProtectedRoute>} />
          <Route path="/announcements" element={<ProtectedRoute roles={['org_admin', 'department_admin', 'teacher', 'student']}><AnnouncementsPage /></ProtectedRoute>} />
          <Route path="/attendance" element={<ProtectedRoute roles={['org_admin', 'department_admin']} module="attendance_beta"><AttendancePage /></ProtectedRoute>} />
          <Route path="/reports" element={<ProtectedRoute roles={['org_admin', 'department_admin', 'log_viewer']} module="security"><ReportsPage /></ProtectedRoute>} />
          <Route path="/timetable" element={<ProtectedRoute roles={['org_admin', 'department_admin', 'external_user']} module="timetable"><TimetableProductPage /></ProtectedRoute>} />
          <Route
            path="/entities"
            element={
              <ProtectedRoute roles={['org_admin', 'department_admin']}>
                <EntitiesPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </Suspense>
        </ErrorBoundary>
      </main>
      {isAuthenticated && <AppFooter />}
      {!isAuthenticated && <PublicFooter />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <LocaleProvider>
        <ToastProvider>
          <AuthProvider>
          <AppShell />
        </AuthProvider>
        </ToastProvider>
      </LocaleProvider>
    </BrowserRouter>
  );
}
