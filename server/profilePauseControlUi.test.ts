// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProfileSelfPauseState } from "../shared/profileSelfPause";
import ProfilePauseControl, {
  type ProfilePauseControlProps,
} from "../client/src/components/ProfilePauseControl";

const active: ProfileSelfPauseState = {
  status: "active",
  canPause: true,
  canResume: false,
  reason: null,
  revision: "1".repeat(64),
};
const paused: ProfileSelfPauseState = {
  status: "self_paused",
  canPause: false,
  canResume: true,
  reason: null,
  revision: "2".repeat(64),
};
let host: HTMLDivElement;
let root: Root;
let props: ProfilePauseControlProps;
const network = vi.fn(() => {
  throw new Error("network prohibited");
});
const operationId = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", network);
  vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(operationId);
  props = {
    state: active,
    isLoading: false,
    onRefresh: vi.fn().mockResolvedValue(undefined),
    onChange: vi.fn().mockResolvedValue(paused),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(network).not.toHaveBeenCalled();
});
async function render(patch: Partial<ProfilePauseControlProps> = {}) {
  props = { ...props, ...patch };
  await act(async () => root.render(createElement(ProfilePauseControl, props)));
}
function button(text: string) {
  const result = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find(el => el.textContent === text);
  expect(result, text).toBeDefined();
  return result!;
}
async function click(text: string) {
  await act(async () => button(text).click());
}

describe("ProfilePauseControl: mounted real React and accessible Radix confirmation", () => {
  it("uses warm RTL text, truthful new-matching/billing scope and explicit confirmation without immediate write", async () => {
    await render();
    const section = host.querySelector("section")!;
    expect(section.getAttribute("dir")).toBe("rtl");
    expect(section.getAttribute("aria-label")).toBe("ניהול הפרופיל");
    expect(host.textContent).toContain("נכנסת לזוגיות");
    expect(host.textContent).toContain("הפרטים וההיסטוריה נשמרים");
    expect(host.textContent).toContain("אינה מבטלת חברות או חיובי Plus");
    expect(host.textContent).toContain(
      "ייתכן שעדיין יגיעו הודעות על הצעות קיימות"
    );
    await click("הקפאת הפרופיל");
    expect(props.onChange).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("dir")).toBe("rtl");
    expect(dialog.textContent).toContain("אישור הקפאת הפרופיל");
    await click("לא עכשיו");
    expect(props.onChange).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("submits exact revision/confirmed operation once, waits and shows success only after verified resolution", async () => {
    let resolve!: (state: ProfileSelfPauseState) => void;
    const onChange = vi.fn(
      () =>
        new Promise<ProfileSelfPauseState>(done => {
          resolve = done;
        })
    );
    await render({ onChange });
    await click("הקפאת הפרופיל");
    await click("אישור הקפאת הפרופיל");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      action: "pause",
      expectedRevision: active.revision,
      operationId,
      confirmation: true,
    });
    expect(button("שומרים…").disabled).toBe(true);
    expect(button("לא עכשיו").disabled).toBe(true);
    expect(host.textContent).not.toContain("ההקפאה נשמרה");
    await click("שומרים…");
    expect(onChange).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve(paused);
    });
    await render({ state: paused });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(host.textContent).toContain("ההקפאה נשמרה");
    expect(button("החזרת הפרופיל למאגר").disabled).toBe(false);
    expect(host.textContent).not.toContain("ממתין להשלמת שאלון");
  });

  it("requires a separate resume confirmation and does not promise immediate proposals or delivery", async () => {
    const onChange = vi.fn().mockResolvedValue(active);
    await render({ state: paused, onChange });
    await click("החזרת הפרופיל למאגר");
    expect(props.onChange).not.toHaveBeenCalled();
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent
    ).toContain("אינה מבטיחה הצעה או שולחת הודעה עכשיו");
    await click("אישור החזרת הפרופיל למאגר");
    await render({ state: active });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      action: "resume",
      expectedRevision: paused.revision,
      operationId,
      confirmation: true,
    });
    expect(host.textContent).toContain("ההחזרה נשמרה");
    expect(button("הקפאת הפרופיל").disabled).toBe(false);
    await render({
      state: {
        ...active,
        status: "inactive",
        canPause: false,
        reason: "not_self_paused",
      },
    });
    expect(host.textContent).not.toContain("ההחזרה נשמרה");
    expect(host.textContent).toContain("הפרופיל אינו פעיל");
  });

  it("keeps verified state on failure, sanitizes error, never retries and requires successful explicit refresh", async () => {
    const onChange = vi
      .fn()
      .mockRejectedValue(new Error("{secret:token, sql:private}"));
    const onRefresh = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    await render({ onChange, onRefresh });
    await click("הקפאת הפרופיל");
    await click("אישור הקפאת הפרופיל");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "לא הצלחנו לאמת"
    );
    expect(host.textContent).toContain("הפרופיל פעיל במאגר");
    expect(host.textContent).not.toContain("ההקפאה נשמרה");
    expect(host.textContent).not.toContain("secret");
    expect(button("הקפאת הפרופיל").disabled).toBe(true);
    await render();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onRefresh).not.toHaveBeenCalled();
    await click("בדיקת המצב מחדש");
    expect(button("הקפאת הפרופיל").disabled).toBe(true);
    await click("בדיקת המצב מחדש");
    expect(button("הקפאת הפרופיל").disabled).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it("a mismatched/unverified response is an error, not an optimistic success", async () => {
    await render({ onChange: vi.fn().mockResolvedValue(active) });
    await click("הקפאת הפרופיל");
    await click("אישור הקפאת הפרופיל");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.textContent).not.toContain("ההקפאה נשמרה");
    expect(host.textContent).toContain("הפרופיל פעיל במאגר");
  });

  it("loading and missing state cannot offer an action; load failure is distinct from inactive", async () => {
    await render({ state: undefined, isLoading: true });
    expect(host.textContent).toContain("בודקים את מצב הפרופיל");
    expect([...host.querySelectorAll("button")]).toHaveLength(0);
    await render({ isLoading: false, loadError: true });
    expect(host.textContent).toContain("לא הצלחנו לבדוק את מצב הפרופיל");
    expect(host.textContent).not.toContain("הפרופיל אינו פעיל");
    await click("בדיקת המצב מחדש");
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
  });

  it("background refresh/error preserves current label but disables all mutations", async () => {
    await render({ isRefreshing: true });
    expect(host.textContent).toContain("הפרופיל פעיל במאגר");
    expect(button("הקפאת הפרופיל").disabled).toBe(true);
    await render({ isRefreshing: false, loadError: true });
    expect(button("הקפאת הפרופיל").disabled).toBe(true);
    await click("הקפאת הפרופיל");
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it.each(["incomplete", "not_eligible", "state_changed"] as const)(
    "blocked self-pause (%s) stays labelled paused and never offers a staff activation",
    async reason => {
      await render({ state: { ...paused, reason, canResume: false } });
      expect(host.textContent).toContain("הפרופיל בהקפאה עצמית");
      expect(host.textContent).not.toContain("ממתין להשלמת שאלון");
      expect(
        [...host.querySelectorAll("button")].some(
          el => el.textContent === "החזרת הפרופיל למאגר"
        )
      ).toBe(false);
      expect(props.onChange).not.toHaveBeenCalled();
    }
  );

  it("unknown inactive state cannot be resumed and is not mislabelled self-paused", async () => {
    await render({
      state: {
        ...active,
        status: "inactive",
        canPause: false,
        reason: "not_self_paused",
      },
    });
    expect(host.textContent).toContain("לא נמצאה הקפאה עצמית");
    expect(host.textContent).not.toContain("הפרופיל בהקפאה עצמית");
    expect([...host.querySelectorAll("button")]).toHaveLength(0);
  });

  it("invalidates open confirmation if a refreshed revision changes before confirming", async () => {
    await render();
    await click("הקפאת הפרופיל");
    await render({ state: { ...active, revision: "9".repeat(64) } });
    expect(button("אישור הקפאת הפרופיל").disabled).toBe(true);
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent
    ).toContain("המצב השתנה");
    await click("אישור הקפאת הפרופיל");
    expect(props.onChange).not.toHaveBeenCalled();
  });
});
