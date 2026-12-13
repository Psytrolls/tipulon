import React, { useState, useEffect } from 'react';
import { useAuth } from './context/AuthContext';
import Navbar from './components/Navbar';
import LoginView from './views/LoginView';
import NewTreatmentView from './views/technician/NewTreatmentView';
import DashboardView from './views/admin/DashboardView';
import FollowUpQueueView from './views/admin/FollowUpQueueView';
import ProductsView from './views/admin/ProductsView';
import UsersView from './views/admin/UsersView';
import ReportsView from './views/admin/ReportsView';
import AuditLogsView from './views/admin/AuditLogsView';
import FleetView from './views/admin/FleetView';
import DepotMapView from './views/technician/DepotMapView';
import TakalotView from './views/technician/TakalotView';
import TakalotHistoryView from './views/technician/TakalotHistoryView';
import OpenTakalotView from './views/admin/OpenTakalotView';
import ErrorBoundary from './components/ErrorBoundary';
import InstallPwaBanner from './components/InstallPwaBanner';
import OfflineIndicator from './components/OfflineIndicator';
import PushPrompt from './components/PushPrompt';
import MustChangePasswordModal from './components/MustChangePasswordModal';
import { flushQueue } from './utils/offlineQueue';
import { refreshPushIfGranted } from './utils/push';

export default function App() {
  const { user, loading } = useAuth();
  const [currentView, setCurrentView] = useState('new-treatment');
  const [activeReportId, setActiveReportId] = useState(null);
  const [preselectedBusNumber, setPreselectedBusNumber] = useState('');

  const [fleetInitialFilter, setFleetInitialFilter] = useState('');

  // Set default view on user change
  useEffect(() => {
    if (user) {
      if (user.role === 'admin') {
        setCurrentView('dashboard');
      } else {
        setCurrentView('new-treatment');
      }
      // Keep this device's push subscription fresh if already granted.
      refreshPushIfGranted();
    }
  }, [user]);

  // Replay any queued offline actions on load and whenever the signal returns.
  useEffect(() => {
    if (!user) return;
    const flush = () => flushQueue();
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [user]);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50">
        <div className="w-12 h-12 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-sm font-bold text-slate-600 mt-4">טוען מערכת טיפולון...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginView />;
  }

  const isAdmin = user.role === 'admin';

  // Guard admin views
  let viewToRender = currentView;
  const adminOnlyViews = ['dashboard', 'fleet', 'follow-up', 'products', 'users', 'audit-logs', 'open-takalot'];
  if (!isAdmin && adminOnlyViews.includes(currentView)) {
    viewToRender = 'new-treatment';
  }

  const handleViewReportFromQueue = (reportId) => {
    setActiveReportId(reportId);
    setCurrentView('reports');
  };

  const handleNavigateToFleet = (filter = '') => {
    setFleetInitialFilter(filter);
    setCurrentView('fleet');
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-100 via-slate-50 to-white flex flex-col pb-[64px] lg:pb-0">
      <InstallPwaBanner />
      <PushPrompt />
      <OfflineIndicator />
      {user?.mustChangePin && <MustChangePasswordModal />}
      <Navbar currentView={viewToRender} setCurrentView={(v) => { setActiveReportId(null); setFleetInitialFilter(''); setCurrentView(v); }} />

      <main className="flex-1 pb-12">
        {viewToRender === 'new-treatment' && (
          <NewTreatmentView 
            initialBusNumber={preselectedBusNumber}
            onOpenDepotMap={() => setCurrentView('depot-map')}
            onTreatmentCompleted={() => {
              setPreselectedBusNumber('');
            }} 
          />
        )}

        {viewToRender === 'depot-map' && (
          <ErrorBoundary onReset={() => setCurrentView('new-treatment')}>
            <DepotMapView 
              onSelectBusForTreatment={(busNum) => {
                setPreselectedBusNumber(busNum);
                setCurrentView('new-treatment');
              }} 
            />
          </ErrorBoundary>
        )}

        {viewToRender === 'dashboard' && isAdmin && (
          <DashboardView 
            onNavigateToReports={() => setCurrentView('reports')}
            onNavigateToFollowUp={() => setCurrentView('follow-up')}
            onNavigateToFleet={handleNavigateToFleet}
          />
        )}

        {viewToRender === 'fleet' && isAdmin && (
          <FleetView 
            initialStatus={fleetInitialFilter}
            onSelectBusReports={(busNum) => setCurrentView('reports')} 
          />
        )}

        {viewToRender === 'follow-up' && isAdmin && (
          <FollowUpQueueView onViewReport={handleViewReportFromQueue} />
        )}

        {viewToRender === 'takalot' && (
          <TakalotView
            onStartTreatment={(busNum) => {
              setPreselectedBusNumber(busNum);
              setCurrentView('new-treatment');
            }}
          />
        )}

        {viewToRender === 'open-takalot' && isAdmin && (
          <OpenTakalotView />
        )}

        {viewToRender === 'takalot-history' && (
          <TakalotHistoryView />
        )}

        {viewToRender === 'reports' && (
          <ReportsView initialReportId={activeReportId} />
        )}

        {viewToRender === 'products' && isAdmin && (
          <ProductsView />
        )}

        {viewToRender === 'users' && isAdmin && (
          <UsersView />
        )}

        {viewToRender === 'audit-logs' && isAdmin && (
          <AuditLogsView />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-3.5 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2">
          <span className="font-bold text-slate-800">טיפולון – מערכת בקרה וניהול טיפולים מונעים</span>
          <span className="hidden sm:inline text-slate-300">•</span>
          <span>אפיון ופיתוח: <strong className="text-emerald-700 font-black">יבגני קבישר</strong></span>
          <span className="hidden sm:inline text-slate-300">•</span>
          <span className="text-slate-400">גרסה 2.4 © 2026</span>
        </div>
      </footer>
    </div>
  );
}
