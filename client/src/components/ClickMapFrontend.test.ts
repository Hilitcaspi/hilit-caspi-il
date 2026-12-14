import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ClickMapView, { clickMapDate, clickMapErrorCode } from "./ClickMapView";
import ClickMapEditor, { clickMapSingleId } from "../pages/ClickMapEditor";
import ClickMapPublic, {
  ClickMapPreparationForm,
  ClickMapResponseForm,
} from "../pages/ClickMapPublic";
import { emptyClickMap, type ClickMapDocument } from "@shared/clickMap";

const mocks = vi.hoisted(() => ({
  auth: {
    user: null as { role: string; isTeamMember?: boolean } | null,
    loading: false,
    error: null as Error | null,
    refresh: vi.fn(),
  },
  id: "7" as string | undefined,
  get: vi.fn(),
  mutate: vi.fn(),
  refetch: vi.fn().mockResolvedValue({ data: undefined }),
  teamData: null as unknown,
  pending: false,
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("wouter", () => ({
  useRoute: () => [true, { singleId: mocks.id }],
  Link: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className: string;
  }) => createElement("a", { href, className }, children),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    clickMap: {
      get: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.get(input, options);
          return {
            data: mocks.teamData,
            isPending: false,
            isFetching: false,
            isError: false,
            refetch: mocks.refetch,
          };
        },
      },
      ...Object.fromEntries(
        [
          "open",
          "save",
          "publish",
          "createLink",
          "revoke",
          "savePreparation",
          "respond",
        ].map(name => [
          name,
          {
            useMutation: () => ({
              mutateAsync: mocks.mutate,
              isPending: mocks.pending,
            }),
          },
        ])
      ),
    },
  },
}));

const token = "a".repeat(64);
const synthetic: ClickMapDocument = {
  ...emptyClickMap(),
  intro: "SYNTHETIC_INTRO <script>not code</script>",
  relationship: "SYNTHETIC_RELATIONSHIP",
  priorities: [
    { title: "SYNTHETIC_PRIORITY", detail: "SYNTHETIC_DETAIL", source: "said" },
  ],
  flexibility: [
    { title: "SYNTHETIC_FLEXIBILITY", detail: "Only agreed", source: "said" },
  ],
  watchFor: [
    {
      title: "SYNTHETIC_OBSERVATION",
      detail: "For discussion",
      source: "impression",
    },
  ],
  openQuestions: ["SYNTHETIC_OPEN_QUESTION"],
  compass: [
    {
      area: "direction",
      summary: "SYNTHETIC_DIRECTION",
      kind: "anchor",
      source: "said",
    },
  ],
};
const team = () => ({
  profile: { id: 7, firstName: "SYNTHETIC_NAME", gender: "female" },
  draft: synthetic,
  revision: 3,
  published: { ...synthetic, intro: "SYNTHETIC_PUBLISHED" },
  publishedRevision: 2,
  publishedAt: 1797242400000,
  preparation: {
    answers: { relationship: "SYNTHETIC_PREPARATION" },
    updatedAt: 1797242400000,
  },
  response: {
    status: "approved",
    text: "SYNTHETIC_OLD_RESPONSE",
    revision: 1,
    updatedAt: 1797242400000,
  },
  link: { active: true, expiresAt: 1800000000000 },
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", {
    location: { hash: "", search: "", pathname: "/click-map" },
  });
  mocks.auth.user = { role: "admin" };
  mocks.auth.loading = false;
  mocks.auth.error = null;
  mocks.id = "7";
  mocks.teamData = team();
  mocks.pending = false;
});
afterEach(() => vi.unstubAllGlobals());

const render = (component: React.ReactElement) =>
  renderToStaticMarkup(component);

describe("click map real viewer rendering", () => {
  it("renders all six qualitative domains, source distinctions, and agreed flexibility without invented scores", () => {
    const html = render(
      createElement(ClickMapView, {
        document: synthetic,
        firstName: "SYNTHETIC_NAME",
        gender: "female",
      })
    );
    for (const area of [
      "כיוון הקשר",
      "תקשורת וקרבה",
      "שגרה וקצב",
      "משפחה וילדים",
      "אורח חיים",
      "מרחק ומפגשים",
    ])
      expect(html).toContain(area);
    for (const label of [
      "חשוב בחיפוש",
      "נברר יחד",
      "מהשיחה שלנו",
      "ההתרשמות שלי, לדיוק שלך",
      "עוד נשאר לברר",
      "הגמישות שסיכמנו",
    ])
      expect(html).toContain(label);
    for (const value of [
      "SYNTHETIC_NAME",
      "SYNTHETIC_RELATIONSHIP",
      "SYNTHETIC_PRIORITY",
      "SYNTHETIC_FLEXIBILITY",
      "SYNTHETIC_OBSERVATION",
      "SYNTHETIC_OPEN_QUESTION",
    ])
      expect(html).toContain(value);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("Rubik");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/\bMBTI\b|\b\d+%|<img|<button/);
  });
  it("labels preview explicitly and renders unsummarized domains as open rather than inferred", () => {
    const html = render(
      createElement(ClickMapView, {
        document: emptyClickMap(),
        firstName: "SYNTHETIC",
        gender: "male",
        preview: true,
      })
    );
    expect(html).toContain("תצוגה מקדימה · לא פורסם");
    expect(html.match(/עדיין לא סוכם בתחום הזה/g)).toHaveLength(6);
    expect(html).not.toContain("הגמישות שסיכמנו");
  });
});

describe("public preparation and explicit response rendering", () => {
  it("renders four short preparation fields before an optional six-question details element and disables empty saving", () => {
    const html = render(
      createElement(ClickMapPreparationForm, {
        token,
        initial: null,
        onSaved: vi.fn(),
      })
    );
    expect(html.match(/<textarea/g)).toHaveLength(10);
    expect(
      html.slice(0, html.indexOf("<details")).match(/<textarea/g)
    ).toHaveLength(4);
    expect(html).toContain("עוד שש שאלות לפגישה");
    expect(html).toContain('disabled=""');
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("preserves partial saved preparation and never embeds its bearer in the DOM", () => {
    const html = render(
      createElement(ClickMapPreparationForm, {
        token,
        initial: {
          answers: { relationship: "SYNTHETIC_PARTIAL" },
          updatedAt: 1797242400000,
        },
        onSaved: vi.fn(),
      })
    );
    expect(html).toContain("SYNTHETIC_PARTIAL");
    expect(html).not.toContain(token);
    expect(html).toContain('disabled=""');
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("shows old response revision and does not preselect or automatically submit approval", () => {
    const html = render(
      createElement(ClickMapResponseForm, {
        token,
        publishedRevision: 3,
        initial: {
          status: "approved",
          text: "SYNTHETIC_OLD_RESPONSE",
          revision: 1,
          updatedAt: 1797242400000,
        },
        onReload: vi.fn(),
      })
    );
    expect(html).toContain("גרסה 1");
    expect(html).toContain("מתייחסת לגרסה קודמת");
    expect(html).toContain("שמירת תגובה לגרסה 3");
    expect(html).toContain("SYNTHETIC_OLD_RESPONSE");
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).not.toContain('checked=""');
    expect(html).not.toContain(token);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("fails gracefully for absent or malformed raw fragment and does not use a query token", () => {
    for (const hash of ["", "#bad", `#token=${token}`]) {
      vi.stubGlobal("window", {
        location: { hash, search: `?token=${token}`, pathname: "/click-map" },
      });
      const html = render(createElement(ClickMapPublic));
      expect(html).toContain("הקישור האישי המלא");
      expect(html).not.toContain(token);
    }
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});

describe("staff authorization and render contract", () => {
  it.each([null, { role: "user" }])(
    "does not query personal map data for unauthorized user %j",
    user => {
      mocks.auth.user = user;
      const html = render(createElement(ClickMapEditor));
      expect(html).toContain("לצוות מורשה בלבד");
      expect(html).not.toContain("SYNTHETIC");
      expect(mocks.get).not.toHaveBeenCalled();
    }
  );
  it.each(["loading", "error"])("fails closed while auth is %s", state => {
    mocks.auth.loading = state === "loading";
    mocks.auth.error = state === "error" ? new Error("SYNTHETIC") : null;
    render(createElement(ClickMapEditor));
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it.each([{ role: "admin" }, { role: "user", isTeamMember: true }])(
    "renders actual sectioned editor for staff %j without performing any mutation",
    user => {
      mocks.auth.user = user;
      const html = render(createElement(ClickMapEditor));
      expect(mocks.get).toHaveBeenCalledWith(
        { singleId: 7 },
        expect.objectContaining({ enabled: true, refetchOnWindowFocus: false })
      );
      for (const text of [
        "עריכת טיוטת מפת הקליק",
        "שמירת טיוטה",
        "פרסום מפה ויצירת קישור חדש",
        "קישור הכנה חדש",
        "ביטול הקישור הקיים",
        "תגובה לגרסה קודמת",
        "SYNTHETIC_PREPARATION",
      ])
        expect(html).toContain(text);
      expect(html).not.toContain(token);
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(html).toContain('maxLength="240"');
      expect(html).toContain('maxLength="1800"');
    }
  );
  it("shows malformed ID gracefully and does not query", () => {
    mocks.id = "not-a-number";
    expect(render(createElement(ClickMapEditor))).toContain(
      "כתובת הפרופיל אינה תקינה"
    );
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it("shows a real failed query state instead of creating an empty map", () => {
    mocks.teamData = null;
    const html = render(createElement(ClickMapEditor));
    expect(html).toContain("לא ניתן לפתוח את המפה");
    expect(html).toContain("לא נוצרה מפה חדשה");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});

describe("frontend helpers", () => {
  it.each([undefined, "0", "-1", "1.5", "abc", "Infinity", "2147483648", "01"])(
    "rejects malformed profile ID %s",
    id => expect(clickMapSingleId(id)).toBeNull()
  );
  it("accepts only bounded positive integer IDs", () => {
    expect(clickMapSingleId("1")).toBe(1);
    expect(clickMapSingleId("2147483647")).toBe(2147483647);
  });
  it("formats dates in Israel and treats missing or invalid time honestly", () => {
    expect(clickMapDate(null)).toBe("—");
    expect(clickMapDate("bad-date")).toBe("—");
    expect(clickMapDate("2026-12-14T21:00:00Z")).toContain("23:00");
    expect(clickMapErrorCode({ data: { code: "CONFLICT" } })).toBe("CONFLICT");
    expect(clickMapErrorCode(new Error("private details"))).toBeUndefined();
  });
});
