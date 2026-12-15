import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ClickMapView, { clickMapDate, clickMapErrorCode } from "./ClickMapView";
import ClickMapEditor, { clickMapSingleId } from "../pages/ClickMapEditor";
import ClickMapPublic, {
  ClickMapPreparationForm,
  clickMapInitialAnswers,
  clickMapAnswerChanges,
  ClickMapResponseForm,
} from "../pages/ClickMapPublic";
import ClickMapProfile from "./ClickMapProfileContext";
import {
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_EXERCISES,
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapProfileContext,
} from "@shared/clickMap";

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
          "saveRefinement",
          "respond",
          "finalize",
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
      "להשלמה שלך",
      "ההשלמות שלך במפה",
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
    expect(html).not.toMatch(/נברר יחד|עוד נשאר לברר|ההתרשמות שלי, לדיוק שלך/);
    expect(html).not.toContain("מהשיחה שלנו");
    const preview = render(
      createElement(ClickMapView, {
        document: synthetic,
        firstName: "SYNTHETIC_NAME",
        gender: "female",
        preview: true,
      })
    );
    expect(preview).toContain("מהשיחה שלנו");
    expect(preview).toContain("התרשמות מהפגישה");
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
    expect(html.match(/אפשר להשלים כאן מה חשוב לך בתחום הזה/g)).toHaveLength(6);
    expect(html).not.toContain("הגמישות שסיכמנו");
  });
});

describe("public preparation and explicit response rendering", () => {
  it("renders current preparation fields before optional meeting questions and disables empty saving", () => {
    const html = render(
      createElement(ClickMapPreparationForm, {
        token,
        initial: null,
        onSaved: vi.fn(),
      })
    );
    expect(html.match(/<textarea/g)).toHaveLength(
      CLICK_MAP_QUESTIONS.length + CLICK_MAP_EXERCISES.length
    );
    expect(
      html.slice(0, html.indexOf("<details")).match(/<textarea/g)
    ).toHaveLength(
      CLICK_MAP_QUESTIONS.filter(question => question.phase === "before").length
    );
    expect(html).toContain(
      `${CLICK_MAP_QUESTIONS.filter(question => question.phase === "meeting").length} נושאים לפגישה · אפשר לענות כאן מראש`
    );
    expect(html).toContain("תרגולים קטנים לבחירה · לא חובה");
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
        "פרסום עדכון למפה",
        "החלפת הקישור · ביטול הקודם",
        "WhatsApp לפני הפגישה",
        "WhatsApp המפה אחרי הפגישה",
        "העתקת SMS לפני הפגישה",
        "הורדת דף עבודה",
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
const context: ClickMapProfileContext = {
  facts: [{ key: "city", label: "מקום מגורים", value: "SYNTHETIC_CITY" }],
  dna: {
    code: "anchor",
    label: "SYNTHETIC_DNA",
    subtitle: "SYNTHETIC_DNA_SUBTITLE",
  },
  knownAnswers: {
    family: "SYNTHETIC_FAMILY",
    distance: "SYNTHETIC_DISTANCE",
    pace: "SYNTHETIC_PACE",
  },
};

describe("personal page profile and contribution hierarchy", () => {
  it("shows only supplied profile facts and DNA with a source and no invented claims", () => {
    const html = render(createElement(ClickMapProfile, { context }));
    expect(html).toContain("SYNTHETIC_CITY");
    expect(html).toContain("SYNTHETIC_DNA");
    expect(html).toContain("מתוך הפרופיל ושאלון ה-DNA");
    expect(html).not.toMatch(/MBTI|\d+%/);
    expect(render(createElement(ClickMapProfile, {}))).toBe("");
  });
  it("prefills simple profile facts as editable starting points rather than detailed answers", () => {
    const html = render(
      createElement(ClickMapPreparationForm, {
        token,
        initial: null,
        profileContext: context,
        onSaved: vi.fn(),
      })
    );
    expect(html).toContain("SYNTHETIC_FAMILY");
    expect(html).toContain("זו אינה תשובה מלאה");
    expect(html).toContain("נקודת פתיחה מתוך הפרופיל שלך");
    expect(html).toContain(
      `${CLICK_MAP_QUESTIONS.filter(question => question.phase === "meeting").length} נושאים לפגישה · אפשר לענות כאן מראש`
    );
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("keeps explicitly saved empty strings and saved nuance instead of replacing them with profile enums", () => {
    expect(
      clickMapInitialAnswers(
        {
          answers: { family: "", distance: "SYNTHETIC_NUANCE" },
          updatedAt: 100,
        },
        context
      )
    ).toEqual({
      family: "",
      distance: "SYNTHETIC_NUANCE",
      pace: "SYNTHETIC_PACE",
    });
    expect(
      clickMapAnswerChanges(
        { family: "existing", additions: "new words" },
        { family: "existing" }
      )
    ).toEqual({ additions: "new words" });
    expect(clickMapAnswerChanges({ family: "" }, { family: "old" })).toEqual({
      family: "",
    });
  });
  it("collapses saved before answers while exposing unanswered questions first", () => {
    const html = render(
      createElement(ClickMapPreparationForm, {
        token,
        initial: {
          answers: { relationship: "SYNTHETIC_SAVED" },
          updatedAt: 100,
        },
        onSaved: vi.fn(),
      })
    );
    const firstDetails = html.indexOf("<details");
    expect(html.slice(0, firstDetails)).not.toContain("SYNTHETIC_SAVED");
    expect(html.slice(firstDetails)).toContain("SYNTHETIC_SAVED");
    expect(html).toContain("התשובות שכבר נתת");
    expect(html.slice(0, firstDetails).match(/<textarea/g)).toHaveLength(
      CLICK_MAP_QUESTIONS.filter(
        question =>
          question.phase === "before" && question.id !== "relationship"
      ).length
    );
  });
  it("after publishing exposes contributions and optional exercises, never a before-meeting form", () => {
    const html = render(
      createElement(ClickMapPreparationForm, {
        token,
        mode: "after",
        initial: {
          answers: {
            relationship: "SYNTHETIC_KEEP",
            additions: "SYNTHETIC_WORDS",
            strength: "SYNTHETIC_STRENGTH",
          },
          updatedAt: 100,
        },
        onSaved: vi.fn(),
      })
    );
    expect(html).toContain("SYNTHETIC_WORDS");
    expect(html).toContain("SYNTHETIC_STRENGTH");
    expect(html).not.toContain("SYNTHETIC_KEEP");
    expect(html).not.toContain("לפני שניפגש");
    expect(html).not.toContain("לקראת הפגישה");
    expect(html.match(/<textarea/g)).toHaveLength(6);
    expect(html).toContain("המילים שלך · תרגול שמור");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("shows saved written additions alongside the published map without altering the document", () => {
    const before = JSON.stringify(synthetic);
    const html = render(
      createElement(ClickMapView, {
        document: synthetic,
        firstName: "SYNTHETIC",
        gender: "female",
        additions: "SYNTHETIC_OWNER_WORDS <script>x</script>",
      })
    );
    expect(html).toContain("הנקודות שלך במפה");
    expect(html).toContain("התוספות שלך");
    expect(html).toContain("SYNTHETIC_OWNER_WORDS");
    expect(html).toContain("&lt;script&gt;");
    expect(JSON.stringify(synthetic)).toBe(before);
  });
});

describe("staff sharing one active page and explicit incorporation", () => {
  it("uses the supplied existing URL in manual WhatsApp with recipient and privacy attributes, without mutations", () => {
    mocks.teamData = {
      ...team(),
      profile: { ...team().profile, phone: "0501234567" },
      profileContext: context,
      link: {
        active: true,
        url: `https://hilitcaspi.com/click-map#${token}`,
        expiresAt: 1800000000000,
      },
    };
    const html = render(createElement(ClickMapEditor));
    expect(html).toContain('aria-label="שיתוף העמוד האישי ופרסום"');
    expect(
      html.match(/href="https:\/\/wa.me\/972501234567\?text=/g)
    ).toHaveLength(2);
    expect(html.match(/target="_blank"/g)).toHaveLength(2);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
    expect(html.match(/referrerPolicy="no-referrer"/g)).toHaveLength(2);
    expect(html).toContain("נוסחי ההודעות");
    expect(html).toContain(`https://hilitcaspi.com/click-map#${token}`);
    expect(html).toContain("באותו עמוד ובאותו קישור פעיל");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("does not offer after-meeting WhatsApp until a map is published, and offers explicit creation if absent", () => {
    mocks.teamData = {
      ...team(),
      published: null,
      publishedRevision: null,
      link: { active: false, url: null, expiresAt: null },
    };
    const html = render(createElement(ClickMapEditor));
    expect(html).toContain("יצירת קישור אישי");
    expect(html).not.toContain('href="https://wa.me/');
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("explains legacy active URL null without automatically replacing it", () => {
    mocks.teamData = {
      ...team(),
      link: { active: true, url: null, expiresAt: 1800000000000 },
    };
    const html = render(createElement(ClickMapEditor));
    expect(html).toContain("החלפה מפורשת אחת");
    expect(html).toContain("כל התשובות יישמרו");
    expect(html).not.toContain('href="https://wa.me/');
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("shows written additions and explicit draft incorporation with no automatic change or publish", () => {
    const data = {
      ...team(),
      preparation: {
        answers: {
          additions: "SYNTHETIC_ADDITION",
          nextStep: "SYNTHETIC_STEP",
        },
        updatedAt: 100,
      },
    };
    const before = JSON.stringify(data.draft);
    mocks.teamData = data;
    const html = render(createElement(ClickMapEditor));
    expect(html).toContain("SYNTHETIC_ADDITION");
    expect(html).toContain("SYNTHETIC_STEP");
    expect(html).toContain("שילוב בטיוטה · מה חשוב בחיפוש");
    expect(html).toContain("שילוב בטיוטה · לשים לב בהיכרות");
    expect(JSON.stringify(data.draft)).toBe(before);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});
