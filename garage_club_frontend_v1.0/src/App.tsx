import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest, formatError, initTelegramAuth } from "./api";
import { fmtMoney } from "./constants";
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
import { AchievementItem, DashboardResponse, TabKey, WheelStatusResponse } from "./types";

function AppContent() {
  const [tab, setTab] = useState<TabKey>("home");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [wheelSpinsLeft, setWheelSpinsLeft] = useState(0);
  const [refClaimable, setRefClaimable] = useState(0);
  const [achClaimable, setAchClaimable] = useState(0);
  const [clanBadge, setClanBadge] = useState(0);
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
    apiRequest<WheelStatusResponse>("/wheel")
      .then((w) => setWheelSpinsLeft(w.spins_left))
      .catch(() => {});
    apiRequest<{ claimable_count: number }>("/referrals/me")
      .then((r) => setRefClaimable(r.claimable_count || 0))
      .catch(() => {});
    apiRequest<AchievementItem[]>("/achievements")
      .then((list) => setAchClaimable(list.filter((a) => a.unlocked && !a.claimed).length))
      .catch(() => {});
    apiRequest<{ badge_count?: number }>("/clans/me")
      .then((r) => setClanBadge(r.badge_count || 0))
      .catch(() => {});
  }, [showToast]);

  useEffect(() => {
    initTelegramAuth()
      .then(({ refBonus, joinedClanName }) => {
        if (refBonus > 0) {
          showToast(`Бонус по приглашению: +${fmtMoney(refBonus)}!`);
        } else if (joinedClanName) {
          showToast(`Вы вступили в клан ${joinedClanName}!`);
        }
      })
      .finally(refreshDashboard);
  }, [refreshDashboard, showToast]);

  // Show Season Pass offer once per fresh app launch (if player doesn't own it yet)
  useEffect(() => {
    if (!dashboard || promoCheckedRef.current) return;
    promoCheckedRef.current = true;
    if (!dashboard.has_premium_pass) {
      setShowPassPromo(true);
    }
  }, [dashboard]);

  const navBadges = useMemo<Partial<Record<TabKey, boolean | number>>>(() => {
    if (!dashboard) return {};
    const passiveFull =
      dashboard.passive_cap > 0 && dashboard.passive_accrued >= dashboard.passive_cap;
    const homeHasAction =
      dashboard.unread_notifications > 0 || wheelSpinsLeft > 0 || passiveFull;
    const profileCount = refClaimable + achClaimable + clanBadge;

    return {
      home: homeHasAction,
      profile: profileCount > 0 ? profileCount : false,
    };
  }, [dashboard, wheelSpinsLeft, refClaimable, achClaimable, clanBadge]);

  return (
    <div
      className="min-h-screen bg-slate-950 pb-20 text-slate-100"
      style={{
        paddingTop:
          "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px))",
      }}
    >
      <main className="mx-auto max-w-md px-3.5 pt-4">
        {tab === "home" && (
          <HomeTab
            dashboard={dashboard}
            onRefresh={refreshDashboard}
            onGoTab={setTab}
            onToast={showToast}
            onWheelStatusChange={(w) => setWheelSpinsLeft(w.spins_left)}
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
        <div
          className="fixed left-1/2 z-50 -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2 text-xs font-medium text-white shadow-xl"
          style={{
            top: "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px) + 12px)",
          }}
        >
          {toast}
        </div>
      )}

      <BottomNav active={tab} onChange={setTab} badges={navBadges} />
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
