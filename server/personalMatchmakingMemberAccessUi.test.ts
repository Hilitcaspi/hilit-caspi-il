import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const access = read("client/src/components/PersonalMatchmakingMemberAccess.tsx");
const wallet = read("client/src/components/GrowWallet.tsx");
const sales = read("client/src/pages/PersonalMatchmakingSales.tsx");

describe("personal matchmaking member verification UI", () => {
  it("requests a bearer link only from an explicit click, not on mount or quote", () => {
    const ast = ts.createSourceFile("Access.tsx", access, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const calls: ts.CallExpression[] = [];
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.expression.getText(ast) === "request.mutateAsync") calls.push(node);
      ts.forEachChild(node, visit);
    }
    visit(ast);
    expect(calls).toHaveLength(1);
    let parent: ts.Node | undefined = calls[0].parent;
    while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
    expect(parent && ts.isFunctionDeclaration(parent) && parent.name?.text).toBe("requestLink");
    expect(access).toContain("onClick={() => { void requestLink(); }}");
    expect(access).not.toContain("useEffect");
  });

  it("requires valid email and coalesces duplicate clicks before requesting", () => {
    expect(access).toContain("if (disabled || requested || inFlight.current || !validEmail) return;");
    expect(access.indexOf("inFlight.current = true")).toBeLessThan(access.indexOf("await request.mutateAsync"));
    expect(access).toContain("disabled={disabled || request.isPending || !validEmail}");
  });

  it("passes only normalized email and requested offer, never caller-provided destination", () => {
    expect(access).toContain("{ email: email.trim().toLowerCase(), couponCode, launchRequested }");
    expect(access).not.toMatch(/personalToken|window\.location|localStorage|sessionStorage|next:|origin:/);
    expect(access).toContain("הבקשה התקבלה.");
    expect(access).not.toContain("הקישור נשלח");
  });

  it("does not turn a successful link request into a quote, ownership or payment", () => {
    expect(access).not.toMatch(/createProcess|quoteToken|setMatchmakingQuote|setPersonalToken|growPayment|onSuccess/);
    expect(wallet).toContain("currentMatchmakingQuote.requiresIdentityVerification");
    expect(wallet).toContain("!currentMatchmakingQuote");
    expect(access).toContain("בקשת קישור אינה הרשמה לדיוור ואינה פתיחת תשלום");
  });

  it("isolates the request by quote identity and keeps resume checkout immutable", () => {
    expect(wallet).toContain("<PersonalMatchmakingMemberAccess key={quoteKey} email={quoteInput.email}");
    expect(wallet).toContain('!personalMatchmakingResume && quoteInput.couponCode === "DATABASE299" &&');
    expect(wallet).not.toContain('!personalMatchmakingResume && (quoteInput.couponCode === "DATABASE10" || quoteInput.couponCode === "DATABASE299")');
    expect(wallet).toContain("launchRequested={quoteInput.launchRequested} disabled={customerInputFrozen}");
  });

  it("returns the member email link directly to the checkout without changing coupon or bearer", () => {
    expect(sales).toContain('window.location.hash !== "#personal-matchmaking-checkout"');
    expect(sales).toContain('document.getElementById("personal-matchmaking-checkout")?.scrollIntoView');
    expect(sales).toContain('token: params.get("token") || ""');
    expect(sales).toContain("personalToken={entry.token || undefined}");
    expect(sales).toContain("prefillCoupon={requestedCoupon}");
  });

  it("provides a service fallback without including customer identity in the external link", () => {
    expect(access).toContain("לא מגיע קישור? עזרה אישית בשירות הלקוחות");
    const help = access.slice(access.indexOf("const HELP_URL"), access.indexOf("type Props"));
    expect(help).not.toMatch(/email|token|phone|couponCode/);
    expect(access).not.toMatch(/[—–]|לקוח\/ה|שלח\/י|לחץ\/י/);
  });
});
