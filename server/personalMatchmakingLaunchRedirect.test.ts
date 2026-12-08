import { describe, expect, it } from "vitest";
import { personalMatchmakingLaunchDestination } from "../client/src/pages/PersonalMatchmakingLaunchRedirect";

const parse = (path: string, query = "") => new URL(personalMatchmakingLaunchDestination(path, query), "https://test.invalid");

describe("personal matchmaking launch aliases", () => {
  it("routes new buyers to launch pricing without a member code", () => {
    const url = parse("/click10");
    expect(url.pathname).toBe("/personal-matchmaking");
    expect(url.searchParams.get("offer")).toBe("click10");
    expect(url.searchParams.has("coupon")).toBe(false);
    expect(url.searchParams.get("utm_campaign")).toBe("click_personal_launch_dec2026");
  });
  it("sets the approved combined code once", () => {
    const url = parse("/database10/", "?utm_content=plus&utm_source=sms&coupon=CLICK10&offer=evil");
    expect(url.searchParams.getAll("coupon")).toEqual(["DATABASE10"]);
    expect(url.searchParams.get("offer")).toBe("click10");
    expect(url.searchParams.get("utm_content")).toBe("plus");
  });
  it("never forwards identity proof, amount or provider redirect", () => {
    const url = parse("/database10", "?email=synthetic%40example.invalid&token=secret&personalToken=secret&amount=1&target=6&next=https://evil.invalid&utm_content=database");
    expect([...url.searchParams.keys()].sort()).toEqual(["coupon", "offer", "utm_campaign", "utm_content", "utm_medium", "utm_source"].sort());
    expect(url.href).not.toContain("secret");
    expect(url.href).not.toContain("example.invalid");
  });
  it("drops unsanitized or overlong attribution", () => {
    const url = parse("/click10", "?utm_source=https://evil.invalid&utm_content="+"x".repeat(81));
    expect(url.searchParams.get("utm_source")).toBe("sms");
    expect(url.searchParams.has("utm_content")).toBe(false);
  });
});
