import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DnaQuiz from "./DnaQuiz";
import PersonalMatchmakingSales from "./PersonalMatchmakingSales";
import { personalMatchmakingQuoteInput } from "../lib/personalMatchmakingCheckout";

const mocks = vi.hoisted(() => ({
  search: "",
  navigate: vi.fn(),
  track: vi.fn(),
  wallet: vi.fn(),
  submit: vi.fn(),
  createLead: vi.fn(),
}));
vi.mock("wouter", async () => {
  const React = await import("react");
  return {
    useSearch: () => mocks.search,
    useLocation: () => ["/dna-quiz", mocks.navigate],
    Link: ({ children, ...props }: any) => React.createElement("a", props, children),
  };
});
vi.mock("framer-motion", async () => {
  const React = await import("react");
  const tags = new Map();
  return {
    AnimatePresence: ({ children }: any) => children,
    motion: new Proxy({}, { get: (_, tag) => {
      if (!tags.has(tag)) tags.set(tag, ({ initial, animate, exit, transition, children, ...props }: any) => React.createElement(String(tag), props, children));
      return tags.get(tag);
    } }),
  };
});
vi.mock("@/lib/trpc", () => ({ trpc: {
  analytics: { track: { useMutation: () => ({ mutate: vi.fn() }) } },
  crm: { createLead: { useMutation: () => ({ mutateAsync: mocks.createLead, isPending: false }) } },
  dnaQuiz: { submit: { useMutation: (options: any) => ({
    isPending: false,
    mutate: (input: any) => {
      mocks.submit(input);
      options.onSuccess({ dnaType: "leader", scores: { leader: 25, romantic: 5, free_spirit: 5, anchor: 5 } });
    },
  }) } },
} }));
vi.mock("@/lib/track", () => ({ track: mocks.track }));
vi.mock("@/lib/metaPixel", () => ({ trackLead: vi.fn(), trackViewContent: vi.fn() }));
vi.mock("@/lib/ga", () => ({ gaGenerateLead: vi.fn(), gaQuizComplete: vi.fn() }));
vi.mock("@/lib/acquisitionTracking", () => ({ getFirstTouchAcquisition: () => undefined, getLastUtmAcquisition: () => ({ utmSource: "synthetic_source", utmCampaign: "synthetic_campaign" }) }));
vi.mock("@/components/GrowWallet", async () => {
  const React = await import("react");
  return { default: (props: any) => {
    mocks.wallet(props);
    const [email, setEmail] = React.useState(props.prefillEmail || "");
    return React.createElement("div", { "data-testid": "synthetic-wallet" },
      React.createElement("input", { "aria-label": "אימייל לבדיקה", value: email, onChange: (event: any) => setEmail(event.target.value) }),
      React.createElement("input", { "aria-label": "קופון לבדיקה", value: props.prefillCoupon || "", readOnly: true }));
  } };
});
vi.mock("@/components/PersonalMatchmakingStories", () => ({ default: () => null }));
vi.mock("@/components/PersonalMatchmakingJourney", () => ({ default: () => null }));
vi.mock("@/components/PersonalMatchmakingMedia", () => ({ default: () => null }));
vi.mock("@/components/PersonalMatchmakingMapBenefit", () => ({ default: () => null }));

let root: Root;
let host: HTMLDivElement;
let forbiddenNetwork: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  forbiddenNetwork = vi.fn(() => { throw new Error("Network forbidden in synthetic UI tests"); });
  vi.stubGlobal("fetch", forbiddenNetwork);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("IntersectionObserver", undefined);
  window.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({ matches: true });
  window.history.replaceState(null, "", "/dna-quiz");
  window.sessionStorage.clear();
  mocks.search = "";
  mocks.createLead.mockResolvedValue({ id: 1 });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  expect(forbiddenNetwork).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
async function render(Component: React.ComponentType) {
  await act(async () => root.render(createElement(Component)));
}
async function click(selector: string) {
  const button = host.querySelector<HTMLElement>(selector);
  expect(button, selector).not.toBeNull();
  await act(async () => button!.click());
}
async function fill(selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function answerQuiz(gender = "female") {
  await click(`[data-testid="dna-gender-${gender}"]`);
  for (let i = 0; i < 20; i++) {
    expect(host.textContent).toContain(`שאלה ${i + 1} מתוך 20`);
    await click(`[data-testid="dna-scale-${i < 5 ? 5 : 1}"]`);
  }
}
async function submitCapture() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}
async function finishQuiz(gender = "female") {
  await answerQuiz(gender);
  await fill('[data-testid="dna-capture-name"]', "אדם בדיקה");
  await fill('[data-testid="dna-capture-email"]', "synthetic@example.test");
  await fill('[data-testid="dna-capture-phone"]', "0500000000");
  await click('[data-testid="dna-capture-consent"]');
  await submitCapture();
}

describe("DNA result hierarchy: main database, recommended meeting, separate full Click service", () => {
  it.each(["female", "male"])("shows clear products in order after all 20 answers and capture for %s", async gender => {
    await render(DnaQuiz);
    expect(host.querySelector('[data-testid="dna-result-personal-matchmaking-offer"]')).toBeNull();
    await finishQuiz(gender);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({
      gender, answers: [5, 5, 5, 5, 5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      utmSource: "synthetic_source", utmCampaign: "synthetic_campaign",
    }));
    expect(mocks.createLead).toHaveBeenCalledWith(expect.objectContaining({
      name: "אדם בדיקה", email: "synthetic@example.test", phone: "0500000000", gender,
      dnaType: "leader", source: "dna_quiz", emailMarketingConsent: true,
      utmSource: "synthetic_source", utmCampaign: "synthetic_campaign",
    }));
    const database = host.querySelector('[data-testid="dna-generic-result-cta"]')!;
    const meeting = host.querySelector('[data-testid="dna-result-meeting-cta"]')!;
    const databaseCard = host.querySelector('[data-testid="dna-result-database-offer"]')!;
    const meetingCard = host.querySelector('[data-testid="dna-result-meeting-offer"]')!;
    const third = host.querySelector('[data-testid="dna-result-personal-matchmaking-offer"]')!;
    expect(database).not.toBeNull();
    expect(database.textContent).toBe("אני רוצה להצטרף למאגר");
    expect(databaseCard.querySelector("h3")?.textContent).toBe("הכירו דרך מאגר השידוכים שלי");
    expect(databaseCard.textContent).toContain("מאגר פרופילים של רווקים ורווקות");
    expect(databaseCard.textContent).toContain("פרופיל והעדפות");
    expect(databaseCard.textContent).toContain("שאלון מדעי אחרי הרישום");
    expect(databaseCard.textContent).toContain("טכנולוגיית ההתאמה");
    expect(databaseCard.textContent).toContain("הילית, בודקת אישית");
    expect(databaseCard.textContent).toContain("הצעות רלוונטיות");
    expect(databaseCard.textContent).toContain("פרטי הקשר נמסרים רק אחרי אישור הדדי");
    expect(databaseCard.textContent).toContain("299 ₪");
    expect(databaseCard.textContent).toContain("בתשלום חד־פעמי");
    expect(databaseCard.textContent).toContain("ללא דמי מנוי או תשלומים שוטפים");
    expect(databaseCard.textContent).toContain("ללא התחייבות למספר הצעות או למועד");
    expect(databaseCard.textContent).not.toContain("מתאים לך בדיוק");
    expect(databaseCard.textContent).not.toContain("לפחות 5");
    expect(databaseCard.className).toContain("bg-[#191265]");
    expect(meetingCard.className).toContain("bg-[#ffe27c]");
    expect(meetingCard.textContent).toContain("שדרוג מומלץ · פגישה אישית איתי");
    expect(meetingCard.textContent).toContain("60 דקות איתי, הילית כספי");
    expect(meetingCard.textContent).toContain("נגדיר את הזוגיות הרצויה ואת ההעדפות החשובות לכם");
    expect(meetingCard.textContent).toContain("500 ₪");
    expect(meetingCard.textContent).toContain("הפגישה נרכשת בנפרד ואינה כלולה בהצטרפות למאגר");
    expect(meeting.getAttribute("href")).toBe("/single-session");
    expect(databaseCard.nextElementSibling).toBe(meetingCard);
    expect(meetingCard.nextElementSibling).toBe(third);
    expect(database.compareDocumentPosition(meeting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(meeting.compareDocumentPosition(third) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(third.className).toContain("border-t");
    expect(third.className).toContain("pt-8");
    expect(third.className).toContain("!mt-12");
    expect(third.querySelector('[data-testid="dna-click-offer-kicker"]')?.textContent).toBe("השירות הכי מלא והכי אישי שלי");
    expect(third.querySelector("h3")?.textContent).toBe("תנו לי למצוא לכם אהבה");
    expect(third.querySelectorAll("li")).toHaveLength(3);
    expect(third.querySelectorAll("li")[0].textContent).toContain("כניסה למאגר השידוכים");
    expect(third.querySelectorAll("li")[1].textContent).toContain("פגישה אישית של 60 דקות איתי, הילית כספי");
    expect(third.querySelectorAll("li")[2].textContent).toContain("התחייבות ללפחות 5 הצעות התאמה");
    expect(third.querySelectorAll("li")[2].textContent).toContain("אני בוחרת אותן אישית עבורכם");
    expect(third.textContent).toContain("תנו לי למצוא לכם אהבה");
    expect(third.textContent).toContain("קליק אישי");
    expect(third.textContent).toContain("60 דקות");
    expect(third.textContent).toContain("לפחות 5 הצעות");
    expect(third.textContent).toContain("3 חודשים ממועד הפגישה בפועל");
    expect(third.textContent).toContain("אם לא הושלמו 5 הצעות בתוך 3 חודשים");
    expect(third.textContent).toContain("ללא תשלום נוסף עד להשלמת 5 הצעות");
    expect(third.textContent).toContain("לא ל־5 דייטים או לזוגיות מובטחת");
    expect(third.textContent).toContain("2,550 ₪");
    expect(third.textContent).not.toContain("שדרוג מומלץ");
    const whatsapp = host.querySelector('[data-testid="dna-result-whatsapp-cta"]')!;
    expect(third.compareDocumentPosition(whatsapp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(whatsapp.getAttribute("href")).toBe("https://hilitcaspi.com/api/wa/site");
    expect(whatsapp.className).toContain("underline");
    expect(whatsapp.className).not.toContain("w-full");
    const examples = host.querySelector('[data-testid="dna-personal-profile-card"]')!.closest("details")!;
    expect(examples.open).toBe(false);
    expect(whatsapp.compareDocumentPosition(examples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const cta = host.querySelector<HTMLAnchorElement>('[data-testid="dna-result-personal-matchmaking-cta"]')!;
    const destination = new URL(cta.href);
    expect(destination.pathname).toBe("/personal-matchmaking");
    expect([...destination.searchParams.entries()]).toEqual([["from", "dna_result"]]);
    cta.addEventListener("click", event => event.preventDefault());
    await click('[data-testid="dna-result-personal-matchmaking-cta"]');
    expect(mocks.track).toHaveBeenLastCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ product: "personal_matchmaking", from: "dna_result" }) }));
    expect(mocks.track.mock.calls.at(-1)![0]).not.toHaveProperty("utmCampaign");
  });

  it.each(["female", "male"])("preserves %s DNA and contact prefill without putting PII in the join URL", async gender => {
    await render(DnaQuiz);
    await finishQuiz(gender);
    const submittedSession = mocks.submit.mock.calls[0][0].sessionId;
    await click('[data-testid="dna-generic-result-cta"]');
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    const href = mocks.navigate.mock.calls[0][0];
    const destination = new URL(href, window.location.origin);
    expect(destination.pathname).toBe("/join");
    expect([...destination.searchParams.entries()]).toEqual([
      ["dna", "leader"], ["gender", gender], ["session", submittedSession],
    ]);
    expect(href).not.toContain("synthetic@example.test");
    expect(href).not.toContain("0500000000");
    expect(decodeURIComponent(href)).not.toContain("אדם בדיקה");
    const prefill = JSON.parse(window.sessionStorage.getItem("registration_recovery_prefill")!);
    expect(prefill).toEqual({
      name: "אדם בדיקה", email: "synthetic@example.test", phone: "0500000000",
      sessionId: submittedSession, savedAt: expect.any(Number),
    });
    expect(prefill.sessionId).toBe(destination.searchParams.get("session"));
    expect(mocks.track).toHaveBeenLastCalledWith({
      eventType: "database_cta", page: "/dna-quiz",
      metadata: { placement: "main_result", product: "database", destination: "join" },
    });
  });

  it.each([
    { name: "", email: "synthetic@example.test", phone: "0500000000", consent: true, error: "נא למלא את כל השדות" },
    { name: "אדם בדיקה", email: "", phone: "0500000000", consent: true, error: "נא למלא את כל השדות" },
    { name: "אדם בדיקה", email: "synthetic@example.test", phone: "", consent: true, error: "נא למלא את כל השדות" },
    { name: "אדם בדיקה", email: "invalid-email", phone: "0500000000", consent: true, error: "כתובת המייל אינה תקינה" },
    { name: "אדם בדיקה", email: "synthetic@example.test", phone: "0500000000", consent: false, error: "נא לאשר את קבלת המיילים" },
  ])("blocks result and lead creation when capture is invalid: $error / $consent", async input => {
    await render(DnaQuiz);
    await answerQuiz();
    await fill('[data-testid="dna-capture-name"]', input.name);
    await fill('[data-testid="dna-capture-email"]', input.email);
    await fill('[data-testid="dna-capture-phone"]', input.phone);
    if (input.consent) await click('[data-testid="dna-capture-consent"]');
    await submitCapture();
    expect(host.textContent).toContain(input.error);
    expect(mocks.createLead).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="dna-result-database-offer"]')).toBeNull();
    expect(host.querySelector('[data-testid="dna-result-personal-matchmaking-offer"]')).toBeNull();
  });

  it("keeps the embedded join-return flow focused without a new sales diversion", async () => {
    mocks.search = "?return_to=join&free_token=synthetic-token";
    await render(DnaQuiz);
    await finishQuiz();
    expect(host.textContent).toContain("הזן את התוצאה שלי וחזור לטופס");
    expect(host.querySelector('[data-testid="dna-generic-result-cta"]')).toBeNull();
    expect(host.querySelector('[data-testid="dna-november-result-cta"]')).toBeNull();
    expect(host.querySelector('[data-testid="dna-result-meeting-cta"]')).toBeNull();
    expect(host.querySelector('[data-testid="dna-result-personal-matchmaking-offer"]')).toBeNull();
    expect(host.querySelector('[data-testid="dna-personal-profile-card"]')).toBeNull();
    expect(host.querySelector('[data-testid="dna-result-whatsapp-cta"]')).toBeNull();
    await click('[data-testid="dna-result-join-return"] button');
    const destination = new URL(mocks.navigate.mock.calls[0][0], window.location.origin);
    expect(destination.pathname).toBe("/join");
    expect([...destination.searchParams.entries()]).toEqual([
      ["free_token", "synthetic-token"], ["dna", "leader"], ["gender", "female"],
      ["session", mocks.submit.mock.calls[0][0].sessionId],
    ]);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("does not manufacture a completed result from an untrusted result query", async () => {
    mocks.search = "?result=leader&gender=male";
    await render(DnaQuiz);
    expect(host.querySelector('[data-testid="dna-gender-male"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="dna-result-personal-matchmaking-offer"]')).toBeNull();
  });
});

describe("public upgrade credit uses the existing single-code prefill flow", () => {
  it.each(["MATCH500", "MATCH800", "DATABASE299", "DATABASE10", "CLICK10", "click"])("accepts the public %s link without requiring an email or token", async code => {
    window.history.replaceState(null, "", `/personal-matchmaking?coupon=${code.toLowerCase()}&from=dna_result`);
    await render(PersonalMatchmakingSales);
    expect(mocks.wallet.mock.calls.at(-1)![0]).toMatchObject({ product: "personal_matchmaking", prefillCoupon: code === "click" ? "CLICK10" : code, keepDetailsVisible: true });
    expect(mocks.wallet.mock.calls.at(-1)![0].prefillEmail).toBeUndefined();
    expect(mocks.wallet.mock.calls.at(-1)![0].personalToken).toBeUndefined();
  });

  it("replaces DATABASE299 with one MATCH code and retains the mounted wallet identity", async () => {
    window.history.replaceState(null, "", "/personal-matchmaking?coupon=DATABASE299");
    await render(PersonalMatchmakingSales);
    const explanation = host.querySelector<HTMLDetailsElement>('[data-testid="pm-upgrade-credit"]')!;
    expect(explanation.open).toBe(false);
    await click('[data-testid="pm-upgrade-credit"] summary');
    expect(explanation.open).toBe(true);
    await fill('[aria-label="אימייל לבדיקה"]', "synthetic@example.test");
    await click('[data-testid="pm-upgrade-match500"]');
    expect(mocks.wallet.mock.calls.at(-1)![0].prefillCoupon).toBe("MATCH500");
    expect(host.querySelector<HTMLInputElement>('[aria-label="אימייל לבדיקה"]')!.value).toBe("synthetic@example.test");
    await click('[data-testid="pm-upgrade-match800"]');
    expect(mocks.wallet.mock.calls.at(-1)![0].prefillCoupon).toBe("MATCH800");
    expect(host.querySelector<HTMLInputElement>('[aria-label="קופון לבדיקה"]')!.value).toBe("MATCH800");
    expect(host.querySelector('[role="status"]')!.textContent).toContain("הועבר לשדה הקופון");
    expect(host.querySelector<HTMLInputElement>('[aria-label="אימייל לבדיקה"]')!.value).toBe("synthetic@example.test");
    expect(explanation.textContent).toContain("1,845 ₪ במקום 2,550 ₪");
    expect(explanation.textContent).toContain("מקזז 800 ₪ בסך הכול");
    expect(explanation.textContent).toContain("1,575 ₪ במקום 2,550 ₪");
    expect(explanation.textContent).toContain("ואז 10% נוספים על היתרה");
    expect(explanation.textContent).toContain("הכניסה למאגר כלולה במסלול ללא תשלום נוסף");
    expect(explanation.querySelectorAll("del")).toHaveLength(2);
    expect(explanation.textContent).not.toMatch(/השקה|CLICK10|DATABASE10/);
    expect(explanation.textContent).not.toContain("799");
    expect(explanation.textContent).toContain("ללא כפל עם DATABASE299 או קופונים אחרים");
    expect(explanation.textContent).toContain("אינו מאשר שהפגישה כבר התקיימה");
    expect(explanation.textContent).toContain("ניצור קשר בתוך יום עסקים");
    expect(explanation.textContent).toContain("ממועד הפגישה בפועל, ולא מהזנת הקוד");
  });

  it("does not infer a coupon or purchase from the DNA internal source tag", async () => {
    window.history.replaceState(null, "", "/personal-matchmaking?from=dna_result&coupon=UNKNOWN");
    await render(PersonalMatchmakingSales);
    expect(mocks.wallet.mock.calls.at(-1)![0].prefillCoupon).toBeUndefined();
  });

  it.each(["MATCH500", "MATCH800"])("%s cannot silently stack with a launch request in the existing quote helper", code => {
    expect(personalMatchmakingQuoteInput({ email: "SYNTHETIC@example.test", couponCode: code, launchRequested: true })).toEqual({
      email: "synthetic@example.test", couponCode: code, personalToken: undefined, launchRequested: false,
    });
  });
});
