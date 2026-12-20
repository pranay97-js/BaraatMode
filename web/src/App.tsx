import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { HostShell } from "./components/layout/HostShell";
import { HostDataProvider } from "./context/HostDataContext";
import EntryPage from "./pages/EntryPage";
import CognitoCallbackPage from "./pages/CognitoCallbackPage";
import GatePage from "./pages/GatePage";
import GuestPage from "./pages/GuestPage";
import HallFloorplanPage from "./pages/HallFloorplanPage";
import HostOverviewPage from "./pages/HostOverviewPage";
import HouseholdsPage from "./pages/HouseholdsPage";
import NotificationsPage from "./pages/NotificationsPage";
import { AnalyticsPage, SessionsCateringPage, SettingsHelpPage } from "./pages/OperationsPages";
import ProposalsPage from "./pages/ProposalsPage";
import ReplayPage from "./pages/ReplayPage";
import ReturnTimelinePage from "./pages/ReturnTimelinePage";
import StaffAuthPage from "./pages/StaffAuthPage";
import TravelMonitorPage from "./pages/TravelMonitorPage";

function HostWorkspace() {
  return (
    <HostDataProvider>
      <HostShell>
        <Outlet />
      </HostShell>
    </HostDataProvider>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<EntryPage />} />
      <Route path="/auth" element={<StaffAuthPage />} />
      <Route path="/callback" element={<CognitoCallbackPage />} />
      <Route path="/gate" element={<GatePage />} />
      <Route path="/g" element={<GuestPage />} />

      <Route path="/host" element={<HostWorkspace />}>
        <Route index element={<HostOverviewPage />} />
        <Route path="households" element={<HouseholdsPage />} />
        <Route path="travel" element={<TravelMonitorPage />} />
        <Route path="hall" element={<HallFloorplanPage />} />
        <Route path="proposals" element={<ProposalsPage />} />
        <Route path="timelines" element={<ReturnTimelinePage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="replay" element={<ReplayPage />} />
        <Route path="sessions" element={<SessionsCateringPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="settings" element={<SettingsHelpPage mode="settings" />} />
        <Route path="help" element={<SettingsHelpPage mode="help" />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
