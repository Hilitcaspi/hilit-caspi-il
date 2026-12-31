import WaitingQueuePagination from "@/components/WaitingQueuePagination";
import WaitingTreatmentTabs, { waitingTreatmentTitle, type WaitingTreatmentView } from "@/components/WaitingTreatmentTabs";
import ProfileMatchingDifficultyControl from "@/components/ProfileMatchingDifficultyControl";
import PersonalMatchmakingPurchases from "@/components/PersonalMatchmakingPurchases";
import PersonalMatchmakingBadge from "@/components/PersonalMatchmakingBadge";
import PersonalMatchmakingCandidates from "@/components/PersonalMatchmakingCandidates";
import ClickPotentialQuickSave from "@/components/ClickPotentialQuickSave";
import InactiveProfilesSearch from "@/components/InactiveProfilesSearch";
import ClickMapActivity from "@/components/ClickMapActivity";
import ClickMapQuickShare from "@/components/ClickMapQuickShare";
import ClickPotentialToMember from "@/components/ClickPotentialToMember";
import ClickProfileWorkspace from "@/components/ClickProfileWorkspace";
import ClickSentMatches, { ClickServiceDetails } from "@/components/ClickSentMatches";
import ClickGoldNotifications from "@/components/ClickGoldNotifications";
import ClickSystemRecommendations, { ClickRecommendationNarratives, matchesClickRecommendationPair, type PendingClickRecommendation } from "@/components/ClickSystemRecommendations";
import GoldMatchMessages from "@/components/GoldMatchMessages";
import type { ClickGoldAssignment } from "@shared/clickGoldTracking";
import type { PersonalRecommendationView } from "@shared/personalMatchmakingRecommendations";
import type { WaitingQueueSortOrder } from "@shared/unmatchedQueuePresentation";
import { isWaitingQueueCategoryEligible } from "@shared/waitingQueueCategories";
import { clickMapEditorHref, clickMemberHref, clickNavigationId, readClickNavigation, type ClickWorkspaceState } from "@/lib/clickNavigation";
/**
 * CRM Matchmaking   admin page for managing the singles database and matches
 * URL: /crm/matchmaking
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import MatchProfileCard, { MatchProfileFacts, MatchPreferenceFacts, ProfilePhoto, preferenceRange, type MatchProfile } from "@/components/MatchProfileCard";
import ProfileStaffMarkers, { profileStaffSurface } from "@/components/ProfileStaffMarkers";
import { PairCriteriaLegend } from "@/components/PairCriterionIndicator";
import { buildAdvancedMatchExclusions, isAdvancedMatchCandidate } from "@shared/advancedMatchCandidates";
import { getAdvancedMatchFilterDefaults } from "@shared/advancedMatchFilterDefaults";
import { matchesAdvancedMatchSearchFilters } from "@shared/advancedMatchSearchFilters";
import { ISRAELI_SEARCH_REGIONS, type IsraeliSearchRegion } from "@shared/israeliSearchRegions";
import { filterProfilesByName, getProfileNameSuggestions } from "@shared/profileNameSearch";
import ResponseFollowupSection from "@/components/ResponseFollowupSection";
import WaitingMemberProfile from "@/components/WaitingMemberProfile";
import { waitingProfileMissingFields } from "@shared/waitingProfileCompleteness";
import MatchmakingDashboard from "./MatchmakingDashboard";
import PlusPilotAdminSection from "@/components/PlusPilotAdminSection";
import LiveOctoberAdminSection from "@/components/LiveOctoberAdminSection";
import NovemberMembersAdminSection from "@/components/NovemberMembersAdminSection";
import BoostMembersAdminSection from "@/components/BoostMembersAdminSection";
import TestimonialManagementSection from "@/components/TestimonialManagementSection";
import DailyReportManagementSection from "@/components/DailyReportManagementSection";
import DatabaseNowSlaSection from "@/components/DatabaseNowSlaSection";
import SelfServiceControlCenter from "@/components/SelfServiceControlCenter";
import ProfileClosureDialog from "@/components/ProfileClosureDialog";
import { ProgressiveList } from "@/lib/ProgressiveList";
import { getCrmParticipantStatus, getRecordedParticipantChoice } from "@/lib/crmParticipantStatus";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { AlarmClock, AlertTriangle, Users, Heart, Zap, Copy, RefreshCw, CheckCircle, Clock, XCircle, Send, Gift, Search, X, ChevronDown, BarChart3, Sparkles, MessageSquareText, Command, HeartHandshake, Sun } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getMatchTrackingSummary, hasMutualYes, isUnsuccessfulMatch, isWaitingForMatchResponses } from "@shared/matchLifecycle";
import { wasMatchProposalSent } from "@shared/matchDelivery";
import { getMatchAvailability, isBlockingMatch } from "@shared/matchAvailability";
import { LEGACY_MATCH_SCORE_WEIGHTS, MATCH_SCORING_VERSION, MATCH_SCORE_WEIGHTS } from "@shared/matchScoringPolicy";

const RELIGIOSITY_LABELS: Record<string, string> = {
  secular:     "חילוני/ת",
  traditional: "מסורתי/ת",
  religious:   "דתי/ת",
  orthodox:    "חרדי/ת",
};
const DNA_LABELS: Record<string, string> = {
  leader:      "מנהיג/ה",
  romantic:    "רומנטיקן/ית",
  free_spirit: "רוח חופשית",
  anchor:      "עוגן",
};
const EDUCATION_LABELS: Record<string, string> = {
  high_school: "תיכון",
  vocational:  "הכשרה מקצועית",
  technician:  "הנדסאי",
  student:     "סטודנט/ית",
  bachelor:    "תואר ראשון",
  master:      "תואר שני",
  phd:         "דוקטורט",
  other:       "אחר",
};
const MARITAL_LABELS: Record<string, string> = {
  single:   "רווק/ה",
  divorced: "גרוש/ה",
  widowed:  "אלמן/ה",
};

const GENDER_LABELS: Record<string, string> = {
  female: "אישה",
  male:   "גבר",
  other:  "אחר",
};
// Helper: display age safely, 0 means unknown
const displayAge = (age: number | null | undefined) => (!age || age === 0) ? "?" : age;
const elapsedSince = (timestamp: number | null | undefined) => {
  const ms = Date.now() - Number(timestamp || 0);
  if (!timestamp || !Number.isFinite(ms) || ms < 0) return "רגעים ספורים";
  const days = Math.floor(ms / 86400000);
  if (days > 0) return `${days} ימים`;
  const hours = Math.floor(ms / 3600000);
  return `${Math.max(1, hours)} שעות`;
};
const startOfCurrentWeek = () => {
  const date = new Date();
  const day = date.getDay();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  return date.getTime();
};

function buildWhatsAppUrl(phone: string | null | undefined, message: string) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("00972")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `972${digits.slice(1)}`;
  if (!digits.startsWith("972") || digits.length < 11 || digits.length > 13) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

const MATCH_STATUS_CONFIG: Record<string, { label: string; color: string; icon: string }> = {
  pending:  { label: "ממתין",   color: "bg-yellow-100 text-yellow-800", icon: "⏳" },
  proposed: { label: "נשלח",    color: "bg-blue-100 text-blue-800",     icon: "📨" },
  matched:  { label: "התאמה הדדית פעילה", color: "bg-green-100 text-green-800", icon: "💛" },
  rejected: { label: "נדחה",    color: "bg-red-100 text-red-800",       icon: "❌" },
  expired:  { label: "פג תוקף", color: "bg-gray-100 text-gray-500",     icon: "⌛" },
};

// Internal admin notes component - editable textarea per single
function AdminNotesField({ singleId }: { singleId: number }) {
  const { user, loading, error } = useAuth();
  // auth.me marks verified team sessions with isTeamMember (and an admin UI role).
  // Do not expose cached notes while authentication is unresolved or has failed.
  const canAccessNotes = !loading && !error && (
    user?.role === "admin" || Boolean(user && "isTeamMember" in user && user.isTeamMember === true)
  );
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const trpcUtils = trpc.useUtils();
  const notesQuery = trpc.matchmaking.getAdminNotes.useQuery({ id: singleId }, {
    enabled: canAccessNotes,
    staleTime: 30_000,
  });
  const updateNotes = trpc.matchmaking.updateAdminNotes.useMutation({
    onSuccess: () => {
      trpcUtils.matchmaking.getAdminNotes.invalidate({ id: singleId });
      setIsEditing(false);
    },
  });

  const currentNotes = notesQuery.data?.notes || "";
  if (!canAccessNotes) return null;

  return (
    <div className="min-w-0 mt-3 pt-3 border-t border-[#e9e8e8]">
      <div className="flex items-center justify-between mb-1">
        <span className="text-sm font-bold text-[#191265]">📝 הערות פנימיות</span>
        {!isEditing && !notesQuery.isPending && !notesQuery.isError && (
          <button
            onClick={() => { setDraft(currentNotes); setIsEditing(true); }}
            className="text-xs text-[#191265] underline hover:text-[#ffe27c] transition-colors"
          >
            ערוך
          </button>
        )}
      </div>
      {isEditing ? (
        <div className="space-y-1">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full text-sm border border-[#191265]/20 rounded-lg p-2 min-h-[60px] resize-y focus:outline-none focus:ring-2 focus:ring-[#ffe27c]"
            placeholder="הערות פנימיות על המלווה (רק את רואה)..."
            dir="rtl"
            maxLength={2000}
          />
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setIsEditing(false)}
              className="text-xs px-3 py-1 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors"
            >
              ביטול
            </button>
            <button
              onClick={() => updateNotes.mutate({ id: singleId, notes: draft })}
              disabled={updateNotes.isPending}
              className="text-xs px-3 py-1 rounded-lg bg-[#191265] text-white hover:bg-[#1800ad] transition-colors disabled:opacity-50"
            >
              {updateNotes.isPending ? "שומר..." : "שמור"}
            </button>
          </div>
        </div>
      ) : notesQuery.isPending ? (
        <p className="text-sm text-[#727272]" role="status">טוענת הערות פנימיות…</p>
      ) : notesQuery.isError ? (
        <div className="text-sm text-red-700" role="alert">
          <p>לא ניתן לטעון את ההערות הפנימיות כרגע.</p>
          <button type="button" onClick={() => void notesQuery.refetch()} className="mt-1 text-xs underline">נסי שוב</button>
        </div>
      ) : (
        <p className="text-sm text-[#727272] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{currentNotes || "אין הערות עדיין"}</p>
      )}
    </div>
  );
}

// Reuse the existing private notes editor; never attach notes to profile cards
// or compatibility/send payloads, which are shared with public surfaces.
const InternalAdminNotes = AdminNotesField;

// Full edit modal for all single fields
function EditSingleModal({ single, onClose, onSave, isPending }: {
  single: any;
  onClose: () => void;
  onSave: (data: any) => void;
  isPending: boolean;
}) {
  const [form, setForm] = useState({
    firstName: single.firstName || '',
    lastName: single.lastName || '',
    gender: single.gender || '',
    seekingGender: single.seekingGender || '',
    age: single.age || '',
    birthDate: single.birthDate || '',
    city: single.city || '',
    phone: single.phone || '',
    email: single.email || '',
    height: single.height || '',
    education: single.education || '',
    religiosity: single.religiosity || '',
    shomerShabbat: single.shomerShabbat ?? false,
    occupation: single.occupation || '',
    maritalStatus: single.maritalStatus || '',
    hasKids: single.hasKids ?? single.hasChildren ?? false,
    numKids: single.numKids ?? single.numberOfChildren ?? '',
    wantsKids: single.wantsKids ?? single.wantsChildren ?? '',
    hasPets: single.hasPets ?? false,
    petType: single.petType || '',
    acceptsPets: single.acceptsPets ?? false,
    locationPreference: single.locationPreference || '',
    smokingStatus: single.smokingStatus || '',
    smokingPreference: single.smokingPreference || '',
    minAgePreference: single.minAgePreference || '',
    maxAgePreference: single.maxAgePreference || '',
    minHeightPreference: single.minHeightPreference ?? '',
    maxHeightPreference: single.maxHeightPreference ?? '',
    about: single.about || single.aboutMe || '',
    partnerDescription: single.partnerDescription || '',
    acceptsKids: single.acceptsKids ?? false,
  });

  const set = (key: string, val: any) => setForm(prev => ({ ...prev, [key]: val }));

  const handleSave = () => {
    const minHeight = form.minHeightPreference === '' ? null : Number(form.minHeightPreference);
    const maxHeight = form.maxHeightPreference === '' ? null : Number(form.maxHeightPreference);
    if ([minHeight, maxHeight].some(value => value !== null && (!Number.isInteger(value) || value < 100 || value > 250))) {
      toast.error('יש להזין גובה שלם בין 100 ל־250 ס״מ, או להשאיר את השדה ריק');
      return;
    }
    if (minHeight !== null && maxHeight !== null && minHeight > maxHeight) {
      toast.error('הגובה המינימלי לא יכול להיות גבוה מהגובה המקסימלי');
      return;
    }
    const payload: any = { id: single.id };
    if (form.firstName && form.firstName !== single.firstName) payload.firstName = form.firstName;
    if (form.lastName !== (single.lastName || '')) payload.lastName = form.lastName;
    if (form.gender && form.gender !== single.gender) payload.gender = form.gender;
    if (form.seekingGender && form.seekingGender !== (single.seekingGender || '')) payload.seekingGender = form.seekingGender;
    if (form.age && Number(form.age) !== single.age) payload.age = Number(form.age);
    if (form.city !== (single.city || '')) payload.city = form.city;
    if (form.phone !== (single.phone || '')) payload.phone = form.phone;
    if (form.email !== (single.email || '')) payload.email = form.email;
    if (form.height && Number(form.height) !== single.height) payload.height = Number(form.height);
    if (form.education && form.education !== single.education) payload.education = form.education;
    if (form.religiosity && form.religiosity !== single.religiosity) payload.religiosity = form.religiosity;
    if (form.shomerShabbat !== (single.shomerShabbat ?? false)) payload.shomerShabbat = form.shomerShabbat;
    if (form.occupation !== (single.occupation || '')) payload.occupation = form.occupation;
    if (form.maritalStatus && form.maritalStatus !== single.maritalStatus) payload.maritalStatus = form.maritalStatus;
    if (form.hasKids !== (single.hasKids ?? single.hasChildren ?? false)) payload.hasKids = form.hasKids;
    if (form.numKids && Number(form.numKids) !== (single.numKids ?? single.numberOfChildren)) payload.numKids = Number(form.numKids);
    if (form.wantsKids && form.wantsKids !== (single.wantsKids ?? single.wantsChildren)) payload.wantsKids = form.wantsKids;
    if (form.hasPets !== (single.hasPets ?? false)) payload.hasPets = form.hasPets;
    if (form.petType !== (single.petType || '')) payload.petType = form.petType;
    if (form.acceptsPets !== (single.acceptsPets ?? false)) payload.acceptsPets = form.acceptsPets;
    if (form.locationPreference && form.locationPreference !== single.locationPreference) payload.locationPreference = form.locationPreference;
    if (form.smokingStatus && form.smokingStatus !== single.smokingStatus) payload.smokingStatus = form.smokingStatus;
    if (form.smokingPreference && form.smokingPreference !== single.smokingPreference) payload.smokingPreference = form.smokingPreference;
    if (form.minAgePreference && Number(form.minAgePreference) !== single.minAgePreference) payload.minAgePreference = Number(form.minAgePreference);
    if (form.maxAgePreference && Number(form.maxAgePreference) !== single.maxAgePreference) payload.maxAgePreference = Number(form.maxAgePreference);
    if (minHeight !== (single.minHeightPreference ?? null)) payload.minHeightPreference = minHeight;
    if (maxHeight !== (single.maxHeightPreference ?? null)) payload.maxHeightPreference = maxHeight;
    if (form.about !== (single.about || single.aboutMe || '')) payload.about = form.about;
    if (form.partnerDescription !== (single.partnerDescription || '')) payload.partnerDescription = form.partnerDescription;
    if (form.acceptsKids !== (single.acceptsKids ?? false)) payload.acceptsKids = form.acceptsKids;
    if (form.birthDate && form.birthDate !== (single.birthDate || '')) payload.birthDate = form.birthDate;
    onSave(payload);
  };

  const inputCls = "w-full text-sm border border-[#191265]/20 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#ffe27c] bg-white";
  const labelCls = "text-xs font-semibold text-[#191265] mb-0.5 block";
  const selectCls = "w-full text-sm border border-[#191265]/20 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#ffe27c] bg-white";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full mx-4 max-h-[85vh] overflow-y-auto p-6" dir="rtl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-[#191265]">✏️ עריכת פרטים: {single.firstName} {single.lastName}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl">✕</button>
        </div>

        {/* Personal Info */}
        <div className="mb-4">
          <h3 className="text-sm font-bold text-[#191265] mb-2 border-b border-[#ffe27c] pb-1">פרטים אישיים</h3>
          <div className="grid grid-cols-3 gap-3">
            <div><label className={labelCls}>שם פרטי</label><input className={inputCls} value={form.firstName} onChange={e => set('firstName', e.target.value)} /></div>
            <div><label className={labelCls}>שם משפחה</label><input className={inputCls} value={form.lastName} onChange={e => set('lastName', e.target.value)} /></div>
            <div><label className={labelCls}>מגדר</label><select className={selectCls} value={form.gender} onChange={e => set('gender', e.target.value)}><option value="">בחר</option><option value="male">גבר</option><option value="female">אישה</option></select></div>
            <div><label className={labelCls}>מחפש/ת</label><select className={selectCls} value={form.seekingGender} onChange={e => set('seekingGender', e.target.value)}><option value="">בחר</option><option value="male">גבר</option><option value="female">אישה</option><option value="any">לא משנה</option></select></div>
            <div><label className={labelCls}>גיל</label><input type="number" className={inputCls} value={form.age} onChange={e => set('age', e.target.value)} min={18} max={120} /></div>
            <div><label className={labelCls}>תאריך לידה</label><input type="date" className={inputCls} value={form.birthDate} onChange={e => { set('birthDate', e.target.value); if (e.target.value) { const bd = new Date(e.target.value); const today = new Date(); let age = today.getFullYear() - bd.getFullYear(); const md = today.getMonth() - bd.getMonth(); if (md < 0 || (md === 0 && today.getDate() < bd.getDate())) age--; set('age', String(age)); } }} /></div>
            <div><label className={labelCls}>עיר</label><input className={inputCls} value={form.city} onChange={e => set('city', e.target.value)} /></div>
            <div><label className={labelCls}>גובה (ס"מ)</label><input type="number" className={inputCls} value={form.height} onChange={e => set('height', e.target.value)} min={100} max={250} /></div>
            <div><label className={labelCls}>טלפון</label><input className={inputCls} value={form.phone} onChange={e => set('phone', e.target.value)} /></div>
            <div><label className={labelCls}>אימייל</label><input type="email" className={inputCls} value={form.email} onChange={e => set('email', e.target.value)} /></div>
            <div><label className={labelCls}>מקצוע</label><input className={inputCls} value={form.occupation} onChange={e => set('occupation', e.target.value)} /></div>
          </div>
        </div>

        {/* Status & Lifestyle */}
        <div className="mb-4">
          <h3 className="text-sm font-bold text-[#191265] mb-2 border-b border-[#ffe27c] pb-1">מצב ואורח חיים</h3>
          <div className="grid grid-cols-3 gap-3">
            <div><label className={labelCls}>השכלה</label><select className={selectCls} value={form.education} onChange={e => set('education', e.target.value)}><option value="">בחר</option><option value="high_school">תיכון</option><option value="vocational">הכשרה מקצועית</option><option value="technician">הנדסאי</option><option value="student">סטודנט/ית</option><option value="bachelor">תואר ראשון</option><option value="master">תואר שני</option><option value="phd">דוקטורט</option><option value="other">אחר</option></select></div>
            <div><label className={labelCls}>דתיות</label><select className={selectCls} value={form.religiosity} onChange={e => set('religiosity', e.target.value)}><option value="">בחר</option><option value="secular">חילוני/ת</option><option value="traditional">מסורתי/ת</option><option value="religious">דתי/ת</option><option value="orthodox">חרדי/ת</option><option value="datlash">דתל"ש</option></select></div>
            <div><label className={labelCls}>מצב משפחתי</label><select className={selectCls} value={form.maritalStatus} onChange={e => set('maritalStatus', e.target.value)}><option value="">בחר</option><option value="single">רווק/ה</option><option value="divorced">גרוש/ה</option><option value="widowed">אלמן/ה</option></select></div>
            <div className="flex items-center gap-2 pt-5"><input type="checkbox" checked={form.shomerShabbat} onChange={e => set('shomerShabbat', e.target.checked)} className="w-4 h-4 rounded" /><span className="text-sm">שומר/ת שבת</span></div>
            <div><label className={labelCls}>עישון</label><select className={selectCls} value={form.smokingStatus} onChange={e => set('smokingStatus', e.target.value)}><option value="">בחר</option><option value="no">לא מעשן/ת</option><option value="occasionally">לפעמים</option><option value="yes">מעשן/ת</option></select></div>
            <div><label className={labelCls}>העדפת מיקום</label><select className={selectCls} value={form.locationPreference} onChange={e => set('locationPreference', e.target.value)}><option value="">בחר</option><option value="close">רק באזור</option><option value="anywhere">גמיש/ה למרחק</option></select></div>
          </div>
        </div>

        {/* Kids & Pets */}
        <div className="mb-4">
          <h3 className="text-sm font-bold text-[#191265] mb-2 border-b border-[#ffe27c] pb-1">ילדים וחיות</h3>
          <div className="grid grid-cols-3 gap-3">
            <div className="flex items-center gap-2 pt-5"><input type="checkbox" checked={form.hasKids} onChange={e => set('hasKids', e.target.checked)} className="w-4 h-4 rounded" /><span className="text-sm">יש ילדים</span></div>
            {form.hasKids && <div><label className={labelCls}>מספר ילדים</label><input type="number" className={inputCls} value={form.numKids} onChange={e => set('numKids', e.target.value)} min={0} max={20} /></div>}
            <div><label className={labelCls}>רוצה ילדים</label><select className={selectCls} value={form.wantsKids} onChange={e => set('wantsKids', e.target.value)}><option value="">בחר</option><option value="yes">כן</option><option value="no">לא</option><option value="open">פתוח/ה</option></select></div>
            <div className="flex items-center gap-2 pt-5"><input type="checkbox" checked={form.acceptsKids} onChange={e => set('acceptsKids', e.target.checked)} className="w-4 h-4 rounded" /><span className="text-sm">מוכן/ה לבן/בת זוג עם ילדים</span></div>
            <div className="flex items-center gap-2 pt-5"><input type="checkbox" checked={form.hasPets} onChange={e => set('hasPets', e.target.checked)} className="w-4 h-4 rounded" /><span className="text-sm">יש חיית מחמד</span></div>
            {form.hasPets && <div><label className={labelCls}>סוג חיה</label><input className={inputCls} value={form.petType} onChange={e => set('petType', e.target.value)} /></div>}
            <div className="flex items-center gap-2 pt-5"><input type="checkbox" checked={form.acceptsPets} onChange={e => set('acceptsPets', e.target.checked)} className="w-4 h-4 rounded" /><span className="text-sm">מוכן/ה לחיות מחמד</span></div>
          </div>
        </div>

        {/* Partner Preferences */}
        <div className="mb-4">
          <h3 className="text-sm font-bold text-[#191265] mb-2 border-b border-[#ffe27c] pb-1">העדפות בן/בת זוג</h3>
          <div className="grid grid-cols-3 gap-3">
            <div><label className={labelCls}>גיל מינימום</label><input type="number" className={inputCls} value={form.minAgePreference} onChange={e => set('minAgePreference', e.target.value)} min={18} max={120} /></div>
            <div><label className={labelCls}>גיל מקסימום</label><input type="number" className={inputCls} value={form.maxAgePreference} onChange={e => set('maxAgePreference', e.target.value)} min={18} max={120} /></div>
            <div><label htmlFor="crm-edit-min-height" className={labelCls}>גובה מינימלי (ס״מ)</label><input id="crm-edit-min-height" type="number" className={inputCls} value={form.minHeightPreference} onChange={e => set('minHeightPreference', e.target.value)} min={100} max={250} step={1} /></div>
            <div><label htmlFor="crm-edit-max-height" className={labelCls}>גובה מקסימלי (ס״מ)</label><input id="crm-edit-max-height" type="number" className={inputCls} value={form.maxHeightPreference} onChange={e => set('maxHeightPreference', e.target.value)} min={100} max={250} step={1} /></div>
            <div><label className={labelCls}>העדפת עישון</label><select className={selectCls} value={form.smokingPreference} onChange={e => set('smokingPreference', e.target.value)}><option value="">בחר</option><option value="no_smokers">לא מעשנים</option><option value="occasionally_ok">לפעמים בסדר</option><option value="doesnt_matter">לא משנה</option></select></div>
          </div>
        </div>

        {/* Free Text */}
        <div className="mb-4">
          <h3 className="text-sm font-bold text-[#191265] mb-2 border-b border-[#ffe27c] pb-1">טקסט חופשי</h3>
          <div className="space-y-3">
            <div><label className={labelCls}>על עצמי</label><textarea className={inputCls + " min-h-[60px] resize-y"} value={form.about} onChange={e => set('about', e.target.value)} /></div>
            <div><label className={labelCls}>מחפש/ת בן/בת זוג</label><textarea className={inputCls + " min-h-[60px] resize-y"} value={form.partnerDescription} onChange={e => set('partnerDescription', e.target.value)} /></div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex gap-3 justify-end pt-3 border-t border-gray-100">
          <button onClick={onClose} className="px-4 py-2 rounded-lg bg-gray-100 text-gray-700 text-sm font-medium hover:bg-gray-200 transition-colors">ביטול</button>
          <button onClick={handleSave} disabled={isPending} className="px-6 py-2 rounded-lg bg-[#191265] text-white text-sm font-bold hover:bg-[#1800ad] transition-colors disabled:opacity-50">{isPending ? 'שומר...' : '💾 שמור שינויים'}</button>
        </div>
      </div>
    </div>
  );
}

export default function CRMMatchmaking() {
  const { user, loading } = useAuth();
  const trpcUtils = trpc.useUtils();
  const [initialClickNavigation] = useState(() => readClickNavigation(window.location.search));
  const [activeTab, setActiveTab] = useState<"self_service" | "singles" | "matches" | "unmatched" | "now" | "tokens" | "inactive_leads" | "missing_data" | "update_requests" | "compatibility" | "inactive" | "filter_search" | "dashboard" | "boost" | "plus" | "live_october" | "november_members" | "testimonials" | "daily_report">(() => {
    if (initialClickNavigation) return "unmatched";
    const requestedTab = new URLSearchParams(window.location.search).get("tab");
    const allowedTabs = new Set(["self_service", "singles", "matches", "unmatched", "now", "tokens", "inactive_leads", "missing_data", "update_requests", "compatibility", "inactive", "filter_search", "dashboard", "boost", "plus", "live_october", "november_members", "testimonials", "daily_report"]);
    return allowedTabs.has(requestedTab || "")
      ? requestedTab as "self_service" | "singles" | "matches" | "unmatched" | "now" | "tokens" | "inactive_leads" | "missing_data" | "update_requests" | "compatibility" | "inactive" | "filter_search" | "dashboard" | "boost" | "plus" | "live_october" | "november_members" | "testimonials" | "daily_report"
      : "singles";
  });
  // Filter-search tab state
  const [filterGender, setFilterGender] = useState("");
  const [filterMinAge, setFilterMinAge] = useState("");
  const [filterMaxAge, setFilterMaxAge] = useState("");
  const [filterCity, setFilterCity] = useState("");
  const [filterReligiosity, setFilterReligiosity] = useState("");
  const [filterDna, setFilterDna] = useState("");
  const [filterName, setFilterName] = useState("");
  const [filterCompatTarget, setFilterCompatTarget] = useState<number | null>(null);
  const [filterCompatSearch, setFilterCompatSearch] = useState("");
  const [filterCompatDropdown, setFilterCompatDropdown] = useState(false);
  const [filterTargetVisibleLimit, setFilterTargetVisibleLimit] = useState(10);
  useEffect(() => { setFilterTargetVisibleLimit(10); }, [filterCompatSearch]);
  const [expandedAdvancedComparisonIds, setExpandedAdvancedComparisonIds] = useState<Set<number>>(() => new Set());
  const [filterCompatResult, setFilterCompatResult] = useState<Record<number, any>>({});
  const [filterMinHeight, setFilterMinHeight] = useState("");
  const [filterMaxHeight, setFilterMaxHeight] = useState("");
  const [filterMaritalStatus, setFilterMaritalStatus] = useState("");
  const [filterWantsKids, setFilterWantsKids] = useState("");
  const [filterHasKids, setFilterHasKids] = useState("");
  const [filterShabbatOnly, setFilterShabbatOnly] = useState(false);
  const [filterRegions, setFilterRegions] = useState<IsraeliSearchRegion[]>([]);
  const [filterVisibleLimit, setFilterVisibleLimit] = useState(10);
  const [unmatchedView, setUnmatchedView] = useState<WaitingTreatmentView>(initialClickNavigation ? "personalMatchmaking" : "over14");
  useEffect(() => { setFilterVisibleLimit(10); }, [filterCompatTarget, filterGender, filterMinAge, filterMaxAge, filterCity, filterReligiosity, filterDna, filterName, filterMinHeight, filterMaxHeight, filterMaritalStatus, filterWantsKids, filterHasKids, filterShabbatOnly, filterRegions]);
  const filterTargetRef = useRef(filterCompatTarget);
  const batchGeneration = useRef(0);
  // Manual previews are also asynchronous. Keep their request generation and
  // selected pair outside render state so a late response cannot replace a
  // newer pair (or a preview cleared after score inputs changed).
  const manualPreviewGeneration = useRef(0);
  const manualPairRef = useRef<{ idA: number | null; idB: number | null }>({ idA: null, idB: null });
  const scoringInputsRevision = useRef(0);
  const observedScoringInputsSignature = useRef<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const invalidateScoringPreviews = useCallback(() => {
    scoringInputsRevision.current += 1;
    batchGeneration.current += 1;
    manualPreviewGeneration.current += 1;
    setBatchProgress(null);
    setFilterCompatResult({});
    setCompatResult(null);
    setCompatNarrativeLoading(false);
  }, []);
  useEffect(() => {
    filterTargetRef.current = filterCompatTarget;
    batchGeneration.current += 1;
    manualPreviewGeneration.current += 1;
    setExpandedAdvancedComparisonIds(new Set());
    setBatchProgress(null);
    // A returned-to tab must not compare a cached preview with a fresh pending
    // score. Re-rank with current profiles/answers; stale in-flight work is fenced.
    setFilterCompatResult({});
    setCompatResult(null);
    return () => { batchGeneration.current += 1; };
  }, [filterCompatTarget, activeTab]);
  const checkCompatForFilter = trpc.admin.checkCompatibility.useMutation();
  const rankForFilter = trpc.admin.rankAdvancedCandidates.useMutation();
  const [selectedSingle, setSelectedSingle] = useState<number | null>(() => {
    return clickNavigationId(new URLSearchParams(window.location.search).get("singleId"));
  });
  const [inviteNote, setInviteNote] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [hilitsNotes, setHilitsNotes] = useState<Record<number, string>>({}); // matchId -> personal note
  const [outcomeNotes, setOutcomeNotes] = useState<Record<number, string>>({});
  const [expandedMatch, setExpandedMatch] = useState<number | null>(null);
  const [singlesSearch, setSinglesSearch] = useState("");
  const [savedInactiveProfileId, setSavedInactiveProfileId] = useState<number | null>(null);
  // Compatibility check state
  const [compatPersonA, setCompatPersonA] = useState<number | null>(null);
  const [compatPersonB, setCompatPersonB] = useState<number | null>(null);
  const [compatSearchA, setCompatSearchA] = useState("");
  const [compatSearchB, setCompatSearchB] = useState("");
  const [compatDropdownA, setCompatDropdownA] = useState(false);
  const [compatDropdownB, setCompatDropdownB] = useState(false);
  const [compatResult, setCompatResult] = useState<any>(null);
  const [compatNarrativeLoading, setCompatNarrativeLoading] = useState(false);
  const [pendingClickRecommendation, setPendingClickRecommendation] = useState<PendingClickRecommendation | null>(null);
  useEffect(() => {
    setPendingClickRecommendation(previous => matchesClickRecommendationPair(previous, compatPersonA, compatPersonB) ? previous : null);
  }, [compatPersonA, compatPersonB]);
  // A source profile may seed the first choice only before staff edits the pair.
  // Clearing/changing either person permanently detaches this initial context.
  const compatInitialSource = useRef<number | null>(selectedSingle);
  const compatPairEdited = useRef(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [matchSubTab, setMatchSubTab] = useState<"pending" | "proposed" | "unsuccessful" | "mutual_yes" | "followup" | "click_gold">("pending");
  const [matchSearch, setMatchSearch] = useState("");
  const [hideProposed, setHideProposed] = useState(false); // show all singles by default
  const [showOnlyUpdatedThisMonth, setShowOnlyUpdatedThisMonth] = useState(false);
  const [photoUploadSingleId, setPhotoUploadSingleId] = useState<number | null>(null);
  const [editingSingleId, setEditingSingleId] = useState<number | null>(null);
  const [topMatchesPage, setTopMatchesPage] = useState<Record<number, number>>({}); // singleId -> page (0=first 3, 1=next 3, etc.)
  const [unmatchedPage, setUnmatchedPage] = useState(initialClickNavigation?.page ?? 1);
  const [unmatchedSortOrder, setUnmatchedSortOrder] = useState<WaitingQueueSortOrder>(initialClickNavigation?.sort ?? "longest");
  const [unmatchedNameSearch, setUnmatchedNameSearch] = useState(initialClickNavigation?.search ?? "");
  const [debouncedUnmatchedNameSearch, setDebouncedUnmatchedNameSearch] = useState(initialClickNavigation?.search ?? "");
  const [waitingExpandedId, setWaitingExpandedId] = useState<number | null>(initialClickNavigation?.expanded ? initialClickNavigation.ownerId : null);
  const [clickPairOwnerId, setClickPairOwnerId] = useState<number | null>(null);
  const [clickAdvancedOwnerId, setClickAdvancedOwnerId] = useState<number | null>(null);
  const [clickCandidateProfile, setClickCandidateProfile] = useState<{ ownerId: number; candidateId: number } | null>(null);
  const [clickFocusedOwnerId, setClickFocusedOwnerId] = useState<number | null>(initialClickNavigation?.ownerId ?? null);
  const [clickWorkspaceStates, setClickWorkspaceStates] = useState<Record<number, ClickWorkspaceState>>(() => initialClickNavigation ? { [initialClickNavigation.ownerId]: initialClickNavigation.workspace } : {});
  const clickRestorePending = useRef(initialClickNavigation?.ownerId ?? null);
  const waitingFirstRender = useRef(true);
  const [waitingSearchOriginId, setWaitingSearchOriginId] = useState<number | null>(null);
  const waitingReturnPosition = useRef<{ memberId: number; scrollY: number; rowOffsetY: number | null } | null>(null);
  const waitingReturnPending = useRef(false);
  const waitingQueueIsRetained = waitingSearchOriginId !== null
    && (activeTab === "filter_search" || activeTab === "compatibility");
  useEffect(() => {
    if (activeTab === "unmatched" || activeTab === "filter_search" || activeTab === "compatibility") return;
    setWaitingSearchOriginId(null);
    waitingReturnPosition.current = null;
    waitingReturnPending.current = false;
  }, [activeTab]);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedUnmatchedNameSearch(unmatchedNameSearch), 250);
    return () => window.clearTimeout(timeout);
  }, [unmatchedNameSearch]);
  useEffect(() => {
    if (waitingFirstRender.current) { waitingFirstRender.current = false; return; }
    batchGeneration.current += 1;
    setBatchProgress(null);
    setFilterCompatResult({});
    if (!clickRestorePending.current) setWaitingExpandedId(null);
    setWaitingSearchOriginId(null);
    waitingReturnPosition.current = null;
    waitingReturnPending.current = false;
  }, [unmatchedPage, unmatchedView]);

  // Queries
  const { data: singles = [], refetch: refetchSingles, isLoading: singlesLoading, isError: singlesError, isSuccess: singlesHasData } = trpc.matchmaking.listSingles.useQuery(undefined, {
    enabled: !!user && user.role === "admin",
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    trpc: { context: { skipBatch: true } },
  });
  const {
    data: crmMatchIndex = [],
    refetch: refetchMatchIndex,
    isLoading: matchIndexLoading,
    isError: matchIndexError,
    isSuccess: matchIndexHasData,
    dataUpdatedAt: matchIndexUpdatedAt,
  } = trpc.matchmaking.getCrmMatchIndex.useQuery(undefined, {
    // The full compact index remains in memory so profile history, counts, and
    // availability never silently omit off-tab records. Only row detail waits
    // for the matches tab and one expanded card.
    enabled: !!user && user.role === "admin",
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    trpc: { context: { skipBatch: true } },
  });
  const expandedMatchDetailsQuery = trpc.matchmaking.getCrmMatchDetails.useQuery(
    { matchId: expandedMatch ?? 1 },
    {
      enabled: !!user && user.role === "admin" && activeTab === "matches" && expandedMatch !== null,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      trpc: { context: { skipBatch: true } },
    },
  );
  // A decline is a response, and only personally exposed proposals can warn.
  const { data: responseSummaries = {}, refetch: refetchResponses, isLoading: responsesLoading, isError: responsesError } = trpc.matchmaking.getResponseSummaries.useQuery(undefined, {
    enabled: !!user && user.role === "admin",
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    trpc: { context: { skipBatch: true } },
  });
  const refetchMatches = useCallback(async () => {
    // The compact index is authoritative for lifecycle/counts. Detail is a
    // one-row cache and must never outlive a refreshed index. Refresh response
    // summaries too so externally recorded answers clear nonresponse warnings.
    await trpcUtils.matchmaking.getCrmMatchDetails.invalidate(undefined, { refetchType: "none" });
    // Invalidate every category/page/search key, including tabs currently hidden.
    // A successful send, release, decline or outcome change must not leave a
    // cached treatment count behind while the index already shows the new state.
    return Promise.all([
      refetchMatchIndex(),
      refetchResponses(),
      trpcUtils.matchmaking.getSinglesWithoutMatches.invalidate(),
    ]);
  }, [refetchMatchIndex, refetchResponses, trpcUtils]);
  const matchIndexReady = matchIndexHasData && !matchIndexLoading && !matchIndexError;
  const { data: tokens = [], refetch: refetchTokens } = trpc.invites.getAll.useQuery(undefined, {
    enabled: !!user && user.role === "admin" && activeTab === "tokens",
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    trpc: { context: { skipBatch: true } },
  });
  const { data: unmatchedResult = { items: [], total: 0, page: 1, limit: 40, summary: { over14: 0, fromFeedback: 0, neverDelivered: 0, blocked: 0, missingPhoto: 0, difficulty: 0, personalMatchmaking: 0, vipWeekly: 0 } }, refetch: refetchUnmatched, isLoading: unmatchedLoading, isFetching: unmatchedFetching, isError: unmatchedError, isSuccess: unmatchedHasData } = (trpc.matchmaking as any).getSinglesWithoutMatches.useQuery({ page: unmatchedPage, limit: 40, search: debouncedUnmatchedNameSearch || undefined, sortOrder: unmatchedSortOrder, category: unmatchedView === "nonresponse" ? "over14" : unmatchedView }, {
    enabled: !!user && user.role === "admin" && activeTab === "unmatched",
    // Reuse the exact category/page/search/sort for a quick return from search.
    // Mutations still invalidate every key; focus always checks external changes.
    staleTime: 30_000,
    refetchOnWindowFocus: "always",
    trpc: { context: { skipBatch: true } },
  });
  const singlesWithoutMatches = unmatchedResult.items ?? [];
  const unmatchedSearchIsDebouncing = unmatchedNameSearch !== debouncedUnmatchedNameSearch;
  const unmatchedQueueIsLoading = unmatchedLoading && unmatchedView !== "nonresponse" && unmatchedView !== "personalMatchmaking";
  const unmatchedQueueIsRefreshing = unmatchedFetching && unmatchedView !== "nonresponse" && unmatchedView !== "personalMatchmaking";
  const hasUnmatchedNameSearch = debouncedUnmatchedNameSearch.trim().length > 0;
  const clickNavigationContext = (ownerId: number) => ({
    ownerId, page: unmatchedPage, search: unmatchedNameSearch, sort: unmatchedSortOrder,
    workspace: clickWorkspaceStates[ownerId] ?? { open: false, section: "candidates" as const },
    expanded: waitingExpandedId === ownerId,
  });
  const rememberClickMapOrigin = (ownerId: number) => {
    window.history.replaceState(window.history.state, "", clickMemberHref(clickNavigationContext(ownerId)));
  };
  const returnToClickMember = (ownerId: number) => {
    if (clickNavigationId(ownerId) === null) return;
    setClickFocusedOwnerId(ownerId);
    setClickPairOwnerId(null);
    setClickCandidateProfile(null);
    setUnmatchedView("personalMatchmaking"); setActiveTab("unmatched");
    window.setTimeout(() => document.querySelector(`[data-waiting-member="${ownerId}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  };
  useEffect(() => {
    const ownerId = clickRestorePending.current;
    if (ownerId === null || activeTab !== "unmatched" || unmatchedView !== "personalMatchmaking") return;
    const row = document.querySelector(`[data-waiting-member="${ownerId}"]`);
    if (!row) return;
    const frame = requestAnimationFrame(() => { row.scrollIntoView({ block: "start", behavior: "instant" }); clickRestorePending.current = null; });
    return () => cancelAnimationFrame(frame);
  }, [activeTab, unmatchedView, singlesWithoutMatches, singles]);
  const changeUnmatchedPage = (page: number) => {
    setUnmatchedPage(page);
    setClickFocusedOwnerId(null);
    setWaitingExpandedId(null);
  };
  const changeUnmatchedView = (view: WaitingTreatmentView) => {
    setUnmatchedView(view);
    changeUnmatchedNameSearch(unmatchedNameSearch);
  };
  const changeUnmatchedSortOrder = (order: WaitingQueueSortOrder) => {
    setUnmatchedSortOrder(order);
    changeUnmatchedNameSearch(unmatchedNameSearch);
  };
  useEffect(() => {
    if (!unmatchedHasData || activeTab !== "unmatched" || unmatchedLoading || unmatchedFetching || unmatchedError) return;
    const lastPage = Math.max(1, Math.ceil(unmatchedResult.total / unmatchedResult.limit));
    if (unmatchedPage > lastPage) setUnmatchedPage(lastPage);
  }, [activeTab, unmatchedPage, unmatchedResult.total, unmatchedResult.limit, unmatchedLoading, unmatchedFetching, unmatchedError, unmatchedHasData]);
  const changeUnmatchedNameSearch = (value: string) => {
    setUnmatchedNameSearch(value);
    setUnmatchedPage(1);
    setClickFocusedOwnerId(null);
    setWaitingExpandedId(null);
    batchGeneration.current += 1;
    setBatchProgress(null);
    setFilterCompatResult({});
    setWaitingSearchOriginId(null);
    waitingReturnPosition.current = null;
    waitingReturnPending.current = false;
  };
  useLayoutEffect(() => {
    // A same-key cached queue is already rendered during background refresh.
    // Restore before paint, preserving the point inside an expanded profile.
    // Do not wait for background refresh or restore a changed/failed query.
    if (activeTab !== "unmatched" || !unmatchedHasData || unmatchedLoading || unmatchedError || unmatchedSearchIsDebouncing || !waitingReturnPending.current) return;
    waitingReturnPending.current = false;
    const position = waitingReturnPosition.current;
    if (!position) return;
    const row = document.querySelector(`[data-waiting-member="${position.memberId}"]`);
    if (row && position.rowOffsetY !== null) {
      window.scrollTo({ top: Math.max(0, window.scrollY + row.getBoundingClientRect().top - position.rowOffsetY), behavior: "instant" });
    } else if (row) row.scrollIntoView({ block: "start", behavior: "instant" });
    else window.scrollTo({ top: position.scrollY, behavior: "instant" });
  }, [activeTab, unmatchedHasData, unmatchedLoading, unmatchedError, unmatchedSearchIsDebouncing, singlesWithoutMatches]);
  // Initial local filters only; saved preferences and scoring remain untouched.
  const applyPreferredSearchFilters = (single: Parameters<typeof getAdvancedMatchFilterDefaults>[0]) => {
    const defaults = getAdvancedMatchFilterDefaults(single);
    setFilterGender(defaults.gender);
    setFilterMinAge(defaults.minAge);
    setFilterMaxAge(defaults.maxAge);
    setFilterMinHeight(defaults.minHeight);
    setFilterMaxHeight("");
  };
  const openAdvancedForUnmatched = (single: Parameters<typeof getAdvancedMatchFilterDefaults>[0] & { id: number; firstName: string; lastName?: string | null }) => {
    const inClickWorkspace = activeTab === "unmatched" && unmatchedView === "personalMatchmaking";
    if (inClickWorkspace && (clickNavigationId(single.id) === null || profileById.get(single.id)?.isPersonalMatchmaking !== true)) {
      toast.error("לא ניתן לפתוח חיפוש עבור פרופיל הקליק הזה. יש לרענן את הרשימה."); return;
    }
    if (inClickWorkspace && filterCompatTarget === single.id) {
      setClickAdvancedOwnerId(single.id);
      setClickPairOwnerId(null); setClickCandidateProfile(null); setClickFocusedOwnerId(single.id);
      window.setTimeout(() => document.getElementById(`click-search-${single.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
      return;
    }
    batchGeneration.current += 1;
    filterTargetRef.current = single.id;
    setBatchProgress(null);
    applyPreferredSearchFilters(single);
    setFilterCity("");
    setFilterReligiosity(""); setFilterDna(""); setFilterName("");
    setFilterMaritalStatus("");
    setFilterWantsKids(""); setFilterHasKids("");
    setFilterShabbatOnly(false); setFilterRegions([]);
    setFilterCompatTarget(single.id);
    setFilterCompatSearch(`${single.firstName} ${single.lastName || ""}`.trim());
    setFilterCompatResult({});
    setFilterVisibleLimit(10);
    setFilterCompatDropdown(false);
    if (inClickWorkspace) {
      setClickAdvancedOwnerId(single.id); setClickPairOwnerId(null); setClickCandidateProfile(null);
      setClickFocusedOwnerId(single.id);
      window.setTimeout(() => document.getElementById(`click-search-${single.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
      return;
    }
    const originRow = document.querySelector(`[data-waiting-member="${single.id}"]`);
    waitingReturnPosition.current = { memberId: single.id, scrollY: window.scrollY, rowOffsetY: originRow?.getBoundingClientRect().top ?? null };
    setWaitingSearchOriginId(single.id);
    setActiveTab("filter_search");
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const closeWaitingSearch = () => {
    if (clickAdvancedOwnerId !== null && activeTab === "unmatched" && unmatchedView === "personalMatchmaking") {
      returnToClickMember(clickAdvancedOwnerId);
      setClickAdvancedOwnerId(null);
      return;
    }
    batchGeneration.current += 1;
    filterTargetRef.current = null;
    setFilterCompatTarget(null);
    setFilterCompatResult({});
    setBatchProgress(null);
    setWaitingSearchOriginId(null);
  };
  const returnToWaitingQueue = () => {
    waitingReturnPending.current = true;
    closeWaitingSearch();
    setActiveTab("unmatched");
  };
  const { data: inactiveSingles = [] } = (trpc.matchmaking as any).listInactiveSingles.useQuery(undefined, {
    enabled: !!user && user.role === "admin" && activeTab === "inactive_leads",
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    trpc: { context: { skipBatch: true } },
  });
  const { data: updateRequests = [], refetch: refetchUpdateRequests } = trpc.profileUpdates.getAllPending.useQuery(undefined, {
    enabled: !!user && user.role === "admin" && activeTab === "update_requests",
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    trpc: { context: { skipBatch: true } },
  });
  // Full staff profiles supply exact-recipient phones in both pair workspaces.
  const isCompatibilityWorkspaceActive = activeTab === "compatibility"
    || (activeTab === "unmatched" && unmatchedView === "personalMatchmaking" && clickPairOwnerId !== null);
  const { data: allSinglesForCompat = [], refetch: refetchAllSinglesForCompat } = trpc.admin.getAllSingles.useQuery(undefined, {
    enabled: !!user && user.role === "admin" && isCompatibilityWorkspaceActive,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    trpc: { context: { skipBatch: true } },
  });

  // All inactive singles (for the "לא פעילים" tab)
  const { data: allInactiveSingles = [], refetch: refetchInactive } = (trpc.matchmaking as any).listInactiveSingles.useQuery(undefined, {
    enabled: !!user && user.role === "admin" && activeTab === "inactive",
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    trpc: { context: { skipBatch: true } },
  });

  // This signature deliberately uses persisted profile revisions rather than
  // query timestamps: a same-data refetch must not constantly clear a useful
  // preview, while an externally refreshed profile must fence all old scores.
  const scoringInputsSignature = useMemo(() => (
    (singles as Array<{ id: number; updatedAt?: number | string | Date | null; questionnaireCompletedAt?: number | null }>)
      .map(single => `${single.id}:${String(single.updatedAt ?? "")}:${String(single.questionnaireCompletedAt ?? "")}`)
      .sort()
      .join("|")
  ), [singles]);
  const refreshScoringData = useCallback(async () => {
    // An explicit refresh is conservative because questionnaire answers can
    // change without an older row's updatedAt being populated.
    invalidateScoringPreviews();
    await Promise.all([
      refetchSingles(),
      refetchMatches(),
      ...(activeTab === "unmatched" ? [refetchUnmatched()] : []),
      ...(isCompatibilityWorkspaceActive ? [refetchAllSinglesForCompat()] : []),
    ]);
  }, [activeTab, isCompatibilityWorkspaceActive, invalidateScoringPreviews, refetchAllSinglesForCompat, refetchMatches, refetchSingles, refetchUnmatched]);
  useEffect(() => {
    if (observedScoringInputsSignature.current === null) {
      observedScoringInputsSignature.current = scoringInputsSignature;
      return;
    }
    if (observedScoringInputsSignature.current === scoringInputsSignature) return;
    observedScoringInputsSignature.current = scoringInputsSignature;
    invalidateScoringPreviews();
  }, [invalidateScoringPreviews, scoringInputsSignature]);
  useEffect(() => {
    // A profile revision can change the on-demand current score and explanation
    // for the expanded pair even when the match id remains selected.
    void trpcUtils.matchmaking.getCrmMatchDetails.invalidate();
  }, [scoringInputsSignature, trpcUtils]);
  useEffect(() => {
    // An index update can reflect lifecycle/status changes without a profile
    // revision. Invalidate only on React Query's real update timestamp, never
    // on render, so an expanded row refetches once without a query loop.
    if (!matchIndexUpdatedAt) return;
    void trpcUtils.matchmaking.getCrmMatchDetails.invalidate();
  }, [matchIndexUpdatedAt, trpcUtils]);

  const approveUpdateMutation = trpc.profileUpdates.review.useMutation({
    onSuccess: () => {
      void refreshScoringData();
      toast.success("אושר ונשמר!");
      refetchUpdateRequests();
    },
    onError: () => toast.error("שגיאה באישור"),
  });
  const rejectUpdateMutation = trpc.profileUpdates.review.useMutation({
    onSuccess: () => { toast.success("נדחה."); refetchUpdateRequests(); },
    onError: () => toast.error("שגיאה בדחייה"),
  });

  // Compatibility check mutation
  const checkCompatMutation = trpc.admin.checkCompatibility.useMutation({
    onError: (err) => toast.error(`שגיאה: ${err.message}`),
  });
  const checkCompatNarrativeMutation = trpc.admin.checkCompatibility.useMutation();

  // Top 3 matches for selected single
  const { data: topMatches = [], isLoading: topMatchesLoading } = (trpc.matchmaking as any).getTopMatchesForSingle.useQuery(
    { singleId: selectedSingle },
    { enabled: !!user && user.role === "admin" && activeTab === "singles" && selectedSingle !== null && matchIndexReady,
      trpc: { context: { skipBatch: true } } }
  );

  // Mutations
  const runMatching = trpc.matchmaking.runMatching.useMutation({
    onSuccess: (data) => {
      const d = data as { totalFound?: number; newlyInserted?: number; count?: number; status?: string; message?: string };
      if (d.status === "started") {
        toast.success("האלגוריתם רץ ברקע! התאמות יופיעו תוך מספר דקות, רענני את הדף.");
      } else {
        toast.success(`נמצאו ${d.totalFound ?? d.count ?? 0} התאמות (${d.newlyInserted ?? 0} חדשות)!`);
      }
      setTimeout(() => refetchMatches(), 5000);
    },
    onError: () => toast.error("שגיאה בהרצת האלגוריתם"),
  });
  const runMatchingForSingle = (trpc.matchmaking as any).runMatchingForSingle.useMutation({
    onSuccess: () => {
      toast.success("האלגוריתם רץ! התאמות חדשות יופיעו עוד מעט ✅");
      setTimeout(() => refetchMatches(), 2000);
    },
    onError: () => toast.error("שגיאה בהרצת האלגוריתם"),
  });
  const refreshMatchScores = (trpc.matchmaking as any).refreshMatchScores.useMutation({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onSuccess: (data: any) => {
      refetchMatches();
      toast.success(`עודכנו ציונים ל-${data?.updated ?? 0} התאמות! ✅`);
    },
    onError: () => toast.error("שגיאה בחישוב ציונים"),
  });

  const createAndSendMatch = (trpc.admin as any).createAndSendMatch.useMutation({
    onSuccess: (result: any, variables: { idA: number; idB: number; clickRecommendation?: { id: string; expectedRevision: number } }) => {
      setCompatResult((prev: any) => isCurrentManualPreview(prev) && prev.personA?.id === variables.idA && prev.personB?.id === variables.idB ? { ...prev, matchId: result.matchId ?? prev.matchId, matchStatus: 'proposed' } : prev);
      refetchMatches();
      refetchUnmatched();
      if (variables.clickRecommendation) {
        const sentRecommendation = variables.clickRecommendation;
        void trpcUtils.personalMatchmaking.recommendations.invalidate({ singleId: variables.idA });
        setPendingClickRecommendation(previous => previous !== null && previous.id === sentRecommendation.id
          && previous.expectedRevision === sentRecommendation.expectedRevision
          && matchesClickRecommendationPair(previous, variables.idA, variables.idB) ? null : previous);
      }
      if (result.delivery && (!result.delivery.emailA || !result.delivery.emailB)) {
        toast.warning("ההתאמה נוצרה, אבל לפחות מייל אחד לא התקבל אצל הספק. בדקי את המסירות בטאב ההתאמות.", { duration: 8000 });
      } else {
        toast.success("ההצעה נשלחה לשני הצדדים ומופיעה בטאב קיבלו התאמה 💛");
      }
    },
    onError: (err: any) => {
      const msg = err?.message || "שגיאה בשליחת ההצעה";
      toast.error(msg, { duration: 6000 });
    },
  });

  const approveMatch = trpc.matchmaking.approveMatch.useMutation({
    onSuccess: (_, vars) => {
      refetchMatches();
      // Clear the note after sending
      setHilitsNotes(prev => { const n = {...prev}; delete n[vars.matchId]; return n; });
      toast.success("ההצעה נשלחה לשני הצדדים! 💛");
    },
    onError: (err) => {
      // Show server's conflict warning (e.g. person already in active match)
      const msg = (err as any)?.message || "שגיאה בשליחת ההצעה";
      toast.error(msg, { duration: 6000 });
    },
  });

  const rejectMatch = trpc.matchmaking.rejectMatch.useMutation({
    onSuccess: () => {
      refetchMatches();
      toast.success("ההתאמה נדחתה");
    },
  });

  const createToken = trpc.invites.generate.useMutation({
    onSuccess: () => {
      refetchTokens();
      setInviteNote("");
      toast.success("טוקן חינמי נוצר!");
    },
  });

  const revokeToken = trpc.invites.generate.useMutation({ // placeholder - revoke not yet implemented
  // TODO: add revoke procedure to invites router
    onSuccess: () => {
      refetchTokens();
      toast.success("טוקן בוטל");
    },
  });

  const toggleActive = trpc.matchmaking.toggleSingleActive.useMutation({
    onSuccess: async (_data, variables) => {
      invalidateScoringPreviews();
      setSelectedSingle(null);
      setWaitingExpandedId(null);
      closeWaitingSearch();
      await Promise.all([
        refetchSingles(),
        refetchMatches(),
        refetchUnmatched(),
        refetchInactive(),
      ]);
      toast.success(variables.isActive ? "הפרופיל הופעל מחדש" : "הפרופיל הועבר ללא פעילים");
    },
    onError: (error) => toast.error(error?.message || "שגיאה בעדכון סטטוס הפרופיל"),
  });

  const releaseFromMatch = (trpc.matchmaking as any).releaseFromMatch.useMutation({
    onSuccess: () => {
      refetchMatches();
      refetchSingles();
      refetchUnmatched();
      toast.success("ההתאמה הסתיימה ושני הצדדים חזרו למאגר");
    },
    onError: (err: any) => toast.error(err?.message || "שגיאה בשחרור מהתאמה"),
  });

  const updateMatchDetailStatus = (trpc.matchmaking as any).updateMatchDetailStatus.useMutation({
    onSuccess: () => { refetchMatches(); toast.success('סטאטוס עודכן!'); },
    onError: () => toast.error('שגיאה בעדכון'),
  });

  const updateMatchOutcome = (trpc.matchmaking as any).updateMatchOutcome.useMutation({
    onSuccess: (_: unknown, vars: { matchId: number }) => {
      refetchMatches();
      setOutcomeNotes(prev => { const next = { ...prev }; delete next[vars.matchId]; return next; });
      toast.success("התוצאה נשמרה ואומתה");
    },
    onError: () => toast.error("שגיאה בשמירת התוצאה"),
  });

  const requestOutcomeFeedback = (trpc.matchmaking as any).requestOutcomeFeedback.useMutation({
    onSuccess: (_: unknown, vars: { matchId: number; side: "A" | "B" }) => {
      refetchMatches();
      toast.success(`בקשת משוב נשלחה לצד ${vars.side}`);
    },
    onError: (error: any) => toast.error(error?.message || "בקשת המשוב לא נשלחה"),
  });

  const sendMatchReminder = (trpc.matchmaking as any).sendMatchReminder.useMutation({
    onSuccess: (result: { skipped?: boolean }) => result.skipped
      ? toast.info("מוגדרת קבלת התאמות בסמס בלבד. לא נשלח מייל נוסף.")
      : toast.success("תזכורת נשלחה במייל"),
    onError: (err: any) => toast.error(err?.message || "שגיאה בשליחת תזכורת"),
  });
  const updatePhotoMutation = (trpc.matchmaking as any).updateSinglePhoto.useMutation({
    onSuccess: () => {
      toast.success('התמונה עודכנה בהצלחה!');
      setPhotoUploadSingleId(null);
      void refreshScoringData();
    },
    onError: (err: any) => toast.error('שגיאה בהעלאת התמונה: ' + err.message),
  });

  const updateSingleInline = trpc.matchmaking.updateSingleInline.useMutation({
    onSuccess: () => { closeWaitingSearch(); void refreshScoringData(); toast.success('פרטים עודכנו!'); },
    onError: (err: any) => toast.error(err?.message || 'שגיאה בעדכון'),
  });
  const toggleCoachingClient = (trpc.matchmaking as any).toggleCoachingClient.useMutation({
    onSuccess: () => { void refreshScoringData(); toast.success('עודכן!'); },
    onError: (err: any) => { console.error('[toggleCoaching]', err); toast.error('שגיאה בעדכון מלווה: ' + (err?.message || '')); },
  });
  const toggleNotBasic = (trpc.matchmaking as any).toggleNotBasic.useMutation({
    onSuccess: () => { void refreshScoringData(); toast.success('עודכן!'); },
    onError: () => toast.error('שגיאה'),
  });
  const setPersonalMatchmaking = (trpc.matchmaking as any).setPersonalMatchmaking.useMutation({
    onSuccess: () => { void refreshScoringData(); toast.success('מסלול קליק אישי עודכן'); },
    onError: (err: any) => toast.error(err?.message || 'שגיאה בעדכון קליק אישי'),
  });
  const setVipWeekly = (trpc.matchmaking as any).setVipWeekly.useMutation({
    onSuccess: () => { void refreshScoringData(); toast.success('מסלול VIP שבועי עודכן'); },
    onError: (err: any) => toast.error(err?.message || 'שגיאה בעדכון VIP'),
  });

  const refreshAfterProfileClosure = async () => {
    setSelectedSingle(null);
    setWaitingExpandedId(null);
    closeWaitingSearch();
    await Promise.all([
      refreshScoringData(),
      refetchInactive(),
    ]);
  };
  const profileById = useMemo(
    () => new Map<number, any>((singles as Array<any>).map(single => [single.id, single])),
    [singles],
  );

  const typedSingles = (singles as unknown) as Array<{
    id: number; firstName: string; lastName?: string | null; gender: string; age: number;
    city?: string | null; dnaType?: string | null; occupation?: string | null;
    isActive: boolean; createdAt: Date | number; compatibilityScore?: number | null;
    phone?: string | null; email?: string | null;
    photoUrl?: string | null; seekingGender?: string | null;
    maritalStatus?: string | null; hasChildren?: boolean | null; numberOfChildren?: number | null;
    hasKids?: boolean | null; numKids?: number | null; wantsKids?: string | null;
    wantsChildren?: string | null; about?: string | null; aboutMe?: string | null; partnerDescription?: string | null;
    height?: number | null; religiosity?: string | null; education?: string | null;
    minAgePreference?: number | null; maxAgePreference?: number | null;
    minHeightPreference?: number | null; maxHeightPreference?: number | null;
    questionnaireCompletedAt?: number | null; questionnaireToken?: string | null;
    plusStatus?: string | null; plusBillingStatus?: string | null; plusPremiumSupport?: boolean;
    boostStatus?: string | null; isCoachingClient?: boolean; isNotBasic?: boolean;
    isMatchingDifficult?: boolean; matchingDifficultyNote?: string | null;
    isPersonalMatchmaking?: boolean | null;
    locationPreference?: string | null; shomerShabbat?: boolean | null;
    religiosityPreference?: string | null; isSeed?: boolean; subscriptionStartedAt?: number | null;
    hasPets?: boolean | null; petType?: string | null; acceptsPets?: boolean | null; smokingStatus?: string | null;
  }>;

  const typedMatches = ((crmMatchIndex as unknown) as Array<{
    id: number; singleAId: number; singleBId: number; score?: number | null;
    status: string; proposedAt?: number | null; createdAt: Date | number;
    approvalTokenA?: string | null; approvalTokenB?: string | null;
    approvedByA: boolean | null; approvedByB: boolean | null;
    tokenAUsedAt?: number | null; tokenBUsedAt?: number | null;
    emailAOpenedAt?: number | null; emailBOpenedAt?: number | null;
    singleAName?: string; singleBName?: string;
    singleAReviewInterestAt?: number; singleBReviewInterestAt?: number;
    singleAGender?: string; singleBGender?: string;
    singleACity?: string; singleBCity?: string;
    singleAAge?: number; singleBAge?: number;
    singleADna?: string; singleBDna?: string;
    singleAOccupation?: string; singleBOccupation?: string;
    singleAPhone?: string | null; singleBPhone?: string | null;
    singleAPhotoUrl?: string | null; singleBPhotoUrl?: string | null;
    singleAEducation?: string | null; singleBEducation?: string | null;
    singleAHasKids?: boolean | null; singleBHasKids?: boolean | null;
    singleANumKids?: number | null; singleBNumKids?: number | null;
    singleAWantsKids?: string | null; singleBWantsKids?: string | null;
    singleAReligiosity?: string | null; singleBReligiosity?: string | null;
    singleAAbout?: string | null; singleBAbout?: string | null;
    singleAPartnerDesc?: string | null; singleBPartnerDesc?: string | null;
    singleAHeight?: number | null; singleBHeight?: number | null;
    singleAMinAge?: number | null; singleAMaxAge?: number | null;
    singleBMinAge?: number | null; singleBMaxAge?: number | null;
    scoreBreakdown?: string | null;
    savedScore?: number | null;
    scoreSource?: "current_preview" | "saved_snapshot" | "unavailable";
    scoreWarnings?: string[];
    autoExplanation?: string | null;
    notes?: string | null;
    proposalSource?: "regular" | "boost";
    isClickGold?: boolean;
    clickGoldAssignments?: ClickGoldAssignment[];
    boostInitiatorId?: number | null;
    matchedAt?: number | null;
    followUpSentAt?: number | null;
    matchDetailStatus?: string | null;
    matchWeekFollowupSentAt?: number | null;
    matchMonthFollowupSentAt?: number | null;
    singleAMaritalStatus?: string | null; singleBMaritalStatus?: string | null;
    singleAShomerShabbat?: boolean | null; singleBShomerShabbat?: boolean | null;
    singleAHasPets?: boolean | null; singleBHasPets?: boolean | null;
    singleAPetType?: string | null; singleBPetType?: string | null;
    singleAAcceptsPets?: boolean | null; singleBAcceptsPets?: boolean | null;
    singleALocationPref?: string | null; singleBLocationPref?: string | null;
    singleASmokingStatus?: string | null; singleBSmokingStatus?: string | null;
    singleASubscriptionEnd?: number | null; singleBSubscriptionEnd?: number | null;
    singleAEmail?: string | null; singleBEmail?: string | null;
    singleAIsActive?: boolean | null; singleBIsActive?: boolean | null;
    returnedToPoolAt?: number | null; contactRevealedAt?: number | null;
    approvalExpiresAt?: number | null; ownerApprovedAt?: number | null;
    singleAToken?: string | null; singleBToken?: string | null;
    outcomeFeedback?: {
      participantA?: { status: string; rating?: number | null; comment?: string | null; testimonialText?: string | null; publicityScope: string; submittedAt: number } | null;
      participantB?: { status: string; rating?: number | null; comment?: string | null; testimonialText?: string | null; publicityScope: string; submittedAt: number } | null;
      feedbackRequestA?: { requestedAt: number; mode: "manual" | "automatic" } | null;
      feedbackRequestB?: { requestedAt: number; mode: "manual" | "automatic" } | null;
      adminNote?: string | null;
      adminVerifiedAt?: number | null;
    };
  }>).map(match => (
    expandedMatchDetailsQuery.data?.id === match.id
      && !expandedMatchDetailsQuery.isFetching
      && expandedMatchDetailsQuery.dataUpdatedAt >= matchIndexUpdatedAt
      ? { ...match, ...expandedMatchDetailsQuery.data }
      : match
  ));

  const typedTokens = (tokens as unknown) as Array<{
    id: number; token: string; note?: string | null; usedAt?: number | null;
    usedByEmail?: string | null; createdAt: number; expiresAt?: number | null;
  }>;

  // Keep each CRM surface on the same availability policy as the send guard.
  // One render timestamp also prevents a row near its deadline from disagreeing
  // with another CRM list during this render.
  const matchAvailabilityNow = Date.now();
  const activeMatchSingleIds = new Set<number>(
    typedMatches
      .filter(m => isBlockingMatch(m, matchAvailabilityNow))
      .flatMap(m => [m.singleAId, m.singleBId])
  );
  type ActiveMatchBlocker = {
    matchId: number; opponentName: string; opponentId: number; daysInMatch: number;
    deadline: number | null; reason: "current_proposal" | "active_connection" | "needs_review";
    approvedByA: boolean | null; approvedByB: boolean | null; isA: boolean;
    priority: number; startedAt: number;
  };
  // The API is newest-first. Preserve its first blocking row for each profile,
  // except that a confirmed connection deliberately outranks a proposal.
  const activeMatchBySingleId = new Map<number, ActiveMatchBlocker>();
  const addActiveMatchBlocker = (singleId: number, blocker: ActiveMatchBlocker) => {
    const existing = activeMatchBySingleId.get(singleId);
    if (!existing || blocker.priority > existing.priority) {
      activeMatchBySingleId.set(singleId, blocker);
    }
  };
  typedMatches.forEach(m => {
    if (!isBlockingMatch(m, matchAvailabilityNow)) return;
    const availability = getMatchAvailability(m, matchAvailabilityNow);
    if (availability.reason !== "current_proposal" && availability.reason !== "active_connection" && availability.reason !== "needs_review") return;
    const startedAt = Number(m.matchedAt || m.contactRevealedAt || m.proposedAt || m.createdAt || 0);
    const daysInMatch = startedAt > 0 ? Math.max(0, Math.floor((matchAvailabilityNow - startedAt) / (1000 * 60 * 60 * 24))) : 0;
    const priority = availability.reason === "active_connection" ? 2 : 1;
    addActiveMatchBlocker(m.singleAId, {
      matchId: m.id, opponentName: m.singleBName || "הצד השני", opponentId: m.singleBId,
      daysInMatch, deadline: availability.deadline, reason: availability.reason,
      approvedByA: m.approvedByA, approvedByB: m.approvedByB, isA: true, priority, startedAt,
    });
    addActiveMatchBlocker(m.singleBId, {
      matchId: m.id, opponentName: m.singleAName || "הצד השני", opponentId: m.singleAId,
      daysInMatch, deadline: availability.deadline, reason: availability.reason,
      approvedByA: m.approvedByA, approvedByB: m.approvedByB, isA: false, priority, startedAt,
    });
  });

  // Helper: check if a pending match is blocked because one/both persons are in an active proposal
  const getMatchBlockedInfo = (m: { singleAId: number; singleBId: number; id: number }) => {
    if (m.id === 0) return null; // safety
    const blockedA = activeMatchBySingleId.get(m.singleAId);
    const blockedB = activeMatchBySingleId.get(m.singleBId);
    // Only block if the active match is a DIFFERENT match (not this one)
    const aBlocked = blockedA && blockedA.matchId !== m.id;
    const bBlocked = blockedB && blockedB.matchId !== m.id;
    if (!aBlocked && !bBlocked) return null;
    const blockedPersons: Array<{ name: string; opponentName: string; hoursLeft: number | null; label: string }> = [];
    if (aBlocked && blockedA) {
      const hoursLeft = blockedA.reason === "current_proposal" && blockedA.deadline
        ? Math.max(0, Math.ceil((blockedA.deadline - matchAvailabilityNow) / (1000 * 60 * 60)))
        : null;
      const label = blockedA.reason === "active_connection" ? "התאמה הדדית פעילה" : blockedA.reason === "needs_review" ? "נדרש לבדוק התאמה ללא מועד" : "הצעה ממתינה לתשובה";
      blockedPersons.push({ name: "", opponentName: blockedA.opponentName, hoursLeft, label });
    }
    if (bBlocked && blockedB) {
      const hoursLeft = blockedB.reason === "current_proposal" && blockedB.deadline
        ? Math.max(0, Math.ceil((blockedB.deadline - matchAvailabilityNow) / (1000 * 60 * 60)))
        : null;
      const label = blockedB.reason === "active_connection" ? "התאמה הדדית פעילה" : blockedB.reason === "needs_review" ? "נדרש לבדוק התאמה ללא מועד" : "הצעה ממתינה לתשובה";
      blockedPersons.push({ name: "", opponentName: blockedB.opponentName, hoursLeft, label });
    }
    const remainingHours = blockedPersons.flatMap(person => person.hoursLeft === null ? [] : [person.hoursLeft]);
    return { aBlocked: !!aBlocked, bBlocked: !!bBlocked, blockedPersons, maxHoursLeft: remainingHours.length ? Math.max(...remainingHours) : null };
  };
  // Map: singleId -> proposals that were actually delivered or exposed to a participant.
  const matchHistoryBySingleId = new Map<number, Array<{ matchId: number; opponentName: string; status: string; score?: number | null; proposedAt?: number | null; opponentPhotoUrl?: string | null; returnedToPoolAt?: number | null; proposalSource?: "regular" | "boost"; sourceLabel: string }>>();
  typedMatches.filter(wasMatchProposalSent).forEach(m => {
    const addToHistory = (singleId: number, opponentName: string, opponentPhotoUrl: string | null | undefined) => {
      const existing = matchHistoryBySingleId.get(singleId) || [];
      existing.push({ matchId: m.id, opponentName, status: m.status, score: m.score, proposedAt: m.proposedAt as number | null, opponentPhotoUrl, returnedToPoolAt: m.returnedToPoolAt, proposalSource: m.proposalSource, sourceLabel: m.clickGoldAssignments?.some(assignment => assignment.singleId === singleId) ? "התאמת קליק זהב" : m.proposalSource === "boost" ? (m.boostInitiatorId ? (m.boostInitiatorId === singleId ? "Boost שנשלח" : "Boost שהתקבל") : "Boost · יוזם לא מתועד") : "התאמה מהילית" });
      matchHistoryBySingleId.set(singleId, existing);
    };
    addToHistory(m.singleAId, m.singleBName || "?", m.singleBPhotoUrl);
    addToHistory(m.singleBId, m.singleAName || "?", m.singleAPhotoUrl);
  });


  const activeCount = typedSingles.filter(s => s.isActive).length;
  const pendingCount = typedMatches.filter(m => m.status === "pending").length;
  const mutualYesCount = typedMatches.filter(m => hasMutualYes(m)).length;
  const activeMutualYesCount = typedMatches.filter(m => hasMutualYes(m) && !m.returnedToPoolAt).length;
  const releasedMutualYesCount = typedMatches.filter(m => hasMutualYes(m) && Boolean(m.returnedToPoolAt)).length;

  // Match sub-tab counts
  const now14daysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  // Mutual approval is historical truth. Returning to the pool changes the
  // current tracking state, but never removes the pair from the mutual-yes history.

  // Hide pending candidates only when another row is a policy-confirmed blocker.
  const isMatchBlocked = (m: any) => {
    if (m.status !== "pending") return false;
    return activeMatchSingleIds.has(m.singleAId) || activeMatchSingleIds.has(m.singleBId);
  };

  // Kept for the pending-list reference to a confirmed, unreleased connection.
  const matchedSingleIds = new Set<number>(
    typedMatches
      .filter(m => isBlockingMatch(m, matchAvailabilityNow) && getMatchAvailability(m, matchAvailabilityNow).reason === "active_connection")
      .flatMap(m => [m.singleAId, m.singleBId])
  );
  const unavailableForNewMatchIds = new Set<number>(
    typedMatches
      .filter(m => isBlockingMatch(m, matchAvailabilityNow))
      .flatMap(m => [m.singleAId, m.singleBId])
  );

  // Pending tab: only show score >= 70, hide if either person is in active match OR already matched
  const isPendingVisible = (m: any) => {
    if (m.status !== "pending") return false;
    if (isMatchBlocked(m)) return false;
    if ((m.score ?? 0) < 70) return false;
    if (matchedSingleIds.has(m.singleAId) || matchedSingleIds.has(m.singleBId)) return false;
    return true;
  };

  const matchSubCounts = {
    pending:  typedMatches.filter(m => isPendingVisible(m)).length,
    proposed: typedMatches.filter(m => isWaitingForMatchResponses(m, matchAvailabilityNow)).length,
    unsuccessful: typedMatches.filter(m => isUnsuccessfulMatch(m, matchAvailabilityNow)).length,
    mutual_yes: typedMatches.filter(m => hasMutualYes(m)).length,
    followup: typedMatches.filter(m => hasMutualYes(m)).length,
    click_gold: typedMatches.filter(m => m.isClickGold && wasMatchProposalSent(m)).length,
  };
  // Filtered matches per sub-tab
  const filterMatchByName = (m: any) => {
    if (!matchSearch.trim()) return true;
    const q = matchSearch.toLowerCase();
    return (
      (m.singleAName || "").toLowerCase().includes(q) ||
      (m.singleBName || "").toLowerCase().includes(q)
    );
  };

  const filteredMatchesBySubTab = {
    pending:  typedMatches.filter(m => isPendingVisible(m)).filter(filterMatchByName),
    proposed: typedMatches.filter(m => isWaitingForMatchResponses(m, matchAvailabilityNow)).filter(filterMatchByName),
    unsuccessful: typedMatches.filter(m => isUnsuccessfulMatch(m, matchAvailabilityNow)).filter(filterMatchByName),
    mutual_yes: typedMatches.filter(m => hasMutualYes(m)).filter(filterMatchByName),
    followup: typedMatches.filter(m => hasMutualYes(m)).filter(filterMatchByName),
    click_gold: typedMatches.filter(m => m.isClickGold && wasMatchProposalSent(m)).filter(filterMatchByName),
  };

  const advancedExclusions = buildAdvancedMatchExclusions(typedMatches, filterCompatTarget ?? undefined);
  const filterTargetProfile = filterCompatTarget === null ? undefined : profileById.get(filterCompatTarget);
  const filterTargetExactChoices = filterProfilesByName(typedSingles, filterCompatSearch);
  const filterTargetIsSuggestion = filterTargetExactChoices.length === 0;
  const filterTargetChoices = filterTargetIsSuggestion ? getProfileNameSuggestions(typedSingles, filterCompatSearch) : filterTargetExactChoices;
  const asMatchProfile = (single: typeof typedSingles[number]): MatchProfile => ({
    ...single, hasKids: single.hasKids ?? single.hasChildren, numKids: single.numKids ?? single.numberOfChildren,
    wantsKids: single.wantsKids ?? single.wantsChildren, about: single.about ?? single.aboutMe,
  });
  const comparisonProfile = (person: any): MatchProfile => {
    const current = profileById.get(person.id);
    return current ? { ...asMatchProfile(current), isPersonalMatchmaking: current.isPersonalMatchmaking ?? person.isPersonalMatchmaking } : {
      ...person, firstName: person.firstName || person.name, photoUrl: person.photo, dnaType: person.dna, occupation: person.occ,
      locationPreference: person.locationPref, minAgePreference: person.minAge, maxAgePreference: person.maxAge,
      partnerDescription: person.partnerDesc, subscriptionRenewsAt: person.subscriptionEnd,
    };
  };
  // One draft component across all pair surfaces; opening it never dispatches a match.
  const renderGoldPairActions = (idA: number, idB: number, warnings: string[] = [], compact = true) => {
    const personA = profileById.get(idA);
    const personB = profileById.get(idB);
    if (!personA || !personB || (personA.isPersonalMatchmaking !== true && personB.isPersonalMatchmaking !== true)) return null;
    return <GoldMatchMessages personA={asMatchProfile(personA)} personB={asMatchProfile(personB)} warnings={warnings} compact={compact} />;
  };
  const renderGoldHistoryActions = (matchId: number) => {
    const match = typedMatches.find(item => item.id === matchId);
    return match ? renderGoldPairActions(match.singleAId, match.singleBId) : null;
  };
  const selectCompatPersonA = (id: number | null) => {
    if (id !== null && id === manualPairRef.current.idB) { toast.error("בחר/י שני אנשים שונים"); return; }
    compatPairEdited.current = true;
    compatInitialSource.current = null;
    setPendingClickRecommendation(null);
    manualPreviewGeneration.current += 1;
    manualPairRef.current = { ...manualPairRef.current, idA: id };
    setCompatPersonA(id);
    setCompatSearchA("");
    setCompatDropdownA(false);
    setCompatResult(null);
    setCompatNarrativeLoading(false);
  };
  const selectCompatPersonB = (id: number | null) => {
    if (id !== null && id === manualPairRef.current.idA) { toast.error("בחר/י שני אנשים שונים"); return; }
    compatPairEdited.current = true;
    compatInitialSource.current = null;
    setPendingClickRecommendation(null);
    manualPreviewGeneration.current += 1;
    manualPairRef.current = { ...manualPairRef.current, idB: id };
    setCompatPersonB(id);
    setCompatSearchB("");
    setCompatDropdownB(false);
    setCompatResult(null);
    setCompatNarrativeLoading(false);
  };
  const openClickPair = (ownerId: number, candidateId: number | null = null) => {
    const owner = profileById.get(ownerId);
    if (clickNavigationId(ownerId) === null || !owner || owner.isPersonalMatchmaking !== true || candidateId === ownerId
      || (candidateId !== null && (clickNavigationId(candidateId) === null || !profileById.has(candidateId)))) {
      toast.error("לא ניתן לפתוח את הזוג לפרופיל הקליק הזה. יש לרענן את הרשימה.");
      return;
    }
    compatPairEdited.current = true;
    compatInitialSource.current = null;
    manualPreviewGeneration.current += 1;
    manualPairRef.current = { idA: ownerId, idB: candidateId };
    setCompatPersonA(ownerId); setCompatPersonB(candidateId);
    setCompatSearchA(""); setCompatSearchB("");
    setCompatDropdownA(false); setCompatDropdownB(false);
    setCompatResult(null); setCompatNarrativeLoading(false); setPendingClickRecommendation(null);
    setClickFocusedOwnerId(ownerId); setClickCandidateProfile(null);
    setClickPairOwnerId(ownerId);
    setUnmatchedView("personalMatchmaking"); setActiveTab("unmatched");
    window.setTimeout(() => document.getElementById(`click-pair-${ownerId}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  };
  const openClickRecommendationPair = (ownerId: number, ownerName: string, recommendation: PersonalRecommendationView, prepareForSend: boolean) => {
    if (clickNavigationId(ownerId) === null || profileById.get(ownerId)?.isPersonalMatchmaking !== true
      || clickNavigationId(recommendation.candidateSingleId) === null || !profileById.has(recommendation.candidateSingleId)
      || recommendation.singleId !== ownerId || recommendation.candidateSingleId === ownerId
      || recommendation.status !== "recommended") {
      toast.error("ההמלצה אינה שייכת לפרופיל הנוכחי. יש לרענן את ההמלצות.");
      return;
    }
    if (prepareForSend && !recommendation.available) {
      toast.error(recommendation.availabilityReason || "ההמלצה אינה זמינה לשליחה כרגע.");
      return;
    }
    // Atomic selection avoids intermediate pairs and fences all previous checks.
    // Opening or preparing never runs a check, saves a potential, or sends.
    compatPairEdited.current = true;
    compatInitialSource.current = null;
    manualPreviewGeneration.current += 1;
    manualPairRef.current = { idA: ownerId, idB: recommendation.candidateSingleId };
    setCompatPersonA(ownerId);
    setCompatPersonB(recommendation.candidateSingleId);
    setCompatSearchA("");
    setCompatSearchB("");
    setCompatDropdownA(false);
    setCompatDropdownB(false);
    setCompatResult(null);
    setCompatNarrativeLoading(false);
    setPendingClickRecommendation(prepareForSend && !recommendation.generated ? {
      id: recommendation.id,
      expectedRevision: recommendation.revision,
      singleId: ownerId,
      candidateSingleId: recommendation.candidateSingleId,
      candidateName: recommendation.candidateName,
      ownerName,
      clickNarrative: recommendation.clickNarrative,
      otherNarrative: recommendation.otherNarrative,
      available: recommendation.available,
      availabilityReason: recommendation.availabilityReason,
    } : null);
    setClickFocusedOwnerId(ownerId); setClickCandidateProfile(null);
    setClickPairOwnerId(ownerId);
    setUnmatchedView("personalMatchmaking"); setActiveTab("unmatched");
    window.setTimeout(() => document.getElementById(`click-pair-${ownerId}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  };
  const openClickCandidateProfile = (ownerId: number, candidateId: number) => {
    if (clickNavigationId(ownerId) === null || clickNavigationId(candidateId) === null || ownerId === candidateId
      || profileById.get(ownerId)?.isPersonalMatchmaking !== true || !profileById.has(candidateId)) {
      toast.error("לא ניתן לפתוח את הפרופיל הזה. יש לרענן את הרשימה."); return;
    }
    setClickFocusedOwnerId(ownerId);
    setClickCandidateProfile({ ownerId, candidateId });
    window.setTimeout(() => document.getElementById(`click-candidate-profile-${ownerId}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  };
  // The selected owner remains reachable even after a queue refresh or when a
  // purchase points to a member outside the currently filtered/paginated queue.
  const focusedClickProfile = clickFocusedOwnerId === null ? undefined : profileById.get(clickFocusedOwnerId);
  const clickWaitingMembers = unmatchedView === "personalMatchmaking" && focusedClickProfile?.isPersonalMatchmaking === true
    && !singlesWithoutMatches.some((single: any) => single.id === focusedClickProfile.id)
    ? [{ ...focusedClickProfile, waitingDays: 0, matchHistory: [], isFocusedClickMember: true }, ...singlesWithoutMatches]
    : singlesWithoutMatches;
  useEffect(() => {
    // A November queue link may nominate only person A. The existing
    // compatibility workflow still requires staff to choose person B and press
    // its explicit check/send controls; this never runs a comparison or a send.
    if (loading || !user || user.role !== "admin") return;
    if (activeTab !== "compatibility" || selectedSingle === null || compatPersonA === selectedSingle) return;
    if (compatPairEdited.current || compatInitialSource.current !== selectedSingle || compatPersonA !== null) return;
    if (!allSinglesForCompat.some(single => single.id === selectedSingle)) return;
    if (manualPairRef.current.idB === selectedSingle) return;
    compatInitialSource.current = null;
    manualPreviewGeneration.current += 1;
    manualPairRef.current = { ...manualPairRef.current, idA: selectedSingle };
    setPendingClickRecommendation(null);
    setCompatPersonA(selectedSingle);
    setCompatSearchA("");
    setCompatDropdownA(false);
    setCompatResult(null);
    setCompatNarrativeLoading(false);
  }, [loading, user?.role, activeTab, allSinglesForCompat, compatPersonA, selectedSingle]);

  // All hooks must run before either auth branch returns, including the
  // November deep-link effect. Otherwise loading -> admin adds a hook (React310).
  if (loading) {
    return <div className="min-h-screen bg-[#f0eadc] flex items-center justify-center" dir="rtl"><div className="text-[#191265]">טוענת...</div></div>;
  }

  if (!user || user.role !== "admin") {
    return (
      <div className="min-h-screen bg-[#191265] flex items-center justify-center" dir="rtl">
        <div className="text-center bg-white rounded-3xl p-10 shadow-2xl max-w-sm mx-4">
          <div className="text-5xl mb-4">🔐</div>
          <h1 className="text-2xl font-black text-[#191265] mb-2">ניהול מאגר</h1>
          <a href="/team/login" className="block bg-[#191265] text-white font-bold text-lg px-8 py-4 rounded-2xl text-center mt-4">כניסת צוות</a>
          <a href={getLoginUrl()} className="block text-[#727272] text-sm mt-3 underline">כניסה עם Manus</a>
        </div>
      </div>
    );
  }

  const isCurrentManualPreview = (result: any) => {
    const identity = result?.__previewIdentity;
    return Boolean(
      identity
      && identity.epoch === manualPreviewGeneration.current
      && identity.revision === scoringInputsRevision.current
      && identity.signature === scoringInputsSignature
      && identity.idA === compatPersonA
      && identity.idB === compatPersonB
      && manualPairRef.current.idA === compatPersonA
      && manualPairRef.current.idB === compatPersonB
      && result.personA?.id === compatPersonA
      && result.personB?.id === compatPersonB
    );
  };
  const displayedCompatResult = isCurrentManualPreview(compatResult) ? compatResult : null;
  const isCurrentAdvancedPreview = (result: any, targetId: number | null, candidateId: number) => {
    const identity = result?.__previewIdentity;
    return Boolean(
      identity
      // Request generations fence late replies, not already accepted scores.
      // A new batch for remaining candidates must preserve valid earlier results.
      && identity.revision === scoringInputsRevision.current
      && identity.signature === scoringInputsSignature
      && identity.targetId === targetId
      && identity.candidateId === candidateId
      && filterTargetRef.current === targetId
    );
  };
  const freshFilterCompatResult = Object.fromEntries(
    Object.entries(filterCompatResult).filter(([candidateId, result]) => (
      isCurrentAdvancedPreview(result, filterCompatTarget, Number(candidateId))
    ))
  ) as Record<number, any>;
  const selectFilterTarget = (single: typeof typedSingles[number]) => {
    batchGeneration.current += 1;
    filterTargetRef.current = single.id;
    setFilterCompatTarget(single.id);
    setFilterCompatSearch(`${single.firstName} ${single.lastName || ""}`.trim());
    setFilterCompatDropdown(false); setFilterCompatResult({});
    applyPreferredSearchFilters(single);
  };
  const checkOneVisible = async (candidateId: number) => {
    if (!filterCompatTarget || !matchIndexReady || !singlesHasData || singlesError) return;
    const targetId = filterCompatTarget;
    const generation = batchGeneration.current;
    const revision = scoringInputsRevision.current;
    const signature = scoringInputsSignature;
    try {
      // This explicit per-pair button also serves as "detailed explanation".
      // Batch ranking remains narrative-free; retain detail only on request.
      const data = await checkCompatForFilter.mutateAsync({ idA: targetId, idB: candidateId, includeNarrative: true });
      if (generation === batchGeneration.current && revision === scoringInputsRevision.current && signature === scoringInputsSignature && filterTargetRef.current === targetId) {
        setFilterCompatResult(prev => ({ ...prev, [candidateId]: { ...data, __previewIdentity: { generation, revision, signature, targetId, candidateId } } }));
      }
    } catch {
      if (generation === batchGeneration.current) toast.error("בדיקת ההתאמה לא הושלמה. אפשר לנסות שוב; לא נשלחה התאמה.");
    }
  };
  const checkAllVisible = async (candidates: typeof typedSingles) => {
    if (!filterCompatTarget || !matchIndexReady || !singlesHasData || singlesError || batchProgress || checkCompatForFilter.isPending) return;
    const targetId = filterCompatTarget;
    const revision = scoringInputsRevision.current;
    const signature = scoringInputsSignature;
    const queue = candidates.filter(single => !freshFilterCompatResult[single.id]);
    if (!queue.length) return;
    const generation = ++batchGeneration.current;
    const collected: Record<number, any> = {};
    setBatchProgress({ done: 0, total: queue.length, failed: 0 });
    try {
      // One batched deterministic ranking request, no narrative calls per candidate.
      for (let offset = 0; offset < queue.length; offset += 2000) {
        if (generation !== batchGeneration.current) return;
        const response = await rankForFilter.mutateAsync({ targetId, candidateIds: queue.slice(offset, offset + 2000).map(single => single.id) });
        if (generation !== batchGeneration.current || revision !== scoringInputsRevision.current || signature !== scoringInputsSignature || filterTargetRef.current !== targetId) return;
        for (const result of response.results) collected[result.id] = { ...result, __previewIdentity: { generation, revision, signature, targetId, candidateId: result.id } };
        for (const id of response.excludedIds) collected[id] = { alreadySent: true, excluded: true, __previewIdentity: { generation, revision, signature, targetId, candidateId: id } };
        setBatchProgress({ done: Math.min(queue.length, offset + 2000), total: queue.length, failed: 0 });
      }
      if (generation !== batchGeneration.current || revision !== scoringInputsRevision.current || signature !== scoringInputsSignature || filterTargetRef.current !== targetId) return;
      setFilterCompatResult(prev => ({ ...prev, ...collected }));
      setFilterVisibleLimit(10);
      toast.success("ההתאמות דורגו. מוצגות 10 הראשונות; לא נשלחה אף התאמה.");
    } catch {
      if (generation === batchGeneration.current) toast.error("הדירוג לא הושלם. אפשר לנסות שוב; לא נשלחה אף התאמה.");
    } finally {
      if (generation === batchGeneration.current) setBatchProgress(null);
    }
  };

  const baseUrl = window.location.origin;

  // The existing hide toggle now means unavailable for a new match, including
  // a confirmed connection and excluding expired, returned, ended, or unsent rows.
  const proposedSingleIds = unavailableForNewMatchIds;

  // Filter singles by search query and optionally hide those already in active proposals
  const filteredSingles = typedSingles
    .filter(s => {
      if (hideProposed && proposedSingleIds.has(s.id)) return false;
      if (showOnlyUpdatedThisMonth) {
        const updAt = (s as any).updatedAt;
        if (!updAt) return false;
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
        if (updAt < startOfMonth) return false;
      }
      if (!singlesSearch.trim()) return true;
      const q = singlesSearch.toLowerCase();
      const fullName = `${s.firstName} ${s.lastName || ""}`.toLowerCase();
      return fullName.includes(q) ||
        (s.email || "").toLowerCase().includes(q) ||
        (s.phone || "").includes(q) ||
        (s.city || "").toLowerCase().includes(q);
    });

  const renderWaitingQueueReturn = () => waitingSearchOriginId !== null ? (
    <div className="fixed bottom-4 left-4 right-4 z-30 mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 rounded-xl border border-[#191265]/15 bg-[#fffdf7] p-3 shadow-lg" dir="rtl" aria-label="חזרה לתור הטיפול">
      <p className="text-xs text-[#191265]">המקום שלך ברשימת הממתינים והפרופיל הפתוח נשמרו.</p>
      <button type="button" onClick={returnToWaitingQueue} className="rounded-lg bg-[#191265] px-4 py-2 text-sm font-bold text-white">חזרה לממתינים להתאמה</button>
    </div>
  ) : null;

  const renderAdvancedSearch = (embedded = false) => {
          // Keep the workspace and editable filters mounted while either query
          // loads/fails. Never turn an unverified availability index or a failed
          // profile request into an empty (or unsafe) candidate search.
          const searchDataReady = matchIndexReady && singlesHasData && !singlesError;
          const searchDataError = matchIndexError || singlesError;
          const allSinglesForFilter = searchDataReady ? typedSingles : [];
          const eligibleFilterResults = allSinglesForFilter.filter(s => {
            if (!isAdvancedMatchCandidate(s, advancedExclusions, filterCompatTarget ?? undefined)) return false;
            if (freshFilterCompatResult[s.id]?.alreadySent) return false;
            if (filterGender && s.gender !== filterGender) return false;
            if (filterMinAge && s.age < parseInt(filterMinAge)) return false;
            if (filterMaxAge && s.age > parseInt(filterMaxAge)) return false;
            if (!matchesAdvancedMatchSearchFilters(s, {
              shabbatOnly: filterShabbatOnly, regions: filterRegions, city: filterCity,
            })) return false;
            if (filterReligiosity && s.religiosity !== filterReligiosity) return false;
            if (filterDna && s.dnaType !== filterDna) return false;
            if (filterMinHeight && (!(s as any).height || (s as any).height < parseInt(filterMinHeight))) return false;
            if (filterMaxHeight && (!(s as any).height || (s as any).height > parseInt(filterMaxHeight))) return false;
            if (filterMaritalStatus && (s as any).maritalStatus !== filterMaritalStatus) return false;
            if (filterWantsKids && (s.wantsKids ?? s.wantsChildren) !== filterWantsKids) return false;
            if (filterHasKids === "yes" && !(s.hasKids ?? s.hasChildren)) return false;
            if (filterHasKids === "no" && (s.hasKids ?? s.hasChildren)) return false;
            return true;
          });
          const filteredResultsRaw = filterProfilesByName(eligibleFilterResults, filterName);
          const candidateNameSuggestions = filteredResultsRaw.length === 0 ? getProfileNameSuggestions(eligibleFilterResults, filterName) : [];
          const filteredResults = filterCompatTarget
            ? [...filteredResultsRaw].sort((a, b) => {
                const scoreA = freshFilterCompatResult[a.id]?.score ?? -1;
                const scoreB = freshFilterCompatResult[b.id]?.score ?? -1;
                return scoreB - scoreA;
              })
            : filteredResultsRaw;

          return (
            <div className={`space-y-4 ${waitingSearchOriginId != null ? "pb-28" : ""}`} data-advanced-workspace={embedded ? "waiting" : "standalone"}>
              {!embedded && renderWaitingQueueReturn()}
              {/* Filter panel */}
              <div className="bg-white rounded-2xl shadow-sm p-3" dir="rtl" data-advanced-search-compact>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="font-black text-[#191265] text-lg">{embedded ? "חיפוש מתקדם עבור הפרופיל הזה" : "🔎 חיפוש מתקדם לפי פרמטרים"}</h3><button type="button" onClick={() => embedded && clickAdvancedOwnerId !== null ? openClickPair(clickAdvancedOwnerId) : setActiveTab("compatibility")} className="min-h-11 rounded-lg border border-[#191265]/20 px-3 py-2 text-xs font-bold text-[#191265]">{embedded ? "בחירת אדם לבדיקת זוג" : "בדיקת התאמה בין שני אנשים"}</button></div>
                <p className="mb-2 text-xs text-[#727272]">בבחירת פרופיל, המגדר והגובה המינימלי מתמלאים לפי ההעדפות שלו. טווח הגיל מורחב בשנתיים לכל צד, מגיל 18. אפשר לשנות את כל המסננים לפני החיפוש.</p>
                <div className="grid grid-cols-2 lg:grid-cols-4 items-start gap-x-2 gap-y-2 mb-2 [&>div]:min-w-0 [&_input:not([type=checkbox])]:min-h-11 [&_select]:min-h-11">
                  {/* Name */}
                  <div>
                    <label htmlFor="advanced-filter-name" className="block text-xs text-[#727272] mb-1">שם</label>
                    <input id="advanced-filter-name" type="text" value={filterName} onChange={e => setFilterName(e.target.value)}
                      placeholder="חיפוש לפי שם..."
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]" />
                  </div>
                  {/* Gender */}
                  <div>
                    <label htmlFor="advanced-filter-gender" className="block text-xs text-[#727272] mb-1">מגדר</label>
                    <select id="advanced-filter-gender" value={filterGender} onChange={e => setFilterGender(e.target.value)}
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]">
                      <option value="">הכל</option>
                      <option value="male">גבר</option>
                      <option value="female">אישה</option>
                    </select>
                  </div>
                  {/* Compact ranges: independent values within one field. */}
                  <fieldset className="min-w-0" data-advanced-range="age">
                    <legend className="mb-1 text-xs text-[#727272]">טווח גיל</legend>
                    <div className="flex min-h-11 items-center overflow-hidden rounded-lg border border-[#e9e8e8] focus-within:border-[#191265] focus-within:ring-1 focus-within:ring-[#191265]">
                      <label htmlFor="advanced-filter-min-age" className="sr-only">גיל מינימלי</label>
                      <input id="advanced-filter-min-age" type="number" value={filterMinAge} onChange={e => setFilterMinAge(e.target.value)}
                        placeholder="מ-" min={18} max={120}
                        className="min-h-11 w-1/2 min-w-0 bg-transparent px-2 py-2 text-sm text-[#191265] focus:outline-none" />
                      <span aria-hidden="true" className="text-xs text-[#727272]">–</span>
                      <label htmlFor="advanced-filter-max-age" className="sr-only">גיל מקסימלי</label>
                      <input id="advanced-filter-max-age" type="number" value={filterMaxAge} onChange={e => setFilterMaxAge(e.target.value)}
                        placeholder="עד-" min={18} max={120}
                        className="min-h-11 w-1/2 min-w-0 bg-transparent px-2 py-2 text-sm text-[#191265] focus:outline-none" />
                    </div>
                  </fieldset>
                  <fieldset className="min-w-0" data-advanced-range="height">
                    <legend className="mb-1 text-xs text-[#727272]">גובה (ס״מ)</legend>
                    <div className="flex min-h-11 items-center overflow-hidden rounded-lg border border-[#e9e8e8] focus-within:border-[#191265] focus-within:ring-1 focus-within:ring-[#191265]">
                      <label htmlFor="advanced-filter-min-height" className="sr-only">גובה מינימלי (ס״מ)</label>
                      <input id="advanced-filter-min-height" type="number" value={filterMinHeight} onChange={e => setFilterMinHeight(e.target.value)} placeholder="מ-"
                        className="min-h-11 w-1/2 min-w-0 bg-transparent px-2 py-2 text-sm text-[#191265] focus:outline-none" />
                      <span aria-hidden="true" className="text-xs text-[#727272]">–</span>
                      <label htmlFor="advanced-filter-max-height" className="sr-only">גובה מקסימלי (ס״מ)</label>
                      <input id="advanced-filter-max-height" type="number" value={filterMaxHeight} onChange={e => setFilterMaxHeight(e.target.value)} placeholder="עד-"
                        className="min-h-11 w-1/2 min-w-0 bg-transparent px-2 py-2 text-sm text-[#191265] focus:outline-none" />
                    </div>
                  </fieldset>
                  {/* City */}
                  <div>
                    <label htmlFor="advanced-filter-city" className="block text-xs text-[#727272] mb-1">עיר (אופציונלי)</label>
                    <input id="advanced-filter-city" type="text" value={filterCity} onChange={e => setFilterCity(e.target.value)}
                      placeholder="שם עיר, למשל תל אביב"
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]" />
                  </div>
                  {/* Religiosity */}
                  <div>
                    <label htmlFor="advanced-filter-religiosity" className="block text-xs text-[#727272] mb-1">רמה דתית</label>
                    <select id="advanced-filter-religiosity" value={filterReligiosity} onChange={e => setFilterReligiosity(e.target.value)}
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]">
                      <option value="">הכל</option>
                      {Object.entries(RELIGIOSITY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div>
                    <span className="block text-xs text-[#727272] mb-1">שמירת שבת</span>
                    <label htmlFor="advanced-filter-shabbat" className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm text-[#191265] ${filterShabbatOnly ? "border-[#191265] bg-violet-50" : "border-[#e9e8e8]"}`}>
                      <input id="advanced-filter-shabbat" type="checkbox" checked={filterShabbatOnly} onChange={event => setFilterShabbatOnly(event.target.checked)} className="size-4 accent-[#191265]" />
                      שומרי שבת בלבד
                    </label>
                  </div>
                  {/* DNA type */}
                  <div>
                    <label htmlFor="advanced-filter-dna" className="block text-xs text-[#727272] mb-1">סוג DNA</label>
                    <select id="advanced-filter-dna" value={filterDna} onChange={e => setFilterDna(e.target.value)}
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]">
                      <option value="">הכל</option>
                      {Object.entries(DNA_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  {/* Marital Status */}
                  <div>
                    <label htmlFor="advanced-filter-marital-status" className="block text-xs text-[#727272] mb-1">מצב משפחתי</label>
                    <select id="advanced-filter-marital-status" value={filterMaritalStatus} onChange={e => setFilterMaritalStatus(e.target.value)}
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]">
                      <option value="">הכל</option>
                      {Object.entries(MARITAL_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  {/* Wants Kids */}
                  <div>
                    <label htmlFor="advanced-filter-wants-kids" className="block text-xs text-[#727272] mb-1">רוצה ילדים</label>
                    <select id="advanced-filter-wants-kids" value={filterWantsKids} onChange={e => setFilterWantsKids(e.target.value)}
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]">
                      <option value="">הכל</option>
                      <option value="yes">כן</option>
                      <option value="no">לא</option>
                      <option value="maybe">אולי</option>
                      <option value="open">פתוח/ה</option>
                    </select>
                  </div>
                  {/* Has Kids */}
                  <div>
                    <label htmlFor="advanced-filter-has-kids" className="block text-xs text-[#727272] mb-1">יש ילדים</label>
                    <select id="advanced-filter-has-kids" value={filterHasKids} onChange={e => setFilterHasKids(e.target.value)}
                      className="w-full border border-[#e9e8e8] rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]">
                      <option value="">הכל</option>
                      <option value="yes">כן, יש ילדים</option>
                      <option value="no">לא, אין ילדים</option>
                    </select>
                  </div>
                  {/* Compare with person */}
                  {!embedded && <div>
                    <label htmlFor="advanced-filter-target" className="block text-xs text-[#727272] mb-1">בדוק התאמה מול (אופציונלי)</label>
                    <div className="relative">
                      <input id="advanced-filter-target" type="text" disabled={!!batchProgress} value={filterCompatSearch}
                        onChange={e => { setFilterCompatSearch(e.target.value); setFilterCompatDropdown(true); }}
                        onFocus={() => setFilterCompatDropdown(true)}
                        placeholder="הקלד שם לחיפוש..."
                        className="w-full border border-[#e9e8e8] rounded-lg pr-3 pl-11 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265]" />
                      {filterCompatTarget && (
                        <button type="button" aria-label="ניקוי פרופיל החיפוש" disabled={!!batchProgress} onClick={() => { setFilterCompatTarget(null); setFilterCompatSearch(""); setFilterCompatResult({}); }}
                          className="absolute left-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[#727272] hover:text-red-500">
                          <X size={14} />
                        </button>
                      )}
                      {filterCompatDropdown && filterCompatSearch && (
                        <div className="absolute z-50 top-full mt-1 w-full bg-white border border-[#e9e8e8] rounded-xl shadow-lg max-h-48 overflow-y-auto">
                          {filterTargetIsSuggestion && <p className="px-4 py-2 text-xs text-[#727272]" data-profile-name-suggestions="target">{filterTargetChoices.length ? "לא נמצא שם תואם. שמות דומים לבדיקה ובחירה:" : "לא נמצא שם תואם. אפשר לחפש גם לפי השם הפרטי."}</p>}
                          {filterTargetChoices.slice(0, filterTargetVisibleLimit).map(s => (
                            <button key={s.id} disabled={!!batchProgress} onClick={() => selectFilterTarget(s)}
                              className={`w-full text-right px-4 py-2 text-sm ${s.isCoachingClient ? "hover:bg-pink-100" : "hover:bg-[#f0eadc]"} text-[#191265] ${profileStaffSurface(s)}`} data-crm-profile-row={s.id}>
                              <div className="flex gap-3 items-center">
                                <span className="shrink-0">{s.photoUrl ? <img src={s.photoUrl} alt="" loading="lazy" className="w-10 h-10 rounded-lg object-cover" /> : <span className="text-xs">אין תמונה</span>}</span>
                                <span className="min-w-0"><b>{s.firstName} {s.lastName}</b> · {displayAge(s.age)} · {s.city}
                                  <ProfileStaffMarkers profile={s} compact /><span className="block text-[11px] text-[#727272]">גיל רצוי {preferenceRange(s.minAgePreference, s.maxAgePreference)} · {s.education ? EDUCATION_LABELS[s.education] || s.education : "השכלה לא צוינה"} · {s.religiosity ? RELIGIOSITY_LABELS[s.religiosity] || s.religiosity : "רמה דתית לא צוינה"}</span>
                                </span>
                              </div>
                            </button>
                          ))}
                          {filterTargetChoices.length > filterTargetVisibleLimit && <button type="button" disabled={!!batchProgress} onClick={() => setFilterTargetVisibleLimit(limit => limit + 10)} className="w-full border-t px-4 py-2 text-xs font-bold text-[#191265]">עוד שמות · מוצגים {filterTargetVisibleLimit} מתוך {filterTargetChoices.length}</button>}
                        </div>
                      )}
                    </div>
                    {filterCompatTarget && (
                      <div className={`text-xs text-[#191265] mt-1 font-semibold rounded-lg p-2 flex flex-wrap items-center gap-2 ${profileStaffSurface(filterTargetProfile)}`}>בדיקת התאמה מול: {filterTargetProfile?.firstName} {filterTargetProfile?.lastName}<ProfileStaffMarkers profile={filterTargetProfile} compact /></div>
                    )}
                  </div>}
                  <fieldset className="col-span-full min-w-0" aria-describedby="advanced-regions-help">
                    <legend className="mb-1 text-xs text-[#727272]">אזורי מגורים</legend>
                    <div className="flex flex-wrap gap-2">
                      {ISRAELI_SEARCH_REGIONS.map(region => <label key={region.id} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm text-[#191265] ${filterRegions.includes(region.id) ? "border-[#191265] bg-violet-50" : "border-[#e9e8e8]"}`}>
                        <input type="checkbox" checked={filterRegions.includes(region.id)} onChange={() => setFilterRegions(current => current.includes(region.id) ? current.filter(id => id !== region.id) : [...current, region.id])} className="size-4 accent-[#191265]" />
                        {region.label}
                      </label>)}
                    </div>
                    <p id="advanced-regions-help" className="mt-1 text-[11px] text-[#727272]">אפשר לסמן כמה אזורים יחד; ללא סימון מוצגים כל האזורים. המרכז כולל את השרון, השפלה, ירושלים ויהודה ושומרון. החלוקה לפי מחוזות היישובים, לא זמן נסיעה. יישוב שלא זוהה לא יוצג כשנבחר סינון אזורים.</p>
                  </fieldset>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button type="button" onClick={() => { batchGeneration.current += 1; setBatchProgress(null); setFilterVisibleLimit(10); setFilterGender(""); setFilterMinAge(""); setFilterMaxAge(""); setFilterCity(""); setFilterReligiosity(""); setFilterDna(""); setFilterName(""); if (!embedded) { setFilterCompatTarget(null); setFilterCompatSearch(""); } setFilterCompatResult({}); setFilterMinHeight(""); setFilterMaxHeight(""); setFilterMaritalStatus(""); setFilterWantsKids(""); setFilterHasKids(""); setFilterShabbatOnly(false); setFilterRegions([]); }}
                    className="min-h-11 px-2 text-xs text-[#727272] underline">נקה הכל</button>
                  {embedded && <button type="button" onClick={closeWaitingSearch} className="text-xs underline text-[#191265]">סגור חיפוש</button>}
                  <span className="text-sm font-bold text-[#191265]">{searchDataReady ? `${filteredResults.length} תוצאות · מוצגות ${Math.min(filterVisibleLimit, filteredResults.length)}` : searchDataError ? "נתוני החיפוש לא נטענו" : "טוענת את נתוני החיפוש…"}</span>
                  {filterCompatTarget && (
                    <button
                      onClick={() => void checkAllVisible(filteredResults)}
                      disabled={!searchDataReady || !!batchProgress || checkCompatForFilter.isPending || !filteredResults.some(single => !freshFilterCompatResult[single.id]) || advancedExclusions.unavailableIds.has(filterCompatTarget!)}
                      className="text-xs bg-[#191265] text-white font-bold px-4 py-1.5 rounded-full hover:bg-[#191265]/80 transition-colors"
                    >
                      {batchProgress ? `מדרג ${batchProgress.total} התאמות…` : `דרג התאמה לכולם (${filteredResults.filter(s => !freshFilterCompatResult[s.id]).length})`}
                    </button>
                  )}
                </div>
              </div>

              {!embedded && filterTargetProfile && (
                <section className="rounded-2xl border-2 border-[#191265]/25 bg-white p-4 shadow-sm" aria-label="הפרופיל שעבורו מחפשים התאמה">
                  <div className="flex justify-between items-center gap-2 mb-3">
                    <h3 className="font-black text-[#191265]">מחפשים התאמה עבור</h3>
                    {advancedExclusions.unavailableIds.has(filterTargetProfile.id) && <span className="text-xs font-bold text-red-700">קיימת התאמה פעילה. אין לשלוח התאמה חדשה.</span>}
                  </div>
                  <MatchProfileCard profile={asMatchProfile(filterTargetProfile)} horizontal onPhoto={setLightboxUrl} sentCount={matchHistoryBySingleId.get(filterTargetProfile.id)?.length || 0} />
                  <details className="mt-3 rounded-xl border border-[#191265]/10 p-3">
                    <summary className="cursor-pointer text-sm font-bold text-[#191265]">התאמות שכבר נשלחו ({matchHistoryBySingleId.get(filterTargetProfile.id)?.length || 0})</summary>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(matchHistoryBySingleId.get(filterTargetProfile.id) || []).map(history => <div key={history.matchId} className="rounded-lg bg-[#f8f6f0] px-3 py-2 text-xs text-[#191265]">
                        <b>{history.opponentName}</b> · {MATCH_STATUS_CONFIG[history.status]?.label || history.status} · {history.sourceLabel}
                        {history.proposedAt ? <span className="block text-[#727272]">{new Date(history.proposedAt).toLocaleDateString("he-IL")}</span> : null}
                        {renderGoldHistoryActions(history.matchId)}
                      </div>)}
                      {!matchHistoryBySingleId.get(filterTargetProfile.id)?.length && <p className="text-xs text-[#727272]">עדיין לא תועדה שליחת התאמה.</p>}
                    </div>
                  </details>
                </section>
              )}
              <p className="text-xs text-[#727272]">הרשימה מציגה רק פרופילים זמינים; התאמות פעילות ומי שכבר נשלחה איתו הצעה מוסתרים. בדיקת התאמה אינה שולחת דבר.</p>
              {embedded && <p className="text-xs text-[#191265]">בחרי מסננים ואז לחצי ״דרג התאמה לכולם״. הדירוג מחשב את כל המועמדים ומציג את 10 הגבוהים ביותר; ״עוד 5״ אינו מחשב מחדש.</p>}
              <p className="text-xs text-[#727272]">{filterCompatTarget && filteredResults.every(single => Boolean(freshFilterCompatResult[single.id])) ? "הרשימה ממוינת לפי הציון של כל המועמדים בחיפוש, מהגבוה לנמוך." : "אפשר לדרג את כל המועמדים בבקשה מהירה אחת. הסבר מפורט נבדק רק לפי דרישה."}</p>
              {/* Results */}
              {!searchDataReady ? (
                <div className="rounded-2xl border border-[#191265]/15 bg-white p-6 text-center shadow-sm" role={searchDataError ? "alert" : "status"}>
                  <p className="font-bold text-[#191265]">{singlesError ? "לא ניתן לטעון את הפרופילים כרגע." : matchIndexError ? "לא ניתן לבדוק זמינות והיסטוריית התאמות כרגע." : "טוענת פרופילים ובודקת התאמות והיסטוריה…"}</p>
                  <p className="mt-1 text-sm text-[#727272]">אפשר לערוך את המסננים. תוצאות ודירוג יוצגו רק לאחר טעינת הפרופילים ונתוני הזמינות; המסננים נשמרים בניסיון נוסף.</p>
                  {searchDataError && <button type="button" onClick={() => { void refetchSingles(); void refetchMatches(); }} className="mt-3 rounded-lg border border-[#191265]/20 px-3 py-1.5 text-xs font-bold text-[#191265]">נסי שוב</button>}
                </div>
              ) : filteredResults.length === 0 ? (
                <div className="bg-white rounded-xl p-8 text-center text-[#727272]">
                  <div className="text-4xl mb-2">🔍</div>
                  <p>לא נמצאו תוצאות לפי השם והמסננים הנוכחיים.</p>
                  {candidateNameSuggestions.length > 0 && <div className="mt-3" data-profile-name-suggestions="candidates"><p className="text-xs">שמות דומים לבדיקה. הבחירה תשנה רק את חיפוש השם:</p><div className="mt-2 flex flex-wrap justify-center gap-2">{candidateNameSuggestions.map(single => <button type="button" key={single.id} onClick={() => setFilterName(`${single.firstName} ${single.lastName || ""}`.trim())} className={`rounded-lg border border-[#191265]/20 px-3 py-2 text-xs font-bold text-[#191265] ${profileStaffSurface(single)}`}>{single.firstName} {single.lastName} · {displayAge(single.age)} · {single.city}<ProfileStaffMarkers profile={single} compact /></button>)}</div></div>}
                  {filterName && <button type="button" onClick={() => setFilterName("")} className="mt-3 text-xs underline text-[#191265]">ניקוי השם בלבד, בלי לשנות את שאר המסננים</button>}
                </div>
              ) : (
                filteredResults.slice(0, filterVisibleLimit).map(single => {
                  const compatData = freshFilterCompatResult[single.id];
                  const compatibilityWarnings = getCompatibilityWarnings(compatData);
                  const canOverrideCriteria = compatData?.hasHardBlock === true && compatData?.canOverrideCriteria === true;
                  const hasNonOverridableBlock = compatData?.hasHardBlock === true && compatData?.canOverrideCriteria !== true;
                  const scoreColor = compatData ? (compatData.score >= 75 ? "border-green-500" : compatData.score >= 60 ? "border-amber-500" : compatData.score >= 45 ? "border-orange-400" : "border-red-300") : "border-[#191265]/20";
                  return (
                    <div key={single.id} data-crm-profile-row={single.id} className={`rounded-xl p-4 shadow-sm border-r-4 ${scoreColor} ${profileStaffSurface(single)}`}>
                      <div className="flex flex-col sm:flex-row items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {compatData && (
                              <span className={`text-sm font-black px-2.5 py-1 rounded-full ${compatData.score >= 75 ? 'bg-green-100 text-green-700' : compatData.score >= 60 ? 'bg-amber-100 text-amber-700' : compatData.score >= 45 ? 'bg-orange-100 text-orange-700' : 'bg-red-100 text-red-600'}`}>
                                {Math.round(compatData.score)}%
                              </span>
                            )}
                            {single.photoUrl && (
                              <button type="button" onClick={() => setLightboxUrl(single.photoUrl!)} title="הגדל תמונה" className="focus:outline-none">
                                <img src={single.photoUrl} alt={single.firstName} loading="lazy" decoding="async"
                                  className="w-24 h-24 rounded-xl object-cover object-[center_20%] border-2 border-[#191265]/20 hover:border-[#ffe27c] cursor-zoom-in transition-colors" />
                              </button>
                            )}
                            <span className="font-bold text-[#191265]">{single.firstName} {single.lastName || ""}</span>
                            <Badge className="text-xs bg-[#191265]/10 text-[#191265]">{GENDER_LABELS[single.gender] || single.gender}</Badge>
                            <span className="text-sm text-[#727272]">{displayAge(single.age)}</span>
                            {single.city && <span className="text-sm text-[#727272]">📍 {single.city}</span>}
                            {single.religiosity && <Badge className="text-xs bg-[#f0eadc] text-[#191265]">{RELIGIOSITY_LABELS[single.religiosity] || single.religiosity}</Badge>}
                            {single.dnaType && <Badge className="text-xs bg-[#ffe27c]/50 text-[#191265]">{DNA_LABELS[single.dnaType] || single.dnaType}</Badge>}
                            <PersonalMatchmakingBadge profile={single} />
                            <ProfileStaffMarkers profile={single} compact hidePersonalMatchmaking />
                          </div>
                          <div className="mt-3"><MatchProfileFacts profile={asMatchProfile(single)} sentCount={matchHistoryBySingleId.get(single.id)?.length || 0} /></div>
                          <div className="flex gap-3 mt-1 text-xs text-[#727272] flex-wrap">
                            {single.email && <span>✉️ {single.email}</span>}
                            {single.phone && <span>📞 {single.phone}</span>}
                            {single.height && <span>📏 {single.height} ס"מ</span>}
                            {single.maritalStatus && <span>{MARITAL_LABELS[single.maritalStatus] || single.maritalStatus}</span>}
                            {single.hasChildren != null && <span>👶 {single.hasChildren ? `יש ילדים` : "אין ילדים"}</span>}
                            {single.wantsChildren && <span>🍼 {single.wantsChildren === "yes" ? "רוצה ילדים" : single.wantsChildren === "no" ? "לא רוצה ילדים" : single.wantsChildren === "maybe" ? "אולי ילדים" : "פתוח/ה"}</span>}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0 sm:max-w-xs">
                          <ProfileMatchingDifficultyControl profile={single} compact />
                          {filterCompatTarget && filterCompatTarget !== single.id && profileById.get(filterCompatTarget)?.isPersonalMatchmaking && (
                            <ClickPotentialQuickSave key={`${filterCompatTarget}:${single.id}`} singleId={filterCompatTarget} firstName={profileById.get(filterCompatTarget)?.firstName || "פרופיל הקליק"} candidateSingleId={single.id} candidateName={[single.firstName, single.lastName].filter(Boolean).join(" ")} />
                          )}
                          {filterCompatTarget && renderGoldPairActions(filterCompatTarget, single.id, compatibilityWarnings)}
                          {embedded && clickAdvancedOwnerId === filterCompatTarget && filterCompatTarget !== null && <>
                            <button type="button" onClick={() => openClickCandidateProfile(filterCompatTarget, single.id)} className="min-h-10 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-[#191265]">פתיחת פרופיל</button>
                            <button type="button" onClick={() => openClickPair(filterCompatTarget, single.id)} className="min-h-10 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-[#191265]">בדיקת הזוג בכרטיס הקליק</button>
                          </>}
                          {filterCompatTarget && filterCompatTarget !== single.id && (
                            <button
                              onClick={() => void checkOneVisible(single.id)}
                              disabled={checkCompatForFilter.isPending || !!batchProgress || advancedExclusions.unavailableIds.has(filterCompatTarget!)}
                              className="text-xs bg-[#ffe27c] text-[#191265] font-bold px-3 py-1.5 rounded-full hover:bg-[#ffd84a] transition-colors disabled:opacity-50"
                            >
                              {checkCompatForFilter.isPending ? "..." : compatData?.narrativeDeferred ? "הסבר מפורט" : "בדוק התאמה"}
                            </button>
                          )}
                          {compatData && (
                            <div className="flex flex-col gap-1 items-end">
                              {/* Score breakdown */}
                              {compatData.breakdown && (
                                <div className="flex flex-wrap gap-1 justify-end">
                                  {Object.entries(compatData.breakdown as Record<string, number>).map(([key, val]) => {
                                    const labels: Record<string, string> = { questionnaire: "שאלון", lifeStage: "שלב חיים", dna: "DNA", practical: "מעשי", religiosity: "דתיות", education: "השכלה", cityIntelligence: "עיר" };
                                    return (
                                      <span key={key} className="text-[10px] bg-white border border-[#e9e8e8] px-1.5 py-0.5 rounded-full text-[#191265]">
                                        {labels[key] || key}: {Math.round(val as number)}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                              {compatibilityWarnings.length > 0 && (
                                <div className={`max-w-xs rounded-lg border px-2 py-1 text-right ${hasNonOverridableBlock ? "border-red-300 bg-red-50" : "border-amber-300 bg-amber-50"}`}>
                                  <p className="text-[10px] font-black text-amber-800">⚠️ חריגת קריטריונים</p>
                                  {compatibilityWarnings.map((warning: string, index: number) => (
                                    <p key={index} className="text-[10px] text-amber-700">{warning}</p>
                                  ))}
                                  <p className="mt-1 text-[10px] font-bold text-amber-800">
                                    {canOverrideCriteria ? "אפשר לשלוח לאחר אישור מפורש." : "החסימה הזו אינה ניתנת לעקיפה."}
                                  </p>
                                </div>
                              )}
                              {/* Send match button */}
                              {filterCompatTarget && filterCompatTarget !== single.id && !compatData.alreadySent && (
                                <button
                                  onClick={() => {
                                    if (!isCurrentAdvancedPreview(compatData, filterCompatTarget, single.id)) {
                                      toast.error("הנתונים השתנו. יש לדרג מחדש לפני שליחה.");
                                      return;
                                    }
                                    const warningText = compatibilityWarnings.length > 0 ? `\n\nחריגות שאושרו ידנית:\n${compatibilityWarnings.join("\n")}` : "";
                                    if (window.confirm(`לשלוח התאמה בין ${profileById.get(filterCompatTarget)?.firstName} ל-${single.firstName}?${warningText}`)) {
                                      if (compatData.matchId) {
                                        approveMatch.mutate({ matchId: compatData.matchId, hilitsNote: "", allowCriteriaOverride: canOverrideCriteria });
                                      } else {
                                        createAndSendMatch.mutate({ idA: filterCompatTarget, idB: single.id, allowCriteriaOverride: canOverrideCriteria });
                                      }
                                    }
                                  }}
                                  disabled={approveMatch.isPending || createAndSendMatch.isPending || hasNonOverridableBlock || advancedExclusions.unavailableIds.has(filterCompatTarget!)}
                                  className="text-xs bg-[#191265] text-white font-bold px-3 py-1.5 rounded-full hover:bg-[#1800ad] transition-colors disabled:opacity-50 flex items-center gap-1"
                                >
                                  <Send size={10} />
                                  {canOverrideCriteria ? "אשר חריגה ושלח" : hasNonOverridableBlock ? "חסימה שאינה ניתנת לעקיפה" : "שלח התאמה"}
                                </button>
                              )}
                              {compatData.alreadySent && (
                                <span className="text-[10px] bg-orange-100 text-orange-700 font-bold px-2 py-0.5 rounded-full">📨 כבר נשלחה</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      {compatData && filterTargetProfile && (
                        <details className="mt-4 rounded-xl border border-[#191265]/10 bg-[#faf9f5] p-3" onToggle={event => {
                          const open = event.currentTarget.open;
                          setExpandedAdvancedComparisonIds(previous => {
                            if (previous.has(single.id) === open) return previous;
                            const next = new Set(previous);
                            if (open) next.add(single.id); else next.delete(single.id);
                            return next;
                          });
                        }}>
                          <summary className="cursor-pointer text-sm font-bold text-[#191265]">השוואה זוגית · {Math.round(compatData.score)}%</summary>
                          <PairCriteriaLegend />
                          <div className="grid grid-cols-2 gap-3 mt-3">
                            {[filterTargetProfile, single].map(profile => <div key={profile.id} className={`rounded-xl p-3 ${profileStaffSurface(profile, "bg-[#f8f6f0]")}`}>
                              <MatchProfileCard profile={asMatchProfile(profile)} otherProfile={asMatchProfile(profile.id === filterTargetProfile.id ? single : filterTargetProfile)} comparison onPhoto={setLightboxUrl} sentCount={matchHistoryBySingleId.get(profile.id)?.length || 0} />
                              {expandedAdvancedComparisonIds.has(single.id) && <InternalAdminNotes singleId={profile.id} />}
                            </div>)}
                          </div>
                        </details>
                      )}
                      {typeof compatData?.narrative === "string" && compatData.narrative && <details open className="mt-3 rounded-xl border border-[#191265]/10 bg-[#faf9f5] p-3">
                        <summary className="cursor-pointer text-sm font-bold text-[#191265]">הסבר ההתאמה</summary>
                        <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-[#555]">{compatData.narrative}</p>
                      </details>}
                    </div>
                  );
                })
              )}
              {filteredResults.length > filterVisibleLimit && <button type="button" onClick={() => setFilterVisibleLimit(limit => limit + 5)} className="w-full rounded-xl border border-[#191265]/20 bg-white p-3 text-sm font-bold text-[#191265]">הצג עוד 5 התאמות ({filteredResults.length - filterVisibleLimit} נוספות)</button>}
            </div>
          );

  };

  const renderCompatibilityPanel = (clickWorkspace = false) => <>
          <CompatibilityCheckTab
            clickWorkspace={clickWorkspace}
            allSingles={allSinglesForCompat}
            compatPersonA={compatPersonA}
            setCompatPersonA={clickWorkspace ? id => { if (id !== clickPairOwnerId) { toast.error("הבדיקה כאן שייכת למנוי הקליק שבכרטיס. לבחירת זוג חופשי אפשר לעבור לבדיקה הידנית."); return; } selectCompatPersonA(id); } : selectCompatPersonA}
            compatPersonB={compatPersonB}
            setCompatPersonB={selectCompatPersonB}
            compatSearchA={compatSearchA}
            setCompatSearchA={setCompatSearchA}
            compatSearchB={compatSearchB}
            setCompatSearchB={setCompatSearchB}
            compatDropdownA={compatDropdownA}
            setCompatDropdownA={setCompatDropdownA}
            compatDropdownB={compatDropdownB}
            setCompatDropdownB={setCompatDropdownB}
            compatResult={displayedCompatResult}
            pendingClickRecommendation={matchesClickRecommendationPair(pendingClickRecommendation, compatPersonA, compatPersonB) ? pendingClickRecommendation : null}
            comparisonProfiles={[compatPersonA, compatPersonB].map(id => {
              if (id === null) return undefined;
              const current = profileById.get(id);
              const person = [displayedCompatResult?.personA, displayedCompatResult?.personB].find(person => person?.id === id);
              return current ? asMatchProfile(current) : person as MatchProfile | undefined;
            })}
            onPhoto={setLightboxUrl}
            isLoading={checkCompatMutation.isPending}
            onCheck={() => {
              if (!compatPersonA || !compatPersonB) { toast.error("יש לבחור שני אנשים"); return; }
              if (compatPersonA === compatPersonB) { toast.error("יש לבחור שני אנשים שונים"); return; }
              const idA = compatPersonA;
              const idB = compatPersonB;
              const epoch = ++manualPreviewGeneration.current;
              const revision = scoringInputsRevision.current;
              const signature = scoringInputsSignature;
              manualPairRef.current = { idA, idB };
              setCompatResult(null);
              setCompatNarrativeLoading(false);
              const stillCurrent = () => epoch === manualPreviewGeneration.current
                && revision === scoringInputsRevision.current
                && signature === scoringInputsSignature
                && manualPairRef.current.idA === idA && manualPairRef.current.idB === idB;
              checkCompatMutation.mutate({ idA, idB, includeNarrative: false }, {
                onSuccess: (data) => {
                  if (!stillCurrent()) return;
                  setCompatResult({ ...data, __previewIdentity: { epoch, revision, signature, idA, idB } });
                  setCompatNarrativeLoading(true);
                  // The deterministic result is already usable. The narrative
                  // must never hold the comparison or overwrite a changed pair.
                  checkCompatNarrativeMutation.mutate({ idA, idB, includeNarrative: true }, {
                    onSuccess: (detail) => {
                      if (!stillCurrent()) return;
                      setCompatResult((previous: any) => {
                        if (!previous || previous.__previewIdentity?.epoch !== epoch || previous.score !== detail.score
                          || previous.hasHardBlock !== detail.hasHardBlock
                          || JSON.stringify(previous.warnings) !== JSON.stringify(detail.warnings)) return previous;
                        return { ...previous, narrative: detail.narrative };
                      });
                    },
                    onError: () => { if (stillCurrent()) toast.info("הציון מוצג; הנימוק המפורט לא נטען כרגע. אפשר לבצע בדיקה נוספת."); },
                    onSettled: () => { if (stillCurrent()) setCompatNarrativeLoading(false); },
                  });
                },
              });
            }}
            onSendMatch={(allowCriteriaOverride = false) => {
              if (clickWorkspace && compatPersonA !== clickPairOwnerId) { toast.error("הזוג אינו שייך לכרטיס הקליק הנוכחי."); return; }
              if (!matchIndexReady || !isCurrentManualPreview(displayedCompatResult)) {
                toast.error("הנתונים השתנו או שהזוג הוחלף. יש לבצע בדיקת התאמה חדשה לפני שליחה.");
                return;
              }
              if (pendingClickRecommendation) {
                if (!matchesClickRecommendationPair(pendingClickRecommendation, compatPersonA, compatPersonB)
                  || !matchesClickRecommendationPair(pendingClickRecommendation, manualPairRef.current.idA, manualPairRef.current.idB)
                  || !pendingClickRecommendation.available) {
                  toast.error("הזוג או ההמלצה השתנו. יש לחזור להמלצות ולהכין מחדש.");
                  return;
                }
                // Always use the saved-recipient-aware path, including an existing pending match.
                // The server rechecks availability and revision and loads the authoritative narratives.
                createAndSendMatch.mutate({ idA: compatPersonA, idB: compatPersonB, allowCriteriaOverride,
                  clickRecommendation: { id: pendingClickRecommendation.id, expectedRevision: pendingClickRecommendation.expectedRevision } });
              } else if (displayedCompatResult?.matchId) {
                // Match record already exists — use approveMatch
                approveMatch.mutate({ matchId: displayedCompatResult.matchId, hilitsNote: "", allowCriteriaOverride }, {
                  onSuccess: () => {
                    setCompatResult((prev: any) => isCurrentManualPreview(prev) ? { ...prev, matchStatus: 'proposed' } : prev);
                  }
                });
              } else if (displayedCompatResult && compatPersonA && compatPersonB) {
                // No match record yet — create and send directly
                createAndSendMatch.mutate({ idA: compatPersonA, idB: compatPersonB, allowCriteriaOverride });
              }
            }}
            canSendDirectly={matchIndexReady && !!displayedCompatResult}
            isSendingMatch={approveMatch.isPending || createAndSendMatch.isPending}
          />
          {compatNarrativeLoading && displayedCompatResult && (
            <p className="mt-3 rounded-xl bg-white p-3 text-center text-sm text-[#727272]" role="status">הציון וההשוואה מוכנים. מכינה את הנימוק המפורט…</p>
          )}
  </>;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f0eadc] font-rubik" dir="rtl">
      {/* Photo Lightbox */}
      <Dialog open={!!lightboxUrl} onOpenChange={(open) => { if (!open) setLightboxUrl(null); }}>
        <DialogContent className="max-w-2xl bg-black border-0 p-2" showCloseButton>
          <DialogTitle className="sr-only">תמונה מוגדלת</DialogTitle>
          {lightboxUrl && (
            <img
              src={lightboxUrl}
              alt="תמונה מוגדלת"
              className="w-full max-h-[80vh] object-contain rounded-lg"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Single Modal */}
      {editingSingleId && (() => {
        const single = profileById.get(editingSingleId);
        if (!single) return null;
        return (
          <EditSingleModal
            single={single}
            onClose={() => setEditingSingleId(null)}
            onSave={(data) => {
              updateSingleInline.mutate(data, {
                onSuccess: () => setEditingSingleId(null),
              });
            }}
            isPending={updateSingleInline.isPending}
          />
        );
      })()}

      {/* Header */}
      <div className="bg-[#191265] text-white px-4 py-4 sticky top-0 z-10">
        <div className="mx-auto flex w-full max-w-6xl min-w-0 items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-bold">💛 ניהול מאגר הרווקים</h1>
            <p className="text-white/60 text-xs">{activeCount} פעילים · {pendingCount} ממתינים לאישור · {mutualYesCount} זוגות אמרו כן · {activeMutualYesCount} עדיין בהתאמה</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <a href="/crm/dashboard#campaign-journey">
              <Button size="sm" className="h-8 border-0 bg-emerald-400 text-xs font-bold text-[#191265] hover:bg-emerald-300">
                <BarChart3 size={12} className="ml-1" />
                דשבורד שיווק ומכירות
              </Button>
            </a>
            <Button
              size="sm"
              onClick={() => runMatching.mutate()}
              disabled={runMatching.isPending}
              className="h-8 text-xs bg-[#ffe27c] text-[#191265] hover:bg-[#ffd84a] font-bold border-0"
            >
              <Zap size={12} className="ml-1" />
              {runMatching.isPending ? "מריץ..." : "הרץ אלגוריתם"}
            </Button>
            <Button
              size="sm"
              onClick={() => refreshMatchScores.mutate()}
              disabled={refreshMatchScores.isPending}
              title="רענן ציוני שאלון להתאמות ישנות"
              className="h-8 text-xs bg-white/20 border-white/30 text-white hover:bg-white/30 border"
            >
              {refreshMatchScores.isPending ? "מחשב..." : "📊 רענן ציוני שאלון"}
            </Button>
            <Button
              size="sm"
              type="button"
              onClick={() => void refreshScoringData()}
              data-crm-refresh-scoring-data
              className="h-8 border border-white/30 bg-white/10 text-xs font-bold text-white hover:bg-white/20"
              title="מרענן נתוני פרופילים והתאמות בלי לשנות ציונים"
            >
              <RefreshCw size={12} className="ml-1" />
              רענן נתונים
            </Button>
            <a href="/crm">
              <Button size="sm" variant="outline" className="h-8 text-xs bg-white/10 border-white/30 text-white hover:bg-white/20">
                ← CRM
              </Button>
            </a>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl min-w-0 px-4 py-4">
        {activeTab === "unmatched" && unmatchedView === "personalMatchmaking" && <ClickMapActivity />}
        {/* Stats */}
        <div className="grid grid-cols-2 gap-2 mb-4 sm:grid-cols-4">
          {[
            { label: "חברי מאגר", value: typedSingles.length, icon: "👥", color: "text-[#191265]" },
            { label: "פעילים", value: activeCount, icon: "✅", color: "text-green-600" },
            { label: "ממתינים לאישור", value: pendingCount, icon: "⏳", color: "text-amber-600" },
            { label: "זוגות שאמרו כן", value: mutualYesCount, icon: "💛", color: "text-rose-600" },
          ].map(s => (
            <div key={s.label} className="bg-white rounded-xl p-3 text-center shadow-sm">
              <div className="text-lg">{s.icon}</div>
              <div className={`text-xl font-black ${s.color}`}>{s.value}</div>
              <div className="text-xs text-[#727272]">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex max-w-full gap-2 mb-4 overflow-x-auto rounded-xl bg-white p-1 shadow-sm scroll-smooth [scrollbar-width:thin]">
          {[
            { id: "self_service" as const, label: "מרכז שליטה", icon: <Command size={14} /> },
            { id: "singles" as const, label: "חברי המאגר", icon: <Users size={14} /> },
            { id: "matches" as const, label: `התאמות (${pendingCount} ממתינות)`, icon: <Heart size={14} /> },
            { id: "unmatched" as const, label: "התאמות לטיפול", icon: <Clock size={14} /> },
            { id: "filter_search" as const, label: "חיפוש מתקדם", icon: <Search size={14} /> },
            { id: "compatibility" as const, label: "בדיקת התאמה בין שני אנשים", icon: <Zap size={14} /> },
            { id: "now" as const, label: "רוכשי NOW", icon: <AlarmClock size={14} /> },
            { id: "inactive_leads" as const, label: "לידים מאגר", icon: <span>💰</span> },
            { id: "tokens" as const, label: "טוקנים חינמיים", icon: <Gift size={14} /> },
            { id: "missing_data" as const, label: "חסרי נתונים ⚠️", icon: <span>🔧</span> },
            { id: "update_requests" as const, label: `בקשות עדכון (${updateRequests.length})`, icon: <span>✏️</span> },
            { id: "inactive" as const, label: "לא פעילים", icon: <span>🚫</span> },
            { id: "boost" as const, label: "מאושרי Boost", icon: <Sparkles size={14} /> },
            { id: "plus" as const, label: "חברי PLUS", icon: <span className="font-black text-[#8b7420]">＋</span> },
            { id: "live_october" as const, label: "הלייב עם הילית", icon: <Gift size={14} /> },
            { id: "november_members" as const, label: "מצטרפי נובמבר", icon: <Users size={14} /> },
            { id: "testimonials" as const, label: "משובים והמלצות", icon: <span>✍️</span> },
            { id: "daily_report" as const, label: "דוח חצות", icon: <MessageSquareText size={14} /> },
            { id: "dashboard" as const, label: "דשבורד התאמות 📊", icon: <BarChart3 size={14} /> },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => tab.id === "unmatched" && waitingSearchOriginId !== null ? returnToWaitingQueue() : setActiveTab(tab.id)}
              className={`flex flex-none items-center justify-center gap-1 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-all ${
                activeTab === tab.id
                  ? "bg-[#191265] text-white shadow"
                  : "text-[#727272] hover:text-[#191265]"
              }`}
            >
              {tab.icon} {tab.label}
            </button>
          ))}
        </div>

        {focusedClickProfile?.isPersonalMatchmaking === true && (activeTab !== "unmatched" || unmatchedView !== "personalMatchmaking") && <div className="mb-3 rounded-xl border border-violet-200 bg-[#f3eef8] p-3"><button type="button" onClick={() => returnToClickMember(focusedClickProfile.id)} className="min-h-11 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-bold text-[#191265]">חזרה לכרטיס הקליק של {focusedClickProfile.firstName}</button></div>}

        {activeTab === "self_service" && (
          <SelfServiceControlCenter />
        )}

        {activeTab === "now" && (
          <DatabaseNowSlaSection />
        )}

        {!matchIndexReady && ["singles", "matches", "unmatched", "compatibility"].includes(activeTab) && (
          <div className="mb-3 rounded-xl border border-[#191265]/15 bg-white p-3 text-sm text-[#191265]" role="status">
            {matchIndexError ? "נתוני ההתאמות לא נטענו. אין להסיק שהפרופילים פנויים או שאין להם היסטוריה." : "האנשים נטענים בנפרד. בודקת התאמות פעילות והיסטוריית הצעות…"}
            {matchIndexError && <button type="button" onClick={() => void refetchMatches()} className="mr-2 font-bold underline">נסי שוב</button>}
          </div>
        )}
        {/* Singles Tab */}
        {activeTab === "singles" && (
          <div className="space-y-2">
            {/* Search bar + hide proposed toggle */}
            <div className="bg-white rounded-xl p-3 shadow-sm flex items-center gap-2">
              <Search size={16} className="text-[#727272] flex-shrink-0" />
              <input
                type="text"
                value={singlesSearch}
                onChange={e => setSinglesSearch(e.target.value)}
                placeholder="חיפוש לפי שם, עיר, אימייל או טלפון..."
                className="flex-1 text-sm bg-transparent outline-none text-[#191265] placeholder-[#727272]"
                dir="rtl"
              />
              {singlesSearch && (
                <button onClick={() => setSinglesSearch("")} className="text-[#727272] hover:text-[#191265]">
                  <X size={14} />
                </button>
              )}
              <button
                onClick={() => setHideProposed(v => !v)}
                className={`flex-shrink-0 text-xs px-2 py-1 rounded-full border transition-colors ${
                  hideProposed
                    ? "bg-[#191265] text-white border-[#191265]"
                    : "bg-white text-[#727272] border-gray-300 hover:border-[#191265]"
                }`}
                title={hideProposed ? "מציג רק מי שאין לו התאמה פעילה" : "מציג את כולם"}
              >
                {hideProposed ? `🔍 ללא הצעה פעילה (${filteredSingles.length})` : `👥 הכל (${filteredSingles.length})`}
              </button>
              <button
                onClick={() => setShowOnlyUpdatedThisMonth(v => !v)}
                className={`flex-shrink-0 text-xs px-2 py-1 rounded-full border transition-colors ${
                  showOnlyUpdatedThisMonth
                    ? "bg-[#191265] text-white border-[#191265]"
                    : "bg-white text-[#727272] border-gray-300 hover:border-[#191265]"
                }`}
                title={showOnlyUpdatedThisMonth ? "מציג רק מי שעודכן החודש" : "סנן לפי עדכון אחרון"}
              >
                {showOnlyUpdatedThisMonth ? "📅 עודכנו החודש" : "📅 עודכנו החודש"}
              </button>
            </div>

            {singlesLoading && <div className="rounded-xl bg-white p-8 text-center text-[#727272]" role="status">טוענת את האנשים במאגר…</div>}
            {!singlesLoading && filteredSingles.length === 0 && (
              <div className="bg-white rounded-xl p-8 text-center text-[#727272]">
                <div className="text-4xl mb-2">👥</div>
                <p>{singlesSearch ? "לא נמצאו תוצאות לחיפוש" : "אין חברים במאגר עדיין"}</p>
              </div>
            )}
            <ProgressiveList
              items={filteredSingles}
              resetKey={`${activeTab}|${singlesSearch}|${hideProposed}|${showOnlyUpdatedThisMonth}`}
              getItemId={single => single.id}
              forceVisibleIds={[selectedSingle]}
              className="space-y-2"
              moreLabel={(shown, total) => `הצג עוד חברים (${shown} מתוך ${total})`}
            >
            {single => (
              <div key={single.id} className={`rounded-xl p-4 shadow-sm border-r-4 ${(single as any).isCoachingClient ? "bg-pink-50 border-pink-400 ring-1 ring-pink-200" : single.isActive ? "bg-white border-green-400" : "bg-white border-gray-200"}`}>
                <div data-profile-card-header={single.id} className="relative flex min-w-0 flex-col gap-3">
                  <div data-profile-card-info={single.id} className="w-full min-w-0 pe-14">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere] [&>*]:max-w-full">
                      {/* Clickable photo thumbnail */}
                      {single.photoUrl && (
                        <button
                          onClick={() => setLightboxUrl(single.photoUrl!)}
                          className="flex-shrink-0 focus:outline-none"
                          title="הגדל תמונה"
                        >
                          <img
                            src={single.photoUrl}
                            alt={single.firstName}
                            loading="lazy"
                            decoding="async"
                            className="w-8 h-8 rounded-full object-cover object-[center_20%] border-2 border-[#191265]/20 hover:border-[#ffe27c] transition-all cursor-zoom-in"
                          />
                        </button>
                      )}
                      <span className="min-w-0 break-words font-bold text-[#191265]">{single.firstName} {single.lastName || ""}</span>
                      <ProfileStaffMarkers profile={single} compact />
                      {!responsesError && responseSummaries[single.id]?.needsFollowup && (
                        <span className="text-[9px] bg-red-200 text-red-800 font-bold px-1.5 py-0.5 rounded-full" title="הצעות אחרונות שנמסרו ונשארו ללא תגובה אחרי זמן המענה. סירוב נחשב תגובה.">
                          רצף ללא תגובה ({responseSummaries[single.id].consecutiveUnanswered})
                        </span>
                      )}
                      <Badge className="text-xs bg-[#191265]/10 text-[#191265]">{GENDER_LABELS[single.gender] || single.gender}</Badge>
                      <span className="text-sm text-[#727272]">{displayAge(single.age)}</span>
                      {single.city && <span className="text-sm text-[#727272]">📍 {single.city}</span>}
                      {single.dnaType && <Badge className="text-xs bg-[#ffe27c]/50 text-[#191265]">{DNA_LABELS[single.dnaType] || single.dnaType}</Badge>}
                      {single.occupation && <span className="text-xs text-[#727272]">💼 {single.occupation}</span>}
                      {!matchIndexReady && <span className="text-xs text-[#727272]">זמינות והיסטוריה בבדיקה</span>}
                      {matchIndexReady && activeMatchBySingleId.has(single.id) && (() => {
                        const am = activeMatchBySingleId.get(single.id)!;
                        const availabilityLabel = am.reason === "active_connection"
                          ? "התאמה הדדית פעילה"
                          : am.reason === "needs_review"
                            ? "נדרש לבדוק התאמה ללא מועד"
                            : "הצעה ממתינה לתשובה";
                        const availabilityColor = am.reason === "active_connection"
                          ? "bg-green-100 text-green-700 border-green-200"
                          : am.reason === "needs_review"
                            ? "bg-amber-100 text-amber-800 border-amber-200"
                            : "bg-blue-100 text-blue-700 border-blue-200";
                        return (
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${availabilityColor}`}>
                              {am.reason === "active_connection" ? "💛" : am.reason === "needs_review" ? "⚠️" : "📨"} {availabilityLabel} עם {am.opponentName}
                            </span>
                            {am.reason === "active_connection" && <span className="text-xs text-green-700">({am.daysInMatch} ימים)</span>}
                            <button
                              onClick={(e) => { e.stopPropagation(); if (window.confirm("לסיים את ההתאמה ולהחזיר את שני הצדדים למאגר? לא יישלחו הודעות.")) releaseFromMatch.mutate({ matchId: am.matchId }); }}
                              disabled={releaseFromMatch.isPending}
                              className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-600 border border-red-200 hover:bg-red-200 transition-colors disabled:opacity-50"
                            >
                              🔓 שחרר מהתאמה
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                    <div className="mt-2"><MatchPreferenceFacts profile={single} /></div>
                    <div className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs text-[#727272]">
                      {single.email && <span className="min-w-0 [overflow-wrap:anywhere]">✉️ {single.email}</span>}
                      {single.phone && <span className="min-w-0 [overflow-wrap:anywhere]">📞 {single.phone}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-profile-card-disclosure={single.id}
                    onClick={() => setSelectedSingle(selectedSingle === single.id ? null : single.id)}
                    aria-expanded={selectedSingle === single.id}
                    aria-controls={`profile-details-${single.id}`}
                    aria-label={`${selectedSingle === single.id ? "סגירת" : "פתיחת"} הפרטים של ${single.firstName} ${single.lastName || ""}`}
                    className="absolute left-0 top-0 flex h-11 w-11 items-center justify-center rounded-full text-[#727272] transition-colors hover:bg-[#f8f6f0] hover:text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265]/30"
                  >
                    <ChevronDown size={18} aria-hidden="true" className={`transition-transform ${selectedSingle === single.id ? "rotate-180" : ""}`} />
                  </button>
                  <div data-profile-card-actions={single.id} className="flex w-full min-w-0 flex-wrap items-center gap-2 border-t border-[#191265]/10 pt-3 [&>*]:max-w-full">
                    {single.plusStatus === "active" && single.plusBillingStatus === "active" && (
                      <span className="rounded-full bg-[#191265] px-2.5 py-1 text-[10px] font-black tracking-wide text-[#ffe27c] shadow-sm" title="חבר/ת Database Plus פעיל/ה">
                        PLUS
                      </span>
                    )}
                    {(single as any).boostStatus === "active" && (
                      <span
                        className="rounded-full bg-fuchsia-100 px-2.5 py-1 text-[10px] font-black text-fuchsia-800 ring-1 ring-fuchsia-200"
                        title="הפרופיל אישר את שירות Boost. הופעה בכרטיס אנונימי ושליחת הצעות מותנות בהשלמת הפרופיל ובזכאות תקינה"
                      >
                        ✓ אישור Boost פעיל
                      </span>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleCoachingClient.mutate({ id: single.id }); }}
                      disabled={toggleCoachingClient.isPending}
                      className={`text-[10px] px-2 py-1 rounded-full font-semibold transition-all cursor-pointer ${
                        (single as any).isCoachingClient
                          ? "bg-pink-200 text-pink-800 hover:bg-pink-300"
                          : "bg-gray-100 text-gray-500 hover:bg-pink-100 hover:text-pink-700"
                      }`}
                      title={(single as any).isCoachingClient ? "הסר סימון מלווה" : "סמן כמלווה"}
                    >
                      {(single as any).isCoachingClient ? "💜 מלווה" : "💜"}
                    </button>
                    <button
                      onClick={() => toggleNotBasic.mutate({ id: single.id })}
                      disabled={toggleNotBasic.isPending}
                      className={`text-[10px] px-2 py-1 rounded-full font-semibold transition-all ${
                        (single as any).isNotBasic
                          ? "bg-purple-200 text-purple-800 hover:bg-purple-300"
                          : "bg-gray-100 text-gray-500 hover:bg-purple-100 hover:text-purple-700"
                      }`}
                      title={(single as any).isNotBasic ? "הסר סימון דורש תשומת לב" : "סמן כדורש תשומת לב"}
                    >
                      {(single as any).isNotBasic ? "⭐ דורש תשומת לב" : "⭐"}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setPersonalMatchmaking.mutate({ id: single.id, enabled: !single.isPersonalMatchmaking }); }}
                      disabled={setPersonalMatchmaking.isPending}
                      aria-pressed={Boolean(single.isPersonalMatchmaking)}
                      aria-label={single.isPersonalMatchmaking ? "הסרה מקליק אישי" : "העברה לקליק אישי"}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all disabled:cursor-wait disabled:opacity-50 ${single.isPersonalMatchmaking ? "bg-violet-200 text-violet-900" : "bg-violet-50 text-violet-800 hover:bg-violet-100"}`}
                      title="סימון צוות בלבד — ללא יצירת רכישה או קביעת פגישה"
                    >
                      <HeartHandshake size={14} aria-hidden="true" />{single.isPersonalMatchmaking ? "הסרה מקליק אישי" : "העברה לקליק אישי"}
                    </button>
                    <ClickPotentialToMember key={`potential-to-click-${single.id}`} candidateSingleId={single.id} candidateName={[single.firstName, single.lastName].filter(Boolean).join(" ")} members={typedSingles} />
                    <button type="button" onClick={(e) => { e.stopPropagation(); setVipWeekly.mutate({ id: single.id, enabled: !(single as any).isVipWeekly }); }} disabled={setVipWeekly.isPending} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-semibold transition-all ${(single as any).isVipWeekly ? "bg-yellow-200 text-yellow-900" : "bg-gray-100 text-gray-500 hover:bg-yellow-100 hover:text-yellow-800"}`} title={(single as any).isVipWeekly ? "הסר מהתאמות VIP" : "העבר להתאמות VIP"}>
                      <Sun size={12} fill="currentColor" />{(single as any).isVipWeekly ? "VIP" : "VIP"}
                    </button>
                    <ProfileMatchingDifficultyControl profile={single} compact />
                    {single.isActive ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (window.confirm(`להעביר את ${single.firstName} ללא פעילים? הפרופיל לא יקבל התאמות חדשות.`)) {
                            toggleActive.mutate({ singleId: single.id, isActive: false });
                          }
                        }}
                        disabled={toggleActive.isPending}
                        className="rounded-full bg-green-100 px-3 py-1.5 text-xs font-semibold text-green-700 transition hover:bg-red-100 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 disabled:cursor-wait disabled:opacity-50"
                        title="לחיצה מעבירה את הפרופיל ללא פעילים"
                        aria-label={`השבתת הפרופיל של ${single.firstName}`}
                      >
                        {toggleActive.isPending ? "מעדכן…" : "✅ פעיל"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleActive.mutate({ singleId: single.id, isActive: true })}
                        disabled={toggleActive.isPending}
                        className="rounded-full bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-600 transition hover:bg-green-100 hover:text-green-700 disabled:opacity-50"
                      >
                        הפעל מחדש
                      </button>
                    )}
                    <ProfileClosureDialog profile={single} onClosed={refreshAfterProfileClosure} />
                    {/* Profile completeness mini indicator */}
                    {(() => {
                      const hasMissing = !single.age || single.age === 0 || !single.height || !single.photoUrl || !single.dnaType || (!single.about && !(single as any).aboutMe) || !single.partnerDescription || !single.occupation || !single.religiosity || !single.city || !(single as any).questionnaireCompletedAt;
                      return hasMissing ? (
                        <span className="text-[9px] px-1.5 py-0.5 rounded-full font-semibold bg-red-100 text-red-600" title="פרטים חסרים">🔴</span>
                      ) : (
                        <span className="text-[9px] px-1.5 py-0.5 rounded-full font-semibold bg-green-100 text-green-600" title="פרופיל מלא">🟢</span>
                      );
                    })()}
                  </div>
                </div>
                {selectedSingle === single.id && (
                  <div id={`profile-details-${single.id}`} className="mt-3 pt-3 border-t border-[#e9e8e8]">
                    <div className="flex gap-4">
                      {/* Clickable Photo */}
                      <div className="flex-shrink-0 flex flex-col items-center gap-1">
                        {single.photoUrl ? (
                          <button
                            onClick={() => setLightboxUrl(single.photoUrl!)}
                            className="focus:outline-none"
                            title="הגדל תמונה"
                          >
                            <img
                              src={single.photoUrl}
                              alt={single.firstName}
                              className="w-20 h-20 rounded-xl object-cover object-[center_20%] border-2 border-[#191265]/20 hover:border-[#ffe27c] transition-all cursor-zoom-in"
                            />
                          </button>
                        ) : (
                          <div className="w-20 h-20 rounded-xl bg-gray-100 border-2 border-dashed border-gray-300 flex items-center justify-center">
                            <span className="text-2xl">👤</span>
                          </div>
                        )}
                        <label className="cursor-pointer">
                          <span className="text-xs text-[#191265] underline hover:text-[#ffe27c] transition-colors">
                            {single.photoUrl ? "החלף תמונה" : "העלה תמונה"}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = (ev) => {
                                const base64 = ev.target?.result as string;
                                updatePhotoMutation.mutate({ singleId: single.id, photoBase64: base64, photoMime: file.type });
                              };
                              reader.readAsDataURL(file);
                            }}
                          />
                        </label>
                        {updatePhotoMutation.isPending && photoUploadSingleId === single.id && (
                          <span className="text-xs text-[#727272]">מעלה...</span>
                        )}
                      </div>
                      <div className="flex-1 grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-[#727272]">
                        <div><span className="font-semibold text-[#191265]">נרשם:</span> {new Date(typeof single.createdAt === 'number' ? single.createdAt : (single.createdAt as Date)).toLocaleDateString("he-IL")}</div>
                        <div><span className="font-semibold text-[#191265]">ID:</span> {single.id}</div>
                        <div className="col-span-2"><MatchPreferenceFacts profile={single} /></div>
                        {!responsesError && responseSummaries[single.id] && <div className="col-span-2 text-xs">תגובות להצעות: {responseSummaries[single.id].respondedCount} נענו · {responseSummaries[single.id].unansweredCount} ללא תגובה בעבר · {responseSummaries[single.id].waitingCount} עדיין בזמן המענה. כן ולא נחשבים תגובה.</div>}
                        {single.height && <div><span className="font-semibold text-[#191265]">גובה:</span> {single.height} ס"מ</div>}
                        {single.education && <div><span className="font-semibold text-[#191265]">השכלה:</span> {EDUCATION_LABELS[single.education] || single.education}</div>}
                        {single.religiosity && <div><span className="font-semibold text-[#191265]">דת:</span> {RELIGIOSITY_LABELS[single.religiosity] || single.religiosity}</div>}
                        {single.maritalStatus && <div><span className="font-semibold text-[#191265]">מצב משפחתי:</span> {MARITAL_LABELS[single.maritalStatus] || single.maritalStatus}</div>}
                        {(() => {
                          const hasKids = single.hasKids ?? single.hasChildren;
                          const numKids = single.numKids ?? single.numberOfChildren;
                          return <div><span className="font-semibold text-[#191265]">ילדים:</span> {hasKids ? `יש${numKids ? ` (${numKids})` : ""}` : "אין"}</div>;
                        })()}
                        {(() => {
                          const wants = single.wantsKids ?? single.wantsChildren;
                          const WANTS: Record<string, string> = { yes: "רוצה ילדים", no: "לא רוצה ילדים", open: "פתוח/ה לנושא", maybe: "אולי" };
                          return <div><span className="font-semibold text-[#191265]">רוצה ילדים:</span> {wants ? (WANTS[wants] || wants) : "לא צוין"}</div>;
                        })()}
                        {single.seekingGender && <div><span className="font-semibold text-[#191265]">מחפש/ת:</span> {single.seekingGender === 'male' ? 'גבר' : single.seekingGender === 'female' ? 'אישה' : 'לא משנה'}</div>}
                        {single.dnaType && <div><span className="font-semibold text-[#191265]">DNA:</span> {DNA_LABELS[single.dnaType] || single.dnaType}</div>}
                        {(single.minAgePreference || single.maxAgePreference) && (
                          <div className="rounded-lg bg-[#f8f7fc] px-2 py-1">
                            <span className="font-semibold text-[#191265]">גיל מבוקש:</span>{' '}
                            {single.minAgePreference && single.maxAgePreference
                              ? `${single.minAgePreference}–${single.maxAgePreference}`
                              : single.minAgePreference
                                ? `מ־${single.minAgePreference}`
                                : `עד ${single.maxAgePreference}`}
                          </div>
                        )}
                        {(single.minHeightPreference || single.maxHeightPreference) && (
                          <div className="rounded-lg bg-[#f8f7fc] px-2 py-1">
                            <span className="font-semibold text-[#191265]">גובה מבוקש:</span>{' '}
                            {single.minHeightPreference && single.maxHeightPreference
                              ? `${single.minHeightPreference}–${single.maxHeightPreference} ס״מ`
                              : single.minHeightPreference
                                ? `מ־${single.minHeightPreference} ס״מ`
                                : `עד ${single.maxHeightPreference} ס״מ`}
                          </div>
                        )}
                      </div>
                    </div>

                    {single.plusStatus === "active" && single.plusBillingStatus === "active" && (
                      <div className="mt-3 rounded-xl border border-[#d9c36e] bg-[#fff9df] px-3 py-2 text-xs font-bold text-[#191265]">
                        ✓ מאושר Plus — מנוי Database Plus פעיל
                      </div>
                    )}

                    {single.phone && single.questionnaireToken && (() => {
                      const updateUrl = `https://hilitcaspi.com/my-profile?email=${encodeURIComponent(single.email || "")}&token=${encodeURIComponent(single.questionnaireToken)}&tab=profile`;
                      const message = `היי ${single.firstName}, כדי שנוכל להמשיך לדייק עבורך את ההתאמות במאגר של הילית כספי, אשמח שתעבור/י על הפרטים בפרופיל ותעדכן/י כל מה שהשתנה: ${updateUrl}`;
                      const whatsappUrl = buildWhatsAppUrl(single.phone, message);
                      return whatsappUrl ? (
                        <a
                          href={whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-3 py-2 text-xs font-black text-white transition-colors hover:bg-[#1da851]"
                        >
                          💬 בקשת עדכון פרטים ב־WhatsApp
                        </a>
                      ) : null;
                    })()}

                    {(single as any).boostStatus === "active" && (
                      <div className="mt-3 rounded-xl border border-fuchsia-200 bg-fuchsia-50 px-3 py-2 text-xs font-bold text-fuchsia-800">
                        ✓ אישור Boost פעיל בפרופיל
                        <span className="mt-1 block font-normal text-fuchsia-700">
                          האישור נשמר גם אם הפרופיל עדיין חסר. הצגה באפשרויות Boost תתאפשר רק לאחר השלמת הפרטים ובדיקת הזכאות.
                        </span>
                      </div>
                    )}

                    {/* Profile Completeness Indicators */}
                    {(() => {
                      const missing: string[] = [];
                      if (!single.age || single.age === 0) missing.push("גיל");
                      if (!single.height || single.height === 0) missing.push("גובה");
                      if (!single.photoUrl) missing.push("תמונה");
                      if (!single.dnaType) missing.push("DNA");
                      if (!single.about && !(single as any).aboutMe) missing.push("על עצמי");
                      if (!single.partnerDescription) missing.push("מחפש/ת");
                      if (!single.occupation) missing.push("תעסוקה");
                      if (!single.religiosity) missing.push("דת");
                      if (!single.city) missing.push("עיר");
                      
                      const qStatus = (single as any).questionnaireCompletedAt 
                        ? "full" 
                        : "none";
                      
                      const isComplete = missing.length === 0 && qStatus === "full";
                      
                      return (
                        <div className="mt-3 flex flex-wrap gap-1.5 items-center">
                          {/* Overall profile status */}
                          {isComplete ? (
                            <span className="text-[10px] px-2 py-1 rounded-full font-semibold bg-green-100 text-green-700">✅ פרופיל מלא</span>
                          ) : (
                            <span className="text-[10px] px-2 py-1 rounded-full font-semibold bg-red-100 text-red-700">⚠️ פרופיל חסר</span>
                          )}
                          
                          {/* Questionnaire status */}
                          {qStatus === "full" ? (
                            <span className="text-[10px] px-2 py-1 rounded-full font-semibold bg-green-100 text-green-700">🔬 שאלון מדעי מלא</span>
                          ) : (
                            <span className="text-[10px] px-2 py-1 rounded-full font-semibold bg-orange-100 text-orange-700">🔬 שאלון מדעי לא מולא</span>
                          )}
                          
                          {/* Missing fields */}
                          {missing.length > 0 && (
                            <span className="text-[10px] px-2 py-1 rounded-full font-semibold bg-yellow-100 text-yellow-800" title={`חסר: ${missing.join(", ")}`}>
                              📋 חסר: {missing.join(", ")}
                            </span>
                          )}
                          
                          {/* Send completion request button */}
                          {(!isComplete && single.phone) && (
                            <button
                              onClick={() => {
                                const token = (single as any).questionnaireToken;
                                const link = token ? `https://hilitcaspi.com/join/questionnaire?token=${token}` : `https://hilitcaspi.com/my-profile?email=${single.email}`;
                                const msg = `היי ${single.firstName}, חסרים לנו כמה פרטים בפרופיל שלך במאגר של הילית כספי כדי שנוכל למצוא לך התאמות מדויקות. השלימו כאן: ${link}`;
                                navigator.clipboard.writeText(msg);
                                alert("הודעת השלמה הועתקה ללוח! אפשר להדביק בוואטסאפ");
                              }}
                              className="text-[10px] px-2 py-1 rounded-full font-semibold bg-blue-100 text-blue-700 hover:bg-blue-200 transition-colors"
                            >
                              📩 העתק הודעת השלמה
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {(single.about || single.aboutMe) && (
                      <div className="mt-2 text-sm">
                        <span className="font-semibold text-[#191265]">על עצמי:</span>
                        <p className="text-[#727272] mt-0.5">{single.about || single.aboutMe}</p>
                      </div>
                    )}
                    {single.partnerDescription && (
                      <div className="mt-2 text-sm">
                        <span className="font-semibold text-[#191265]">מחפש/ת בן/בת זוג:</span>
                        <p className="text-[#727272] mt-0.5">{single.partnerDescription}</p>
                      </div>
                    )}

                    {/* Admin Notes - internal only */}
                    <AdminNotesField singleId={single.id} />

                    {/* Edit button */}
                    <div className="mt-3 pt-3 border-t border-[#e9e8e8]">
                      <button
                        onClick={() => setEditingSingleId(single.id)}
                        className="inline-flex items-center gap-1.5 bg-[#191265] text-white text-sm font-bold px-4 py-2 rounded-lg hover:bg-[#1800ad] transition-colors"
                      >
                        ✏️ ערוך כל הפרטים
                      </button>
                    </div>

                    {/* Top Matches Panel with pagination */}
                    {(() => {
                      const page = topMatchesPage[single.id] ?? 0;
                      const allTop = topMatches as any[];
                      const pageMatches = allTop.slice(page * 3, page * 3 + 3);
                      const hasNext = allTop.length > (page + 1) * 3;
                      const hasPrev = page > 0;
                      const startIdx = page * 3;
                      return (
                        <div className="mt-4 pt-3 border-t border-[#e9e8e8]">
                          <div className="flex items-center justify-between mb-2">
                            <p className="text-sm font-bold text-[#191265]">💛 {allTop.length > 0 ? `התאמות מובילות (#${startIdx + 1}–${Math.min(startIdx + 3, allTop.length)} מתוך ${allTop.length})` : "3 ההתאמות המובילות"}</p>
                            {allTop.length > 3 && (
                              <div className="flex gap-1">
                                <button
                                  onClick={() => setTopMatchesPage(prev => ({ ...prev, [single.id]: page - 1 }))}
                                  disabled={!hasPrev}
                                  className="text-[10px] bg-[#191265] text-white px-2 py-1 rounded-lg disabled:opacity-30"
                                >→ קודם</button>
                                <button
                                  onClick={() => setTopMatchesPage(prev => ({ ...prev, [single.id]: page + 1 }))}
                                  disabled={!hasNext}
                                  className="text-[10px] bg-[#191265] text-white px-2 py-1 rounded-lg disabled:opacity-30"
                                >← הבאות</button>
                              </div>
                            )}
                          </div>
                          {topMatchesLoading ? (
                            <p className="text-xs text-[#727272]">טוען...</p>
                          ) : (
                            <>
                              {allTop.length === 0 && (
                                <p className="text-xs text-[#727272] mb-2">אין התאמות עדיין</p>
                              )}
                              {pageMatches.length > 0 && (
                                <div className="grid grid-cols-1 gap-2 mb-2 sm:grid-cols-3">
                                  {pageMatches.map((m: any, idx: number) => (
                                    <div key={m.matchId || `preview-${m.opponent?.id}`} className="bg-[#f8f6f0] rounded-xl p-3 text-center relative">
                                      <div className="absolute top-1.5 right-1.5 bg-[#ffe27c] text-[#191265] text-[10px] font-black px-1.5 py-0.5 rounded-full">
                                        #{startIdx + idx + 1}
                                      </div>
                                      {m.opponent?.photoUrl ? (
                                        <button
                                          onClick={() => setLightboxUrl(m.opponent.photoUrl)}
                                          className="focus:outline-none"
                                          title="הגדל תמונה"
                                        >
                                          <img
                                            src={m.opponent.photoUrl}
                                            alt={m.opponent.name}
                                            className="w-14 h-14 rounded-xl object-cover object-[center_20%] mx-auto mb-1.5 border-2 border-[#191265]/10 hover:border-[#ffe27c] transition-all cursor-zoom-in"
                                          />
                                        </button>
                                      ) : (
                                        <div className="w-14 h-14 rounded-xl bg-[#191265]/10 flex items-center justify-center mx-auto mb-1.5 text-2xl">
                                          {m.opponent?.gender === "female" ? "👩" : "👨"}
                                        </div>
                                      )}
                                      <p className="text-xs font-bold text-[#191265] truncate">{m.opponent?.name || `#${m.opponent?.id}`}</p>
                                      <PersonalMatchmakingBadge profile={profileById.get(m.opponent?.id) || m.opponent} />
                                      <p className="text-[10px] text-[#727272]">{displayAge(m.opponent?.age)} · {m.opponent?.city || ""}{m.opponent?.height ? ` · ${m.opponent.height} ס"מ` : ''}</p>
                                      <div className="text-[9px] text-[#727272] mt-0.5">
                                        {m.opponent?.maritalStatus && <span>{MARITAL_LABELS[m.opponent.maritalStatus] || m.opponent.maritalStatus}</span>}
                                        {m.opponent?.religiosity && <span> · {RELIGIOSITY_LABELS[m.opponent.religiosity] || m.opponent.religiosity}</span>}
                                        {m.opponent?.education && <span> · {EDUCATION_LABELS[m.opponent.education] || m.opponent.education}</span>}
                                      </div>
                                      <div className="text-[9px] text-[#727272]">
                                        {m.opponent?.hasKids != null && <span>{m.opponent.hasKids ? `ילדים${m.opponent.numKids ? ` (${m.opponent.numKids})` : ''}` : 'אין ילדים'}</span>}
                                        {m.opponent?.wantsKids && <span> · {m.opponent.wantsKids === 'yes' ? 'רוצה ילדים' : m.opponent.wantsKids === 'no' ? 'לא רוצה' : 'פתוח'}</span>}
                                      </div>
                                      {m.opponent?.occupation && <p className="text-[9px] text-[#727272]">💼 {m.opponent.occupation}</p>}
                                      {m.opponent?.dnaType && (
                                        <p className="text-[10px] text-[#1800ad] font-medium">🧬 {DNA_LABELS[m.opponent.dnaType] || m.opponent.dnaType}</p>
                                      )}
                                      {m.opponent?.about && (
                                        <p className="text-[9px] text-[#555] mt-0.5" title={m.opponent.about}>על עצמי: {m.opponent.about.length > 50 ? m.opponent.about.substring(0, 50) + '...' : m.opponent.about}</p>
                                      )}
                                      {m.opponent?.partnerDescription && (
                                        <p className="text-[9px] text-[#555]" title={m.opponent.partnerDescription}>מחפש/ת: {m.opponent.partnerDescription.length > 50 ? m.opponent.partnerDescription.substring(0, 50) + '...' : m.opponent.partnerDescription}</p>
                                      )}
                                      <div className="mt-1.5 bg-[#ffe27c] text-[#191265] font-black text-xs px-2 py-0.5 rounded-full inline-block">
                                        {Math.round(m.score)}%
                                      </div>
                                      {(m.status === "proposed" || m.status === "matched" || m.status === "rejected" || m.status === "expired") && (
                                        <div className={`mt-1 text-[10px] px-1.5 py-0.5 rounded-full inline-block font-bold ${
                                          m.returnedToPoolAt ? "bg-purple-100 text-purple-700" :
                                          m.status === "matched" ? "bg-green-100 text-green-700" :
                                          m.status === "proposed" ? "bg-blue-100 text-blue-700" :
                                          (m.status === "rejected" && m.approvedByA === true && m.approvedByB === true) ? "bg-purple-100 text-purple-700" :
                                          (m.status === "rejected" || m.status === "expired") ? "bg-orange-100 text-orange-600" :
                                          "bg-red-100 text-red-600"
                                        }`}>
                                          {m.returnedToPoolAt ? "🔓 שוחררו" :
                                           m.status === "proposed" ? "📨 כבר נשלחה" :
                                           m.status === "matched" ? "💛 התאמה!" :
                                           (m.status === "rejected" && m.approvedByA === true && m.approvedByB === true) ? "🔓 שוחרר" :
                                           m.status === "expired" ? "⌛ פג תוקף" :
                                           (m.approvedByA === true && m.approvedByB === true) ? "🔓 שוחרר" :
                                           "❌ נדחה"}
                                        </div>
                                      )}
                                      {m.opponent?.phone && (
                                        <div className="mt-1 text-[10px] text-[#727272]">📱 {m.opponent.phone}</div>
                                      )}
                                      <div className="mt-2" data-top-match-gold-actions>{renderGoldPairActions(single.id, m.opponent?.id, m.warnings)}</div>
                                      {m.status === "preview" && (
                                        <div className="mt-2">
                                          <p className="text-[10px] text-[#727272]">מועמדות לבדיקה בלבד, טרם נוצרה או נשלחה התאמה</p>
                                          {m.warnings?.length > 0 && <p className="mt-1 text-[10px] font-bold text-amber-700">{m.warnings.join(" · ")}</p>}
                                          <button type="button" onClick={() => {
                                            selectCompatPersonA(single.id); selectCompatPersonB(m.opponent.id);
                                            setActiveTab("compatibility");
                                          }} className="mt-2 w-full rounded-lg bg-[#191265] px-2 py-1.5 text-[10px] font-bold text-white">בדיקת התאמה לפני החלטה</button>
                                        </div>
                                      )}
                                      {(m.status === "pending" || m.status === "expired") && (
                                        <button
                                          onClick={() => {
                                            if (window.confirm(`לשלוח התאמה בין ${m.selectedSingle?.name || ""} ל-${m.opponent?.name || ""}?`)) {
                                              approveMatch.mutate({ matchId: m.matchId, hilitsNote: "" });
                                            }
                                          }}
                                          disabled={approveMatch.isPending}
                                          className="mt-2 w-full bg-[#191265] text-white text-[10px] font-bold px-2 py-1.5 rounded-lg hover:bg-[#1800ad] transition-colors disabled:opacity-50 flex items-center justify-center gap-1"
                                        >
                                          <Send size={10} />
                                          שלח התאמה
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                              {allTop.length < 3 && (
                                <button
                                  onClick={() => runMatchingForSingle.mutate({ singleId: selectedSingle! })}
                                  disabled={runMatchingForSingle.isPending}
                                  className="text-xs bg-[#191265] text-white px-3 py-1.5 rounded-lg hover:bg-[#1800ad] transition-colors disabled:opacity-50 w-full"
                                >
                                  {runMatchingForSingle.isPending ? "מריץ..." : `⚡ הרץ אלגוריתם עבור רווק/ה זו (${allTop.length}/3 התאמות)`}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })()}
                    {/* Match History — only sent matches (proposed/matched/rejected/expired) */}
                    {matchHistoryBySingleId.has(single.id) && (matchHistoryBySingleId.get(single.id) || []).length > 0 && (
                      <div className="mt-3 pt-3 border-t border-[#e9e8e8]">
                        <p className="text-xs font-bold text-[#191265] mb-2">📋 היסטוריית התאמות שנשלחו:</p>
                        <div className="space-y-2">
                          {(matchHistoryBySingleId.get(single.id) || []).map((h, i) => (
                            <div key={i} className="flex flex-wrap items-center gap-2 text-xs bg-[#f8f6f0] rounded-lg px-2 py-1.5">
                              {/* Photo */}
                              {h.opponentPhotoUrl ? (
                                <img src={h.opponentPhotoUrl} alt={h.opponentName} className="w-8 h-8 rounded-lg object-cover object-[center_20%] flex-shrink-0" />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-[#191265]/10 flex items-center justify-center flex-shrink-0 text-base">👤</div>
                              )}
                              {/* Name + score */}
                              <div className="flex-1 min-w-0">
                                <p className="font-bold text-[#191265] truncate">{h.opponentName}</p>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  {h.score != null && (
                                    <span className="bg-[#ffe27c] text-[#191265] font-black text-[10px] px-1.5 py-0.5 rounded-full">{Math.round(h.score)}%</span>
                                  )}
                                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${h.proposalSource === "boost" ? "bg-fuchsia-100 text-fuchsia-800" : "bg-indigo-100 text-indigo-800"}`}>{h.sourceLabel}</span>
                                  {h.proposedAt && (
                                    <span className="text-[#727272] text-[10px]">{new Date(h.proposedAt as number).toLocaleDateString("he-IL")}</span>
                                  )}
                                </div>
                              </div>
                              {/* Status badge */}
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex-shrink-0 ${
                                h.returnedToPoolAt ? "bg-purple-100 text-purple-700" :
                                h.status === "proposed" ? "bg-blue-100 text-blue-700" :
                                h.status === "matched" ? "bg-green-100 text-green-700" :
                                h.status === "rejected" ? "bg-red-100 text-red-700" :
                                "bg-gray-100 text-gray-600"
                              }`}>
                                {h.returnedToPoolAt ? "🔓 שוחררו" : h.status === "proposed" ? "📨 נשלחה" : h.status === "matched" ? "💚 זוג" : h.status === "rejected" ? "❌ לא התאמה" : h.status === "expired" ? "⏰ פג תוקף" : h.status}
                              </span>
                              {renderGoldHistoryActions(h.matchId)}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            </ProgressiveList>
          </div>
        )}

        {/* Matches Tab */}
        {activeTab === "matches" && (
          <div className="space-y-3">
            {/* Search bar */}
            <div className="bg-white rounded-xl p-3 shadow-sm flex items-center gap-2">
              <Search size={16} className="text-[#727272] flex-shrink-0" />
              <input
                type="text"
                value={matchSearch}
                onChange={e => setMatchSearch(e.target.value)}
                placeholder="חיפוש לפי שם..."
                className="flex-1 text-sm bg-transparent outline-none text-[#191265] placeholder-[#727272]"
                dir="rtl"
              />
              {matchSearch && (
                <button onClick={() => setMatchSearch("")} className="text-[#727272] hover:text-[#191265]">
                  <X size={14} />
                </button>
              )}
            </div>
            {/* Sub-tabs */}
            <div className="flex gap-1 bg-white rounded-xl p-1 shadow-sm overflow-x-auto">
              {([
                { id: "pending"  as const, label: "ממתין לשליחה",    icon: "⏳", count: matchSubCounts.pending },
                { id: "proposed" as const, label: "קיבלו התאמה",      icon: "📨", count: matchSubCounts.proposed },
                { id: "unsuccessful" as const, label: "אין התאמה",     icon: "✕", count: matchSubCounts.unsuccessful },
                { id: "mutual_yes" as const, label: "שניהם אמרו כן", icon: "💛", count: matchSubCounts.mutual_yes },
                { id: "followup" as const, label: "מעקב אחרי התאמה", icon: "🔔", count: matchSubCounts.followup },
                { id: "click_gold" as const, label: "התאמות קליק זהב", icon: "", count: matchSubCounts.click_gold },
              ] as const).map(st => (
                <button
                  key={st.id}
                  onClick={() => setMatchSubTab(st.id)}
                  className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    matchSubTab === st.id
                      ? "bg-[#191265] text-white shadow"
                      : "text-[#727272] hover:text-[#191265]"
                  }`}
                >
                  {st.icon} {st.label}
                  {st.count > 0 && (
                    <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      matchSubTab === st.id ? "bg-white/20 text-white" : "bg-[#f0eadc] text-[#191265]"
                    }`}>{st.count}</span>
                  )}
                </button>
              ))}
            </div>

            {matchSubTab === "click_gold" && <><p className="rounded-xl border border-[#d7b86a] bg-[#fff8dd] p-3 text-xs leading-6 text-[#73551b]">רק התאמות שנשלחו וסומנו במפורש כקליק למנוי ולמסגרת שלו. אישורים וסירובים מוצגים כאן לצד כל התאמה.</p><ClickGoldNotifications matches={typedMatches} onViewMatch={matchId => { setMatchSearch(""); setMatchSubTab("click_gold"); setExpandedMatch(matchId); setActiveTab("matches"); }} /></>}
            {/* Sub-tab descriptions */}
            {matchSubTab === "pending" && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800">
                ⏳ <strong>ממתין לשליחה</strong> — התאמות שנוצרו על ידי האלגוריתם ועדיין לא נשלחו לרווקים. לחצי "שלח הצעה" כדי לשלוח.
              </div>
            )}
            {matchSubTab === "proposed" && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800">
                📨 <strong>קיבלו התאמה</strong> — הצעות פעילות שממתינות לתשובת צד אחד או שני הצדדים.
              </div>
            )}
            {matchSubTab === "unsuccessful" && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800">
                ✕ <strong>אין התאמה</strong> — לפחות צד אחד אמר לא, או שההצעה הסתיימה בלי אישור הדדי.
              </div>
            )}
            {matchSubTab === "mutual_yes" && (
              <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-xs text-green-800">
                💛 <strong>שניהם אמרו כן</strong> — היסטוריה מלאה של כל הזוגות שאישרו הדדית. הרשומה נשארת כאן גם אם בהמשך חזרו למאגר.
              </div>
            )}
            {matchSubTab === "followup" && (
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs text-purple-800"><strong>{mutualYesCount}</strong> זוגות אמרו כן</div>
                <div className="rounded-xl border border-green-200 bg-green-50 p-3 text-xs text-green-800"><strong>{activeMutualYesCount}</strong> עדיין בהתאמה</div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"><strong>{releasedMutualYesCount}</strong> חזרו למאגר</div>
              </div>
            )}

            {filteredMatchesBySubTab[matchSubTab].length === 0 && (
              <div className="bg-white rounded-xl p-8 text-center text-[#727272]">
                <div className="text-4xl mb-2">
                  {matchSubTab === "pending" ? "⏳" : matchSubTab === "proposed" ? "📨" : matchSubTab === "mutual_yes" ? "💛" : matchSubTab === "unsuccessful" ? "✕" : "🔔"}
                </div>
                <p>אין התאמות בקטגוריה זו</p>
                {matchSubTab === "pending" && (
                  <Button
                    onClick={() => runMatching.mutate()}
                    disabled={runMatching.isPending}
                    className="mt-4 bg-[#ffe27c] text-[#191265] hover:bg-[#ffd84a] font-bold"
                  >
                    <Zap size={14} className="ml-1" />
                    {runMatching.isPending ? "מריץ..." : "הרץ אלגוריתם עכשיו"}
                  </Button>
                )}
              </div>
            )}
            <ProgressiveList
              items={filteredMatchesBySubTab[matchSubTab]}
              resetKey={`${activeTab}|${matchSubTab}|${matchSearch}`}
              getItemId={match => match.id}
              forceVisibleIds={[expandedMatch]}
              className="space-y-3"
              moreLabel={(shown, total) => `הצג עוד התאמות (${shown} מתוך ${total})`}
            >
            {match => {
              // Determine display status badge based on actual match outcome
             const tracking = getMatchTrackingSummary(match);
             let displayStatus = tracking.mutualYes ? (match.returnedToPoolAt ? "released" : "matched") : match.status;
             if (!tracking.mutualYes && (match.status === 'rejected' || match.status === 'expired')) {
                const aExplicit = getRecordedParticipantChoice(match, true) === "no";
                const bExplicit = getRecordedParticipantChoice(match, false) === "no";
               if (aExplicit || bExplicit) {
                  displayStatus = 'rejected'; // Someone explicitly rejected
                } else {
                  displayStatus = 'expired'; // No explicit rejection → show as "פג תוקף"
                }
              }
              const EXTENDED_STATUS: Record<string, { label: string; color: string; icon: string }> = {
                ...MATCH_STATUS_CONFIG,
                released: { label: "שוחרר", color: "bg-purple-100 text-purple-800", icon: "🔓" },
              };
              const cfg = EXTENDED_STATUS[displayStatus] || MATCH_STATUS_CONFIG.pending;
              const isExpanded = expandedMatch === match.id;


              // Recorded personal choices remain accurate even after the pair
              // closes. Pair-level mutual-yes history is displayed separately.
              const statusA = getCrmParticipantStatus(match, true);
              const statusB = getCrmParticipantStatus(match, false);

              const wantsKidsLabel: Record<string, string> = { yes: "רוצה ילדים", no: "לא רוצה ילדים", open: "פתוח לנושא" };

              const persons = [
                {
                  name: match.singleAName, gender: match.singleAGender, city: match.singleACity,
                  age: match.singleAAge, dna: match.singleADna, occ: match.singleAOccupation,
                  phone: match.singleAPhone, photo: match.singleAPhotoUrl, education: match.singleAEducation,
                  hasKids: match.singleAHasKids, numKids: match.singleANumKids, wantsKids: match.singleAWantsKids,
                  religiosity: match.singleAReligiosity, about: match.singleAAbout,
                  height: match.singleAHeight, minAge: match.singleAMinAge, maxAge: match.singleAMaxAge,
                  partnerDesc: match.singleAPartnerDesc,
                  personStatus: statusA, isA: true, id: match.singleAId,
                  maritalStatus: match.singleAMaritalStatus, shomerShabbat: match.singleAShomerShabbat,
                  hasPets: match.singleAHasPets, petType: match.singleAPetType, acceptsPets: match.singleAAcceptsPets,
                  locationPref: match.singleALocationPref, smokingStatus: match.singleASmokingStatus,
                  subscriptionEnd: match.singleASubscriptionEnd, email: match.singleAEmail, isActive: match.singleAIsActive,
                  isCoachingClient: (match as any).singleAIsCoachingClient, isNotBasic: (match as any).singleAIsNotBasic, isMatchingDifficult: (match as any).singleAIsMatchingDifficult, matchingDifficultyNote: (match as any).singleAMatchingDifficultyNote, updatedAt: (match as any).singleAUpdatedAt,
                  isPersonalMatchmaking: (match as any).singleAIsPersonalMatchmaking,
                },
                {
                  name: match.singleBName, gender: match.singleBGender, city: match.singleBCity,
                  age: match.singleBAge, dna: match.singleBDna, occ: match.singleBOccupation,
                  phone: match.singleBPhone, photo: match.singleBPhotoUrl, education: match.singleBEducation,
                  hasKids: match.singleBHasKids, numKids: match.singleBNumKids, wantsKids: match.singleBWantsKids,
                  religiosity: match.singleBReligiosity, about: match.singleBAbout,
                  height: match.singleBHeight, minAge: match.singleBMinAge, maxAge: match.singleBMaxAge,
                  partnerDesc: match.singleBPartnerDesc,
                  personStatus: statusB, isA: false, id: match.singleBId,
                  maritalStatus: match.singleBMaritalStatus, shomerShabbat: match.singleBShomerShabbat,
                  hasPets: match.singleBHasPets, petType: match.singleBPetType, acceptsPets: match.singleBAcceptsPets,
                  locationPref: match.singleBLocationPref, smokingStatus: match.singleBSmokingStatus,
                  subscriptionEnd: match.singleBSubscriptionEnd, email: match.singleBEmail, isActive: match.singleBIsActive,
                  isCoachingClient: (match as any).singleBIsCoachingClient, isNotBasic: (match as any).singleBIsNotBasic, isMatchingDifficult: (match as any).singleBIsMatchingDifficult, matchingDifficultyNote: (match as any).singleBMatchingDifficultyNote, updatedAt: (match as any).singleBUpdatedAt,
                  isPersonalMatchmaking: (match as any).singleBIsPersonalMatchmaking,
                },
              ];
              const goldPersonA = comparisonProfile(persons[0]);
              const goldPersonB = comparisonProfile(persons[1]);
              const hasCoachingClient = (match as any).singleAIsCoachingClient || (match as any).singleBIsCoachingClient;

              return (
                <div key={match.id} className={`rounded-xl shadow-sm overflow-hidden ${hasCoachingClient ? "bg-pink-50 border border-pink-200 ring-1 ring-pink-100" : "bg-white border border-gray-100"}`}>
                  {/* Header */}
                  <div
                    className="flex items-center justify-between p-4 cursor-pointer hover:bg-gray-50 transition-colors"
                    onClick={() => setExpandedMatch(isExpanded ? null : match.id)}
                  >
                    <div className="flex flex-col gap-1 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {match.score != null && (
                          <div className="inline-flex items-center gap-1 bg-[#ffe27c] text-[#191265] font-black px-3 py-1 rounded-full text-sm">
                            💛 {Math.round(match.score)}%
                          </div>
                        )}
                        {match.scoreSource === "current_preview" && <span className="text-[10px] text-[#727272]">ציון עדכני</span>}
                        {match.scoreSource === "unavailable" && <span className="text-xs text-red-600">לא ניתן לחשב ציון — פרופיל חסר</span>}
                        <Badge className={`text-xs ${cfg.color}`}>{cfg.icon} {cfg.label}</Badge>
                        <div className="flex items-center gap-2 flex-wrap text-sm font-semibold text-[#191265]">
                          <ProfilePhoto profile={comparisonProfile(persons[0])} size="small" onPhoto={setLightboxUrl} />
                          <span className={`inline-flex flex-wrap items-center gap-1 rounded-lg px-2 py-1 ${profileStaffSurface(comparisonProfile(persons[0]), "")}`}>{match.singleAName}<PersonalMatchmakingBadge profile={comparisonProfile(persons[0])} /><ProfileStaffMarkers profile={comparisonProfile(persons[0])} compact hidePersonalMatchmaking />{match.singleAReviewInterestAt != null && <Badge className="bg-blue-50 text-blue-800 text-[10px]">ביקש בדיקת אפשרות</Badge>}</span><span className="text-[#727272]">+</span>
                          <ProfilePhoto profile={comparisonProfile(persons[1])} size="small" onPhoto={setLightboxUrl} />
                          <span className={`inline-flex flex-wrap items-center gap-1 rounded-lg px-2 py-1 ${profileStaffSurface(comparisonProfile(persons[1]), "")}`}>{match.singleBName}<PersonalMatchmakingBadge profile={comparisonProfile(persons[1])} /><ProfileStaffMarkers profile={comparisonProfile(persons[1])} compact hidePersonalMatchmaking />{match.singleBReviewInterestAt != null && <Badge className="bg-blue-50 text-blue-800 text-[10px]">ביקש בדיקת אפשרות</Badge>}</span>
                        </div>
                        {!(match as any).singleAQuestionnaireCompleted && <span className="text-[9px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full font-semibold">⚠️ {match.singleAName?.split(" ")[0]} ללא שאלון</span>}
                        {!(match as any).singleBQuestionnaireCompleted && <span className="text-[9px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full font-semibold">⚠️ {match.singleBName?.split(" ")[0]} ללא שאלון</span>}
                      </div>
                      {/* Per-side status row — visible without expanding */}
                      {(match.proposedAt || hasMutualYes(match)) && (statusA || statusB) && (
                        <div className="flex items-center gap-3 flex-wrap">
                          {statusA && (
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${statusA.color}`}>
                              {statusA.icon} {match.singleAName?.split(" ")[0]}: {statusA.label}
                            </span>
                          )}
                          {statusB && (
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${statusB.color}`}>
                              {statusB.icon} {match.singleBName?.split(" ")[0]}: {statusB.label}
                            </span>
                          )}
                        </div>
                      )}
                      {tracking.mutualYes && (
                        <div className={`w-fit rounded-full px-2.5 py-1 text-xs font-bold ${tracking.state === "released" ? "bg-slate-100 text-slate-700" : "bg-emerald-100 text-emerald-800"}`}>
                          {tracking.state === "released" ? "↩" : "●"} {tracking.label}
                        </div>
                      )}
                      {/* "What they seek" summary — visible in collapsed state */}
                      {!isExpanded && (
                        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-[#555]">
                          {persons.map((s, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1">
                              <span className="font-bold text-[#191265]">{(s.name as string)?.split(' ')[0]}:</span>
                              {s.age && <span>{displayAge(s.age as number)}</span>}
                              {s.height && <span>· {s.height} ס"מ</span>}
                              {s.maritalStatus && <span>· {MARITAL_LABELS[s.maritalStatus as string] || s.maritalStatus}</span>}
                              {s.wantsKids && <span>· {(s.wantsKids as string) === 'yes' ? '👶 כן' : (s.wantsKids as string) === 'no' ? '👶 לא' : '👶 פתוח'}</span>}
                              {(s.minAge || s.maxAge) && <span>· מחפש {s.minAge || '?'}-{s.maxAge || '?'}</span>}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {/* Quick send button visible in collapsed state for pending matches */}
                      {match.status === "pending" && !isExpanded && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`לשלוח התאמה בין ${match.singleAName} ל-${match.singleBName}?`)) {
                              approveMatch.mutate({ matchId: match.id, hilitsNote: undefined });
                            }
                          }}
                          disabled={approveMatch.isPending}
                          className="bg-[#ffe27c] text-[#191265] text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-[#ffd84a] transition-colors disabled:opacity-50 flex items-center gap-1 flex-shrink-0"
                        >
                          <Send size={12} />שלח התאמה
                        </button>
                      )}
                      {/* Availability policy supports an explicit deadline and legacy records with no usable deadline. */}
                      {match.status === "proposed" && (() => {
                        const availability = getMatchAvailability(match);
                        if (availability.reason === "needs_review") return <span className="text-xs font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full">⚠️ נדרש לבדוק התאמה ללא מועד</span>;
                        if (availability.reason === "expired_proposal") return <span className="text-xs font-bold text-red-500 bg-red-50 px-2 py-0.5 rounded-full">⏰ פג תוקף</span>;
                        if (availability.reason !== "current_proposal" || !availability.deadline) return null;
                        const remaining = availability.deadline - Date.now();
                        const hoursLeft = Math.floor(remaining / (1000 * 60 * 60));
                        const minsLeft = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
                        return <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${hoursLeft < 12 ? 'text-red-600 bg-red-50' : 'text-blue-600 bg-blue-50'}`}>⏱ הצעה ממתינה לתשובה · {hoursLeft}:{String(minsLeft).padStart(2, '0')} שעות</span>;
                      })()}
                      <span className="text-xs text-[#727272]">
                        {new Date(match.proposedAt ? Number(match.proposedAt) : (typeof match.createdAt === 'number' ? match.createdAt : match.createdAt)).toLocaleDateString("he-IL")}
                      </span>
                      <span className="text-[#727272] text-sm">{isExpanded ? "▲" : "▼"}</span>
                    </div>
                  </div>
                  {(goldPersonA.isPersonalMatchmaking === true || goldPersonB.isPersonalMatchmaking === true) && <div className="px-4 pb-3" data-existing-match-gold-actions={match.id}>
                    <GoldMatchMessages personA={goldPersonA} personB={goldPersonB} compact />
                  </div>}
                  {match.isClickGold && <p className="px-4 pb-3 text-xs font-bold text-[#9d7326]">התאמת קליק זהב · ניהול המפה במסגרת הקליק</p>}

                  {/* Expanded content */}
                  {isExpanded && (
                    <div className="border-t border-gray-100 p-4">
                      {!expandedMatchDetailsQuery.isError && (expandedMatchDetailsQuery.isPending || expandedMatchDetailsQuery.isFetching || expandedMatchDetailsQuery.dataUpdatedAt < matchIndexUpdatedAt) ? (
                        <div className="rounded-xl bg-[#f8f6f0] p-5 text-center text-sm text-[#727272]" role="status">
                          טוענת פרטי התאמה מלאים…
                        </div>
                      ) : expandedMatchDetailsQuery.isError || expandedMatchDetailsQuery.data?.id !== match.id ? (
                        <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-center text-sm text-red-800" role="alert">
                          <p>לא ניתן לטעון את פרטי ההתאמה המלאים כרגע.</p>
                          <button type="button" onClick={() => expandedMatchDetailsQuery.refetch()} className="mt-3 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#191265] underline">נסי שוב</button>
                        </div>
                      ) : (
                        <>
                      <PairCriteriaLegend />
                      {/* Two profile cards side by side */}
                      <div className="grid grid-cols-2 gap-3 mb-4">
                        {persons.map((s, i) => (
                          <div key={i} className={`rounded-xl p-3 ${profileStaffSurface(comparisonProfile(s), "bg-[#f8f6f0]")}`}>
                            <PersonalMatchmakingBadge profile={comparisonProfile(s)} />
                            <MatchProfileCard profile={comparisonProfile(s)} otherProfile={comparisonProfile(persons[i === 0 ? 1 : 0])} comparison onPhoto={setLightboxUrl} sentCount={matchHistoryBySingleId.get(s.id)?.length || 0} hidePersonalMatchmaking />
                            <InternalAdminNotes singleId={s.id} />
                            {/* Per-person status badge */}
                            {s.personStatus && (
                              <div className={`mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${s.personStatus.color}`}>
                                <span>{s.personStatus.icon}</span>
                                <span>{s.personStatus.label}</span>
                              </div>
                            )}
                            {/* Action buttons: edit + deactivate */}
                            <div className="mt-2 flex gap-1 flex-wrap">
                              {s.email && (
                                <a href={`mailto:${s.email}`} className="inline-flex items-center gap-0.5 bg-gray-100 text-gray-700 text-[10px] px-2 py-1 rounded hover:bg-gray-200 transition-colors">
                                  ✉️ {s.email}
                                </a>
                              )}
                              <ProfileClosureDialog
                                profile={{ id: s.id, firstName: s.name || "פרופיל", isActive: true }}
                                onClosed={refreshAfterProfileClosure}
                              />
                            </div>
                            {/* WhatsApp — contact this person with the other's phone number */}
                            {s.phone && (() => {
                              const otherPerson = persons.find(p => p.id !== s.id);
                              const otherPhone = otherPerson?.phone;
                              const otherName = otherPerson?.name?.split(' ')[0] || '';
                              const myName = s.name?.split(' ')[0] || '';
                              const otherPhoneFormatted = otherPhone ? otherPhone.replace(/[^0-9]/g, '') : '';
                              const waMsg = otherPhone
                                ? `היי ${myName} 💛 הילית כאן! ראיתי שיש לך התאמה מיוחדת שמחכה לך. הפרטים של ההתאמה שלך: ${otherName} — מספר טלפון: ${otherPhone}. ממליצה ליצור קשר ולהתחיל שיחה! 😊`
                                : `היי ${myName} 💛 הילית כאן! ראיתי שיש לך התאמה מיוחדת שמחכה לך. כנסי לאתר לראות את הפרטים! 😊`;
                              return (
                                <a
                                  href={`https://wa.me/${s.phone.replace(/[^0-9]/g, '').replace(/^0/, '972')}?text=${encodeURIComponent(waMsg)}`}
                                  target="_blank" rel="noopener noreferrer"
                                  className="mt-2 inline-flex items-center gap-1 bg-green-500 text-white text-xs font-bold px-2 py-1.5 rounded-lg hover:bg-green-600 transition-colors w-full justify-center"
                                >
                                  💬 WA ל-{myName}{otherPhone ? ` (עם טל׳ ${otherName})` : ''}
                                </a>
                              );
                            })()}
                            {/* WhatsApp reminder — show for anyone who hasn't responded yet (approved is not true/false) */}
                            {match.status === "proposed" && (s.isA ? match.approvedByA : match.approvedByB) === null && s.phone && (
                              <a
                                href={`https://wa.me/${s.phone.replace(/[^0-9]/g, "").replace(/^0/, "972")}?text=${encodeURIComponent(`היי ${s.name?.split(" ")[0] || ""} 💛 הילית כאן. שלחתי לך מייל עם הצעת התאמה מיוחדת שבחרתי עבורך. כדאי לבדוק גם בספאם וללחוץ על הקישור — ממתינה לתשובתך! 😊`)}`}
                                target="_blank" rel="noopener noreferrer"
                                className="mt-2 inline-flex items-center gap-1 bg-green-500 text-white text-xs font-bold px-2 py-1 rounded-lg hover:bg-green-600 transition-colors"
                              >
                                💬 תזכורת WA
                              </a>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* Score breakdown + auto-explanation, v8.0 */}
                      {(() => {
                        const bd = match.scoreBreakdown ? (() => { try { return JSON.parse(match.scoreBreakdown); } catch { return null; } })() : null;
                        const safeScore = (v: unknown) => typeof v === 'number' && !isNaN(v) ? Math.round(v) : null;
                        const currentVersion = bd?.algorithm === MATCH_SCORING_VERSION;
                        const weights = currentVersion ? MATCH_SCORE_WEIGHTS : LEGACY_MATCH_SCORE_WEIGHTS;
                        // Keep legacy snapshots readable, but distinguish weighted dimensions from extra points.
                        const dims = bd ? [
                            { label: "שאלון זוגי", score: safeScore(bd.questionnaire), icon: "📋", weight: weights.questionnaire },
                            { label: "שלב חיים", score: safeScore(bd.lifeStage), icon: "🌱", weight: weights.lifeStage },
                            { label: "DNA", score: safeScore(bd.dna), icon: "🧬", weight: weights.dna },
                            { label: "דתיות", score: safeScore(bd.religiosity), icon: "✨", weight: weights.religiosity },
                            { label: "בונוס התאמה", score: safeScore(bd.interactionBonus), icon: "⭐", weight: weights.interactionBonus },
                            { label: "השכלה", score: safeScore(bd.education), icon: "🎓", weight: weights.education },
                            { label: "מעשי", score: safeScore(bd.practical), icon: "🏠", weight: weights.practical },
                          ] : null;
                        const extraPoints = bd ? [
                          { label: "אסטרולוגיה", value: safeScore(bd.astrologyBonus) },
                          { label: "טקסט חופשי", value: safeScore(bd.textBonus) },
                        ].filter(item => item.value !== null && item.value > 0) : [];
                        const details: string[] = bd?.details ?? [];
                        return (
                          <div className="mb-4 bg-[#f8f6f0] rounded-xl p-3">
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-xs font-bold text-[#191265]">📊 פירוט ציון תאימות</p>
                              {bd && <span className="text-[10px] text-[#727272] bg-white px-2 py-0.5 rounded-full border">{bd.algorithm ?? "נוסחה קודמת"}</span>}
                            </div>
                            {match.scoreSource === "current_preview" && (
                              <p className="text-[11px] text-[#555] mb-2">הציון מחושב כעת לפי הנתונים והנוסחה העדכניים, כמו בחיפוש המתקדם ובבדיקת זוג. טרם נשלחה הצעה.</p>
                            )}
                            {match.scoreSource === "current_preview" && match.savedScore != null && match.savedScore !== match.score && (
                              <details className="text-[11px] text-[#725c47] mb-2">
                                <summary className="cursor-pointer">הציון שנשמר ביצירת המועמד: {Math.round(match.savedScore)}% — פירוט</summary>
                                <p className="mt-1">זהו צילום מצב קודם של הנוסחה והנתונים. הוא נשמר לצורך מעקב בלבד; הציון בראש הכרטיס ובפירוט הוא העדכני.</p>
                              </details>
                            )}
                            {match.scoreSource === "current_preview" && !!match.scoreWarnings?.length && (
                              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 mb-2 text-xs text-amber-900">
                                <p className="font-bold">נדרשת בדיקת העדפות — הציון אינו אישור לשליחה</p>
                                {match.scoreWarnings.map((warning, i) => <p key={i}>{warning}</p>)}
                              </div>
                            )}
                            {bd && !currentVersion && (
                              <p className="text-[11px] text-[#725c47] mb-2">זהו ציון היסטורי שנשמר לפני שינוי הנוסחה. הוא לא חושב מחדש, ולכן עשוי להיות שונה מציון חיפוש עדכני לאותו זוג.</p>
                            )}
                            <p className="text-[11px] text-[#555] mb-2 leading-relaxed">זהו ציון דירוג של המערכת, לא הסתברות להצלחת זוגיות. יש לבדוק בנפרד את העדפות שני הצדדים לפני הצעת התאמה.</p>
                            {dims ? (
                              <div className="grid grid-cols-3 gap-2 mb-3">
                                {dims.filter(d => d.score !== null).map(d => (
                                  <div key={d.label} className="text-center bg-white rounded-lg p-2">
                                    <div className="text-base">{d.icon}</div>
                                    {d.score === null || d.score === undefined ? (
                                      <div className="text-xs text-gray-400">{(d as any).na ? '--' : 'N/A'}</div>
                            ) : (
                              <div className={`text-sm font-black ${
                                (d.score as number) >= 80 ? "text-green-600" :
                                (d.score as number) >= 60 ? "text-amber-600" : "text-red-500"
                              }`}>
                                {(d as any).na ? '--' : (
                                  <span>{Math.round(d.score as number)}<span className="text-[9px] font-normal text-gray-400">/100</span></span>
                                )}
                              </div>
                            )}
                                    <div className="text-[10px] text-[#727272] mt-0.5">{d.label}</div>
                                    <div className="text-[10px] text-[#727272]">משקל בציון: {Math.round(d.weight * 100)}%</div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-[#727272] mb-2">פירוט לא זמין, לחץ "חשב ציונים מחדש" כדי לעדכן</p>
                            )}
                            {dims?.some(d => d.label === "השכלה" && d.score !== null) && (
                              <p className="text-[11px] text-[#555] mb-2">ציון ההשכלה מודד דמיון בין סוגי לימודים, לא דרישת תואר שהגדירו המשתתפים. במקרה זה הוא תורם {((dims.find(d => d.label === "השכלה")?.score ?? 0) * weights.education).toFixed(1)} נקודות מתוך 100 לציון הבסיסי.</p>
                            )}
                            {extraPoints.length > 0 && (
                              <p className="text-[11px] text-[#555] mb-2">{currentVersion ? "מידע אבחוני שאינו נכלל בציון:" : "תוספות מעבר למשקלים בנוסחה הקודמת:"} {extraPoints.map(item => `${item.label} +${item.value}`).join(" · ")}.{!currentVersion && " התאמה בהרגלי עישון עשויה להוסיף עד 5 נקודות נוספות."}</p>
                            )}
                            {details.length > 0 && (
                              <div className="border-t border-[#e9e8e8] pt-2 mb-2">
                                <p className="text-[10px] font-semibold text-[#191265] mb-1">✅ סיבות להתאמה:</p>
                                <ul className="space-y-0.5">
                                  {details.map((det: string, i: number) => (
                                    <li key={i} className="text-[10px] text-[#555] flex items-start gap-1">
                                      <span className="text-green-500 mt-0.5">•</span>
                                      <span>{det}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {match.autoExplanation && (
                              <div className="border-t border-[#e9e8e8] pt-2">
                                <p className="text-xs font-semibold text-[#191265] mb-1">💬 {match.scoreSource === "current_preview" ? "הסבר שנשמר ביצירת המועמד (לא חושב מחדש):" : "הסבר אוטומטי (בשמך):"}</p>
                                <p className="text-xs text-[#555] leading-relaxed italic">{match.autoExplanation}</p>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Hilit's personal note input (only for pending) */}
                      {match.status === "pending" && (
                        <div className="mb-4">
                          <label className="block text-sm font-semibold text-[#191265] mb-2">
                            💬 מילה אישית מהילית (רשות: אם לא תמלאי ייוצר אוטומטית לפי ה-DNA)
                          </label>
                          <textarea
                            value={hilitsNotes[match.id] || ""}
                            onChange={e => setHilitsNotes(prev => ({ ...prev, [match.id]: e.target.value }))}
                            placeholder={`למשל: בחרתי לחבר ביניכם כי ראיתי ששניכם מחפשים יציבות ועומק בקשר. ${match.singleAName?.split(" ")[0]} הוא/היא ${DNA_LABELS[match.singleADna || ""] || ""} ו-${match.singleBName?.split(" ")[0]} הוא/היא ${DNA_LABELS[match.singleBDna || ""] || ""}: שני הסוגים האלה משלימים אחד את השני.`}
                            rows={3}
                            className="w-full px-3 py-2 border border-[#e9e8e8] rounded-xl text-sm focus:outline-none focus:border-[#191265] resize-none text-right"
                          />
                        </div>
                      )}

                      {/* Below 80% note */}
                      {match.status === "pending" && match.score != null && match.score < 80 && (
                        <div className="mb-3 bg-[#ffe27c]/20 border border-[#ffe27c] rounded-xl p-3 text-xs text-[#191265]">
                          <p className="font-bold mb-1">✨ הערה על ציון מתחת ל-80%</p>
                          <p>ההתאמה הזו קפצה לי למרות שלא הגיעה ל-80%. אני בכל זאת מאוד מאמינה בה — לפעמים יש ירידה באחוזים בגלל דברים פחות מהותיים בעיני, ואני בוחרת לשחרר אותה כי אני מוצאת את הקסם וההתאמה בכל זאת. לפי המחקרים, התאמות מעל 60% נחשבות טובות מאוד — וגם ההתאמה הזו גבוהה ומבטיחה 💛</p>
                        </div>
                      )}

                      {/* Action buttons for pending matches */}
                      {match.status === "pending" && (
                        <div className="flex flex-col gap-2">

                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              onClick={() => approveMatch.mutate({ matchId: match.id, hilitsNote: hilitsNotes[match.id] || undefined })}
                              disabled={approveMatch.isPending}
                              className="flex-1 font-bold border-0 py-3 bg-[#ffe27c] text-[#191265] hover:bg-[#ffd84a]"
                            >
                              <Send size={14} className="ml-1" />
                              שלח הצעה לשני הצדדים
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => rejectMatch.mutate({ matchId: match.id })}
                              disabled={rejectMatch.isPending}
                              className="px-4 py-3 text-red-500 border-red-200 hover:bg-red-50"
                            >
                              <XCircle size={14} className="ml-1" />
                              דחי
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* Email reminder button for proposed matches */}
                      {match.status === "proposed" && (
                        <div className="flex gap-2 flex-wrap mb-3">
                          {/* Remind person A if they haven't responded */}
                          {match.approvedByA === null && (
                            <button
                              onClick={() => sendMatchReminder.mutate({ matchId: match.id, singleId: match.singleAId })}
                              disabled={sendMatchReminder.isPending}
                              className="flex items-center gap-1 bg-blue-100 text-blue-700 text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-blue-200 transition-colors disabled:opacity-50"
                            >
                              📧 תזכורת מייל ל-{match.singleAName?.split(" ")[0]}
                            </button>
                          )}
                          {/* Remind person B if they haven't responded */}
                          {match.approvedByB === null && (
                            <button
                              onClick={() => sendMatchReminder.mutate({ matchId: match.id, singleId: match.singleBId })}
                              disabled={sendMatchReminder.isPending}
                              className="flex items-center gap-1 bg-blue-100 text-blue-700 text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-blue-200 transition-colors disabled:opacity-50"
                            >
                              📧 תזכורת מייל ל-{match.singleBName?.split(" ")[0]}
                            </button>
                          )}
                        </div>
                      )}

                      {/* Release both from rejected/no-response match */}
                      {(match.status === "rejected" || match.status === "expired") && (
                        <div className="flex gap-2 mb-3">
                          <button
                            onClick={() => {
                              if (window.confirm("לסיים את ההתאמה ולהחזיר את שני הצדדים למאגר? לא יישלחו הודעות.")) {
                                releaseFromMatch.mutate({ matchId: match.id });
                              }
                            }}
                            disabled={releaseFromMatch.isPending}
                            className="flex items-center gap-1 bg-green-100 text-green-700 text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-green-200 transition-colors disabled:opacity-50"
                          >
                            ♻️ החזר שניהם למאגר
                          </button>
                        </div>
                      )}

                      {/* Resend button for expired matches */}
                      {match.status === "expired" && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => {
                              if (window.confirm(`לשלוח מחדש את ההצעה בין ${match.singleAName} ל-${match.singleBName}?`)) {
                                approveMatch.mutate({ matchId: match.id, hilitsNote: hilitsNotes[match.id] || undefined });
                              }
                            }}
                            disabled={approveMatch.isPending}
                            className="flex-1 bg-[#191265] text-white hover:bg-[#1800ad] font-bold border-0 py-3"
                          >
                            <Send size={14} className="ml-1" />
                            שלח מחדש
                          </Button>
                        </div>
                      )}

                      {/* Match detail status + release for matched */}
                      {match.status === "matched" && !match.returnedToPoolAt && (
                        <div className="space-y-3 mb-3">
                          {/* Detail status dropdown */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-[#191265]">סטטוס תוצאה:</span>
                            <select
                              value={match.matchDetailStatus || ''}
                              onChange={(e) => {
                                const val = e.target.value || null;
                                updateMatchDetailStatus.mutate({ matchId: match.id, status: val });
                              }}
                              className="text-xs border border-gray-200 rounded-lg px-2 py-1 bg-white"
                            >
                              <option value="">לא נקבע</option>
                              <option value="talking">💬 מדברים</option>
                              <option value="dating">💕 יוצאים לדייט</option>
                              <option value="met">🤝 נפגשו</option>
                              <option value="together">❤️ ביחד</option>
                              <option value="ended">🚫 לא הצליח</option>
                            </select>
                            {match.outcomeFeedback?.adminVerifiedAt ? (
                              <span className="rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-bold text-emerald-800">מאומת</span>
                            ) : (
                              <span className="rounded-full bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-800">דורש אימות</span>
                            )}
                          </div>
                          {(match.outcomeFeedback?.participantA || match.outcomeFeedback?.participantB) && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {([
                                { side: "A", name: match.singleAName, feedback: match.outcomeFeedback?.participantA },
                                { side: "B", name: match.singleBName, feedback: match.outcomeFeedback?.participantB },
                              ] as const).map(item => item.feedback ? (
                                <div key={item.side} className="rounded-xl border border-[#e9e8e8] bg-white p-3 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <strong className="text-[#191265]">דיווח: {item.name?.split(" ")[0]}</strong>
                                    <span className="text-[#727272]">{new Date(item.feedback.submittedAt).toLocaleDateString("he-IL")}</span>
                                  </div>
                                  <p className="mt-1 text-[#444]">סטטוס: {({ not_contacted: "לא נוצר קשר", talking: "מדברים", date_scheduled: "נקבעה פגישה", met: "נפגשו", continuing: "ממשיכים", ended: "לא המשיך", relationship: "בזוגיות" } as Record<string, string>)[item.feedback.status] || item.feedback.status}</p>
                                  {item.feedback.rating ? <p className="mt-1 text-[#444]">דירוג התאמה: {item.feedback.rating}/5</p> : null}
                                  {item.feedback.comment ? <p className="mt-1 text-[#727272] leading-5">{item.feedback.comment}</p> : null}
                                  {item.feedback.publicityScope !== "none" ? (
                                    <p className="mt-2 rounded-lg bg-emerald-50 px-2 py-1 font-bold text-emerald-800">הסכמה לפרסום: {({ anonymous: "בעילום שם", first_name: "שם פרטי", full_name: "שם מלא", photo: "שם ותמונה" } as Record<string, string>)[item.feedback.publicityScope] || item.feedback.publicityScope}</p>
                                  ) : (
                                    <p className="mt-2 rounded-lg bg-gray-100 px-2 py-1 text-gray-600">אין הסכמה לפרסום</p>
                                  )}
                                </div>
                              ) : null)}
                            </div>
                          )}
                          <div className="rounded-xl border border-[#e9e8e8] bg-[#faf9f6] p-3">
                            <div className="mb-3 rounded-lg border border-[#d9d2ff] bg-[#f4f1ff] px-3 py-2 text-[11px] leading-5 text-[#191265]">
                              <strong>בקשת משוב ידנית פעילה.</strong> שליחה אוטומטית לאחר תוצאה חיובית מוכנה כאפשרות, אך נשארת כבויה עד אישור מפורש.
                            </div>
                            <label className="block text-[11px] font-bold text-[#191265] mb-1">הערת אימות פנימית</label>
                            <textarea
                              value={outcomeNotes[match.id] ?? match.outcomeFeedback?.adminNote ?? ""}
                              onChange={event => setOutcomeNotes(prev => ({ ...prev, [match.id]: event.target.value }))}
                              rows={2}
                              className="w-full rounded-lg border border-[#ddd] bg-white px-3 py-2 text-xs"
                              placeholder="למשל: שוחחתי עם שני הצדדים ואישרתי שהם ממשיכים יחד"
                            />
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => updateMatchOutcome.mutate({ matchId: match.id, status: match.matchDetailStatus || null, adminNote: outcomeNotes[match.id] ?? match.outcomeFeedback?.adminNote ?? null, verified: true })}
                                disabled={updateMatchOutcome.isPending}
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                שמירה ואימות
                              </button>
                              {match.outcomeFeedback?.adminVerifiedAt && (
                                <button
                                  type="button"
                                  onClick={() => updateMatchOutcome.mutate({ matchId: match.id, status: match.matchDetailStatus || null, adminNote: outcomeNotes[match.id] ?? match.outcomeFeedback?.adminNote ?? null, verified: false })}
                                  disabled={updateMatchOutcome.isPending}
                                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-800"
                                >
                                  ביטול אימות
                                </button>
                              )}
                              {match.approvalTokenA && (
                                <button type="button" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/match/outcome?token=${match.approvalTokenA}`); toast.success(`קישור משוב הועתק עבור ${match.singleAName?.split(" ")[0]}`); }} className="rounded-lg border border-[#c9c4ef] bg-white px-3 py-1.5 text-xs font-bold text-[#191265]">העתק קישור ל־{match.singleAName?.split(" ")[0]}</button>
                              )}
                              {match.approvalTokenB && (
                                <button type="button" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/match/outcome?token=${match.approvalTokenB}`); toast.success(`קישור משוב הועתק עבור ${match.singleBName?.split(" ")[0]}`); }} className="rounded-lg border border-[#c9c4ef] bg-white px-3 py-1.5 text-xs font-bold text-[#191265]">העתק קישור ל־{match.singleBName?.split(" ")[0]}</button>
                              )}
                            </div>
                            {(["dating", "met", "together"].includes(match.matchDetailStatus || "") || [match.outcomeFeedback?.participantA?.status, match.outcomeFeedback?.participantB?.status].some(status => ["date_scheduled", "met", "continuing", "relationship"].includes(status || ""))) && (
                              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {(["A", "B"] as const).map(side => {
                                  const name = side === "A" ? match.singleAName : match.singleBName;
                                  const token = side === "A" ? match.approvalTokenA : match.approvalTokenB;
                                  const request = side === "A" ? match.outcomeFeedback?.feedbackRequestA : match.outcomeFeedback?.feedbackRequestB;
                                  const recentlySent = Boolean(request?.requestedAt && Date.now() - request.requestedAt < 24 * 60 * 60 * 1000);
                                  if (!token) return null;
                                  return (
                                    <div key={side} className="rounded-lg border border-[#e5dfcf] bg-white p-2">
                                      <button
                                        type="button"
                                        onClick={() => requestOutcomeFeedback.mutate({ matchId: match.id, side })}
                                        disabled={requestOutcomeFeedback.isPending || recentlySent}
                                        className="w-full rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-[#ffe27c] disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        {recentlySent ? "בקשת משוב נשלחה" : `שליחת בקשת משוב ל־${name?.split(" ")[0] || "הצד"}`}
                                      </button>
                                      {request?.requestedAt ? <p className="mt-1 text-center text-[10px] text-[#727272]">נשלח: {new Date(request.requestedAt).toLocaleString("he-IL")}</p> : null}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          {/* Follow-up emails sent info */}
                          {(match.matchWeekFollowupSentAt || match.matchMonthFollowupSentAt) && (
                            <div className="flex items-center gap-3 text-[10px] text-[#727272]">
                              {match.matchWeekFollowupSentAt && <span>📧 פולואפ שבוע: {new Date(match.matchWeekFollowupSentAt).toLocaleDateString('he-IL')}</span>}
                              {match.matchMonthFollowupSentAt && <span>📧 פולואפ חודש: {new Date(match.matchMonthFollowupSentAt).toLocaleDateString('he-IL')}</span>}
                            </div>
                          )}
                          {/* Release button */}
                          <button
                            onClick={() => {
                              if (window.confirm("לסיים את ההתאמה ולהחזיר את שני הצדדים למאגר? לא יישלחו הודעות.")) {
                                releaseFromMatch.mutate({ matchId: match.id });
                              }
                            }}
                            disabled={releaseFromMatch.isPending}
                            className="flex items-center gap-1 bg-red-100 text-red-700 text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-red-200 transition-colors disabled:opacity-50"
                          >
                            🔓 שחרר התאמה
                          </button>
                        </div>
                      )}

                      {/* Follow-up actions for matched 14+ days */}
                      {match.status === "matched" && !match.returnedToPoolAt && match.matchedAt && match.matchedAt < now14daysAgo && (
                        <div className="bg-purple-50 rounded-xl p-3 space-y-3">
                          <p className="text-xs font-bold text-purple-800">🔔 מעקב אחרי ההתאמה</p>
                          <p className="text-xs text-purple-700">ההתאמה הצליחה לפני {Math.floor((Date.now() - (match.matchedAt || 0)) / (1000 * 60 * 60 * 24))} ימים. כדאי לשאול איך הייתה הפגישה!</p>
                          {/* How was the date */}
                          <div>
                            <p className="text-[10px] font-bold text-purple-700 mb-1">💬 שאלי איך היתה הפגישה:</p>
                            <div className="flex gap-2 flex-wrap">
                              {match.singleAPhone && (
                                <a
                                  href={`https://wa.me/${match.singleAPhone.replace(/[^0-9]/g, '').replace(/^0/, '972')}?text=${encodeURIComponent(`היי ${match.singleAName?.split(' ')[0]}! 💛 הילית כאן. רציתי לדעת איך הייתה הפגישה עם ${match.singleBName?.split(' ')[0]}? מקווה שהיה נעים! 😊`)}`}
                                  target="_blank" rel="noopener noreferrer"
                                  className="bg-green-500 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-green-600 transition-colors"
                                >
                                  💬 WA ל-{match.singleAName?.split(' ')[0]}
                                </a>
                              )}
                              {match.singleBPhone && (
                                <a
                                  href={`https://wa.me/${match.singleBPhone.replace(/[^0-9]/g, '').replace(/^0/, '972')}?text=${encodeURIComponent(`היי ${match.singleBName?.split(' ')[0]}! 💛 הילית כאן. רציתי לדעת איך הייתה הפגישה עם ${match.singleAName?.split(' ')[0]}? מקווה שהיה נעים! 😊`)}`}
                                  target="_blank" rel="noopener noreferrer"
                                  className="bg-green-500 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-green-600 transition-colors"
                                >
                                  💬 WA ל-{match.singleBName?.split(' ')[0]}
                                </a>
                              )}
                            </div>
                          </div>
                          {/* Ask to return to matching */}
                          <div>
                            <p className="text-[10px] font-bold text-purple-700 mb-1">🔄 שאלי אם רוצים לחזור להתאמות:</p>
                            <div className="flex gap-2 flex-wrap">
                              {match.singleAPhone && (
                                <a
                                  href={`https://wa.me/${match.singleAPhone.replace(/[^0-9]/g, '').replace(/^0/, '972')}?text=${encodeURIComponent(`היי ${match.singleAName?.split(' ')[0]}! 💛 הילית כאן שוב. רציתי לשאול אם את/ה מעוניין/ת שאחזור להתאמות במאגר? 😊`)}`}
                                  target="_blank" rel="noopener noreferrer"
                                  className="bg-purple-500 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-purple-600 transition-colors"
                                >
                                  🔄 שאלי את {match.singleAName?.split(' ')[0]}
                                </a>
                              )}
                              {match.singleBPhone && (
                                <a
                                  href={`https://wa.me/${match.singleBPhone.replace(/[^0-9]/g, '').replace(/^0/, '972')}?text=${encodeURIComponent(`היי ${match.singleBName?.split(' ')[0]}! 💛 הילית כאן שוב. רציתי לשאול אם את/ה מעוניין/ת שאחזור להתאמות במאגר? 😊`)}`}
                                  target="_blank" rel="noopener noreferrer"
                                  className="bg-purple-500 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-purple-600 transition-colors"
                                >
                                  🔄 שאלי את {match.singleBName?.split(' ')[0]}
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            }}
            </ProgressiveList>
          </div>
        )}

        {/* Unmatched Tab */}
        {(activeTab === "unmatched" || waitingQueueIsRetained) && (
          <div className="space-y-3" hidden={activeTab !== "unmatched"} data-waiting-queue-retained={waitingQueueIsRetained}>
            <div className="rounded-xl bg-white p-3 shadow-sm">
              <label htmlFor="unmatched-name-search" className="mb-1 block text-xs font-bold text-[#191265]">חיפוש לפי שם</label>
              <div className="flex items-center gap-2">
                <input
                  id="unmatched-name-search"
                  type="search"
                  value={unmatchedNameSearch}
                  maxLength={100}
                  onChange={event => changeUnmatchedNameSearch(event.target.value)}
                  placeholder="שם פרטי או שם מלא"
                  className="min-w-0 flex-1 rounded-lg border border-[#191265]/20 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#ffe27c]"
                  dir="rtl"
                />
                {unmatchedNameSearch && <button type="button" onClick={() => changeUnmatchedNameSearch("")} className="rounded-lg px-3 py-2 text-xs font-bold text-[#191265] hover:bg-[#f8f6f0]">נקה</button>}
              </div>
            </div>
            <WaitingTreatmentTabs value={unmatchedView} onChange={changeUnmatchedView} summary={unmatchedResult.summary}
              nonresponseCount={responsesLoading || responsesError ? undefined : typedSingles.filter(profile => isWaitingQueueCategoryEligible(profile, "nonresponse") && profile.isActive !== false && !profile.isSeed && responseSummaries[profile.id]?.needsFollowup && filterProfilesByName([profile], debouncedUnmatchedNameSearch).length > 0).length} />
            {unmatchedView === "personalMatchmaking" && <><ClickGoldNotifications matches={typedMatches} onViewMatch={matchId => { setMatchSearch(""); setMatchSubTab("click_gold"); setExpandedMatch(matchId); setActiveTab("matches"); }} /><PersonalMatchmakingPurchases onOpenClickMember={id => { const member = profileById.get(id); if (!member || member.isPersonalMatchmaking !== true) { toast.error("פרופיל הקליק עדיין לא נטען. אפשר לרענן."); return; } setClickFocusedOwnerId(id); setWaitingExpandedId(id); setClickWorkspaceStates(previous => ({ ...previous, [id]: { open: true, section: "service" } })); window.setTimeout(() => document.querySelector(`[data-waiting-member="${id}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50); }} onFindMatch={singleId => openClickPair(singleId)} /><p className="px-1 text-[11px] leading-5 text-[#766a82]">כל מנוי מחזיק סביבת קליק אחת. רכישות ופרופילים שטרם הושלמו זמינים באזור המקופל למעלה.</p></>}
            {unmatchedSearchIsDebouncing || unmatchedQueueIsLoading ? <div className="rounded-xl bg-white p-8 text-center text-[#191265]">{unmatchedNameSearch.trim() ? "מחפשת לפי שם..." : "טוענת את תור הממתינים..."}</div> : unmatchedView === "nonresponse" ? <ResponseFollowupSection profiles={typedSingles.filter(profile => isWaitingQueueCategoryEligible(profile, "nonresponse"))} summaries={responseSummaries} loading={responsesLoading} error={responsesError} refresh={() => void refetchResponses()} onPhoto={setLightboxUrl} searchQuery={debouncedUnmatchedNameSearch} /> : <>

            <div className="bg-white rounded-xl p-3 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-[#191265]">{waitingTreatmentTitle(unmatchedView)}</p>
                <p className="text-xs text-[#727272]">{unmatchedSortOrder === "longest" ? "ממוינים מההמתנה הארוכה לקצרה" : "ממוינים מההמתנה הקצרה לארוכה"} לפי השליחה האישית האחרונה; למי שטרם קיבלו, מהשלמת הפרופיל. רק חברי מאגר פעילים ומשולמים עם שאלון והסכמה. מועמדות פנימית שלא נשלחה אינה נספרת.</p>
                <p className="text-xs font-semibold text-[#191265] mt-1">{unmatchedLoading ? "טוענת נתונים מעודכנים..." : `${unmatchedResult.total} ממתינים לטיפול · עמוד ${unmatchedResult.page} מתוך ${Math.max(1, Math.ceil(unmatchedResult.total / unmatchedResult.limit))}`}{unmatchedQueueIsRefreshing && !unmatchedLoading ? " · מרעננת..." : ""}</p>
                <p className="mt-2 text-[11px] text-[#727272]">הסינון מחושב על כל הרשימה לפני החלוקה לעמודים. פרופיל שסומן בקושי מופיע רק בטאב הקושי. בין שאר קבוצות הטיפול יכולה להיות חפיפה.</p>
              </div>
              <button
                onClick={() => { void refreshScoringData(); }}
                className="text-xs text-[#191265] bg-[#f0eadc] px-3 py-1.5 rounded-lg hover:bg-[#ffe27c] transition-colors"
              >
                <RefreshCw size={12} className="inline ml-1" />
                רענן
              </button>
            </div>
            <div className="rounded-xl bg-white p-3 shadow-sm">
              <label htmlFor="unmatched-sort-order" className="mb-2 block text-xs font-bold text-[#191265]">סדר לפי זמן המתנה</label>
              <select id="unmatched-sort-order" value={unmatchedSortOrder} onChange={event => changeUnmatchedSortOrder(event.target.value as WaitingQueueSortOrder)} className="w-full rounded-lg border border-[#191265]/20 bg-white px-3 py-2 text-sm text-[#191265] focus:outline-none focus:ring-2 focus:ring-[#ffe27c]">
                <option value="longest">ההמתנה הארוכה ביותר קודם (ברירת המחדל)</option>
                <option value="shortest">ההמתנה הקצרה ביותר קודם</option>
              </select>
            </div>
            {!unmatchedLoading && !unmatchedError && <WaitingQueuePagination page={unmatchedPage} total={unmatchedResult.total} limit={unmatchedResult.limit} disabled={unmatchedFetching} onPageChange={changeUnmatchedPage} />}
            {unmatchedError ? (
              <div className="bg-white rounded-xl p-8 text-center text-rose-800">לא הצלחנו לטעון את הרשימה כרגע. לחצי ״רענן״ כדי לנסות שוב.</div>
            ) : unmatchedLoading ? (
              <div className="bg-white rounded-xl p-8 text-center text-[#191265]">טוענת את תור הממתינים לפי זמן ההמתנה...</div>
            ) : (clickWaitingMembers as any[]).length === 0 ? (
              <div className="bg-white rounded-xl p-8 text-center">
                <div className="text-4xl mb-3">{hasUnmatchedNameSearch ? "🔎" : unmatchedResult.total ? "↩" : "🎉"}</div>
                <p className="text-[#191265] font-bold">{hasUnmatchedNameSearch ? "לא נמצאו ממתינים בשם הזה" : unmatchedResult.total ? "אין אנשים בעמוד הזה" : "אין כרגע התאמות שממתינות לטיפול"}</p>
                <p className="text-xs text-[#727272] mt-1">{hasUnmatchedNameSearch ? "אפשר לנסות שם אחר או לנקות את החיפוש." : unmatchedResult.total ? "ייתכן שהרשימה התעדכנה לאחר שליחה. חזרי לעמוד הקודם." : "אין כרגע פרופילים בקבוצה הזו"}</p>
                {hasUnmatchedNameSearch ? <button type="button" onClick={() => changeUnmatchedNameSearch("")} className="mt-3 text-xs underline text-[#191265]">נקה חיפוש</button> : unmatchedResult.total > 0 && <button onClick={() => setUnmatchedPage(page => Math.max(1, page - 1))} className="mt-3 text-xs underline text-[#191265]">לעמוד הקודם</button>}
              </div>
            ) : (<>
              {(clickWaitingMembers as any[]).map((s: any) => {
                const full = profileById.get(s.id);
                const profile = { ...s, ...full, ...asMatchProfile(full || s) };
                const missing = waitingProfileMissingFields(profile);
                const isExpanded = waitingExpandedId === s.id;
                const sentHistory = s.isFocusedClickMember ? (matchHistoryBySingleId.get(s.id) || []).map(entry => ({ ...entry, sentAt: entry.proposedAt })) : s.matchHistory || [];
                const receivedThisWeek = sentHistory.some((entry: any) => Number(entry.sentAt || 0) >= startOfCurrentWeek());
                const isPersonalQueue = unmatchedView === "personalMatchmaking";
                const isVipQueue = unmatchedView === "vipWeekly";
                const isVipQueueMember = s.isVipWeekly === true || s.isCoachingClient === true || s.isNotBasic === true;
                const staffActions = <>
                  <ProfileMatchingDifficultyControl profile={profile} compact />
                  <button type="button" onClick={() => setPersonalMatchmaking.mutate({ id: s.id, enabled: !s.isPersonalMatchmaking })} disabled={setPersonalMatchmaking.isPending} className={`min-h-10 rounded-lg px-3 py-2 text-xs font-bold ${s.isPersonalMatchmaking ? "bg-violet-200 text-violet-900" : "border border-violet-200 text-violet-800"}`}><HeartHandshake size={14} className="inline ml-1" />{s.isPersonalMatchmaking ? "הסר סימון קליק אישי" : "לקליק אישי"}</button>
                  <button type="button" onClick={() => setVipWeekly.mutate({ id: s.id, enabled: !s.isVipWeekly })} disabled={setVipWeekly.isPending} className={`min-h-10 rounded-lg px-3 py-2 text-xs font-bold ${s.isVipWeekly ? "bg-yellow-200 text-yellow-900" : "border border-yellow-300 text-yellow-900"}`}><Sun size={14} className="inline ml-1" fill="currentColor" />{s.isVipWeekly ? "הסר מ־VIP" : "ל־VIP שבועי"}</button>
                </>;
                return <section key={s.id} id={`click-member-${s.id}`} data-waiting-member={s.id} onClickCapture={event => { if (!isPersonalQueue) return; const anchor = (event.target as Element).closest?.("a"); if (anchor?.getAttribute("href") === `/crm/click-map/${s.id}`) { anchor.setAttribute("href", clickMapEditorHref(clickNavigationContext(s.id))); rememberClickMapOrigin(s.id); } }} className={`rounded-xl shadow-sm overflow-hidden ${profile.isCoachingClient ? "bg-pink-50 border border-pink-200" : isPersonalQueue ? "bg-[#fdfbff] border border-violet-200" : "bg-white border border-orange-100"}`}>
                  <div className={isPersonalQueue ? "p-3" : "p-4"}>
                    <div className="flex min-w-0 flex-wrap items-start gap-3">
                      <ProfilePhoto profile={profile} onPhoto={setLightboxUrl} size="comparison" />
                      <div data-waiting-member-info={s.id} className="min-w-[min(100%,16rem)] flex-1 [overflow-wrap:anywhere]">
                        <div className="flex flex-wrap gap-2 items-center">
                          <h3 className="font-bold text-[#191265]">{s.firstName} {s.lastName || ""}</h3><ProfileStaffMarkers profile={profile} compact />
                          <span className="rounded-full bg-orange-100 px-2 py-1 text-xs font-bold text-orange-800">{s.isFocusedClickMember ? "כרטיס הקליק שנבחר" : `${s.waitingDays} ימים ללא התאמה שנשלחה`}</span>
                          {isPersonalQueue && <span className="rounded-full bg-violet-100 px-2 py-1 text-xs font-bold text-violet-900">סימון צוות קליק אישי · נכנס לפני {elapsedSince(s.personalMatchmakingStartedAt)}</span>}
                          {isVipQueue && isVipQueueMember && <span className={`rounded-full px-2 py-1 text-xs font-bold ${receivedThisWeek ? "bg-green-100 text-green-800" : "bg-yellow-100 text-yellow-900"}`}>{receivedThisWeek ? "✓ קיבל/ה התאמה השבוע" : `☀️ עדיפות VIP שבועית${s.vipWeeklyStartedAt ? ` · נכנס/ה לפני ${elapsedSince(s.vipWeeklyStartedAt)}` : " · מלווה/דורש תשומת לב"}`}</span>}
                          {!s.isFocusedClickMember && !s.lastMatchAt && <span className="rounded-full bg-red-50 px-2 py-1 text-xs text-red-700">טרם תועדה שליחה</span>}
                          {profile.plusStatus === "active" && profile.plusBillingStatus === "active" && <span className="rounded-full bg-[#191265] text-[#ffe27c] px-2 py-1 text-xs font-bold">Plus פעיל</span>}
                          {profile.boostStatus === "active" && <span className="rounded-full bg-fuchsia-100 text-fuchsia-800 px-2 py-1 text-xs font-bold">אישור Boost פעיל</span>}
                          {s.feedbackNeedsMatchmaking && <span className="rounded-full bg-violet-100 text-violet-800 px-2 py-1 text-xs">בקשת טיפול ממשוב</span>}
                          {s.hasBlockingProposal && <span className="rounded-full bg-yellow-100 text-yellow-800 px-2 py-1 text-xs">התאמה פתוחה לטיפול</span>}
                        </div>
                        <p className="text-xs text-[#727272] mt-2">{profile.gender === "female" ? "אישה" : "גבר"} · {displayAge(profile.age)} · {profile.city || "עיר לא צוינה"} · {profile.education ? EDUCATION_LABELS[profile.education] || profile.education : "השכלה לא צוינה"}</p>
                        <p className="text-xs text-[#727272] mt-1">{s.isFocusedClickMember ? "כרטיס שנפתח ישירות מקליק" : s.lastMatchAt ? `שליחה אחרונה: ${new Date(s.lastMatchAt).toLocaleDateString("he-IL")}` : "ההמתנה נספרת מהשלמת הפרופיל"} · {sentHistory.length} התאמות מתועדות</p>
                        <p className="text-xs text-[#727272] mt-1">{s.databasePurchasedAt ? `רכישת מאגר: ${new Date(s.databasePurchasedAt).toLocaleDateString("he-IL")}` : "תאריך רכישה לא תועד"}</p>
                        {full && missing.length > 0 && <p className="text-xs text-red-700 mt-2">פרטים חסרים: {missing.join(", ")}</p>}
                        {!full && <p className="text-xs text-[#727272] mt-2">{singlesLoading ? "טוענת את פרטי הפרופיל המלאים..." : "פרטי הפרופיל המלאים לא נטענו. לחצי רענן כדי לנסות שוב."}</p>}
                      </div>
                      <div data-waiting-member-actions={s.id} className="flex w-full min-w-0 flex-wrap items-center gap-2 border-t border-[#191265]/10 pt-3 [&>*]:max-w-full">
                        {isPersonalQueue && <a href={clickMapEditorHref(clickNavigationContext(s.id))} onClick={event => { event.stopPropagation(); rememberClickMapOrigin(s.id); }} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-violet-300 bg-[#f3eef8] px-3 py-2 text-xs font-bold text-[#191265] hover:bg-violet-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]" title="פתיחת מפת הקליק בסביבת הצוות">מפת קליק</a>}
                        {isPersonalQueue && <ClickMapQuickShare key={`waiting-click-share-${s.id}`} singleId={s.id} direct />}
                        {isPersonalQueue ? <details className="group min-w-0 rounded-lg border border-violet-200 bg-white"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 [&::-webkit-details-marker]:hidden"><span>פעולות צוות</span><ChevronDown size={13} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" /></summary><div className="flex flex-wrap gap-2 border-t border-violet-100 p-2">{staffActions}</div></details> : staffActions}
                        <button type="button" disabled={!full} aria-expanded={isExpanded} onClick={() => setWaitingExpandedId(isExpanded ? null : s.id)} className="rounded-lg border border-[#191265]/20 px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-40">{isExpanded ? "סגור פרופיל" : "פרופיל מלא והיסטוריה"}</button>
                        <button type="button" onClick={() => isPersonalQueue ? openClickPair(s.id) : openAdvancedForUnmatched(profile)} disabled={isPersonalQueue ? !full : s.hasBlockingProposal || !s.photoUrl || !full} className="rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-white disabled:opacity-40">{isPersonalQueue ? "בדיקת זוג ושליחת זהב" : "חיפוש מתקדם להתאמה"}</button>
                        {isPersonalQueue && <button type="button" onClick={() => openAdvancedForUnmatched(profile)} disabled={!full} className="min-h-11 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-40">חיפוש מתקדם להתאמה</button>}
                      </div>
                    </div>
                    {s.hasBlockingProposal && <div className="mt-3 rounded-lg bg-yellow-50 text-yellow-900 p-3 text-xs">קיימת התאמה פתוחה שמונעת שליחה חדשה. <button type="button" onClick={() => { if (isPersonalQueue) setClickFocusedOwnerId(s.id); setMatchSearch(s.firstName); setMatchSubTab(s.blockingMatchStatus === "matched" ? "mutual_yes" : "proposed"); setActiveTab("matches"); }} className="underline font-bold">פתחי את ההתאמה לטיפול</button></div>}
                    {isPersonalQueue && <ClickProfileWorkspace singleId={s.id} firstName={s.firstName}
                      navigationState={clickWorkspaceStates[s.id] ?? { open: false, section: "candidates" }} onNavigationChange={state => setClickWorkspaceStates(previous => ({ ...previous, [s.id]: state }))}
                      candidates={<><PersonalMatchmakingCandidates key={`waiting-click-notebook-${s.id}`} singleId={s.id} firstName={s.firstName} embedded onInspectPair={candidateId => openClickPair(s.id, candidateId)} onViewProfile={candidateId => openClickCandidateProfile(s.id, candidateId)} renderGoldActions={candidateId => renderGoldPairActions(s.id, candidateId)} />
                        <details className="rounded-lg border border-violet-100 p-2"><summary className="cursor-pointer text-xs font-bold text-[#766a82]">ארכיון מועמדויות</summary><PersonalMatchmakingCandidates singleId={s.id} firstName={s.firstName} embedded embeddedTab="archived" renderGoldActions={candidateId => renderGoldPairActions(s.id, candidateId)} /></details>
                        <ClickSystemRecommendations key={`waiting-click-recommendations-${s.id}`} singleId={s.id} firstName={s.firstName} embedded
                          onViewProfile={candidateId => openClickCandidateProfile(s.id, candidateId)}
                          onInspectPair={recommendation => openClickRecommendationPair(s.id, s.firstName, recommendation, false)}
                          onPrepareForSend={recommendation => openClickRecommendationPair(s.id, s.firstName, recommendation, true)} renderGoldActions={candidateId => renderGoldPairActions(s.id, candidateId)} /></>}
                      sent={<><ClickSentMatches singleId={s.id} firstName={s.firstName} matches={typedMatches} onPreparePair={candidateId => openClickPair(s.id, candidateId)} renderGoldActions={candidateId => renderGoldPairActions(s.id, candidateId)} onChanged={refetchMatches} /><details className="mt-3 rounded-lg border border-violet-100 p-2"><summary className="cursor-pointer text-xs font-bold text-[#766a82]">הצעות שניתנו בעבר · תיעוד ידני</summary><PersonalMatchmakingCandidates singleId={s.id} firstName={s.firstName} embedded embeddedTab="offered" renderGoldActions={candidateId => renderGoldPairActions(s.id, candidateId)} onSaved={() => { void trpcUtils.personalMatchmaking.serviceFrames.invalidate({ singleId: s.id }); void refetchMatches(); }} /></details></>}
                      service={<div className="space-y-3"><ClickServiceDetails singleId={s.id} /><p className="text-xs leading-6 text-[#766a82]">מועמדות שמורה אינה התאמה שנשלחה. סימון של התאמה שנשלחה נעשה בלשונית ההתאמות ונקשר למסגרת עם מועד הפגישה המתאים.</p><a href={clickMapEditorHref(clickNavigationContext(s.id))} onClick={() => rememberClickMapOrigin(s.id)} className="inline-flex min-h-11 items-center rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-[#191265]">פתיחת מפת הקליק</a></div>}
                      pair={<>
                        {clickCandidateProfile !== null && clickCandidateProfile.ownerId === s.id && profileById.has(clickCandidateProfile.candidateId) && <section id={`click-candidate-profile-${s.id}`} className="scroll-mt-5 rounded-xl border border-violet-200 bg-white p-3"><div className="mb-3 flex flex-wrap justify-between gap-2"><h3 className="text-sm font-bold text-[#191265]">פרופיל מועמד עבור {s.firstName}</h3><button type="button" onClick={() => { setClickCandidateProfile(null); document.getElementById(clickPairOwnerId === s.id ? `click-pair-${s.id}` : clickAdvancedOwnerId === s.id ? `click-search-${s.id}` : `click-member-${s.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); }} className="min-h-10 rounded-lg border border-[#191265]/20 px-3 text-xs">{clickPairOwnerId === s.id ? `חזרה לבדיקת הזוג של ${s.firstName}` : clickAdvancedOwnerId === s.id ? `חזרה לחיפוש של ${s.firstName}` : `חזרה לכרטיס הקליק של ${s.firstName}`}</button></div><MatchProfileCard profile={asMatchProfile(profileById.get(clickCandidateProfile.candidateId)!)} horizontal onPhoto={setLightboxUrl} sentCount={matchHistoryBySingleId.get(clickCandidateProfile.candidateId)?.length || 0} /><div className="mt-3">{renderGoldPairActions(s.id, clickCandidateProfile.candidateId)}</div><InternalAdminNotes singleId={clickCandidateProfile.candidateId} /></section>}
                        {clickAdvancedOwnerId === s.id && <section id={`click-search-${s.id}`} hidden={clickPairOwnerId === s.id} className="scroll-mt-5 rounded-xl border border-violet-200 bg-[#faf7fd] p-3"><div className="mb-3 flex flex-wrap justify-between gap-2"><h3 className="text-sm font-bold text-[#191265]">חיפוש התאמה עבור {s.firstName}</h3><button type="button" onClick={() => { returnToClickMember(s.id); setClickAdvancedOwnerId(null); }} className="min-h-10 rounded-lg border border-[#191265]/20 px-3 text-xs">חזרה לכרטיס הקליק של {s.firstName}</button></div>{filterCompatTarget === s.id ? renderAdvancedSearch(true) : <p role="alert" className="text-sm text-[#191265]">החיפוש השתנה. אפשר לפתוח מחדש חיפוש עבור {s.firstName} בכפתור שבכרטיס.</p>}</section>}
                        {clickPairOwnerId === s.id && <section id={`click-pair-${s.id}`} className="scroll-mt-5 rounded-xl border-2 border-[#d7b86a] bg-[#fffaf0] p-3"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-[#191265]">ההתאמה של {s.firstName}</h3><button type="button" onClick={() => { returnToClickMember(s.id); selectCompatPersonB(null); if (clickAdvancedOwnerId === s.id) window.setTimeout(() => document.getElementById(`click-search-${s.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50); }} className="min-h-10 rounded-lg border border-[#191265]/20 px-3 text-xs">{clickAdvancedOwnerId === s.id ? `חזרה לחיפוש של ${s.firstName}` : `חזרה לכרטיס הקליק של ${s.firstName}`}</button></div>{renderCompatibilityPanel(true)}</section>}
                      </>}
                    />}
                    {isExpanded && <div className="mt-4 border-t border-[#e9e8e8] pt-4">
                      <WaitingMemberProfile profile={profile} history={sentHistory} renderHistoryActions={renderGoldHistoryActions} databasePurchasedAt={s.databasePurchasedAt} onPhoto={setLightboxUrl} onEdit={() => setEditingSingleId(s.id)} onDeactivate={() => { if (window.confirm(`להעביר את ${s.firstName} ללא פעילים? הפרופיל לא יקבל התאמות חדשות.`)) toggleActive.mutate({ singleId: s.id, isActive: false }); }} deactivatePending={toggleActive.isPending} onClosed={refreshAfterProfileClosure}>
                        <AdminNotesField singleId={s.id} />
                      </WaitingMemberProfile>
                    </div>}
                  </div>
                </section>;
              })}
              {unmatchedResult.total > unmatchedResult.limit && <WaitingQueuePagination page={unmatchedPage} total={unmatchedResult.total} limit={unmatchedResult.limit} disabled={unmatchedFetching} onPageChange={changeUnmatchedPage} />}
            </>)}
            </>}
          </div>
        )}

        {/* Tokens Tab */}
        {activeTab === "tokens" && (
          <div className="space-y-4">
            {/* Create token */}
            <div className="bg-white rounded-xl p-4 shadow-sm">
              <h3 className="font-bold text-[#191265] mb-3">צור קישור גישה חינמית</h3>
              <div className="space-y-2">
                <input
                  type="text"
                  value={inviteNote}
                  onChange={e => setInviteNote(e.target.value)}
                  placeholder="הערה לזיהוי (שם האדם)"
                  className="w-full px-3 py-2 border border-[#e9e8e8] rounded-lg text-sm focus:outline-none focus:border-[#191265]"
                />
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={e => setInviteEmail(e.target.value)}
                    placeholder="אימייל ספציפי (אופציונלי - לנעילה לאדם מסוים)"
                    className="flex-1 px-3 py-2 border border-[#e9e8e8] rounded-lg text-sm focus:outline-none focus:border-[#191265]"
                  />
                  <Button
                    onClick={() => createToken.mutate({ note: inviteNote || undefined, boundEmail: inviteEmail || undefined })}
                    disabled={createToken.isPending}
                    className="bg-[#191265] text-white hover:bg-[#1800ad] whitespace-nowrap"
                  >
                    <Gift size={14} className="ml-1" />
                    צור קישור
                  </Button>
                </div>
              </div>
              <p className="text-xs text-[#727272] mt-2">הקישור יאפשר כניסה חינמית חד-פעמית למאגר ללא תשלום. תוקף: 30 יום.</p>
            </div>

            {/* Token list */}
            <div className="space-y-2">
              {typedTokens.length === 0 && (
                <div className="bg-white rounded-xl p-6 text-center text-[#727272] text-sm">אין טוקנים עדיין</div>
              )}
              {typedTokens.map(token => {
                const inviteUrl = `${baseUrl}/join?free_token=${token.token}`;
                return (
                  <div key={token.id} className={`bg-white rounded-xl p-4 shadow-sm border-r-4 ${token.usedAt ? "border-gray-200 opacity-60" : "border-green-400"}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        {token.note && <p className="font-semibold text-[#191265] text-sm">{token.note}</p>}
                        <div className="flex flex-col gap-1.5 mt-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-[#727272]">קוד:</span>
                            <code className="text-sm bg-[#f8f6f0] px-2 py-1 rounded font-mono text-[#191265] font-bold tracking-wider">{token.token}</code>
                            <button
                              onClick={() => { navigator.clipboard.writeText(token.token); toast.success("הקוד הועתק!"); }}
                              className="text-[#191265] hover:text-[#1800ad] flex items-center gap-1 text-xs"
                              title="העתק קוד בלבד"
                            >
                              <Copy size={13} />
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-[#727272]">לינק:</span>
                            <code className="text-xs bg-[#f8f6f0] px-2 py-1 rounded font-mono text-[#727272] max-w-[180px] truncate">{inviteUrl}</code>
                            <button
                              onClick={() => { navigator.clipboard.writeText(inviteUrl); toast.success("הלינק הועתק!"); }}
                              className="text-[#727272] hover:text-[#191265] flex items-center gap-1 text-xs"
                              title="העתק לינק מלא"
                            >
                              <Copy size={13} />
                            </button>
                          </div>
                        </div>
                       <p className="text-xs text-[#727272] mt-1">
                          נוצר: {new Date(token.createdAt).toLocaleDateString("he-IL")}
                          {token.usedAt && ` · נוצל: ${new Date(token.usedAt).toLocaleDateString("he-IL")} ע"י ${token.usedByEmail || "?"}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {token.usedAt ? (
                          <Badge className="text-xs bg-gray-100 text-gray-500">✅ נוצל</Badge>
                        ) : (
                          <Badge className="text-xs bg-green-100 text-green-700">🟢 פעיל</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Inactive Leads Tab - paid but didn't complete questionnaire */}
        {activeTab === "inactive_leads" && (
          <div className="space-y-2">
            <div className="bg-[#ffe27c]/20 border border-[#ffe27c] rounded-xl p-3 mb-3">
              <p className="text-sm text-[#191265] font-semibold">💰 לידים שרכשו כניסה למאגר אך לא השלימו את השאלון המדעי</p>
              <p className="text-xs text-[#727272] mt-1">ניתן לפנות אליהם בוואטסאפ ולעודד להשלים את התהליך</p>
            </div>
            {(inactiveSingles as any[]).length === 0 && (
              <div className="bg-white rounded-xl p-8 text-center text-[#727272]">
                <div className="text-4xl mb-2">🎉</div>
                <p>אין לידים ממתינים, כולם השלימו את השאלון!</p>
              </div>
            )}
            {(inactiveSingles as any[]).map((s: any) => (
              <div key={s.id} data-crm-profile-row={s.id} className={`rounded-xl p-4 shadow-sm border-r-4 border-yellow-400 ${profileStaffSurface(s)}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[#191265]">{s.firstName} {s.lastName}</span><ProfileStaffMarkers profile={s} compact />
                      <Badge className="text-xs bg-yellow-100 text-yellow-700">⏳ לא השלים שאלון</Badge>
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-sm text-[#727272] flex-wrap">
                      {s.email && <span>✉️ {s.email}</span>}
                      {s.phone && <span>📞 {s.phone}</span>}
                      <span className="text-xs">{s.createdAt ? new Date(s.createdAt).toLocaleDateString('he-IL') : ''}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {s.phone && (
                      <a
                        href={`https://wa.me/972${s.phone.replace(/^0/, '').replace(/-/g, '')}?text=${encodeURIComponent('היי ' + s.firstName + ', שמתי לב שנרשמת למאגר הרווקים של הילית אך טרם השלמת את השאלון המדעי. השאלון הוא שלב חשוב שמאפשר לנו למצוא לך התאמה מדויקת. אשמח לעזור אם יש שאלות!')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="bg-[#25D366] text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-[#1da851] transition-colors"
                      >
                        💬 וואטסאפ
                      </a>
                    )}
                    {s.questionnaireToken && (
                      <button
                        onClick={() => {
                          const url = `${window.location.origin}/join/questionnaire?token=${s.questionnaireToken}`;
                          navigator.clipboard.writeText(url);
                          toast.success('קישור לשאלון הועתק!');
                        }}
                        className="bg-[#191265] text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-[#1800ad] transition-colors"
                      >
                        🔗 העתק קישור
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Missing Data Tab - singles with age=0 or empty city */}
        {activeTab === "missing_data" && (
          <MissingDataTab onScoringDataChanged={() => { void refreshScoringData(); }} />
        )}
        {/* Compatibility Check Tab */}
        {activeTab === "compatibility" && (
          <>
          {renderWaitingQueueReturn()}
          {(compatPersonA || compatPersonB) && (
            <div className="mb-4 flex justify-end">
              <button type="button" disabled={singlesLoading} className="rounded-xl bg-[#191265] px-4 py-2 text-sm font-bold text-white disabled:opacity-40" onClick={() => {
                const selectedId = compatPersonA ?? compatPersonB;
                if (selectedId === null) return;
                const target = profileById.get(selectedId);
                if (!target) { toast.error("הפרופיל עדיין לא נטען. אפשר לנסות שוב."); return; }
                selectFilterTarget(target);
                setActiveTab("filter_search");
              }}>{compatPersonA ? "חיפוש מתקדם לאדם הראשון שנבחר" : "חיפוש מתקדם לאדם השני שנבחר"}</button>
            </div>
          )}
          {renderCompatibilityPanel(false)}
          </>
        )}
        {/* Profile Update Requests Tab */}
        {activeTab === "update_requests" && (
          <div className="space-y-4">
            {updateRequests.length === 0 ? (
              <div className="text-center py-12 text-[#727272]">
                <div className="text-4xl mb-3">✅</div>
                <p className="font-semibold">אין בקשות עדכון ממתינות</p>
              </div>
            ) : (
              updateRequests.map((req: any) => {
                const changes = JSON.parse(req.req.changesJson || "{}");
                const single = req.single;
                return (
                  <div key={req.req.id} data-crm-profile-row={single.id} className={`rounded-2xl shadow-sm p-5 text-right border border-[#f0f0f0] ${profileStaffSurface(single)}`}>
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex gap-2">
                        <button
                          onClick={() => approveUpdateMutation.mutate({ requestId: req.req.id, action: "approve" })}
                          disabled={approveUpdateMutation.isPending}
                          className="bg-green-600 text-white font-bold px-4 py-2 rounded-xl text-sm hover:bg-green-700 transition-colors disabled:opacity-50"
                        >
                          ✓ אשר
                        </button>
                        <button
                          onClick={() => rejectUpdateMutation.mutate({ requestId: req.req.id, action: "reject" })}
                          disabled={rejectUpdateMutation.isPending}
                          className="bg-red-500 text-white font-bold px-4 py-2 rounded-xl text-sm hover:bg-red-600 transition-colors disabled:opacity-50"
                        >
                          ✗ דחה
                        </button>
                      </div>
                      <div>
                        <h3 className="font-black text-[#191265] text-lg">{single.firstName} {single.lastName}</h3><ProfileStaffMarkers profile={single} compact />
                        <p className="text-sm text-[#727272]">{single.email} • {single.phone}</p>
                        <p className="text-xs text-[#aaa]">{new Date(req.req.createdAt).toLocaleString("he-IL")}</p>
                      </div>
                    </div>
                    {/* Photo */}
                    {req.req.pendingPhotoUrl && (
                      <div className="mb-4 flex justify-end">
                        <div>
                          <p className="text-xs text-[#727272] mb-1 text-right">תמונה חדשה:</p>
                          <img src={req.req.pendingPhotoUrl} alt="תמונה חדשה" className="w-24 h-24 rounded-xl object-cover border-2 border-[#ffe27c]" />
                        </div>
                      </div>
                    )}
                    {/* Changes */}
                    <div className="bg-[#f9f7f3] rounded-xl p-4">
                      <p className="text-xs font-bold text-[#191265] mb-2">שינויים מבוקשים:</p>
                      <div className="grid grid-cols-2 gap-2">
                        {Object.entries(changes).map(([key, value]: [string, any]) => (
                          <div key={key} className="text-sm">
                            <span className="text-[#727272] text-xs">{key}: </span>
                            <span className="font-semibold text-[#191265]">{String(value)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
                    </div>
        )}

        {/* Filter Search Tab */}
        {activeTab === "filter_search" && renderAdvancedSearch(false)}

        {/* Inactive Singles Tab */}
        {activeTab === "inactive" && (
          <div className="space-y-4">
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 mb-3">
              <p className="text-sm text-[#191265] font-semibold">🚫 חברי מאגר לא פעילים — אפשר להפעיל אותם חזרה</p>
              <p className="text-xs text-[#727272] mt-1">{(allInactiveSingles as any[]).length} חברי מאגר לא פעילים</p>
            </div>
            {savedInactiveProfileId !== null && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs text-[#191265]"><p>מוצג הפרופיל שנפתח מהתאמות קליק.</p><button type="button" onClick={() => setSavedInactiveProfileId(null)} className="min-h-11 rounded-lg border border-violet-200 bg-white px-3 font-bold">הצגת כל הלא פעילים</button></div>}
            <InactiveProfilesSearch key={savedInactiveProfileId ?? "all-inactive"} profiles={savedInactiveProfileId === null ? allInactiveSingles as any[] : (allInactiveSingles as any[]).filter(profile => profile.id === savedInactiveProfileId)}>
                {(s: any) => (
                  <div key={s.id} data-crm-profile-row={s.id} className={`rounded-xl p-4 shadow-sm border-r-4 border-red-300 ${profileStaffSurface(s)}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-[#191265]">{s.firstName} {s.lastName}</span><ProfileStaffMarkers profile={s} compact />
                          {s.gender && <span className="text-xs bg-gray-100 px-2 py-0.5 rounded">{s.gender === 'male' ? 'גבר' : 'אישה'}</span>}
                          {s.age > 0 && <span className="text-xs text-[#727272]">{s.age}</span>}
                          {s.city && <span className="text-xs text-[#727272]">📍 {s.city}</span>}

                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-[#727272] flex-wrap">
                          {s.height && <span>{s.height} ס"מ</span>}
                          {s.religiosity && <span>· {RELIGIOSITY_LABELS[s.religiosity] || s.religiosity}</span>}
                          {s.maritalStatus && <span>· {MARITAL_LABELS[s.maritalStatus] || s.maritalStatus}</span>}
                          {s.wantsKids && <span>· {s.wantsKids === 'yes' ? '👶 כן' : s.wantsKids === 'no' ? '👶 לא' : '👶 פתוח'}</span>}
                          {s.education && <span>· {EDUCATION_LABELS[s.education] || s.education}</span>}
                        </div>
                        <div className="flex items-center gap-3 mt-0.5 text-xs text-[#727272] flex-wrap">
                          {s.email && <span>✉️ {s.email}</span>}
                          {s.phone && <span>📞 {s.phone}</span>}
                          <span>נרשם: {s.createdAt ? new Date(s.createdAt).toLocaleDateString('he-IL') : ''}</span>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <ProfileClosureDialog
                          profile={{ id: s.id, firstName: s.firstName, lastName: s.lastName, isActive: false }}
                          onClosed={refreshAfterProfileClosure}
                        />
                        <button
                          onClick={() => {
                            toggleActive.mutate({ singleId: s.id, isActive: true });
                            refetchInactive();
                            toast.success(`${s.firstName} הופעל מחדש!`);
                          }}
                          className="bg-green-500 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-green-600 transition-colors"
                        >
                          ✅ הפעל מחדש
                        </button>
                        {s.phone && (
                          <a
                            href={`https://wa.me/972${s.phone.replace(/^0/, '').replace(/-/g, '')}?text=${encodeURIComponent('היי ' + s.firstName + ', רציתי לבדוק אם את/ה מעוניין/ת לחזור למאגר הרווקים?')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-[#25D366] text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-[#1da851] transition-colors"
                          >
                            💬 ואטסאפ
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                )}
            </InactiveProfilesSearch>
          </div>
        )}
        {activeTab === "dashboard" && (
          <MatchmakingDashboard />
        )}
        {activeTab === "boost" && (
          <BoostMembersAdminSection />
        )}
        {activeTab === "plus" && (
          <PlusPilotAdminSection />
        )}
        {activeTab === "live_october" && (
          <LiveOctoberAdminSection />
        )}
        {activeTab === "november_members" && (
          <NovemberMembersAdminSection />
        )}
        {activeTab === "testimonials" && (
          <TestimonialManagementSection />
        )}
        {activeTab === "daily_report" && (
          <DailyReportManagementSection />
        )}
      </div>
    </div>
  );
}
// ── MissingDataTab ────────────────────────────────────────────────────────────────────────────────
function MissingDataTab({ onScoringDataChanged }: { onScoringDataChanged: () => void }) {
  const { data: rows = [], isLoading, refetch } = trpc.admin.getMissingData.useQuery();
  const patchMutation = trpc.admin.patchMissingData.useMutation({
    onSuccess: () => { onScoringDataChanged(); toast.success("נשמר!"); refetch(); },
    onError: () => toast.error("שגיאה בשמירה"),
  });

  // Local edit state: id -> { age, city, gender }
    const [edits, setEdits] = useState<Record<number, Record<string, string>>>({});
  const [editingId, setEditingId] = useState<number | null>(null);
  const [filterSeverity, setFilterSeverity] = useState<"all" | "critical" | "medium" | "low">("all");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const getEdit = (id: number, field: string, fallback: string) =>
    edits[id]?.[field] ?? fallback;
  const setField = (id: number, field: string, value: string) =>
    setEdits(prev => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
  const save = (row: any) => {
    const e = edits[row.id];
    if (!e || Object.values(e).every(v => !v)) { toast.error("לא הוזנו נתונים לעדכון"); return; }
    const patch: any = { id: row.id };
    if (e.age) patch.age = parseInt(e.age);
    if (e.city) patch.city = e.city;
    if (e.gender) patch.gender = e.gender;
    if (e.height) patch.height = parseInt(e.height);
    if (e.religiosity) patch.religiosity = e.religiosity;
    if (e.education) patch.education = e.education;
    if (e.maritalStatus) patch.maritalStatus = e.maritalStatus;
    if (e.wantsKids) patch.wantsKids = e.wantsKids;
    if (e.hasKids) patch.hasKids = e.hasKids === "true";
    if (e.phone) patch.phone = e.phone;
    if (e.occupation) patch.occupation = e.occupation;
    patchMutation.mutate(patch);
  };
  const updateSingleInline = trpc.matchmaking.updateSingleInline.useMutation({
    onSuccess: () => { onScoringDataChanged(); toast.success("נשמר!"); refetch(); setEditingId(null); },
    onError: (error) => toast.error(error.message || "שגיאה בעדכון"),
  });

  if (isLoading) return <div className="text-center py-12 text-[#727272]">טוען...</div>;

  // Sort by severity (most missing first)
  const sortedRows = [...rows].sort((a: any, b: any) => (b.missingFields?.length || 0) - (a.missingFields?.length || 0));
  const searchedRows = sortedRows.filter((row: any) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (row.firstName || '').toLowerCase().includes(q) || (row.lastName || '').toLowerCase().includes(q) || (row.email || '').toLowerCase().includes(q) || (row.phone || '').includes(q);
  });
  const filteredRows = searchedRows.filter((row: any) => {
    const count = row.missingFields?.length || 0;
    if (filterSeverity === "critical") return count >= 5;
    if (filterSeverity === "medium") return count >= 3 && count < 5;
    if (filterSeverity === "low") return count >= 1 && count < 3;
    return true;
  });

  const criticalCount = sortedRows.filter((r: any) => (r.missingFields?.length || 0) >= 5).length;
  const mediumCount = sortedRows.filter((r: any) => { const c = r.missingFields?.length || 0; return c >= 3 && c < 5; }).length;
  const lowCount = sortedRows.filter((r: any) => { const c = r.missingFields?.length || 0; return c >= 1 && c < 3; }).length;

  return (
    <div className="space-y-3">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-3">
        <p className="text-sm text-amber-800 font-semibold">⚠️ {rows.length} רווקים עם פרטים חסרים בפרופיל</p>
        <p className="text-xs text-amber-600 mt-1">ניתן לעדכן ישירות, לשלוח הודעה, או להתקשר</p>
        <div className="flex gap-2 mt-2 flex-wrap">
          <button onClick={() => setFilterSeverity("all")} className={`text-xs px-3 py-1 rounded-full font-semibold transition-all ${filterSeverity === "all" ? "bg-amber-600 text-white" : "bg-amber-100 text-amber-700"}`}>הכל ({rows.length})</button>
          <button onClick={() => setFilterSeverity("critical")} className={`text-xs px-3 py-1 rounded-full font-semibold transition-all ${filterSeverity === "critical" ? "bg-red-600 text-white" : "bg-red-100 text-red-700"}`}>🔴 קריטי 5+ ({criticalCount})</button>
          <button onClick={() => setFilterSeverity("medium")} className={`text-xs px-3 py-1 rounded-full font-semibold transition-all ${filterSeverity === "medium" ? "bg-orange-600 text-white" : "bg-orange-100 text-orange-700"}`}>🟠 בינוני 3-4 ({mediumCount})</button>
          <button onClick={() => setFilterSeverity("low")} className={`text-xs px-3 py-1 rounded-full font-semibold transition-all ${filterSeverity === "low" ? "bg-yellow-600 text-white" : "bg-yellow-100 text-yellow-700"}`}>🟡 קל 1-2 ({lowCount})</button>
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="🔍 חיפוש לפי שם, מייל או טלפון..."
          className="w-full mt-2 border border-amber-200 rounded-lg px-3 py-2 text-sm text-[#191265] focus:outline-none focus:border-[#191265] bg-white"
        />
      </div>
      {filteredRows.length === 0 && (
        <div className="bg-white rounded-xl p-8 text-center text-[#727272]">
          <div className="text-4xl mb-2">✅</div>
          <p>אין רשומות חסרות נתונים!</p>
        </div>
      )}
      {filteredRows.map((row: any) => {
        const missingCount = row.missingFields?.length || 0;
        const borderColor = missingCount >= 5 ? "border-red-500" : missingCount >= 3 ? "border-orange-400" : "border-yellow-400";
        const completionLink = `https://hilitcaspi.com/join/questionnaire?token=${row.questionnaireToken || ''}`;
        const smsText = `היי ${row.firstName}, חסרים לנו כמה פרטים בפרופיל שלך במאגר של הילית כספי. השלימו כאן: ${completionLink}`;
        const waLink = row.phone ? `https://wa.me/972${row.phone?.replace(/^0/, '')}?text=${encodeURIComponent(smsText)}` : '';
        return (
        <div key={row.id} data-crm-profile-row={row.id} className={`rounded-xl p-4 shadow-sm border-r-4 ${borderColor} ${profileStaffSurface(row)}`}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span className="font-bold text-[#191265]">{row.firstName} {row.lastName}</span><ProfileStaffMarkers profile={row} compact />
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${missingCount >= 5 ? "bg-red-100 text-red-700" : missingCount >= 3 ? "bg-orange-100 text-orange-700" : "bg-yellow-100 text-yellow-700"}`}>{missingCount} חוסרים</span>
                {row.questionnaireCompletedAt ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold">✓ שאלון</span> : <span className="text-[10px] px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 font-semibold">⏳ ללא שאלון</span>}
                {row.createdAt && <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-semibold">📅 {new Date(row.createdAt).toLocaleDateString('he-IL')}</span>}
              </div>
              {/* Missing fields badges */}
              {row.missingFields && row.missingFields.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-2">
                  {(row.missingFields as string[]).map((f: string) => (
                    <span key={f} className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-semibold">❌ {f}</span>
                  ))}
                </div>
              )}
              {/* Contact buttons */}
              <div className="flex flex-wrap gap-2 mb-3">
                {row.phone && (
                  <a href={`tel:${row.phone}`} className="text-[10px] px-2 py-1 rounded-lg bg-green-100 text-green-700 font-semibold hover:bg-green-200 transition-colors">📞 {row.phone}</a>
                )}
                {row.phone && (
                  <a href={waLink} target="_blank" rel="noopener" className="text-[10px] px-2 py-1 rounded-lg bg-[#dcf8c6] text-green-800 font-semibold hover:bg-[#c5f0a5] transition-colors">💬 WhatsApp</a>
                )}
                {row.email && (
                  <a href={`mailto:${row.email}?subject=השלמת פרטים במאגר&body=${encodeURIComponent(smsText)}`} className="text-[10px] px-2 py-1 rounded-lg bg-blue-100 text-blue-700 font-semibold hover:bg-blue-200 transition-colors">✉️ מייל</a>
                )}
                <button onClick={() => { navigator.clipboard.writeText(smsText); toast.success("הודעה הועתקה!"); }} className="text-[10px] px-2 py-1 rounded-lg bg-purple-100 text-purple-700 font-semibold hover:bg-purple-200 transition-colors">📋 העתק הודעה</button>
                <button onClick={() => { navigator.clipboard.writeText(completionLink); toast.success("קישור הועתק!"); }} className="text-[10px] px-2 py-1 rounded-lg bg-indigo-100 text-indigo-700 font-semibold hover:bg-indigo-200 transition-colors">🔗 העתק קישור</button>
              </div>
              {/* Expandable edit section */}
              <button onClick={() => setExpandedId(expandedId === row.id ? null : row.id)} className="text-xs text-[#191265] underline mb-2">
                {expandedId === row.id ? "🔼 סגור עריכה" : "🔽 פתח לעריכה ישירה"}
              </button>
              {expandedId === row.id && (
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2 items-end mt-2">
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">מגדר</label>
                  <select value={getEdit(row.id, "gender", row.gender || "")} onChange={e => setField(row.id, "gender", e.target.value)}
                    className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]">
                    <option value="">בחר</option><option value="male">גבר</option><option value="female">אישה</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">גיל ({row.age || "?"})</label>
                  <input type="number" min={18} max={80} value={getEdit(row.id, "age", "")} onChange={e => setField(row.id, "age", e.target.value)}
                    placeholder="גיל" className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]" />
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">עיר ({row.city || "ריק"})</label>
                  <input type="text" value={getEdit(row.id, "city", "")} onChange={e => setField(row.id, "city", e.target.value)}
                    placeholder="עיר" className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]" />
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">גובה ({row.height || "?"})</label>
                  <input type="number" min={100} max={250} value={getEdit(row.id, "height", "")} onChange={e => setField(row.id, "height", e.target.value)}
                    placeholder="ס'מ" className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]" />
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">דתיות</label>
                  <select value={getEdit(row.id, "religiosity", "")} onChange={e => setField(row.id, "religiosity", e.target.value)}
                    className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]">
                    <option value="">בחר</option><option value="secular">חילוני/ת</option><option value="traditional">מסורתי/ת</option><option value="religious">דתי/ת</option><option value="orthodox">חרדי/ת</option><option value="datlash">דתל"ש</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">מצב משפחתי</label>
                  <select value={getEdit(row.id, "maritalStatus", "")} onChange={e => setField(row.id, "maritalStatus", e.target.value)}
                    className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]">
                    <option value="">בחר</option><option value="single">רווק/ה</option><option value="divorced">גרוש/ה</option><option value="widowed">אלמן/ה</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">רוצה ילדים</label>
                  <select value={getEdit(row.id, "wantsKids", "")} onChange={e => setField(row.id, "wantsKids", e.target.value)}
                    className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]">
                    <option value="">בחר</option><option value="yes">כן</option><option value="no">לא</option><option value="open">פתוח/ה</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">יש ילדים</label>
                  <select value={getEdit(row.id, "hasKids", "")} onChange={e => setField(row.id, "hasKids", e.target.value)}
                    className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]">
                    <option value="">בחר</option><option value="true">כן</option><option value="false">לא</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">טלפון</label>
                  <input type="text" value={getEdit(row.id, "phone", "")} onChange={e => setField(row.id, "phone", e.target.value)}
                    placeholder="050..." className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]" />
                </div>
                <div>
                  <label className="block text-[10px] text-[#727272] mb-0.5">מקצוע</label>
                  <input type="text" value={getEdit(row.id, "occupation", "")} onChange={e => setField(row.id, "occupation", e.target.value)}
                    placeholder="מקצוע" className="w-full border border-[#e9e8e8] rounded-lg px-2 py-1.5 text-xs text-[#191265] focus:outline-none focus:border-[#191265]" />
                </div>
                <div className="flex items-end gap-2 col-span-2">
                  <button onClick={() => save(row)} disabled={patchMutation.isPending}
                    className="bg-[#191265] text-white text-xs font-bold px-4 py-2 rounded-lg hover:bg-[#1800ad] transition-colors disabled:opacity-50">
                    שמור שינויים
                  </button>
                  <button onClick={() => setEditingId(row.id)}
                    className="bg-[#ffe27c] text-[#191265] text-xs font-bold px-4 py-2 rounded-lg hover:bg-[#ffd84a] transition-colors">
                    ✏️ ערוך כל הפרטים
                  </button>
                </div>
              </div>
              )}
              {/* Full edit modal for this person */}
              {editingId === row.id && (
                <EditSingleModal
                  single={row}
                  onClose={() => setEditingId(null)}
                  onSave={(data: any) => updateSingleInline.mutate(data, { onSuccess: () => setEditingId(null) })}
                  isPending={updateSingleInline.isPending}
                />
              )}
            </div>
          </div>
        </div>
        );
      })}
    </div>
  );
}


// ── CompatibilityCheckTab ─────────────────────────────────────────────────────
interface CompatibilityCheckTabProps {
  allSingles: any[];
  compatPersonA: number | null;
  setCompatPersonA: (id: number | null) => void;
  compatPersonB: number | null;
  setCompatPersonB: (id: number | null) => void;
  compatSearchA: string;
  setCompatSearchA: (s: string) => void;
  compatSearchB: string;
  setCompatSearchB: (s: string) => void;
  compatDropdownA: boolean;
  setCompatDropdownA: (v: boolean) => void;
  compatDropdownB: boolean;
  setCompatDropdownB: (v: boolean) => void;
  compatResult: any;
  comparisonProfiles?: (MatchProfile | undefined)[];
  onPhoto?: (url: string) => void;
  isLoading: boolean;
  onCheck: () => void;
  onSendMatch: (allowCriteriaOverride?: boolean) => void;
  isSendingMatch: boolean;
  canSendDirectly?: boolean;
  pendingClickRecommendation?: PendingClickRecommendation | null;
  clickWorkspace?: boolean;
}

function PersonSelector({
  label,
  selectorId,
  allSingles,
  selectedId,
  excludedId,
  onSelect,
  search,
  setSearch,
  dropdownOpen,
  setDropdownOpen,
}: {
  label: string;
  selectorId: string;
  allSingles: any[];
  selectedId: number | null;
  excludedId?: number | null;
  onSelect: (id: number | null) => void;
  search: string;
  setSearch: (s: string) => void;
  dropdownOpen: boolean;
  setDropdownOpen: (v: boolean) => void;
}) {
  const selectedPerson = allSingles.find(s => s.id === selectedId);
  const filtered = allSingles.filter(s => {
    if (s.id === excludedId) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    const fullName = `${s.firstName || ""} ${s.lastName || ""}`.toLowerCase();
    return (
      fullName.includes(q) ||
      (s.lastName || "").toLowerCase().includes(q) ||
      (s.email || "").toLowerCase().includes(q) ||
      (s.phone || "").includes(q) ||
      (s.city || "").toLowerCase().includes(q)
    );
  }).slice(0, 50);

  return (
    <div className="flex-1 min-w-0 relative">
      <div className="mb-2 flex items-center justify-between gap-2">
        <label id={`${selectorId}-label`} htmlFor={`${selectorId}-trigger`} className="text-sm font-bold text-[#191265]">{label}</label>
        {selectedId !== null && <button type="button" aria-label={`ניקוי ${label}`} onClick={() => { onSelect(null); setSearch(""); setDropdownOpen(false); }} className="min-h-11 rounded-lg px-2 text-xs font-bold text-red-700 underline focus-visible:ring-2 focus-visible:ring-[#191265]">נקה בחירה</button>}
      </div>
      <button
        id={`${selectorId}-trigger`}
        type="button"
        aria-labelledby={`${selectorId}-label ${selectorId}-value`}
        aria-haspopup="listbox"
        aria-expanded={dropdownOpen}
        aria-controls={dropdownOpen ? `${selectorId}-options` : undefined}
        onClick={() => setDropdownOpen(!dropdownOpen)}
        onKeyDown={event => { if (event.key === "Escape") setDropdownOpen(false); }}
        className={`w-full flex items-center justify-between px-4 py-3 border-2 border-[#e9e8e8] rounded-xl text-right hover:border-[#191265] transition-colors focus:outline-none focus:border-[#191265] ${profileStaffSurface(selectedPerson)}`}
      >
        {selectedPerson ? (
          <span id={`${selectorId}-value`} className="text-[#191265] font-semibold text-sm inline-flex flex-wrap items-center gap-1">
            <PersonalMatchmakingBadge profile={selectedPerson} />
            <ProfileStaffMarkers profile={selectedPerson} compact hidePersonalMatchmaking />{selectedPerson.firstName} {selectedPerson.lastName}
            {selectedPerson.age && selectedPerson.age > 0 ? ` (${selectedPerson.age})` : ""}
            {selectedPerson.city ? ` · ${selectedPerson.city}` : ""}
          </span>
        ) : (
          <span id={`${selectorId}-value`} className="text-[#aaa] text-sm">בחר/י אדם...</span>
        )}
        <ChevronDown size={16} className={`text-[#727272] transition-transform ${dropdownOpen ? "rotate-180" : ""}`} />
      </button>

      {dropdownOpen && (
        <div className="absolute top-full right-0 left-0 z-50 mt-1 bg-white border border-[#e9e8e8] rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[#f0f0f0]">
            <div className="flex items-center gap-2 px-2 py-1.5 bg-[#f9f7f3] rounded-lg">
              <Search size={14} className="text-[#727272]" />
              <input
                autoFocus
                type="text"
                aria-label={`חיפוש ${label}`}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={event => { if (event.key === "Escape") setDropdownOpen(false); }}
                placeholder="חיפוש לפי שם, עיר, אימייל..."
                className="min-h-11 min-w-0 flex-1 bg-transparent text-sm text-[#191265] placeholder-[#aaa] outline-none"
              />
              {search && (
                <button type="button" aria-label={`ניקוי חיפוש ${label}`} onClick={() => setSearch("")} className="flex size-11 items-center justify-center text-[#aaa] hover:text-[#191265]">
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
          <div id={`${selectorId}-options`} role="listbox" aria-labelledby={`${selectorId}-label`} className="max-h-64 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="text-center py-6 text-[#aaa] text-sm">לא נמצאו תוצאות</div>
            ) : (
              filtered.map(s => (
                <button
                  key={s.id}
                  type="button"
                  role="option"
                  aria-selected={selectedId === s.id}
                  onClick={() => { onSelect(s.id); setDropdownOpen(false); setSearch(""); }}
                  className={`w-full text-right px-4 py-2.5 ${s.isCoachingClient ? "hover:bg-pink-100" : "hover:bg-[#f9f7f3]"} transition-colors flex items-center gap-3 ${profileStaffSurface(s, selectedId === s.id ? "bg-[#f0eadc]" : "bg-white")}`} data-crm-profile-row={s.id}
                >
                  {s.photoUrl ? (
                    <img src={s.photoUrl} alt="" className="w-8 h-8 rounded-full object-cover object-[center_20%] flex-shrink-0" />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-[#191265] flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                      {(s.firstName || "?")[0]}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-[#191265] text-sm flex flex-wrap gap-1 items-center">{s.firstName} {s.lastName}<PersonalMatchmakingBadge profile={s} /><ProfileStaffMarkers profile={s} compact hidePersonalMatchmaking /></div>
                    <div className="text-xs text-[#727272] truncate">
                      {s.age && s.age > 0 ? `${s.age} · ` : ""}{s.city || ""}{s.gender ? ` · ${s.gender === "female" ? "אישה" : "גבר"}` : ""}
                    </div>
                  </div>
                  {selectedId === s.id && <CheckCircle size={14} className="text-green-600 flex-shrink-0" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const BREAKDOWN_LABELS: Record<string, string> = {
  questionnaire: "שאלון מדעי",
  lifeStage: "שלב חיים",
  dna: "DNA",
  practical: "פרקטי",
  religiosity: "דתיות",
  education: "השכלה",
  cityIntelligence: "מיקום",
};

const BREAKDOWN_MAX: Record<string, number> = {
  questionnaire: 40,
  lifeStage: 20,
  dna: 15,
  practical: 5,
  religiosity: 7,
  education: 6,
  cityIntelligence: 7,
};

function getCompatibilityWarnings(result: any): string[] {
  const warnings: string[] = Array.isArray(result?.warnings)
    ? result.warnings.filter((warning: unknown): warning is string => typeof warning === "string" && warning.trim().length > 0)
    : [];
  const hardBlockReason = typeof result?.hardBlockReason === "string" ? result.hardBlockReason.trim() : "";
  if (hardBlockReason && !warnings.some(warning => warning.includes(hardBlockReason))) {
    warnings.unshift(`⚠️ ${hardBlockReason}`);
  }
  return warnings;
}

function CompatibilityCheckTab({
  allSingles,
  compatPersonA,
  setCompatPersonA,
  compatPersonB,
  setCompatPersonB,
  compatSearchA,
  setCompatSearchA,
  compatSearchB,
  setCompatSearchB,
  compatDropdownA,
  setCompatDropdownA,
  compatDropdownB,
  setCompatDropdownB,
  compatResult,
  comparisonProfiles,
  onPhoto,
  isLoading,
  onCheck,
  onSendMatch,
  isSendingMatch,
  canSendDirectly,
  pendingClickRecommendation,
  clickWorkspace = false,
}: CompatibilityCheckTabProps) {
  const scoreColor = (score: number) => {
    if (score >= 75) return "text-green-600";
    if (score >= 55) return "text-yellow-600";
    return "text-red-500";
  };

  const scoreBg = (score: number) => {
    if (score >= 75) return "bg-green-50 border-green-200";
    if (score >= 55) return "bg-yellow-50 border-yellow-200";
    return "bg-red-50 border-red-200";
  };
  const compatibilityWarnings = getCompatibilityWarnings(compatResult);
  const canOverrideCriteria = compatResult?.hasHardBlock === true && compatResult?.canOverrideCriteria === true;
  const hasNonOverridableBlock = compatResult?.hasHardBlock === true && compatResult?.canOverrideCriteria !== true;

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h2 className="text-lg font-black text-[#191265] mb-1">{clickWorkspace ? "בדיקת זוג והודעות זהב בקליק" : "בדיקת התאמה ידנית"}</h2>
        <p className="text-sm text-[#727272]">בחרי שני אנשים מהמאגר לקבלת ניתוח התאמה מלא עם ציון וסיפור AI</p>
      </div>

      {/* Person Selectors */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-[1fr_auto_1fr]">
          <PersonSelector
            label="אדם א׳"
            selectorId="compat-person-a"
            allSingles={allSingles}
            selectedId={compatPersonA}
            excludedId={compatPersonB}
            onSelect={setCompatPersonA}
            search={compatSearchA}
            setSearch={setCompatSearchA}
            dropdownOpen={compatDropdownA}
            setDropdownOpen={setCompatDropdownA}
          />
          <div aria-hidden="true" className="hidden items-center justify-center pt-14 text-2xl text-[#727272] font-bold sm:flex">⟷</div>
          <PersonSelector
            label="אדם ב׳"
            selectorId="compat-person-b"
            allSingles={allSingles}
            selectedId={compatPersonB}
            excludedId={compatPersonA}
            onSelect={setCompatPersonB}
            search={compatSearchB}
            setSearch={setCompatSearchB}
            dropdownOpen={compatDropdownB}
            setDropdownOpen={setCompatDropdownB}
          />
        </div>

        <button
          onClick={onCheck}
          disabled={isLoading || !compatPersonA || !compatPersonB || compatPersonA === compatPersonB}
          className="mt-5 w-full bg-[#191265] text-white font-black text-base py-3.5 rounded-xl hover:bg-[#1800ad] transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {isLoading ? (
            <>
              <RefreshCw size={18} className="animate-spin" />
              מחשב התאמה + יוצר ניתוח AI... (עד 20 שניות)
            </>
          ) : (
            <>
              <Zap size={18} />
              בדוק התאמה
            </>
          )}
        </button>
        {comparisonProfiles?.[0] && comparisonProfiles?.[1] && <div className="mt-3" data-manual-gold-actions>
          <GoldMatchMessages
            personA={{ ...comparisonProfiles[0], phone: allSingles.find(single => single.id === comparisonProfiles[0]!.id)?.phone }}
            personB={{ ...comparisonProfiles[1], phone: allSingles.find(single => single.id === comparisonProfiles[1]!.id)?.phone }}
            warnings={compatibilityWarnings}
          />
        </div>}
      </div>

      {pendingClickRecommendation && !compatResult && <div className="rounded-xl border border-violet-200 bg-[#f3eef8] p-3 text-xs leading-6 text-[#191265]" role="status">המלצה לקליק הוכנה עבור {pendingClickRecommendation.ownerName} ו{pendingClickRecommendation.candidateName}. לא נשלחה הודעה ולא נוצרה התאמה. לחצי על בדיקת התאמה לפני אישור השליחה.</div>}

      {/* Results */}
      {compatResult && (
        <div className="space-y-4">
          {/* Warnings Banner */}
          {compatibilityWarnings.length > 0 && (
            <div className={`${hasNonOverridableBlock ? "bg-red-50 border-red-300" : "bg-amber-50 border-amber-300"} border-2 rounded-2xl p-4`} dir="rtl">
              <div className={`font-black text-sm mb-2 ${hasNonOverridableBlock ? "text-red-700" : "text-amber-700"}`}>⚠️ התראת קריטריונים</div>
              <ul className="space-y-1">
                {compatibilityWarnings.map((w: string, i: number) => (
                  <li key={i} className={hasNonOverridableBlock ? "text-red-800 text-sm" : "text-amber-800 text-sm"}>{w}</li>
                ))}
              </ul>
              <p className={`text-xs mt-2 font-bold ${hasNonOverridableBlock ? "text-red-700" : "text-amber-700"}`}>
                {canOverrideCriteria
                  ? "זו התראה בלבד. אפשר לאשר במפורש ולשלוח את ההתאמה בכל זאת."
                  : "החסימה הזו אינה ניתנת לעקיפה."}
              </p>
            </div>
          )}
          {/* Score Card */}
          <div className={`rounded-2xl border-2 p-6 ${scoreBg(compatResult.score)}`}>
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div>
                <div className={`text-6xl font-black ${scoreColor(compatResult.score)}`}>
                  {Math.round(compatResult.score)}%
                </div>
                <div className="text-sm text-[#727272] mt-1">ציון התאמה כולל</div>
              </div>
              <div className="flex gap-4 flex-wrap">
                {/* Person A */}
                <div className={`text-center rounded-xl p-2 ${profileStaffSurface(comparisonProfiles?.[0] || compatResult.personA, "")}`}>
                  {compatResult.personA?.photoUrl ? (
                    <img src={compatResult.personA.photoUrl} alt="" className="w-16 h-16 rounded-full object-cover object-[center_20%] mx-auto mb-1 border-2 border-white shadow" />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-[#191265] flex items-center justify-center text-white text-xl font-bold mx-auto mb-1">
                      {(compatResult.personA?.firstName || "?")[0]}
                    </div>
                  )}
                  <div className="text-sm font-bold text-[#191265]">{compatResult.personA?.firstName} {compatResult.personA?.lastName}</div><ProfileStaffMarkers profile={comparisonProfiles?.[0] || compatResult.personA} compact hidePersonalMatchmaking />
                  <PersonalMatchmakingBadge profile={comparisonProfiles?.[0] || compatResult.personA} />
                  <div className="text-xs text-[#727272]">{compatResult.personA?.age && compatResult.personA.age > 0 ? `${compatResult.personA.age} · ` : ""}{compatResult.personA?.city || ""}</div>
                </div>
                <div className="flex items-center text-2xl text-[#727272]">💛</div>
                {/* Person B */}
                <div className={`text-center rounded-xl p-2 ${profileStaffSurface(comparisonProfiles?.[1] || compatResult.personB, "")}`}>
                  {compatResult.personB?.photoUrl ? (
                    <img src={compatResult.personB.photoUrl} alt="" className="w-16 h-16 rounded-full object-cover object-[center_20%] mx-auto mb-1 border-2 border-white shadow" />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-[#191265] flex items-center justify-center text-white text-xl font-bold mx-auto mb-1">
                      {(compatResult.personB?.firstName || "?")[0]}
                    </div>
                  )}
                  <div className="text-sm font-bold text-[#191265]">{compatResult.personB?.firstName} {compatResult.personB?.lastName}</div><ProfileStaffMarkers profile={comparisonProfiles?.[1] || compatResult.personB} compact hidePersonalMatchmaking />
                  <PersonalMatchmakingBadge profile={comparisonProfiles?.[1] || compatResult.personB} />
                  <div className="text-xs text-[#727272]">{compatResult.personB?.age && compatResult.personB.age > 0 ? `${compatResult.personB.age} · ` : ""}{compatResult.personB?.city || ""}</div>
                </div>
              </div>
            </div>
          </div>

          {comparisonProfiles?.[0] && comparisonProfiles?.[1] && (
            <div className="rounded-2xl bg-white p-3 sm:p-5 shadow-sm" data-manual-pair-comparison>
              <h3 className="text-sm font-bold text-[#191265]">השוואה זוגית לפי ההעדפות</h3>
              <PairCriteriaLegend />
              <div className="grid grid-cols-2 gap-3">
                {comparisonProfiles.map((profile, index) => profile && <div key={profile.id} className={`min-w-0 rounded-xl p-3 ${profileStaffSurface(profile, "bg-[#f8f6f0]")}`}>
                  <PersonalMatchmakingBadge profile={profile} />
                  <MatchProfileCard profile={profile} otherProfile={comparisonProfiles[index === 0 ? 1 : 0]} comparison onPhoto={onPhoto} hidePersonalMatchmaking />
                  <InternalAdminNotes singleId={profile.id} />
                </div>)}
              </div>
            </div>
          )}

          {/* Breakdown Bars */}
          <div className="bg-white rounded-2xl shadow-sm p-5">
            <h3 className="font-black text-[#191265] mb-4">פירוט ציונים</h3>
            <div className="space-y-3">
              {Object.entries(compatResult.breakdown || {}).map(([key, value]: [string, any]) => {
                const maxVal = BREAKDOWN_MAX[key] || 100;
                const pct = Math.min(100, Math.round((value / maxVal) * 100));
                return (
                  <div key={key}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-[#191265]">{value}/{maxVal}</span>
                      <span className="text-sm text-[#727272]">{BREAKDOWN_LABELS[key] || key}</span>
                    </div>
                    <div className="h-2.5 bg-[#f0eadc] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${pct >= 70 ? "bg-green-500" : pct >= 40 ? "bg-yellow-500" : "bg-red-400"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* AI Narrative */}
          {compatResult.narrative && (
            <div className="bg-white rounded-2xl shadow-sm p-5">
              <h3 className="font-black text-[#191265] mb-3 flex items-center gap-2">
                <span>✨</span> ניתוח AI
              </h3>
              <div className="text-sm text-[#191265] leading-relaxed whitespace-pre-wrap bg-[#f9f7f3] rounded-xl p-4">
                {compatResult.narrative}
              </div>
            </div>
          )}

          {pendingClickRecommendation && <div className="space-y-3 rounded-2xl border border-violet-200 bg-white p-3 sm:p-5" data-pending-click-preview>
            <h3 className="text-sm font-bold text-[#191265]">תצוגת הנוסחים לפני אישור הילית</h3>
            <ClickRecommendationNarratives {...pendingClickRecommendation} />
            <p className="text-xs leading-6 text-[#766a82]">הכנה בלבד, ללא שליחה. אישור בכפתור השליחה מתייחס לזוג הזה ולגרסת המלצה {pendingClickRecommendation.expectedRevision}. השרת יבדוק שוב זמינות וגרסה וישתמש בנוסחים השמורים, לא בנימוק לצוות.</p>
          </div>}

          {/* Send Match Button */}
          {compatResult.matchId ? (
            <div className="bg-white rounded-2xl shadow-sm p-5">
              <button
                onClick={() => {
                  const warningText = compatibilityWarnings.length > 0 ? `\n\nחריגות שאושרו ידנית:\n${compatibilityWarnings.join("\n")}` : "";
                  if (window.confirm(`לשלוח התאמה בין ${compatResult.personA?.firstName || ''} ל-${compatResult.personB?.firstName || ''}?${warningText}`)) {
                    onSendMatch(canOverrideCriteria);
                  }
                }}
                disabled={!canSendDirectly || isSendingMatch || hasNonOverridableBlock || compatResult.matchStatus === 'proposed' || compatResult.matchStatus === 'matched'}
                className="w-full bg-[#191265] text-white font-black text-base py-4 rounded-xl hover:bg-[#1800ad] transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isSendingMatch ? (
                  <><RefreshCw size={18} className="animate-spin" /> שולח...</>
                ) : compatResult.matchStatus === 'proposed' ? (
                  <><CheckCircle size={18} /> ההצעה כבר נשלחה</>
                ) : compatResult.matchStatus === 'matched' ? (
                  <><CheckCircle size={18} /> התאמה הדדית פעילה</>
                ) : hasNonOverridableBlock ? (
                  <><AlertTriangle size={18} /> חסימה שאינה ניתנת לעקיפה</>
                ) : (
                  <><Send size={18} /> {canOverrideCriteria ? "אשר חריגה ושלח לשני הצדדים" : "שלח התאמה לשני הצדדים"}</>
                )}
              </button>
              {(compatResult.matchStatus === 'proposed' || compatResult.matchStatus === 'matched') && (
                <p className="text-center text-xs text-[#727272] mt-2">סטטוס: {MATCH_STATUS_CONFIG[compatResult.matchStatus]?.label}</p>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl shadow-sm p-5">
              {canSendDirectly ? (
                <>
                  <p className="text-center text-sm text-[#727272] mb-3">שליחת התאמה ישירה לאחר בדיקת הזוג. הציון והזמינות ייבדקו שוב בשרת.</p>
                  <button
                    onClick={() => {
                      const warningText = compatibilityWarnings.length > 0 ? `\n\nחריגות שאושרו ידנית:\n${compatibilityWarnings.join("\n")}` : "";
                      if (window.confirm(`לשלוח התאמה ישירה לשני האנשים האלה?${warningText}`)) {
                        onSendMatch(canOverrideCriteria);
                      }
                    }}
                    disabled={isSendingMatch || hasNonOverridableBlock}
                    className="w-full bg-[#191265] text-white font-black text-base py-4 rounded-xl hover:bg-[#1800ad] transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isSendingMatch ? (
                      <><RefreshCw size={18} className="animate-spin" /> שולח...</>
                    ) : hasNonOverridableBlock ? (
                      <><AlertTriangle size={18} /> חסימה שאינה ניתנת לעקיפה</>
                    ) : (
                      <><Send size={18} /> {canOverrideCriteria ? "אשר חריגה ושלח לשני הצדדים" : "שלח התאמה לשני הצדדים"}</>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-center text-sm text-[#727272] mb-3">בחרי שני אנשים כדי לשלוח התאמה</p>
                  <button
                    disabled
                    className="w-full bg-gray-200 text-gray-400 font-black text-base py-4 rounded-xl cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    <Send size={18} /> שלח התאמה לשני הצדדים
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Empty state */}
      {!compatResult && !isLoading && (
        <div className="text-center py-16 text-[#aaa]">
          <div className="text-5xl mb-3">🔍</div>
          <p className="font-semibold text-[#727272]">בחרי שני אנשים ולחצי "בדוק התאמה"</p>
          <p className="text-sm mt-1">הניתוח כולל ציון מפורט + סיפור AI מותאם אישית</p>
        </div>
      )}
    </div>
  );
}
