
## Task: תיקון audit וכשל מסירה ב־Boost הראשון
**Category:** infrastructure/QA
**Trigger:** reactive/production issue
**Continuation of:** ספיר גבור — קרדיטי Boost ב־Plus נתקעים שוב; אבחון read-only של כשל המסירה באפשרות 1
**Before:** אפשרות Boost 1 נכשלה במסירה והוחזרה ל־pending, בעוד אפשרויות 2 ו־3 עובדות. האבחון אישר שאין שגיאת CRM schema חדשה, אך מסלול `dispatchAlgorithmicBoostProposal` אינו מתעד תוצאות מיילים ב־`match_delivery_events`. נדרש לתקן את ה־audit ואת ההתנהגות בכשל חלקי, בלי לשלוח מחדש את אפשרות 1, בלי חיוב כפול ובלי לפגוע בזרימות הקיימות.
