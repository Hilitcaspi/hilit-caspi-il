import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const page = readFileSync(
  resolve(root, "client/src/pages/PersonalMatchmakingSales.tsx"),
  "utf8"
);
const app = readFileSync(resolve(root, "client/src/App.tsx"), "utf8");

describe("personal matchmaking landing page", () => {
  it("registers a dedicated Israeli route", () => {
    expect(app).toContain(
      'const PersonalMatchmakingSales = lazy(() => import("@/pages/PersonalMatchmakingSales"));'
    );
    expect(app).toContain(
      '<Route path={"/personal-matchmaking"} component={PersonalMatchmakingSales} />'
    );
  });

  it("communicates the bounded offer accurately", () => {
    expect(page).toContain("עד 5 הצעות התאמה");
    expect(page).toContain("במהלך 3 חודשים");
    expect(page).toContain("לא הבטחה ששני הצדדים ירצו להמשיך");
    expect(page).toContain("לא הבטחה לתוצאה");
  });

  it("includes both meeting formats and locations", () => {
    expect(page).toContain("רמת השרון");
    expect(page).toContain("בתל אביב");
    expect(page).toContain("Zoom");
  });

  it("uses a measured WhatsApp lead CTA without changing the existing checkout", () => {
    expect(page).toContain("personal_matchmaking_3m5matches");
    expect(page).toContain('eventType: "whatsapp_click"');
    expect(page).toContain(
      'trackLead({ content_name: "מסלול אישי עד 5 התאמות" })'
    );
    expect(page).not.toContain("GrowWallet");
    expect(page).not.toContain("₪2,600");
    expect(page).toContain("המחיר והתנאים יימסרו לפני כל תשלום");
  });
});
