import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ dashboard: null as any, mutate: vi.fn() }));
vi.mock("../client/src/components/ProfileEditForm", () => ({ default: () => null }));
vi.mock("../client/src/components/ProfilePausePanel", () => ({ default: () => null }));
vi.mock("../client/src/components/DatabaseExpectations", () => ({ default: () => null }));
vi.mock("../client/src/components/LiveVoucherCard", () => ({ default: () => null }));
vi.mock("../client/src/components/PlusCycleProgressCard", () => ({ PlusCycleProgressCard: () => null }));
vi.mock("../client/src/components/EssentialEmailOptIn", () => ({ default: () => null }));
vi.mock("../client/src/components/GrowWallet", () => ({ default: () => null }));
vi.mock("../client/src/components/AnonymousBoostSilhouette", () => ({ default: () => null }));
vi.mock("framer-motion", () => ({ motion: { div: ({ children }: any) => React.createElement("div", null, children) }, AnimatePresence: ({ children }: any) => children }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("../client/src/lib/trpc", () => {
  const operation = (data: any = null) => ({
    useQuery: () => ({ data, isLoading: false, error: null }),
    useMutation: () => ({ mutate: mock.mutate, isPending: false }),
    invalidate: vi.fn(),
  });
  return { trpc: {
    singles: { getDashboard: { useQuery: () => ({ data: mock.dashboard, isLoading: false, error: null }), invalidate: vi.fn() }, markReviewInterest: operation() },
    matchmaking: { returnToPool: operation() },
    matchBoost: { getMyStatus: operation(), joinPool: operation(), leavePool: operation(), redeemPaidCredit: operation(), redeemPlusBoost: operation(), refreshOptions: operation() },
    plusPilot: { getMyStatus: operation(), updateSocialExposureConsent: operation(), requestCancellation: operation() },
    profileUpdates: { getMyPending: operation() },
    useUtils: () => ({ singles: { getDashboard: { invalidate: vi.fn() } }, matchBoost: { getMyStatus: { invalidate: vi.fn() } } }),
  } };
});
import UserDashboard, { MatchCard } from "../client/src/pages/UserDashboard";

const NOW = Date.UTC(2026, 11, 7, 17);
const partner = () => ({ firstName: "שותפות בדיקה", age: 42, city: "עיר בדיקה", photoUrl: null, phone: "0509999999", email: "private-partner@example.test" });
const match = (override: any = {}) => ({ matchId: 1, status: "expired", score: 84, proposedAt: NOW - 72 * 3600000, approvalExpiresAt: NOW - 24 * 3600000, returnedToPoolAt: null, myResponse: "yes", myConsent: true, theirConsent: false, proposalSent: true, contactRevealed: false, other: partner(), ...override });
const card = (override: any = {}) => renderToStaticMarkup(React.createElement(MatchCard, { match: match(override), email: "recipient@example.test", token: "synthetic-dashboard-token" }));
const data = (matches: any[]) => ({ profile: { id: 1, firstName: "בדיקה", email: "recipient@example.test", gender: "male", isPaid: true, isActive: true }, matches, reviewCandidates: [], reviewState: { reason: "none" }, dnaResult: null, hasCompletedQuestionnaire: true, questionnaireToken: "synthetic-dashboard-token" });

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW); vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", { location: { search: "?email=recipient%40example.test&token=synthetic-dashboard-token&tab=matches", origin: "https://synthetic.example.test" } });
  mock.dashboard = data([]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("personal dashboard historical match cards", () => {
  it.each(["expired", "rejected"])("retains the public partner and own saved yes for %s", status => {
    const html = card({ status });
    expect(html).toContain("שותפות בדיקה");
    expect(html).toContain("עיר בדיקה");
    expect(html).toContain("התשובה שלך: אישרת את ההצעה");
    expect(html).not.toContain("0509999999");
    expect(html).not.toContain("private-partner@example.test");
    expect(html).not.toContain("tel:");
    expect(html).not.toContain("mailto:");
  });
  it("explains expiry without claiming rejection", () => {
    expect(card()).toContain("חלון האישור של ההצעה הסתיים");
    expect(card()).not.toContain("ההצעה לא התאימה הפעם");
  });
  it("distinguishes an explicit no from no response", () => {
    expect(card({ myResponse: "no", myConsent: false })).toContain("התשובה שלך: בחרת שלא להתקדם");
    expect(card({ myResponse: "pending", myConsent: false })).toContain("לא התקבלה תשובה שלך להצעה");
  });
  it("keeps the partner and own status on a returned match without contact links or release action", () => {
    const html = card({ status: "matched", returnedToPoolAt: NOW - 1000, contactRevealed: false });
    expect(html).toContain("ההתאמה שוחררה");
    expect(html).toContain("שותפות בדיקה");
    expect(html).not.toContain("0509999999");
    expect(html).not.toContain("שניכם אמרתם כן");
    expect(html).not.toContain("לשחרור מההתאמה");
  });
  it("keeps ended matches in history without presenting an active connection", () => {
    const html = card({ status: "matched", matchDetailStatus: "ended", contactRevealed: false });
    expect(html).toContain("ההתאמה הסתיימה");
    expect(html).toContain("שותפות בדיקה");
    expect(html).not.toContain("שניכם אמרתם כן");
    expect(html).not.toContain("0509999999");
  });
  it("does not expose another participant's choice in active proposal text", () => {
    const html = card({ status: "proposed", approvalExpiresAt: NOW + 3600000 });
    expect(html).toContain("ההצעה ממתינה לאישור הדדי");
    expect(html).not.toContain("הצד השני אישר");
    expect(html).not.toContain("הצד השני דחה");
    expect(html).not.toContain("0509999999");
  });
  it("does not render contacts or a successful match without explicit server contact proof", () => {
    const html = card({ status: "matched", contactRevealed: false });
    expect(html).toContain("פרטי קשר יוצגו רק לאחר אימות אישור הדדי");
    expect(html).not.toContain("שניכם אמרתם כן");
    expect(html).not.toContain("0509999999");
  });
  it("retains contact links on an active mutually-approved match with server proof", () => {
    const html = card({ status: "matched", contactRevealed: true, myConsent: true, theirConsent: true });
    expect(html).toContain("שניכם אמרתם כן");
    expect(html).toContain("tel:0509999999");
    expect(html).toContain("mailto:private-partner@example.test");
  });
  it("renders safely when an old sent profile has been removed", () => {
    const html = card({ other: null });
    expect(html).toContain("חלון האישור של ההצעה הסתיים");
    expect(html).toContain("התשובה שלך: אישרת את ההצעה");
  });
  it("keeps pending drafts anonymous", () => {
    const html = card({ status: "pending", proposalSent: false, other: null, myResponse: "pending" });
    expect(html).not.toContain("שותפות בדיקה");
    expect(html).toContain("אפשרות ראשונית · טרם אושרה לשליחה");
    expect(html).not.toContain("84%");
    expect(html).not.toContain("עדכון בקרוב");
  });
  it("does not create a response or release mutation while rendering history", () => {
    card(); expect(mock.mutate).not.toHaveBeenCalled();
  });
});

describe("personal dashboard full history ordering", () => {
  it("keeps a latest-sent old-created proposal ahead of more than ten older sent rows", () => {
    const older = Array.from({ length: 12 }, (_, i) => match({ matchId: i + 2, proposedAt: NOW - (100 + i) * 3600000, other: { firstName: `הצעה ישנה ${i}`, age: 40, city: "בדיקה" } }));
    const latest = match({ matchId: 99, createdAt: "2026-01-01", proposedAt: NOW - 72 * 3600000, other: { firstName: "הצעה אחרונה", age: 42, city: "בדיקה" } });
    mock.dashboard = data([...older, latest]);
    const html = renderToStaticMarkup(React.createElement(UserDashboard));
    expect(html).toContain("הצעה אחרונה");
    expect(html).toContain("הצעה ישנה 11");
    expect(html.indexOf("הצעה אחרונה")).toBeLessThan(html.indexOf("הצעה ישנה 0"));
    expect((html.match(/historical-match-partner/g) || []).length).toBe(13);
  });
  it("places ended matches in history rather than active matches", () => {
    mock.dashboard = data([match({ status: "matched", matchDetailStatus: "ended", contactRevealed: false })]);
    const html = renderToStaticMarkup(React.createElement(UserDashboard));
    expect(html).toContain("ההתאמה הסתיימה");
    expect(html).not.toContain(">התאמות שנשלחו<");
  });
});
