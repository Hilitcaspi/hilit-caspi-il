import React, { useState } from "react";
import { trpc } from "@/lib/trpc";
import { DATABASE_APPROVED_TESTIMONIALS } from "@shared/databaseApprovedTestimonials";

function ApprovedPortrait({ photoUrl, displayName }: { photoUrl: string; displayName: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img data-testid="approved-recommender-portrait" src={photoUrl} alt={`תמונה של ${displayName}, באישור אישי`} width={64} height={64} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-16 w-16 shrink-0 rounded-full object-cover"/>;
}

/** Pexels commercial-use photographs, verified 2026-12-03. These are NOT endorsers.
 * Kept in a separate, visibly captioned figure, never assigned to a quote.
 * Alexander Mass: pexels.com/photo/romantic-couple-enjoying-coffee-together-35239258/
 * Alina Goschar: pexels.com/photo/candid-black-and-white-couple-at-cafe-36034444/
 * License: https://www.pexels.com/license/ (no implied endorsement).
 */
export const PERSONAL_MATCHMAKING_ATMOSPHERE = [
  { src: "/manus-storage/public/couple-coffee_1e92dd8b.webp", alt: "צילום אווירה: זוג ברגע משותף עם קפה", photographer: "Alexander Mass / Pexels" },
  { src: "/manus-storage/public/couple-cafe_96abd953.webp", alt: "צילום אווירה: זוג בבית קפה, בשחור לבן", photographer: "Alina Goschar / Pexels" },
] as const;

/** Owner-approved published quotes plus the consent-filtered public feed.
 * Only portraits from the public feed may appear within a quote card.
 */
export default function PersonalMatchmakingStories() {
  const { data: approvedTestimonials = [], isError } = trpc.publicProof.approvedTestimonials.useQuery(undefined, {
    staleTime: 0, gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const publicQuotes = !isError && Array.isArray(approvedTestimonials) ? approvedTestimonials.filter(item => item.text.trim()) : [];
  const publishedQuotes = DATABASE_APPROVED_TESTIMONIALS.filter(item => item.topic !== "על התוצאה בשאלון").map(item => ({ ...item, photoUrl: null }));
  const testimonials = [...publicQuotes, ...publishedQuotes].slice(0, 6);
  return <div data-testid="personal-matchmaking-stories">
    <figure data-testid="pm-atmosphere-gallery" className="mb-6">
      <div className="grid grid-cols-2 gap-3">{PERSONAL_MATCHMAKING_ATMOSPHERE.map(photo => <img key={photo.src} src={photo.src} alt={photo.alt} title={photo.photographer} width={720} height={1080} loading="lazy" decoding="async" className="aspect-[4/3] max-h-[280px] w-full rounded-2xl object-cover object-[50%_28%] md:aspect-[2/1]"/>)}</div>
      <figcaption className="mt-2 text-[.65rem] leading-5 text-[#746c7c]">צילומי אווירה. המצולמים אינם הממליצים.</figcaption>
    </figure>
    <p className="mb-3 text-xs font-medium text-[#746c7c] md:hidden">המילים שלהם. מחליקים לעוד המלצות.</p>
    <div aria-label="המלצות על הילית והמאגר" tabIndex={0} className="pm-story-track flex snap-x snap-mandatory gap-4 overflow-x-auto pb-3 focus-visible:outline-2 focus-visible:outline-[#191265] md:grid md:grid-cols-3 md:overflow-visible md:pb-0">
      {testimonials.map(testimonial => {
        const displayName = testimonial.displayName.trim() || "בעילום שם";
        return <blockquote key={testimonial.id} data-testid="personal-matchmaking-story-card" className="flex w-[88%] shrink-0 snap-start flex-col rounded-2xl border border-[#191265]/10 bg-[#fffdf9] p-5 text-right md:w-auto md:p-6">
          <span aria-hidden="true" className="mb-2 font-serif text-5xl leading-none text-[#ac945e]">״</span>
          <p className="flex-1 whitespace-pre-line text-sm leading-7 text-[#514a5e]">{testimonial.text}</p>
          <footer className="mt-4 flex items-center gap-3 border-t border-[#191265]/10 pt-4">
            {testimonial.photoUrl ? <ApprovedPortrait photoUrl={testimonial.photoUrl} displayName={displayName}/> : null}
            <div><p className="text-sm font-bold">{displayName}</p><p className="mt-1 text-xs text-[#746c7c]">על הדרך עם הילית והמאגר</p></div>
          </footer>
        </blockquote>;
      })}
    </div>
  </div>;
}
