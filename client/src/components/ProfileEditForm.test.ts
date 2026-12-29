import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import ProfileEditForm from "./ProfileEditForm";
import { profileUpdateInputSchema } from "../../../shared/profileUpdateInput";

const mocks = vi.hoisted(() => ({ submit: vi.fn(), network: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { profileUpdates: { submit: { useMutation: () => ({ mutateAsync: mocks.submit, isPending: false }) } } } }));
// Only presentation animation is removed; the actual form, schema and all handlers execute.
vi.mock("framer-motion", async () => {
  const { createElement } = await import("react");
  return { motion: { div: ({ initial, animate, exit, ...props }: any) => createElement("div", props) } };
});
const token = "a".repeat(64);
let host: HTMLDivElement;
let root: Root;
const submitted = vi.fn();
const close = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", mocks.network.mockImplementation(() => { throw new Error("Network forbidden"); }));
  mocks.submit.mockImplementation(async input => { profileUpdateInputSchema.parse(input); return { success: true }; });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = async (profile: any = {}, extra: Record<string, unknown> = {}) => {
  await act(async () => root.render(createElement(ProfileEditForm, { profile, token, onClose: close, onSubmitted: submitted, ...extra })));
};
const field = (name: string) => host.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`#profile-edit-${name}`)!;
const change = async (name: string, value: string) => {
  const node = field(name); expect(node).toBeTruthy();
  await act(async () => {
    const prototype = node.tagName === "SELECT" ? HTMLSelectElement.prototype : node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
};
const submit = async () => { await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); };

describe("real profile edit form, pending approval only", () => {
  it("renders current datlash choice, aliases and no approval time promise", async () => {
    await render({ religiosity: "datlash", locationPreference: "close", religiosityPreference: "datlash,secular", hasKids: true, numKids: 0, acceptsPets: false });
    expect(field("religiosity").value).toBe("datlash"); expect(field("locationFlexibility").value).toBe("close");
    expect((field("partnerReligiosity") as HTMLSelectElement).selectedOptions.length).toBe(2);
    expect(field("numberOfChildren").value).toBe("0"); expect(field("acceptsPets").value).toBe("false");
    expect(host.textContent).not.toContain("24 שעות"); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("sends only changed details, not unchanged false flags/paid/quiz/consents", async () => {
    await render({ religiosity: "datlash", height: 170, city: "תל אביב", hasKids: false, hasPets: false, isPaid: true, questionnaireCompletedAt: 5 });
    await change("city", "חיפה"); await submit();
    expect(mocks.submit).toHaveBeenCalledWith({ token, changes: { city: "חיפה" }, expectedPending: null });
    expect(submitted).toHaveBeenCalledOnce(); expect(mocks.network).not.toHaveBeenCalled();
  });
  it("omits cleared optional numeric fields instead of submitting NaN or arbitrary 0", async () => {
    await render({ height: 170, hasKids: true, numKids: 2 });
    await change("height", ""); await change("numberOfChildren", ""); await change("occupation", "מורה"); await submit();
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({ changes: { occupation: "מורה" } }));
    expect(field("numberOfChildren").value).toBe("");
  });
  it("blocks unchanged drafts without inventing a successful request", async () => {
    await render({ city: "חיפה" }); await submit();
    expect(mocks.submit).not.toHaveBeenCalled(); expect(submitted).not.toHaveBeenCalled();
    expect(host.textContent).toContain("לא שינית פרטים");
  });
  it("validates ranges with Hebrew inline errors and preserves edited values", async () => {
    await render({}); await change("minAgePreference", "50"); await change("maxAgePreference", "40"); await submit();
    expect(mocks.submit).not.toHaveBeenCalled(); expect(field("maxAgePreference").getAttribute("aria-invalid")).toBe("true");
    expect(host.querySelector("#profile-edit-error-maxAgePreference")!.textContent).toContain("הגיל המקסימלי");
    expect(field("minAgePreference").value).toBe("50");
    await change("maxAgePreference", "55"); await submit(); expect(submitted).toHaveBeenCalledOnce();
  });
  it("shows understandable invalid legacy select errors instead of raw enum errors", async () => {
    await render({ education: "old_unknown" }); await change("city", "חיפה"); await submit();
    expect(mocks.submit).not.toHaveBeenCalled(); expect(host.querySelector("#profile-edit-error-education")!.textContent).toContain("מהרשימה");
    await change("education", "bachelor"); await submit(); expect(submitted).toHaveBeenCalledOnce();
  });
  it("validates text lengths in Hebrew even with native validation disabled", async () => {
    await render(); await change("occupation", "א".repeat(151)); await submit();
    expect(mocks.submit).not.toHaveBeenCalled(); expect(host.querySelector("#profile-edit-error-occupation")!.textContent).toContain("150");
  });
  it("hydrates the latest pending values, preserves photo, sends its version and changed fields only", async () => {
    await render({ city: "תל אביב", occupation: "current", hasKids: true, numKids: 2 }, { pendingRequest: {
      id: 55, createdAt: 100, changesJson: JSON.stringify({ city: "חיפה", occupation: "pending", hasChildren: false }), pendingPhotoUrl: "https://example.test/pending.jpg",
    } });
    expect(field("city").value).toBe("חיפה"); expect(field("occupation").value).toBe("pending");
    expect(host.textContent).toContain("כבר קיימת בקשה ממתינה");
    expect(host.querySelector("img")!.getAttribute("src")).toBe("https://example.test/pending.jpg");
    await change("occupation", "updated"); await submit();
    expect(mocks.submit).toHaveBeenCalledWith({ token, changes: { occupation: "updated" }, expectedPending: { id: 55, createdAt: 100 } });
  });
  it("preserves draft after failure, never echoes JSON/private SQL errors and can retry", async () => {
    mocks.submit.mockRejectedValueOnce(new Error('[{"code":"invalid_type","path":["changes","height"],"message":"PRIVATE_DB_ERROR"}]'));
    await render(); await change("occupation", "טיוטה שלי"); await submit();
    expect(submitted).not.toHaveBeenCalled(); expect(field("occupation").value).toBe("טיוטה שלי");
    expect(host.textContent).toContain("הפרטים שהזנת נשארו בטופס");
    for (const text of ["invalid_type", "PRIVATE_DB_ERROR", '"path"']) expect(host.textContent).not.toContain(text);
    await submit(); expect(submitted).toHaveBeenCalledOnce();
  });
  it("does not display success for an unconfirmed response", async () => {
    mocks.submit.mockResolvedValue({ success: false }); await render(); await change("city", "חיפה"); await submit();
    expect(submitted).not.toHaveBeenCalled(); expect(field("city").value).toBe("חיפה"); expect(host.textContent).toContain("לא הצלחנו לשמור");
  });
  it("prevents duplicate in-flight submissions and only closes after confirmed completion", async () => {
    let resolve!: (value: any) => void; mocks.submit.mockImplementation(() => new Promise(r => { resolve = r; }));
    await render(); await change("city", "חיפה"); await submit(); await submit();
    expect(mocks.submit).toHaveBeenCalledOnce(); expect(submitted).not.toHaveBeenCalled();
    expect(host.querySelector("fieldset")!.disabled).toBe(true);
    await act(async () => resolve({ success: true })); expect(submitted).toHaveBeenCalledOnce();
  });
  it("an upload failure is contained and preserves the draft rather than an unhandled rejection", async () => {
    await render(); await change("occupation", "טיוטה");
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["synthetic"], "synthetic.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await submit(); expect(mocks.submit).not.toHaveBeenCalled(); expect(submitted).not.toHaveBeenCalled();
    expect(field("occupation").value).toBe("טיוטה"); expect(host.textContent).toContain("לא הצלחנו לשמור");
  });
});
