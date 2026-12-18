import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Register from "./Register";
import ScientificQuestionnaire from "./ScientificQuestionnaire";
import ProfileEditForm from "../components/ProfileEditForm";
import { ISRAELI_CITY_OPTIONS } from "../../../shared/israeliCityOptions";
import { getIsraeliSearchRegion } from "../../../shared/israeliSearchRegions";
import { MATCH_QUESTIONS } from "../lib/matchmakingQuestions";
import { calculateAgeFromBirthDate } from "../../../shared/profileValidation";

const CITY = "גן הדרום";
const TOKEN = "b".repeat(64);
const mocks = vi.hoisted(() => ({
  search: "",
  profile: null as any,
  saveRegistration: vi.fn(),
  completeQuestionnaire: vi.fn(),
  updateProfile: vi.fn(),
  unexpectedMutation: vi.fn(),
  navigate: vi.fn(),
  fetch: vi.fn(),
}));

// Mock only external boundaries and decorative animations, not form state,
// city choices, callbacks, native validation or submission payload builders.
vi.mock("wouter", () => ({
  useSearch: () => mocks.search,
  useLocation: () => ["/join", mocks.navigate],
}));
vi.mock("framer-motion", async () => {
  const { createElement } = await import("react");
  const div = ({ initial, animate, exit, transition, ...props }: any) => createElement("div", props);
  return { motion: { div }, AnimatePresence: ({ children }: any) => children };
});
vi.mock("@/lib/track", () => ({ track: vi.fn(), trackCheckoutStage: vi.fn() }));
vi.mock("@/lib/metaPixel", () => ({ trackCompleteRegistration: vi.fn() }));
vi.mock("@/lib/ga", () => ({ gaSignUp: vi.fn() }));
vi.mock("@/components/EmbeddedDnaQuiz", () => ({ default: () => null }));
vi.mock("@/components/GrowWallet", () => ({ default: () => null }));
vi.mock("@/components/LiveVoucherCard", () => ({ default: () => null }));
vi.mock("@/lib/trpc", () => {
  const mutation = (call = mocks.unexpectedMutation) => ({
    useMutation: () => ({
      mutateAsync: call,
      mutate: call,
      reset: vi.fn(),
      isPending: false,
      isError: false,
    }),
  });
  const emptyQuery = { useQuery: () => ({ data: undefined, isLoading: false }) };
  return { trpc: {
    freeToken: { redeem: mutation(), validate: emptyQuery },
    invites: { validateMutation: mutation(), redeem: mutation() },
    leads: { submitPaidDatabase: mutation() },
    payment: { reportFailure: mutation() },
    singles: {
      register: mutation(),
      registerBasicProfile: mutation(mocks.saveRegistration),
      sendRegistrationResumeLink: mutation(),
      getRegistrationDraftByToken: emptyQuery,
      getByQuestionnaireToken: { useQuery: () => ({ data: mocks.profile, isLoading: false }) },
      completeQuestionnaire: mutation(mocks.completeQuestionnaire),
    },
    profileUpdates: { submit: mutation(mocks.updateProfile) },
  } };
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(() => { throw new Error("Network is forbidden in city tests"); });
  mocks.unexpectedMutation.mockImplementation(() => { throw new Error("Unexpected provider/API mutation"); });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/join");
  mocks.search = "";
  mocks.profile = null;
  mocks.saveRegistration.mockResolvedValue({ singleId: 42, questionnaireToken: TOKEN });
  mocks.updateProfile.mockResolvedValue({ success: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.unexpectedMutation).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

const render = async (component: typeof Register | typeof ScientificQuestionnaire) => {
  await act(async () => root.render(createElement(component)));
};
const button = (text: string) => {
  const found = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
  expect(found, text).toBeTruthy();
  return found!;
};
const click = async (text: string) => {
  await act(async () => button(text).click());
};
const cityControl = () => {
  const label = [...host.querySelectorAll("label")].find(item => item.textContent?.startsWith("עיר מגורים"));
  expect(label).toBeTruthy();
  return label!.parentElement!.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
};
const change = async (field: HTMLInputElement | HTMLSelectElement, value: string) => {
  await act(async () => {
    const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
};
const fill = async (selector: string, value: string) => {
  const field = host.querySelector<HTMLInputElement>(selector);
  expect(field, selector).toBeTruthy();
  await change(field!, value);
};
const submit = async () => {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
};
const expectSharedChoices = (control: HTMLSelectElement) => {
  expect([...control.options].slice(1).map(option => option.value)).toEqual(ISRAELI_CITY_OPTIONS);
  expect([...control.options].filter(option => option.value === CITY).map(option => option.textContent)).toEqual([CITY]);
  expect(control.options[0].value).toBe("");
};
const skeletonProfile = (patch: Record<string, unknown> = {}) => ({
  id: 42, firstName: "SYNTHETIC_TEST", email: "synthetic@example.test",
  gender: "female", seekingGender: "male", age: 0, city: "", phone: "",
  birthDate: "", dnaType: "anchor", hasKids: false,
  ...patch,
});
const openQuestionnaireDetails = async () => {
  mocks.search = `?token=${TOKEN}`;
  await render(ScientificQuestionnaire);
  await click("בואו נתחיל! ←");
};

describe("Gan HaDarom in the real Israeli forms (synthetic, no network/database)", () => {
  it("registration keeps the empty required default and both gender-specific placeholders", async () => {
    await render(Register);
    const control = cityControl() as HTMLSelectElement;
    expectSharedChoices(control);
    expect(control.value).toBe("");
    expect(control.required).toBe(true);
    expect(control.validity.valueMissing).toBe(true);
    expect(control.options[0].textContent).toBe("בחרי עיר");
    await click("גבר");
    expect(control.options[0].textContent).toBe("בחר עיר");
    await change(control, CITY);
    expect(control.value).toBe(CITY);
    expect(control.validity.valid).toBe(true);
    await change(control, "");
    expect(control.validity.valueMissing).toBe(true);
    await submit();
    expect(mocks.saveRegistration).not.toHaveBeenCalled();
  });

  it("registration submits the selected Hebrew city verbatim and saves it in the local continuity payload", async () => {
    mocks.search = "?dna=anchor";
    await render(Register);
    await fill('input[placeholder="שם פרטי"]', "SYNTHETIC_FIRST");
    await fill('input[placeholder="שם משפחה"]', "SYNTHETIC_LAST");
    await fill('input[type="date"]', "1990-01-01");
    await fill('input[type="tel"]', "0500000000");
    await fill('input[type="email"]', "synthetic@example.test");
    await change(cityControl(), CITY);
    // The city change must not bypass the existing required service consent.
    const consent = host.querySelector<HTMLInputElement>('input[type="checkbox"][required]')!;
    expect(consent.checked).toBe(false);
    expect(host.querySelector("form")!.checkValidity()).toBe(false);
    await act(async () => consent.click());
    expect(host.querySelector("form")!.checkValidity()).toBe(true);
    await submit();
    expect(mocks.saveRegistration).toHaveBeenCalledTimes(1);
    const payload = mocks.saveRegistration.mock.calls[0][0];
    expect(payload.city).toBe(CITY);
    expect(payload.deferUntilPayment).toBe(true);
    expect(getIsraeliSearchRegion(payload.city)).toBe("center");
    expect(JSON.parse(localStorage.getItem("pending_profile_payload")!).city).toBe(CITY);
  });

  it("questionnaire retains its empty placeholder and requires birth date, phone and city before continuing", async () => {
    mocks.profile = skeletonProfile();
    await openQuestionnaireDetails();
    const control = cityControl() as HTMLSelectElement;
    expectSharedChoices(control);
    expect(control.value).toBe("");
    expect(control.options[0].textContent).toBe("בחרי עיר");
    expect(button("המשך ←").disabled).toBe(true);
    await change(control, CITY);
    expect(button("המשך ←").disabled).toBe(true);
    await fill('input[type="date"]', "1990-01-01");
    expect(button("המשך ←").disabled).toBe(true);
    await fill('input[type="tel"]', "0500000000");
    expect(button("המשך ←").disabled).toBe(false);
    await change(control, "");
    expect(button("המשך ←").disabled).toBe(true);
    expect(mocks.completeQuestionnaire).not.toHaveBeenCalled();
  });

  it.each(["רחובות", CITY])("questionnaire retains a previously saved city (%s)", async city => {
    mocks.profile = skeletonProfile({ city, birthDate: "1990-01-01", phone: "0500000000" });
    await openQuestionnaireDetails();
    expect(cityControl().value).toBe(city);
    expect(button("המשך ←").disabled).toBe(false);
    expect(mocks.completeQuestionnaire).not.toHaveBeenCalled();
  });

  it("questionnaire passes the exact selected city to the existing completion mutation", async () => {
    mocks.profile = skeletonProfile({ birthDate: "1990-01-01", phone: "0500000000" });
    const age = calculateAgeFromBirthDate(mocks.profile.birthDate)!;
    const active = MATCH_QUESTIONS.filter(q => !q.chapter2Only && !q.forParentsOnly && (!q.conditionalAge || q.conditionalAge <= age));
    localStorage.setItem(`questionnaire_progress_${TOKEN}`, JSON.stringify({
      currentIndex: active.length - 1,
      answers: Object.fromEntries(active.map(q => [q.id, { qId: q.id, myAnswer: q.type === "rankTop3" ? [0] : 0, importance: 1 }])),
    }));
    mocks.search = `?token=${TOKEN}`;
    await render(ScientificQuestionnaire);
    await click(`המשך משאלה ${active.length} ←`);
    await change(cityControl(), CITY);
    await click("המשך ←");
    // Partner preferences still use the original Back/Continue callbacks.
    await click("← חזרה");
    expect(cityControl().value).toBe(CITY);
    await click("המשך ←");
    await click("המשך ←");
    await click("סיום ←");
    expect(mocks.completeQuestionnaire).toHaveBeenCalledTimes(1);
    const payload = mocks.completeQuestionnaire.mock.calls[0][0];
    expect(payload.city).toBe(CITY);
    expect(payload.token).toBe(TOKEN);
    expect(getIsraeliSearchRegion(payload.city)).toBe("center");
  });

  it("profile edit preserves the free-text city behavior and submits Gan HaDarom unchanged through approval", async () => {
    const onSubmitted = vi.fn();
    const onClose = vi.fn();
    await act(async () => root.render(createElement(ProfileEditForm, {
      profile: skeletonProfile({ city: "רחובות" }), token: TOKEN, onSubmitted, onClose,
    })));
    expect(cityControl()).toBeInstanceOf(HTMLInputElement);
    expect(cityControl().value).toBe("רחובות");
    await change(cityControl(), CITY);
    await submit();
    expect(mocks.updateProfile).toHaveBeenCalledTimes(1);
    expect(mocks.updateProfile).toHaveBeenCalledWith({ token: TOKEN, changes: expect.objectContaining({ city: CITY }) });
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(getIsraeliSearchRegion(mocks.updateProfile.mock.calls[0][0].changes.city)).toBe("center");
  });
});
