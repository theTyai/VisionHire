import { SystemCheckPage } from './pages/SystemCheck';
import { Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Loading } from './components/ui';
import { LoginPage, RegisterPage } from './pages/Auth';
import { AccountPage } from './pages/Account';
import { DashboardPage } from './pages/Dashboard';
import { ExamLobbyPage } from './pages/exam/Lobby';
import { ExamPage } from './pages/exam/Exam';
import { ResultPage } from './pages/Result';
import { AdminOverview } from './pages/admin/Overview';
import { AdminExams } from './pages/admin/Exams';
import { AdminExam } from './pages/admin/Exam';
import { AdminPeople } from './pages/admin/People';
import { AdminLog } from './pages/admin/Log';
import { AdminBank } from './pages/admin/Bank';
import { CertificatePage } from './pages/Certificate';

function Protected({ admin, children }) {
  const { user } = useAuth();
  const loc = useLocation();
  // No saved user and no answer yet: show the sign-in page now instead of a spinner.
  // If the background check then finds a session, the sign-in page sends the person back here.
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (user.mustChangePassword && loc.pathname !== '/account') return <Navigate to="/account" replace />;
  if (admin && user.role !== 'ADMIN') return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Home() {
  const { user } = useAuth();
  return user?.role === 'ADMIN' ? <Navigate to="/admin" replace /> : <DashboardPage />;
}

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/system-check" element={<SystemCheckPage />} />
        <Route
          path="/"
          element={
            <Protected>
              <Home />
            </Protected>
          }
        />
        <Route
          path="/account"
          element={
            <Protected>
              <AccountPage />
            </Protected>
          }
        />
        <Route
          path="/exams/:id"
          element={
            <Protected>
              <ExamLobbyPage />
            </Protected>
          }
        />
        <Route
          path="/exams/:id/result"
          element={
            <Protected>
              <ResultPage />
            </Protected>
          }
        />
        <Route
          path="/exams/:id/certificate"
          element={
            <Protected>
              <CertificatePage />
            </Protected>
          }
        />
        <Route
          path="/attempts/:id/*"
          element={
            <Protected>
              <ExamPage />
            </Protected>
          }
        />
        <Route
          path="/admin"
          element={
            <Protected admin>
              <AdminOverview />
            </Protected>
          }
        />
        <Route
          path="/admin/exams"
          element={
            <Protected admin>
              <AdminExams />
            </Protected>
          }
        />
        <Route
          path="/admin/exams/:id/*"
          element={
            <Protected admin>
              <AdminExam />
            </Protected>
          }
        />
        <Route
          path="/admin/bank"
          element={
            <Protected admin>
              <AdminBank />
            </Protected>
          }
        />
        <Route
          path="/admin/people"
          element={
            <Protected admin>
              <AdminPeople />
            </Protected>
          }
        />
        <Route
          path="/admin/log"
          element={
            <Protected admin>
              <AdminLog />
            </Protected>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
