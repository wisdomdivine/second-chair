import { MotionConfig } from 'framer-motion';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { MeetingProvider } from './context/MeetingContext';
import { ConnectionsPage } from './pages/ConnectionsPage';
import { MeetingPage } from './pages/MeetingPage';
import { OverviewPage } from './pages/OverviewPage';
import { PairPage } from './pages/PairPage';
import { PromisesPage } from './pages/PromisesPage';

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <MeetingProvider>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/meeting" element={<MeetingPage />} />
              <Route path="/promises" element={<PromisesPage />} />
              <Route path="/connections" element={<ConnectionsPage />} />
            </Route>
            <Route path="/pair" element={<PairPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </MeetingProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}

export default App;
