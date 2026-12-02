
## Task: מיון עדיפויות בטאב התאמות VIP
**Category:** infrastructure/QA
**Trigger:** reactive/production issue
**Continuation of:** השלמת טאב דוך שידוך ומעקב VIP שבועי; המשך ישיר לבקשה לסדר עדיפויות קבוע בטאב VIP
**Before:** טאב VIP כולל מלווה, דורש יחס מיוחד ופרופילים שסומנו בשמש, אך הרשימה אינה מבטיחה שהמלווים יופיעו ראשונים ולאחריהם דורשי היחס המיוחד. נדרש מיון תפעולי קבוע בלי לשנות נתוני לקוחות או לשלוח התאמות.
**After (completed 2026-12-02 10:52 Asia/Jerusalem, duration 0h 01m):** טאב VIP ממוין כעת תמיד לפי עדיפות: מלווה (`isCoachingClient`) ראשון, אחריו דורש יחס מיוחד (`isNotBasic`), ולבסוף סימון VIP/שמש. בתוך כל קבוצה נשמר סדר ההמתנה הקיים. שונו `shared/waitingQueueCategories.ts` ו־`server/waitingQueueCategories.test.ts`. בדיקות 15/15, `pnpm run check` ו־`pnpm run build` עברו.
**Status:** resolved
**Cost:** לא זמין בממשק המשימה
**Notes:** המיון נעשה בצד המדיניות המשותפת ולכן חל גם על pagination; לא שונה מסד חי ולא נשלחו התאמות או הודעות.
---
