import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, formatError, initTelegramAuth } from "./api";
import { I18nProvider } from "./i18n";
import { BottomNav } from "./components/BottomNav";
import { PublicProfileModal } from "./components/PublicProfileModal";
import { DirectTradeModal } from "./components/DirectTradeModal";
import { SeasonPassPromoModal } from "./components/SeasonPassPromoModal";
import { HomeTab } from "./tabs/HomeTab";
import { GarageTab } from "./tabs/GarageTab";
import { MarketTab } from "./tabs/MarketTab";
import { ActivitiesTab } from "./tabs/ActivitiesTab";
import { ProfileTab } from "./tabs/ProfileTab";
import { ChatTab } from "./tabs/ChatTab";
import { DashboardResponse, TabKey } from "./types";

function AppContent() {
  const [tab, setTab] = useState<TabKey>("home");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [viewingUserId, setViewingUserId] = useState<number | null>(null);
  const [tradeTarget, setTradeTarget] = useState<{ id: number; name: string } | null>(null);
  const [showPassPromo, setShowPassPromo] = useState(false);
  const promoCheckedRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    const text = formatError(msg);
    setToast(text);
    setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 3000);
  }, []);

  const refreshDashboard = useCallback(() => {
    apiRequest<DashboardResponse>("/me/dashboard")
      .then(setDashboard)
      .catch((e) => showToast(`API: ${e.message}`));
  }, [showToast]);

  useEffect(() => {
    initTelegramAuth().finally(refreshDashboard);
  }, [refreshDashboard]);

  // Show Season Pass offer once per fresh app launch (if player doesn't own it yet)
  useEffect(() => {
    if (!dashboard || promoCheckedRef.current) return;
    promoCheckedRef.current = true;
    if (!dashboard.has_premium_pass) {
      setShowPassPromo(true);
    }
  }, [dashboard]);

  return (
    <div className="min-h-screen bg-slate-950 pb-20 text-slate-100">
      <main className="mx-auto max-w-md px-3.5 pt-4">
        {tab === "home" && (
          <HomeTab
            dashboard={dashboard}
            onRefresh={refreshDashboard}
            onGoTab={setTab}
            onToast={showToast}
          />
        )}
        {tab === "garage" && (
          <GarageTab onRefreshDashboard={refreshDashboard} onToast={showToast} />
        )}
        {tab === "market" && (
          <MarketTab
            currentUserId={dashboard?.user_id ?? null}
            onOpenProfile={setViewingUserId}
            onRefreshDashboard={refreshDashboard}
            onToast={showToast}
          />
        )}
        {tab === "activities" && (
          <ActivitiesTab onRefreshDashboard={refreshDashboard} onToast={showToast} />
        )}
        {tab === "profile" && (
          <ProfileTab
            dashboard={dashboard}
            onOpenProfile={setViewingUserId}
            onRefreshDashboard={refreshDashboard}
            onToast={showToast}
          />
        )}
        {tab === "chat" && (
          <ChatTab
            currentUserId={dashboard?.user_id ?? null}
            onOpenProfile={setViewingUserId}
            onRefreshDashboard={refreshDashboard}
            onToast={showToast}
          />
        )}
      </main>

      {showPassPromo && (
        <SeasonPassPromoModal
          onClose={() => setShowPassPromo(false)}
          onPurchased={refreshDashboard}
          onToast={showToast}
        />
      )}

      {viewingUserId !== null && (
        <PublicProfileModal
          userId={viewingUserId}
          onClose={() => setViewingUserId(null)}
          onStartTrade={(target) => {
            setViewingUserId(null);
            setTradeTarget(target);
          }}
          onDuelCreated={() => {
            refreshDashboard();
            setTab("chat");
          }}
          onToast={showToast}
        />
      )}

      {tradeTarget !== null && (
        <DirectTradeModal
          target={tradeTarget}
          onClose={() => setTradeTarget(null)}
          onCreated={() => setTab("market")}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      <BottomNav active={tab} onChange={setTab} />
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppContent />
    </I18nProvider>
  );
}
