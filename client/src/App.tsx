import { useEffect, lazy, Suspense } from "react";
import { useRef } from "react";
import { trackPageView } from "@/lib/track";
import { initBehaviorTracker, resetBehaviorTracker } from "@/lib/behaviorTracker";
import { captureAcquisition } from "@/lib/acquisitionTracking";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import ContextualUpsell from "@/components/ContextualUpsell";
import VerifiedPurchaseTracker from "@/components/VerifiedPurchaseTracker";
import ClientSeoHead from "@/components/ClientSeoHead";
import PrivacyFooter from "@/components/PrivacyFooter";
import PageScrollReset from "@/components/PageScrollReset";
import BackToTop from "@/components/BackToTop";
import OutageRecoveryPopup from "@/components/OutageRecoveryPopup";
import { isClickMapPath, clickMapNavigationRequiresReload } from "@shared/clickMapPrivacy";

// Eagerly loaded (critical path)
import DnaQuiz from "@/pages/DnaQuiz";
import NotFound from "@/pages/NotFound";

// Lazy loaded (non-critical)
const Home = lazy(() => import("@/pages/Home"));
const Register = lazy(() => import("@/pages/Register"));
const RegistrationPaymentRecovery = lazy(() => import("@/pages/RegistrationPaymentRecovery"));
const UploadPhoto = lazy(() => import("@/pages/UploadPhoto"));
const Matches = lazy(() => import("@/pages/Matches"));
const Admin = lazy(() => import("@/pages/Admin"));
const CRM = lazy(() => import("@/pages/CRM"));
const Analytics = lazy(() => import("@/pages/Analytics"));
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const EmailPreview = lazy(() => import("@/pages/EmailPreview"));
const Unsubscribe = lazy(() => import("@/pages/Unsubscribe"));
const Blog = lazy(() => import("@/pages/Blog"));
const Privacy = lazy(() => import("@/pages/Privacy"));
const BlogPost = lazy(() => import("@/pages/BlogPost"));
const Speaking = lazy(() => import("@/pages/Speaking"));
const BlogAdmin = lazy(() => import("@/pages/BlogAdmin"));
const ThankYouDatabase = lazy(() => import("@/pages/ThankYouDatabase"));
const ThankYouDigital = lazy(() => import("@/pages/ThankYouDigital"));
const ThankYouCoaching = lazy(() => import("@/pages/ThankYouCoaching"));
const GuideSales = lazy(() => import("@/pages/GuideSales"));
const GuideFree = lazy(() => import("@/pages/GuideFree"));
const TermsGuide = lazy(() => import("@/pages/TermsGuide"));
const CoachingSales = lazy(() => import("@/pages/CoachingSales"));
const CourseSales = lazy(() => import("@/pages/CourseSales"));
const CourseCompass = lazy(() => import("@/pages/CourseCompass"));
const TermsCoaching = lazy(() => import("@/pages/TermsCoaching"));
const TermsCourse = lazy(() => import("@/pages/TermsCourse"));
const DatabaseSales = lazy(() => import("@/pages/DatabaseSales"));
const DatabaseNowRedirect = lazy(() => import("@/pages/DatabaseNowRedirect"));
const DatabaseLanding = lazy(() => import("@/pages/DatabaseLanding"));
const TermsDatabase = lazy(() => import("@/pages/TermsDatabase"));
const ThankYouCourse = lazy(() => import("@/pages/ThankYouCourse"));
const GuideView = lazy(() => import("@/pages/GuideView"));
const GuideAccess = lazy(() => import("@/pages/GuideAccess"));
const CourseView = lazy(() => import("@/pages/CourseView"));
const SingleSessionSales = lazy(() => import("@/pages/SingleSessionSales"));
const ThankYouSession = lazy(() => import("@/pages/ThankYouSession"));
const ThankYouPersonalMatchmaking = lazy(() => import("@/pages/ThankYouPersonalMatchmaking"));
const PersonalMatchmakingSales = lazy(() => import("@/pages/PersonalMatchmakingSales"));
const PersonalMatchmakingResume = lazy(() => import("@/pages/PersonalMatchmakingResume"));
const TermsPersonalMatchmaking = lazy(() => import("@/pages/TermsPersonalMatchmaking"));
const PersonalMatchmakingLaunchRedirect = lazy(() => import("@/pages/PersonalMatchmakingLaunchRedirect"));
const ClickMapEditor = lazy(() => import("@/pages/ClickMapEditor"));
const ClickMapPublic = lazy(() => import("@/pages/ClickMapPublic"));
const MatchRespond = lazy(() => import("@/pages/MatchRespond"));
const MatchOutcomeFeedback = lazy(() => import("@/pages/MatchOutcomeFeedback"));
const TestimonialFeedback = lazy(() => import("@/pages/TestimonialFeedback"));
const TestimonialReward = lazy(() => import("@/pages/TestimonialReward"));
const TestimonialCrmPreview = lazy(() => import("@/pages/TestimonialCrmPreview"));
const DailyReportCrmPreview = lazy(() => import("@/pages/DailyReportCrmPreview"));
const MatchTrackingPreview = lazy(() => import("@/pages/MatchTrackingPreview"));
const MatchOwnerApprove = lazy(() => import("@/pages/MatchOwnerApprove"));
const CRMMatchmaking = lazy(() => import("@/pages/CRMMatchmaking"));
const ScientificQuestionnaire = lazy(() => import("@/pages/ScientificQuestionnaire"));
const ProfileComplete = lazy(() => import("@/pages/ProfileComplete"));
const UserDashboard = lazy(() => import("@/pages/UserDashboard"));
const LeadCall = lazy(() => import("@/pages/LeadCall"));
const LiveEvent = lazy(() => import("@/pages/LiveEvent"));
const LiveOpenRegistration = lazy(() => import("@/pages/LiveOpenRegistration"));
const LiveEventThankYou = lazy(() => import("@/pages/LiveEventThankYou"));
const LiveDatabaseOffer = lazy(() => import("@/pages/LiveDatabase"));
const LiveSmsRedirect = lazy(() => import("@/pages/LiveSmsRedirect"));
const October14SmsRedirect = lazy(() => import("@/pages/October14SmsRedirect"));
const TermsLiveOctober = lazy(() => import("@/pages/TermsLiveOctober"));
const SignsGuide = lazy(() => import("@/pages/SignsGuide"));
const AttractionGuide = lazy(() => import("@/pages/AttractionGuide"));
const LaMekabel = lazy(() => import("@/pages/LaMekabel"));
const Brain = lazy(() => import("@/pages/Brain"));
const TermsSingleSession = lazy(() => import("@/pages/TermsSingleSession"));
const TuBavBundle = lazy(() => import("@/pages/TuBavBundle"));
const NovemberDatabaseSales = lazy(() => import("@/pages/NovemberDatabaseSales"));
const NovemberLoveBundle = lazy(() => import("@/pages/NovemberLoveBundle"));
const TermsNovemberBundle = lazy(() => import("@/pages/TermsNovemberBundle"));
const ThankYouNovemberBundle = lazy(() => import("@/pages/ThankYouNovemberBundle"));
const ThankYouBundle = lazy(() => import("@/pages/ThankYouBundle"));
const TeamLogin = lazy(() => import("@/pages/TeamLogin"));
const SeptemberOffers = lazy(() => import("@/pages/SeptemberOffers"));
const NewYearLoveBundle = lazy(() => import("@/pages/NewYearLoveBundle"));
const ThankYouNewYearBundle = lazy(() => import("@/pages/ThankYouNewYearBundle"));
const TermsNewYearBundle = lazy(() => import("@/pages/TermsNewYearBundle"));
const MatchBoostLanding = lazy(() => import("@/pages/MatchBoostLanding"));
const BoostSalesLanding = lazy(() => import("@/pages/BoostSalesLanding"));
const TermsMatchBoost = lazy(() => import("@/pages/TermsMatchBoost"));
const ThankYouMatchBoost = lazy(() => import("@/pages/ThankYouMatchBoost"));
const MatchBoostDemo = lazy(() => import("@/pages/MatchBoostDemo"));
const DatabasePlusSales = lazy(() => import("@/pages/DatabasePlusSales"));
const TermsPlus = lazy(() => import("@/pages/TermsPlus"));
const ThankYouPlus = lazy(() => import("@/pages/ThankYouPlus"));
const GeneratedLandingPage = lazy(() => import("@/pages/GeneratedLandingPage"));

// US English (EN) pages
const EnHome = lazy(() => import("@/pages/en/Home"));
const EnDatabaseSales = lazy(() => import("@/pages/en/DatabaseSales"));
const EnRegister = lazy(() => import("@/pages/en/Register"));
const EnAbout = lazy(() => import("@/pages/en/About"));
const EnCoaching = lazy(() => import("@/pages/en/Coaching"));
const EnSession = lazy(() => import("@/pages/en/Session"));
const EnCourse = lazy(() => import("@/pages/en/Course"));
const EnGuide = lazy(() => import("@/pages/en/Guide"));
const EnDnaQuiz = lazy(() => import("@/pages/en/DnaQuiz"));
const EnBlogIndex = lazy(() => import("@/pages/en/blog/Index"));
const EnTerms = lazy(() => import("@/pages/en/Terms"));
const EnPrivacy = lazy(() => import("@/pages/en/Privacy"));
const EnRefunds = lazy(() => import("@/pages/en/Refunds"));
const EnSpeaking = lazy(() => import("@/pages/en/Speaking"));
const EnUnsubscribe = lazy(() => import("@/pages/en/Unsubscribe"));
const EnUserDashboard = lazy(() => import("@/pages/en/UserDashboard"));
const EnThankYouDatabase = lazy(() => import("@/pages/en/ThankYouDatabase"));
const EnThankYouCoaching = lazy(() => import("@/pages/en/ThankYouCoaching"));
const EnThankYouCourse = lazy(() => import("@/pages/en/ThankYouCourse"));
const EnThankYouSession = lazy(() => import("@/pages/en/ThankYouSession"));
const EnThankYouDigital = lazy(() => import("@/pages/en/ThankYouDigital"));

const isLegacyAttributionPage = () =>
  isUsDomain() || window.location.pathname === "/en" || window.location.pathname.startsWith("/en/");

// Israel-only canonical acquisition capture. The helper tolerates blocked
// browser storage and never sends a network request.
function ReferrerDetector() {
  useEffect(() => {
    // The fixed SMS alias carries no query tags; its destination captures the
    // canonical SMS UTM. Never let a link-preview/referrer become first touch here.
    if (!isLegacyAttributionPage() && ["/o14", "/click10", "/database10"].includes(window.location.pathname)) return;
    if (isLegacyAttributionPage()) {
      try {
        const ref = document.referrer || "";
        const params = new URLSearchParams(window.location.search);
        const utmSource = params.get("utm_source") || "";
        if ((ref.includes("atmag.co.il") || utmSource === "atmag") && !localStorage.getItem("traffic_source")) {
          localStorage.setItem("traffic_source", "press_article");
          localStorage.setItem("traffic_source_detail", "atmag_april2026");
        }
        const utmKeys = [
          "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
          "meta_campaign_id", "meta_adset_id", "meta_ad_id", "meta_placement", "site_source_name",
        ];
        let capturedAny = false;
        utmKeys.forEach(key => {
          const value = params.get(key);
          if (!value) return;
          sessionStorage.setItem(key, value);
          localStorage.setItem(key, value);
          capturedAny = true;
        });
        if (capturedAny) localStorage.setItem("utm_captured_at", String(Date.now()));

        // Preserve the legacy source inference on US and /en pages only.
        if (!sessionStorage.getItem("utm_source") && ref) {
          const hostname = new URL(ref).hostname.toLowerCase();
          if (hostname.includes("google")) sessionStorage.setItem("utm_source", "google");
          else if (hostname.includes("facebook") || hostname.includes("fb.com")) sessionStorage.setItem("utm_source", "facebook");
          else if (hostname.includes("instagram")) sessionStorage.setItem("utm_source", "instagram");
          else if (hostname.includes("tiktok")) sessionStorage.setItem("utm_source", "tiktok");
        }
      } catch {
        // Legacy attribution is non-blocking when referrer or storage is unavailable.
      }
      return;
    }

    captureAcquisition();
    // Compatibility for the existing press journey; this is not used as paid
    // attribution and stores no referrer URL or personal data.
    try {
      const referrerHostname = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : "";
      const utmSource = new URLSearchParams(window.location.search).get("utm_source")?.trim().toLowerCase();
      if ((referrerHostname === "atmag.co.il" || referrerHostname.endsWith(".atmag.co.il") || utmSource === "atmag") && !localStorage.getItem("traffic_source")) {
        localStorage.setItem("traffic_source", "press_article");
        localStorage.setItem("traffic_source_detail", "atmag_april2026");
      }
    } catch {
      // Storage/referrer access can be blocked; acquisition must remain non-blocking.
    }
  }, []);
  return null;
}

// Scroll to top on every route change
function ScrollToTop() {
  const [location] = useLocation();
  const isBackRef = useRef(false);

  // Listen for popstate (browser back/forward) to set flag
  useEffect(() => {
    const onPop = () => { isBackRef.current = true; };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    try {
    if (isBackRef.current) {
      // Back navigation: restore saved scroll position
      isBackRef.current = false;
      const savedScroll = sessionStorage.getItem(`__scroll_${location}`);
      if (savedScroll) {
        setTimeout(() => window.scrollTo({ top: parseInt(savedScroll), left: 0, behavior: "instant" }), 80);
        sessionStorage.removeItem(`__scroll_${location}`);
      }
    } else {
      // Forward navigation: save current scroll for the page we're leaving, then scroll to top
      const prevPath = sessionStorage.getItem("__prev_path");
      if (prevPath && prevPath !== location) {
        sessionStorage.setItem(`__scroll_${prevPath}`, String(window.scrollY));
      }
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
    sessionStorage.setItem("__prev_path", location);
    } catch {
      // Scroll memory is optional. Storage restrictions must not unmount the
      // registration form (or lose its in-memory values) on browser navigation.
      isBackRef.current = false;
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
    // Track page view on every route change
    resetBehaviorTracker(location);
    trackPageView(location);
  }, [location]);
  return null;
}

// Detect if we're on the US domain
const isUsDomain = () =>
  typeof window !== "undefined" &&
  (window.location.hostname === "matchbyhilit.com" ||
    window.location.hostname === "www.matchbyhilit.com");

function UsRouter() {
  return (
    <>
      <ReferrerDetector />
      <ScrollToTop />
      <VerifiedPurchaseTracker />
      <Suspense fallback={<div className="min-h-screen bg-[#191265] flex items-center justify-center"><div className="w-8 h-8 border-4 border-[#ffe27c] border-t-transparent rounded-full animate-spin"></div></div>}>
        <Switch>
          <Route path={"/"} component={EnHome} />
          <Route path={"/database"} component={EnDatabaseSales} />
          <Route path={"/join/complete"} component={ProfileComplete} />
          <Route path={"/join/questionnaire"} component={ScientificQuestionnaire} />
          <Route path={"/join/:token"} component={EnRegister} />
          <Route path={"/join"} component={EnRegister} />
          <Route path={"/about"} component={EnAbout} />
          <Route path={"/coaching"} component={EnCoaching} />
          <Route path={"/session"} component={EnSession} />
          <Route path={"/course"} component={EnCourse} />
          <Route path={"/guide"} component={EnGuide} />
          <Route path={"/dna"} component={EnDnaQuiz} />
          <Route path={"/blog/:slug"} component={lazy(() => import("@/pages/en/blog/Index"))} />
          <Route path={"/blog"} component={EnBlogIndex} />
          <Route path={"/speaking"} component={EnSpeaking} />
          <Route path={"/unsubscribe"} component={EnUnsubscribe} />
          <Route path={"/my-profile"} component={EnUserDashboard} />
          <Route path={"/thank-you/database"} component={EnThankYouDatabase} />
          <Route path={"/thank-you/coaching"} component={EnThankYouCoaching} />
          <Route path={"/thank-you/course"} component={EnThankYouCourse} />
          <Route path={"/thank-you/session"} component={EnThankYouSession} />
          <Route path={"/thank-you/digital"} component={EnThankYouDigital} />
          <Route path={"/terms"} component={EnTerms} />
          <Route path={"/privacy"} component={EnPrivacy} />
          <Route path={"/refunds"} component={EnRefunds} />
          <Route path={"/crm/matchmaking"} component={CRMMatchmaking} />
          <Route path={"/crm/analytics"} component={Analytics} />
          <Route path={"/crm/dashboard"} component={Dashboard} />
          <Route path={"/crm/emails"} component={EmailPreview} />
          <Route path={"/crm/blog"} component={BlogAdmin} />
          <Route path={"/crm"} component={CRM} />
          <Route path={"/match/respond"} component={MatchRespond} />
          <Route path={"/match/outcome"} component={MatchOutcomeFeedback} />
          <Route path={"/match/owner-approve"} component={MatchOwnerApprove} />
          <Route path={"/team/login"} component={TeamLogin} />
          <Route path={"/404"} component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </>
  );
}

function HePurchaseTracker() {
  const [location] = useLocation();
  // This receipt page uses SELECT-only exact-process verification. The legacy
  // analytics tracker claims browserTrackedAt with a mutation, so exclude only
  // this route while keeping every existing thank-you/session flow unchanged.
  if (location.replace(/\/+$/, "") === "/thank-you/personal-matchmaking") return null;
  return <VerifiedPurchaseTracker />;
}

function HeRouter() {
  return (
    <>
      <ClientSeoHead />
      <ReferrerDetector />
      <PageScrollReset />
      <HePurchaseTracker />
      <Suspense fallback={<div className="min-h-screen bg-[#191265] flex items-center justify-center"><div className="w-8 h-8 border-4 border-[#ffe27c] border-t-transparent rounded-full animate-spin"></div></div>}>
        <Switch>
          <Route path={"/"} component={Home} />
          <Route path={"/dna"} component={DnaQuiz} />
          <Route path={"/dna-quiz"} component={DnaQuiz} />
          <Route path={"/compass"} component={CourseCompass} />
          <Route path={"/join/complete"} component={ProfileComplete} />
          <Route path={"/join/questionnaire"} component={ScientificQuestionnaire} />
          <Route path={"/join/recover"} component={RegistrationPaymentRecovery} />
          <Route path={"/join/:token"} component={Register} />
          <Route path={"/join"} component={Register} />
          <Route path={"/matches"} component={Matches} />
          <Route path={"/admin"} component={Admin} />
          <Route path={"/crm/matchmaking"} component={CRMMatchmaking} />
          <Route path={"/crm/analytics"} component={Analytics} />
          <Route path={"/crm/dashboard"} component={Dashboard} />
          <Route path={"/crm/emails"} component={EmailPreview} />
          <Route path={"/crm/blog"} component={BlogAdmin} />
          <Route path={"/crm"} component={CRM} />
          <Route path={"/unsubscribe"} component={Unsubscribe} />
          <Route path={"/u"} component={Unsubscribe} />
          <Route path={"/ld"} component={LiveSmsRedirect} />
          <Route path={"/ll"} component={LiveSmsRedirect} />
          <Route path={"/lp"} component={LiveSmsRedirect} />
          <Route path={"/o14"} component={October14SmsRedirect} />
          <Route path={"/course"} component={CourseSales} />
          <Route path={"/blog/:slug"} component={BlogPost} />
          <Route path={"/pages/:slug"} component={GeneratedLandingPage} />
          <Route path={"/blog"} component={Blog} />
          <Route path={"/speaking"} component={Speaking} />
          <Route path={"/thank-you/database"} component={ThankYouDatabase} />
          <Route path={"/guide-free"} component={GuideFree} />
          <Route path={"/guide/view"} component={GuideView} />
          <Route path={"/guide/access"} component={GuideAccess} />
          <Route path={"/guide"} component={GuideSales} />
          <Route path={"/terms/guide"} component={TermsGuide} />
          <Route path={"/thank-you/digital"} component={ThankYouDigital} />
          <Route path={"/thank-you/coaching"} component={ThankYouCoaching} />
          <Route path={"/coaching"} component={CoachingSales} />
          <Route path={"/terms/coaching"} component={TermsCoaching} />
          <Route path={"/terms/course"} component={TermsCourse} />
          <Route path={"/database"} component={DatabaseSales} />
          <Route path={"/now"} component={DatabaseNowRedirect} />
          <Route path={"/maagar"} component={DatabaseLanding} />
          <Route path={"/terms/database"} component={TermsDatabase} />
          <Route path={"/privacy"} component={Privacy} />
          <Route path={"/database-plus"} component={DatabasePlusSales} />
          <Route path={"/terms/plus"} component={TermsPlus} />
          <Route path={"/thank-you/plus"} component={ThankYouPlus} />
          <Route path="/september" component={SeptemberOffers} />
          <Route path="/new-year-love" component={NewYearLoveBundle} />
          <Route path="/terms/new-year-love" component={TermsNewYearBundle} />
          <Route path="/thank-you/new-year-love" component={ThankYouNewYearBundle} />
          <Route path="/match-boost" component={MatchBoostLanding} />
          <Route path="/boost-now" component={BoostSalesLanding} />
          <Route path="/match-boost/demo" component={MatchBoostDemo} />
          <Route path="/terms/match-boost" component={TermsMatchBoost} />
          <Route path="/thank-you/match-boost" component={ThankYouMatchBoost} />
          <Route path={"/thank-you/course"} component={ThankYouCourse} />
          <Route path={"/course-sales"} component={CourseSales} />
          <Route path={"/course/view"} component={CourseView} />
          <Route path={"/single-session"} component={SingleSessionSales} />
          <Route path={"/personal-matchmaking"} component={PersonalMatchmakingSales} />
          <Route path={"/personal-matchmaking/continue"} component={PersonalMatchmakingResume} />
          <Route path={"/terms/personal-matchmaking"} component={TermsPersonalMatchmaking} />
          <Route path={"/click10"} component={PersonalMatchmakingLaunchRedirect} />
          <Route path={"/database10"} component={PersonalMatchmakingLaunchRedirect} />
          <Route path={"/terms/single-session"} component={TermsSingleSession} />
          <Route path={"/thank-you/session"} component={ThankYouSession} />
          <Route path={"/thank-you/personal-matchmaking"} component={ThankYouPersonalMatchmaking} />
          <Route path={"/match/respond"} component={MatchRespond} />
          <Route path={"/match/outcome"} component={MatchOutcomeFeedback} />
          <Route path={"/testimonial/feedback"} component={TestimonialFeedback} />
          <Route path={"/testimonial/reward"} component={TestimonialReward} />
          {import.meta.env.DEV && <Route path={"/__preview/testimonial-form"} component={TestimonialFeedback} />}
          {import.meta.env.DEV && <Route path={"/__preview/testimonial-reward"} component={TestimonialReward} />}
          {import.meta.env.DEV && <Route path={"/__preview/testimonials-crm"} component={TestimonialCrmPreview} />}
          {import.meta.env.DEV && <Route path={"/__preview/daily-report"} component={DailyReportCrmPreview} />}
          {import.meta.env.DEV && <Route path={"/__preview/match-tracking"} component={MatchTrackingPreview} />}
          <Route path={"/match/return-to-pool"} component={lazy(() => import("./pages/MatchReturnToPool"))} />
          <Route path={"/match/owner-approve"} component={MatchOwnerApprove} />
          <Route path={"/live/register"} component={LiveOpenRegistration} />
          <Route path={"/live/thank-you"} component={LiveEventThankYou} />
          <Route path={"/live/question"} component={lazy(() => import("./pages/LiveQuestion"))} />
          <Route path={"/terms/live-october"} component={TermsLiveOctober} />
          <Route path={"/live/database"} component={LiveDatabaseOffer} />
          <Route path={"/live"} component={LiveEvent} />
          <Route path={"/my-profile"} component={UserDashboard} />
          <Route path={"/lead"} component={LeadCall} />
          <Route path={"/signs"} component={SignsGuide} />
          <Route path={"/attraction"} component={AttractionGuide} />
          <Route path={"/lamekabel"} component={LaMekabel} />
          <Route path={"/brain"} component={Brain} />
          <Route path={"/tu-bav"} component={TuBavBundle} />
          <Route path={"/november"} component={NovemberDatabaseSales} />
          <Route path={"/november-love"} component={NovemberLoveBundle} />
          <Route path={"/terms/november-love"} component={TermsNovemberBundle} />
          <Route path={"/thank-you/november-love"} component={ThankYouNovemberBundle} />
          <Route path={"/thank-you/bundle"} component={ThankYouBundle} />
          <Route path={"/upload-photo"} component={UploadPhoto} />
          <Route path={"/team/login"} component={TeamLogin} />
          {/* Keep /en/* routes for backward compat */}
          <Route path={"/en/database"} component={EnDatabaseSales} />
          <Route path={"/en/join"} component={EnRegister} />
          <Route path={"/en/about"} component={EnAbout} />
          <Route path={"/en/coaching"} component={EnCoaching} />
          <Route path={"/en/session"} component={EnSession} />
          <Route path={"/en/course"} component={EnCourse} />
          <Route path={"/en/guide"} component={EnGuide} />
          <Route path={"/en/dna"} component={EnDnaQuiz} />
          <Route path={"/en/blog/:slug"} component={lazy(() => import("@/pages/en/blog/Index"))} />
          <Route path={"/en/blog"} component={EnBlogIndex} />
          <Route path={"/en/terms"} component={EnTerms} />
          <Route path={"/en/privacy"} component={EnPrivacy} />
          <Route path={"/en/refunds"} component={EnRefunds} />
          <Route path={"/en/speaking"} component={EnSpeaking} />
          <Route path={"/en/unsubscribe"} component={EnUnsubscribe} />
          <Route path={"/en/my-profile"} component={EnUserDashboard} />
          <Route path={"/en/thank-you/database"} component={EnThankYouDatabase} />
          <Route path={"/en/thank-you/coaching"} component={EnThankYouCoaching} />
          <Route path={"/en/thank-you/course"} component={EnThankYouCourse} />
          <Route path={"/en/thank-you/session"} component={EnThankYouSession} />
          <Route path={"/en/thank-you/digital"} component={EnThankYouDigital} />
          <Route path={"/en"} component={EnHome} />
          <Route path={"/404"} component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
      <PrivacyFooter />
      <ContextualUpsell />
      <OutageRecoveryPopup />
      <BackToTop />
    </>
  );
}

function ClickMapRouter() {
  return <>
    <ClientSeoHead />
    <Suspense fallback={<div dir="rtl" className="min-h-screen bg-[#fbf8f2] p-8 text-center text-[#191265]">מפת הקליק נטענת...</div>}>
      <Switch>
        <Route path="/click-map" component={ClickMapPublic} />
        <Route path="/crm/click-map/:singleId" component={ClickMapEditor} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  </>;
}

function App() {
  const [location] = useLocation();
  const documentPath = useRef(window.location.pathname);
  const usMode = isUsDomain();
  const clickMapMode = !usMode && isClickMapPath(location);
  const requiresNewDocument = !usMode && clickMapNavigationRequiresReload(documentPath.current, location);
  useEffect(() => {
    if (requiresNewDocument) window.location.reload();
  }, [requiresNewDocument, location]);
  // Never mount personal content inside a document whose marketing runtime is alive.
  if (requiresNewDocument) return <div dir="rtl" role="status" className="min-h-screen bg-[#fbf8f2] p-8 text-center text-[#191265]">פותחת את העמוד...</div>;
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          {clickMapMode ? <ClickMapRouter /> : usMode ? <UsRouter /> : <HeRouter />}
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
