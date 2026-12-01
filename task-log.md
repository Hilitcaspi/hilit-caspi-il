
## Task: תיקון audit וכשל מסירה ב־Boost הראשון
**Category:** infrastructure/QA
**Trigger:** reactive/production issue
**Continuation of:** ספיר גבור — קרדיטי Boost ב־Plus נתקעים שוב; אבחון read-only של כשל המסירה באפשרות 1
**Before:** אפשרות Boost 1 נכשלה במסירה והוחזרה ל־pending, בעוד אפשרויות 2 ו־3 עובדות. האבחון אישר שאין שגיאת CRM schema חדשה, אך מסלול `dispatchAlgorithmicBoostProposal` אינו מתעד תוצאות מיילים ב־`match_delivery_events`. נדרש לתקן את ה־audit ואת ההתנהגות בכשל חלקי, בלי לשלוח מחדש את אפשרות 1, בלי חיוב כפול ובלי לפגוע בזרימות הקיימות.
**After (completed 2026-12-01 20:57 Asia/Jerusalem, duration כ־4 דקות עבודה פעילה):** תוקן `server/matchBoostRouter.ts` כך שתוצאות שני מיילי Boost נרשמות מיד לאחר ניסיונות השליחה באמצעות `recordProposalEmailResults`, כולל `attemptRef` ייחודי לפי בקשת Boost. כשל כתיבת audit אינו גורם לשליחה חוזרת ואינו עוקף את החלטת ה־rollback הקיימת. עודכנו `server/boostSmsDispatch.test.ts` לבדיקת תיעוד הצלחה וכשל חלקי. עברו 84/84 בדיקות Boost ומסירה ממוקדות, `pnpm run check` ו־`pnpm run build`. נשמר checkpoint `a2c89838` והקוד נדחף ל־GitHub `main`. לא בוצעה שליחה, לא נצרך קרדיט ולא השתנה מסד הלקוחות.
**Status:** resolved
**Cost:** לא זמין ברמת המשימה
**Notes:** אפשרות Boost 1 נשארה זמינה לניסיון חוזר, אך לא הופעלה בשם המשתמשת. ה־audit החדש יאפשר לזהות בעתיד איזה צד נכשל ובאיזה ערוץ, בלי להסתמך רק על תוצאת rollback. אזהרת build על chunks גדולים נשארה קיימת ואינה קשורה לתיקון.
---
