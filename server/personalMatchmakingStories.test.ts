import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  serializeMatchOutcomeNotes,
  type MatchParticipantFeedback,
} from "./matchOutcome";
import {
  extractApprovedTestimonialSeeds,
  hydrateApprovedTestimonials,
  type ApprovedPublicTestimonial,
} from "./publicTestimonials";

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn() }));
vi.mock("@/lib/trpc", () => ({
  trpc: { publicProof: { approvedTestimonials: { useQuery } } },
}));
import PersonalMatchmakingStories from "../client/src/components/PersonalMatchmakingStories";

const now = 1_700_000_000_000;
const feedback = (
  overrides: Partial<MatchParticipantFeedback> = {}
): MatchParticipantFeedback => ({
  status: "relationship",
  testimonialText: "המלצה אמיתית שאושרה לפרסום",
  publicityScope: "first_name",
  consentToFollowUp: true,
  consentConfirmed: true,
  consentTextVersion: "2026-08-22-v1",
  consentAt: now,
  submittedAt: now,
  source: "participant_portal",
  ...overrides,
});
const candidate = (
  participantA: MatchParticipantFeedback,
  participantB?: MatchParticipantFeedback,
  adminVerifiedAt: number | null = now
) => ({
  matchId: 42,
  singleAId: 10,
  singleBId: 20,
  notes: serializeMatchOutcomeNotes({
    version: 1,
    participantA,
    participantB,
    adminVerifiedAt,
    adminNote: "PRIVATE_ADMIN_NOTE",
    legacyNote: "PRIVATE_LEGACY_NOTE",
    updatedAt: now,
  }),
});
const publicRow = (
  overrides: Partial<ApprovedPublicTestimonial> = {}
): ApprovedPublicTestimonial => ({
  id: "42-A",
  text: "ההיכרות הייתה נעימה ואישית.",
  displayName: "נועה",
  photoUrl: null,
  submittedAt: now,
  ...overrides,
});

// Pure helpers and a mocked public query only: no DB, network, sends or writes.
describe("personal stories public consent boundaries (offline)", () => {
  it("requires admin verification even for a consented photo recommendation", () => {
    expect(
      extractApprovedTestimonialSeeds(
        candidate(feedback({ publicityScope: "photo" }), undefined, null)
      )
    ).toEqual([]);
  });

  it.each([
    { consentConfirmed: false },
    { consentAt: null },
    { publicityScope: "none" as const },
    { testimonialText: "  " },
  ])(
    "fails closed when individual publication consent is incomplete or withdrawn: %j",
    overrides => {
      expect(
        extractApprovedTestimonialSeeds(candidate(feedback(overrides)))
      ).toEqual([]);
    }
  );

  it.each([
    "not_contacted",
    "talking",
    "date_scheduled",
    "met",
    "ended",
  ] as const)("does not publish a non-positive outcome: %s", status => {
    expect(
      extractApprovedTestimonialSeeds(candidate(feedback({ status })))
    ).toEqual([]);
  });

  it("never infers partner consent, identity or photograph from one participant", () => {
    const seeds = extractApprovedTestimonialSeeds(
      candidate(
        feedback({ publicityScope: "photo" }),
        feedback({
          consentConfirmed: false,
          publicityScope: "none",
          testimonialText: "PRIVATE_PARTNER_QUOTE",
        })
      )
    );
    const people = new Map([
      [
        10,
        {
          id: 10,
          firstName: "נועה",
          lastName: "כהן",
          photoUrl: "/authorized-portrait.jpg",
        },
      ],
      [
        20,
        {
          id: 20,
          firstName: "PRIVATE_PARTNER_NAME",
          photoUrl: "/private-partner.jpg",
        },
      ],
    ]);
    const rows = hydrateApprovedTestimonials(seeds, people);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("42-A");
    expect(rows[0].photoUrl).toBe("/authorized-portrait.jpg");
    expect(JSON.stringify(rows)).not.toContain("PRIVATE_");
    expect(JSON.stringify(rows)).not.toContain("private-partner.jpg");
    expect(Object.keys(rows[0]).sort()).toEqual([
      "displayName",
      "id",
      "photoUrl",
      "submittedAt",
      "text",
    ]);
  });

  it.each(["anonymous", "first_name", "full_name"] as const)(
    "text/name consent is not portrait consent for scope %s",
    publicityScope => {
      const seeds = extractApprovedTestimonialSeeds(
        candidate(feedback({ publicityScope }))
      );
      const people = new Map([
        [
          10,
          {
            id: 10,
            firstName: "נועה",
            lastName: "כהן",
            photoUrl: "/not-authorized.jpg",
          },
        ],
      ]);
      expect(hydrateApprovedTestimonials(seeds, people)[0].photoUrl).toBeNull();
    }
  );
});

describe("PersonalMatchmakingStories rendering (offline)", () => {
  beforeEach(() => {
    useQuery.mockReset();
    useQuery.mockReturnValue({ data: [], isError: false });
  });

  const render = () =>
    renderToStaticMarkup(createElement(PersonalMatchmakingStories));

  it("preserves three owner-approved published quotes when the dynamic feed is empty", () => {
    expect(render().match(/data-testid="personal-matchmaking-story-card"/g)).toHaveLength(3);
    useQuery.mockReturnValue({ data: null, isError: false });
    expect(render()).toContain("דור");
    useQuery.mockReturnValue({
      data: [publicRow({ text: "  " })],
      isError: false,
    });
    expect(render()).not.toContain("על התוצאה בשאלון");
  });

  it("hides stale rows when the public consent query fails", () => {
    useQuery.mockReturnValue({
      data: [publicRow({ photoUrl: "/was-approved.jpg" })],
      isError: true,
    });
    expect(render()).not.toContain("/was-approved.jpg");
    expect(render()).toContain("דור");
  });

  it("removes all atmosphere photos and never assigns an image without an authorized portrait", () => {
    useQuery.mockReturnValue({ data: [publicRow()], isError: false });
    const html = render();
    expect(html).toContain("ההיכרות הייתה נעימה ואישית.");
    expect(html).not.toContain('data-testid="pm-atmosphere-gallery"');
    expect(html).not.toMatch(/צילומי אווירה|המצולמים אינם הממליצים|couple-coffee|couple-cafe|<figure|<img/);
    expect(html).not.toContain('data-testid="approved-recommender-portrait"');
    const quotes = html.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? [];
    expect(quotes.length).toBeGreaterThan(0);
    for (const quote of quotes) expect(quote).not.toContain("<img");
    expect(html).not.toMatch(/seed|wedding|unverified-historical/);
    expect(html).toContain("על הדרך עם הילית והמאגר");
  });

  it("renders an authorized portrait lazily, labelled as the recommender rather than a couple", () => {
    useQuery.mockReturnValue({
      data: [publicRow({ photoUrl: "/authorized-portrait.jpg" })],
      isError: false,
    });
    const html = render();
    expect(html).toContain('src="/authorized-portrait.jpg"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('alt="תמונה של נועה, באישור אישי"');
    expect(html).not.toContain("תמונה משותפת");
  });

  it("bounds output at six public recommendations", () => {
    useQuery.mockReturnValue({
      data: Array.from({ length: 9 }, (_, i) =>
        publicRow({ id: `public-${i}` })
      ),
      isError: false,
    });
    expect(
      render().match(/data-testid="personal-matchmaking-story-card"/g)
    ).toHaveLength(6);
  });

  it("escapes quote markup and does not invent an identity when the public name is empty", () => {
    useQuery.mockReturnValue({
      data: [
        publicRow({
          text: "<script>alert('not markup')</script>",
          displayName: "  ",
        }),
      ],
      isError: false,
    });
    const html = render();
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("בעילום שם");
  });

  it("revalidates public permission on mount and focus instead of relying on a long-lived local cache", () => {
    render();
    expect(useQuery).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        staleTime: 0,
        gcTime: 0,
        retry: false,
        refetchOnMount: "always",
        refetchOnWindowFocus: "always",
      })
    );
  });
});
