import React, { useState } from "react";
import { ArrowLeft, Facebook, Headphones, Instagram, Music2, Play } from "lucide-react";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious, type CarouselApi } from "@/components/ui/carousel";
import { PERSONAL_MATCHMAKING_MEDIA } from "@shared/personalMatchmakingMedia";

const socialIcons = { instagram: Instagram, facebook: Facebook, tiktok: Music2 };

export default function PersonalMatchmakingMedia() {
  const [api, setApi] = useState<CarouselApi>();
  return <section id="media" aria-labelledby="pm-media-title" className="border-y border-[#191265]/10 bg-[#f1eadf] px-5 py-9 md:px-8 md:py-14">
    <div className="mx-auto max-w-6xl">
      <p className="text-xs font-medium text-[#806938]">לפני שניפגש, אפשר להכיר קצת יותר</p>
      <div className="mt-2 flex items-end justify-between gap-4"><h2 id="pm-media-title" className="text-2xl font-bold leading-tight md:text-4xl">קצת ממני,<br className="sm:hidden"/> מעבר למילים כאן.</h2><span className="shrink-0 text-[.65rem] text-[#746c7c] md:hidden">מחליקים לעוד</span></div>
      <Carousel dir="rtl" setApi={setApi} opts={{ direction: "rtl", align: "start", containScroll: "trimSnaps", duration: 0 }} aria-label="ראיונות, כתבה ופודקאסט של הילית" className="mt-6" onKeyDownCapture={event => {
        if (event.key === "ArrowLeft") { event.preventDefault(); api?.scrollNext(); }
        if (event.key === "ArrowRight") { event.preventDefault(); api?.scrollPrev(); }
      }}>
        <CarouselContent className="-ml-3">
          {PERSONAL_MATCHMAKING_MEDIA.cards.map(card => <CarouselItem key={card.id} className="basis-[88%] pl-3 sm:basis-[55%] md:basis-1/3">
            <a href={card.href} target="_blank" rel="noopener noreferrer" className="group block h-full overflow-hidden rounded-2xl border border-[#191265]/10 bg-[#fffdf8] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265]" data-testid={`pm-media-${card.id}`}>
              <div className="relative overflow-hidden bg-[#e2d9c9]">
                <img src={card.image} alt={card.alt} width={640} height={400} loading="lazy" decoding="async" className={`aspect-[8/5] w-full ${card.imageFit === "contain" ? "object-contain" : "object-cover object-[50%_30%]"}`} />
                {card.id !== "article" && <span aria-hidden="true" className="absolute bottom-3 left-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#fffdf8]/95 text-[#191265] shadow-sm">{card.id === "podcast" ? <Headphones size={18}/> : <Play size={18}/>}</span>}
              </div>
              <div className="p-4"><p className="text-[.7rem] font-medium text-[#8b7137]">{card.label}</p><h3 className="mt-1 min-h-14 text-base font-bold leading-7">{card.title}</h3><span className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-bold">{card.cta}<ArrowLeft size={16} aria-hidden="true"/></span><p className="mt-1 text-[.6rem] leading-5 text-[#746c7c]">{card.credit}</p></div>
            </a>
          </CarouselItem>)}
        </CarouselContent>
        <div className="mt-3 flex items-center justify-between gap-3 md:hidden"><p className="text-[.65rem] text-[#746c7c]">פותחים בלשונית חדשה</p><div className="flex gap-2"><CarouselPrevious aria-label="לכרטיס המדיה הקודם" className="static size-11 translate-y-0 border-[#191265]/20 bg-white text-[#191265] [&>svg]:rotate-180"/><CarouselNext aria-label="לכרטיס המדיה הבא" className="static size-11 translate-y-0 border-[#191265]/20 bg-white text-[#191265] [&>svg]:rotate-180"/></div></div>
      </Carousel>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-t border-[#191265]/15 pt-4">
        <div className="flex flex-wrap items-center gap-2"><span className="ml-1 text-xs text-[#746c7c]">ניפגש גם כאן</span>{PERSONAL_MATCHMAKING_MEDIA.socialLinks.map(link => { const Icon = socialIcons[link.id]; return <a key={link.id} href={link.href} target="_blank" rel="noopener noreferrer" aria-label={`הילית כספי ב־${link.label}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#191265]/15 bg-white px-3 py-2 text-xs font-medium hover:bg-[#fff6d5]"><Icon size={15} aria-hidden="true"/>{link.label}</a>; })}</div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#746c7c]"><Headphones size={15} aria-hidden="true"/><span>הפודקאסט גם ב־</span>{PERSONAL_MATCHMAKING_MEDIA.podcastPlatforms.map(link => <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-medium text-[#191265] underline underline-offset-4">{link.label}</a>)}</div>
      </div>
    </div>
  </section>;
}
