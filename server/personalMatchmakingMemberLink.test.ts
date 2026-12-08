import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { personalMatchmakingMemberLink } from "../client/src/lib/personalMatchmakingMemberLink";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";

const token = "Synthetic-Byte-Exact-Token-ABC";
const email = "Synthetic@Example.invalid";
describe("authenticated personal-area purchase handoff", () => {
  it.each([PERSONAL_MATCHMAKING_LAUNCH.startsAt, PERSONAL_MATCHMAKING_LAUNCH.endsAt - 1])("uses the single launch code inside the authorized window (%s)", now => {
    const url = new URL(personalMatchmakingMemberLink(email, token, now)!, "https://qa.invalid");
    expect(url.pathname).toBe("/personal-matchmaking");
    expect(url.origin).toBe("https://qa.invalid");
    expect(url.searchParams.get("coupon")).toBe("DATABASE10");
    expect(url.searchParams.get("offer")).toBe("click10");
    expect(url.searchParams.get("email")).toBe(email.toLowerCase());
    expect(url.searchParams.get("token")).toBe(token);
    expect(url.searchParams.has("utm_source")).toBe(false);
  });
  it.each([PERSONAL_MATCHMAKING_LAUNCH.startsAt - 1, PERSONAL_MATCHMAKING_LAUNCH.endsAt])("keeps ordinary member credit outside the window (%s)", now => {
    const url = new URL(personalMatchmakingMemberLink(email, token, now)!, "https://qa.invalid");
    expect(url.searchParams.get("coupon")).toBe("DATABASE299");
    expect(url.searchParams.has("offer")).toBe(false);
  });
  it.each([["", token], ["not-email", token], [email, "short"], [email, "x".repeat(256)]])("does not construct a missing identity link", (address, proof) => {
    expect(personalMatchmakingMemberLink(address, proof)).toBeNull();
  });
  it("keeps tokens as encoded data and never changes the destination", () => {
    const proof = "Token-Byte-Exact-&next=https://outside.invalid";
    const url = new URL(personalMatchmakingMemberLink(email, proof)!, "https://qa.invalid");
    expect(url.origin).toBe("https://qa.invalid");
    expect(url.searchParams.get("token")).toBe(proof);
    expect(url.searchParams.has("next")).toBe(false);
  });
  it("renders the handoff only after the existing dashboard identity gate", () => {
    const source = readFileSync(new URL("../client/src/pages/UserDashboard.tsx", import.meta.url), "utf8");
    expect(source.indexOf("<PersonalMatchmakingMemberOffer")).toBeGreaterThan(source.indexOf("if (!data || error)"));
    const card = readFileSync(new URL("../client/src/components/PersonalMatchmakingMemberOffer.tsx", import.meta.url), "utf8");
    expect(card).toContain('referrerPolicy="no-referrer"');
    expect(card).not.toMatch(/localStorage|sessionStorage|track\(|fetch\(|mutate|quoteToken/);
  });
});
