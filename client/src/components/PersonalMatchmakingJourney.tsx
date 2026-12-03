import React from "react";
import { Heart, MessageCircle, Users } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const PERSONAL_MATCHMAKING_JOURNEY = [
  {
    id: "meet", number: "60", unit: "דקות", label: "מכירים באמת", Icon: MessageCircle,
    title: "קודם, פגישה אישית איתי, הילית כספי.",
    text: "שעה אישית עם הילית עצמה. על החיים, ההומור, הרצונות ואיך היית רוצה להרגיש בקשר הבא. ברמת השרון, בתל אביב או ב־Zoom.",
    note: "אחרי אישור התשלום ניצור קשר בתוך יום עסקים לתיאום הפגישה.",
  },
  {
    id: "match", number: "5", unit: "הצעות לפחות", label: "בוחרים חיבורים", Icon: Users,
    title: "מכאן, אני מחפשת עבורך.",
    text: "מיד אחרי הפגישה מתחיל החיפוש. אני בוחרת חיבורים מתוך המאגר וגם ממעגלים נוספים לפי הצורך, עם הסבר למה אני מאמינה בכל הצעה.",
    note: "ההצעות הן להיכרות, לא הבטחה לדייט. פרטי קשר נמסרים רק אחרי אישור שני הצדדים.",
  },
  {
    id: "refine", number: "3", unit: "חודשים", label: "מדייקים יחד", Icon: Heart,
    title: "לא נעלמים אחרי הפגישה.",
    text: "לאורך שלושה חודשים ממועד הפגישה אנחנו בקשר בוואטסאפ, משתפים במשוב ומדייקים את החיפוש. היעד הוא לפחות חמש הצעות בתקופה הזאת.",
    note: "אם לא הושלמו 5 הצעות בזמן הזה, אני ממשיכה לחפש עד השלמתן, ללא תשלום נוסף.",
  },
] as const;

export default function PersonalMatchmakingJourney() {
  return (
    <Tabs defaultValue="meet" dir="rtl" className="mt-7" data-testid="personal-matchmaking-journey">
      <TabsList aria-label="המסלול האישי בשלושה צעדים" className="grid h-auto w-full grid-cols-3 gap-2 bg-transparent p-0 md:gap-4">
        {PERSONAL_MATCHMAKING_JOURNEY.map(step => (
          <TabsTrigger key={step.id} value={step.id} className="pm-step group flex min-w-0 flex-col gap-0 rounded-2xl border border-[#191265]/15 bg-white px-1 py-4 text-[#191265] shadow-none data-[state=active]:border-[#191265] data-[state=active]:bg-[#191265] data-[state=active]:text-white md:py-5">
            <span className="text-[2.3rem] font-bold leading-none text-[#191265] group-data-[state=active]:text-[#ffe27c] md:text-5xl">{step.number}</span>
            <span className="mt-2 text-[.72rem] font-medium sm:text-sm">{step.unit}</span>
            <span className="mt-2 text-[.65rem] text-[#736a81] group-data-[state=active]:text-white/75 sm:text-xs">{step.label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      {PERSONAL_MATCHMAKING_JOURNEY.map(step => (
        <TabsContent key={step.id} value={step.id} className="mt-3 rounded-2xl border border-[#191265]/10 bg-white p-5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265] md:p-7">
          <div className="flex items-start gap-3">
            <step.Icon size={21} className="mt-1 shrink-0 text-[#9c7a26]" aria-hidden="true" />
            <div className="min-w-0"><h3 className="text-lg font-bold md:text-xl">{step.title}</h3><p className="mt-2 text-sm leading-7 text-[#625c6c] md:text-base">{step.text}</p></div>
          </div>
          <p className="mt-4 border-t border-[#191265]/10 pt-3 text-xs leading-6 text-[#746c7c]">{step.note}</p>
        </TabsContent>
      ))}
    </Tabs>
  );
}
