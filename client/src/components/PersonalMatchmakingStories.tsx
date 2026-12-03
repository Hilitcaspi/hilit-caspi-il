import React, { useState } from "react";
import { trpc } from "@/lib/trpc";
import { DATABASE_APPROVED_TESTIMONIALS } from "@shared/databaseApprovedTestimonials";

function ApprovedPortrait({ photoUrl, displayName }: { photoUrl: string; displayName: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img data-testid="approved-recommender-portrait" src={photoUrl} alt={`תמונה של ${displayName}, באישור אישי`} width={64} height={64} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-16 w-16 shrink-0 rounded-full object-cover"/>;
}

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
