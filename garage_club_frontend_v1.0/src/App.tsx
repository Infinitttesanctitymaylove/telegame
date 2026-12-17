import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { apiRequest, formatError, initTelegramAuth } from "./api";
import { fmtMoney } from "./constants";
import { I18nProvider } from "./i18n";
import { BottomNav } from "./components/BottomNav";
import { FloatingRewardsOverlay } from "./components/FloatingRewards";
import { hapticTap } from "./haptics";
import { PublicProfileModal } from "./components/PublicProfileModal";
import { DirectTradeModal } from "./components/DirectTradeModal";
import { SeasonPassPromoModal } from "./components/SeasonPassPromoModal";
import { ProfileModal } from "./components/ProfileModal";
import { HomeTab } from "./tabs/HomeTab";
import { GarageTab } from "./tabs/GarageTab";
import { RatingTab } from "./tabs/RatingTab";
import { ActivitiesTab } from "./tabs/ActivitiesTab";
import { FriendsTab } from "./tabs/FriendsTab";
import { ChatTab } from "./tabs/ChatTab";
import { AchievementItem, DashboardResponse, TabKey, WheelStatusResponse } from "./types";

function AppContent() {
  const [tab, setTab] = useState<TabKey>("home");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [wheelSpinsLeft, setWheelSpinsLeft] = useState(0);
  const [calendarCanClaim, setCalendarCanClaim] = useState(false);
  const [onboardingClaimable, setOnboardingClaimable] = useState(0);
  const [refClaimable, setRefClaimable] = useState(0);
  const [achClaimable, setAchClaimable] = useState(0);
  const [clanBadge, setClanBadge] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [viewingUserId, setViewingUserId] = useState<number | null>(null);
  const [tradeTarget, setTradeTarget] = useState<{ id: number; name: string } | null>(null);
  const [showPassPromo, setShowPassPromo] = useState(false);
  const [showSelfProfile, setShowSelfProfile] = useState(false);
  const [showFullChat, setShowFullChat] = useState(false);
  const [scrollToMarketTick, setScrollToMarketTick] = useState(0);
  const [activitiesSubTab, setActivitiesSubTab] = useState<"games" | "quests" | "pass">("games");
  const [activitiesSubTabTick, setActivitiesSubTabTick] = useState(0);
  const promoCheckedRef = useRef(false);

  const goActivities = useCallback((sub: "games" | "quests" | "pass") => {
    setActivitiesSubTab(sub);
    setActivitiesSubTabTick((n) => n + 1);
    setTab("activities");
  }, []);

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
    apiRequest<{ can_claim_today?: boolean }>("/calendar/weekly")
      .then((c) => setCalendarCanClaim(Boolean(c.can_claim_today)))
      .catch(() => {});
    apiRequest<{ claimable_count?: number }>("/onboarding/status")
      .then((o) => setOnboardingClaimable(o.claimable_count || 0))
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
      dashboard.unread_notifications > 0 ||
      wheelSpinsLeft > 0 ||
      achClaimable > 0 ||
      calendarCanClaim ||
      onboardingClaimable > 0;
    const friendsCount = refClaimable + clanBadge;

    return {
      home: homeHasAction,
      garage: passiveFull,
      friends: friendsCount > 0 ? friendsCount : false,
    };
  }, [dashboard, wheelSpinsLeft, refClaimable, achClaimable, clanBadge, calendarCanClaim, onboardingClaimable]);

  return (
    <div
      className="min-h-screen bg-[#09090b] pb-28 text-zinc-100"
      style={{
        paddingTop:
          "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px))",
      }}
    >
      <main className="mx-auto max-w-md px-3.5 pt-3">
        {tab === "home" && (
          <HomeTab
            dashboard={dashboard}
            achClaimableCount={achClaimable}
            onRefresh={refreshDashboard}
            onGoTab={setTab}
            onGoGames={() => goActivities("games")}
            onGoQuests={() => goActivities("quests")}
            onGoPass={() => goActivities("pass")}
            onOpenSelfProfile={() => setShowSelfProfile(true)}
            onOpenChat={() => setShowFullChat(true)}
            onToast={showToast}
            onWheelStatusChange={(w) => setWheelSpinsLeft(w.spins_left)}
          />
        )}
        {tab === "garage" && (
          <GarageTab
            dashboard={dashboard}
            currentUserId={dashboard?.user_id ?? null}
            scrollToMarketTick={scrollToMarketTick}
            onOpenProfile={setViewingUserId}
            onRefreshDashboard={refreshDashboard}
            onToast={showToast}
          />
        )}
        {tab === "rating" && (
          <RatingTab onOpenProfile={setViewingUserId} onToast={showToast} />
        )}
        {tab === "activities" && (
          <ActivitiesTab
            dashboard={dashboard}
            initialSubTab={activitiesSubTab}
            subTabTick={activitiesSubTabTick}
            onRefreshDashboard={refreshDashboard}
            onToast={showToast}
          />
        )}
        {tab === "friends" && (
          <FriendsTab
            currentUserId={dashboard?.user_id ?? null}
            onOpenProfile={setViewingUserId}
            onDuelCreated={() => {
              refreshDashboard();
              setShowFullChat(true);
            }}
            onRefreshDashboard={refreshDashboard}
            onToast={showToast}
            onClanBadgeChange={setClanBadge}
          />
        )}
      </main>

      {/* Full-screen Chat overlay */}
      {showFullChat && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#09090b]"
          style={{
            paddingTop:
              "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px) + 8px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 10px)",
          }}
        >
          <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-3.5">
            <button
              onClick={() => setShowFullChat(false)}
              className="mb-2 flex w-fit items-center gap-1.5 rounded-full border border-white/10 bg-[#141417] px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-zinc-800"
            >
              <ArrowLeft className="h-4 w-4" />
              Назад на главную
            </button>
            <div className="flex-1 overflow-hidden">
              <ChatTab
                currentUserId={dashboard?.user_id ?? null}
                onOpenProfile={(uid) => setViewingUserId(uid)}
                onRefreshDashboard={refreshDashboard}
                onToast={showToast}
              />
            </div>
          </div>
        </div>
      )}

      {/* Own Profile modal (opened by clicking avatar on Home) */}
      {showSelfProfile && dashboard && (
        <ProfileModal
          dashboard={dashboard}
          onClose={() => setShowSelfProfile(false)}
          onRefreshDashboard={refreshDashboard}
          onToast={showToast}
        />
      )}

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
            setShowFullChat(false);
            setTradeTarget(target);
          }}
          onDuelCreated={() => {
            refreshDashboard();
            setShowFullChat(true);
          }}
          onToast={showToast}
        />
      )}

      {tradeTarget !== null && (
        <DirectTradeModal
          target={tradeTarget}
          onClose={() => setTradeTarget(null)}
          onCreated={() => {
            setTab("garage");
            setScrollToMarketTick((n) => n + 1);
          }}
          onToast={showToast}
        />
      )}

      {toast && (
        <div
          className="fixed left-1/2 z-[60] -translate-x-1/2 rounded-xl border border-amber-400/40 bg-[#141417]/95 px-4 py-2 text-xs font-medium text-white shadow-xl"
          style={{
            top: "calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px) + 12px)",
          }}
        >
          {toast}
        </div>
      )}

      <FloatingRewardsOverlay />

      <BottomNav
        active={tab}
        onChange={(next) => {
          if (next !== tab) hapticTap();
          setTab(next);
        }}
        badges={navBadges}
      />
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
