import { Fragment, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { filterInactiveProfiles, type SearchableInactiveProfile } from "@shared/inactiveProfileSearch";
import { normalizeProfileName } from "@shared/profileNameSearch";

export default function InactiveProfilesSearch<T extends SearchableInactiveProfile>({ profiles, children }: {
  profiles: readonly T[];
  children: (profile: T) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => filterInactiveProfiles(profiles, query), [profiles, query]);
  const hasSearch = normalizeProfileName(query).length > 0;
  const clearSearch = () => {
    setQuery("");
    inputRef.current?.focus();
  };

  return (
    <div className="min-w-0 space-y-3" dir="rtl">
      <div className="rounded-xl border border-[#191265]/10 bg-white p-3 sm:p-4">
        <label htmlFor={inputId} className="mb-2 block text-sm font-semibold text-[#191265]">חיפוש בלא פעילים</label>
        <div className="relative">
          <Search aria-hidden="true" size={18} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#727272]" />
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            role="searchbox"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="חיפוש לפי שם, מייל או טלפון"
            autoComplete="off"
            className="min-h-11 w-full min-w-0 rounded-lg border border-[#191265]/20 bg-white py-2 pl-12 pr-10 text-right text-sm text-[#191265] outline-none focus:border-[#191265] focus:ring-2 focus:ring-[#ffe27c]"
          />
          {query.length > 0 && (
            <button type="button" onClick={clearSearch} aria-label="ניקוי חיפוש בלא פעילים" className="absolute left-0 top-0 flex h-11 w-11 items-center justify-center rounded-lg text-[#727272] hover:text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffe27c]">
              <X aria-hidden="true" size={18} />
            </button>
          )}
        </div>
        <p role="status" aria-live="polite" className="mt-2 text-xs text-[#727272]">
          {hasSearch ? `${results.length} תוצאות מתוך ${profiles.length} חברי מאגר לא פעילים` : `${profiles.length} חברי מאגר לא פעילים`}
        </p>
      </div>
      {results.length === 0 ? (
        <div className="rounded-xl bg-white p-8 text-center text-sm text-[#727272]">
          <p>{hasSearch ? "לא נמצאו תוצאות לחיפוש הזה" : "אין חברי מאגר לא פעילים"}</p>
          {hasSearch && <button type="button" onClick={clearSearch} className="mt-3 min-h-11 rounded-lg px-3 font-semibold text-[#191265] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffe27c]">ניקוי החיפוש והצגת כולם</button>}
        </div>
      ) : (
        <div className="space-y-2">
          {results.map(profile => <Fragment key={profile.id}>{children(profile)}</Fragment>)}
        </div>
      )}
    </div>
  );
}
