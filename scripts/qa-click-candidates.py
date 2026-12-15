"""Real React/tRPC candidate UI QA; every API and photo is synthetic and intercepted."""
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

PROJECT = Path(__file__).resolve().parents[1]
ROOT = Path('/tmp/click-candidates-ui-qa'); ROOT.mkdir(exist_ok=True)
HARNESS = PROJECT / 'client/src/ClickCandidates.qa.tsx'
SOURCE = '''import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import {Toaster} from "sonner";
import {trpc} from "./lib/trpc";
import Candidates from "./components/PersonalMatchmakingCandidates";
import QuickSave from "./components/ClickPotentialQuickSave";
import Purchases from "./components/PersonalMatchmakingPurchases";
import "./index.css";
const q=new QueryClient({defaultOptions:{queries:{retry:false}}});
const c=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
const view=(id:number)=>{window.document.body.dataset.viewed=String(id)};
const mode=new URLSearchParams(location.search).get("mode");
createRoot(document.getElementById("root")!).render(<trpc.Provider client={c} queryClient={q}><QueryClientProvider client={q}><main dir="rtl" className="mx-auto max-w-3xl p-3">{mode==="quick"?<QuickSave singleId={1} firstName="נועם" candidateSingleId={2} candidateName="נועה בדיקה"/>:mode==="external"?<Purchases onFindMatch={view}/>:<Candidates singleId={1} firstName="נועם" onViewProfile={view}/>}</main><Toaster/></QueryClientProvider></trpc.Provider>);
'''
HTML = '''<!doctype html><html lang="he"><head><meta charset="utf-8"><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(type)=>type;window.__vite_plugin_react_preamble_installed__=true;</script></head><body><div id="root"></div><script type="module" src="/src/ClickCandidates.qa.tsx"></script></body></html>'''
PERSON = {'id': 2, 'firstName': 'נועה', 'lastName': 'בדיקה', 'age': 35, 'city': 'תל אביב', 'photoUrl': 'https://profile.example.test/portrait.png', 'isActive': False}
MEETING = 1797000000000
DATE = '2026-12-15'
def ok(data): return {'result': {'data': {'json': data}}}
def fail(): return {'error': {'json': {'message': 'הרשומה השתנתה', 'code': -32009, 'data': {'code': 'CONFLICT', 'httpStatus': 409}}}}
results = []
assert not HARNESS.exists()
HARNESS.write_text(SOURCE)
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width in map(int, os.getenv('QA_WIDTHS', '320,390,1280').split(',')):
            for scenario in os.getenv('QA_SCENARIOS', 'lifecycle,quick,external,unauthorized').split(','):
                print('START', width, scenario, flush=True)
                state = {'items': [], 'external': [], 'conflict': False}
                calls, errors, blocked = [], [], []
                context = browser.new_context(viewport={'width': width, 'height': 900})
                page = context.new_page(); page.set_default_timeout(12000)
                page.on('pageerror', lambda e: errors.append(str(e)))
                def count(): return sum(r['status'] == 'offered' for r in state['items']) + sum(r['status'] == 'proposed' for r in state['external'])
                def handle(route):
                    request = route.request; url = request.url; path = urlsplit(url).path
                    if path == '/__qa_click_candidates': route.fulfill(status=200, content_type='text/html', body=HTML); return
                    if '/api/trpc/' in url:
                        names = url.split('/api/trpc/')[1].split('?')[0].split(','); batch = 'batch=1' in url
                        inputs = json.loads(request.post_data) if request.post_data else json.loads(parse_qs(urlsplit(url).query).get('input', ['{}'])[0]); outputs = []
                        purchase = {'id': 10, 'singleId': 1, 'fullName': 'נועם בדיקה', 'email': 'owner@example.test', 'phone': '', 'paidAt': MEETING-1000, 'meetingAt': MEETING, 'status': 'active', 'serviceEndsAt': MEETING+7776000000, 'proposalTarget': 5, 'deliveredPersonalCount': count(), 'remainingPersonalCount': 5-count(), 'assignedProposals': [], 'externalProposals': state['external'], 'priorityMeeting': False}
                        for index, name in enumerate(names):
                            data = (inputs.get(str(index), {}) if batch else inputs).get('json', {}); calls.append({'name': name, 'data': data})
                            if name == 'auth.me': out = ok({'id': 99, 'role': 'user' if scenario == 'unauthorized' else 'admin', 'name': 'צוות בדיקה'})
                            elif name == 'personalMatchmaking.candidates': out = ok({'items': state['items'], 'hasMore': False, 'purchases': [] if scenario == 'quick' else [purchase]})
                            elif name == 'personalMatchmaking.searchCandidates': out = ok({'items': [PERSON], 'hasMore': False})
                            elif name == 'personalMatchmaking.listPurchases': out = ok({'items': [purchase], 'nextCursor': None})
                            elif name == 'personalMatchmaking.saveCandidate':
                                if state['conflict']: out = fail()
                                else:
                                    old = next((r for r in state['items'] if r['id'] == data['id']), None)
                                    if old: assert data['expectedRevision'] == old['revision']
                                    revision = old['revision']+1 if old else 1
                                    row = {**data, 'candidateName': 'נועה בדיקה', 'age': 35, 'city': 'תל אביב', 'photoUrl': PERSON['photoUrl'], 'isActive': False, 'revision': revision, 'createdAt': MEETING, 'updatedAt': MEETING+revision, 'countsTowardTarget': data['status'] == 'offered'}
                                    state['items'] = [r for r in state['items'] if r['id'] != row['id']] + [row]
                                    out = ok({'saved': True, 'id': row['id'], 'revision': revision})
                            elif name == 'personalMatchmaking.saveExternalProposal':
                                row = {**data, 'createdAt': MEETING, 'updatedAt': MEETING, 'revision': 1, 'countsTowardTarget': data['status'] == 'proposed'}
                                state['external'].append(row); out = ok({'saved': True, 'id': row['id'], 'revision': 1})
                            else: raise AssertionError('Unexpected API: ' + name)
                            outputs.append(out)
                        route.fulfill(status=200, content_type='application/json', body=json.dumps(outputs if batch else outputs[0], ensure_ascii=False)); return
                    if url.startswith('https://profile.example.test/'):
                        route.fulfill(status=200, content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#c5b3db"/><circle cx="48" cy="32" r="17" fill="#f3eef8"/></svg>'); return
                    if not url.startswith('http://127.0.0.1:3000'): blocked.append(url); route.abort(); return
                    route.continue_()
                context.route('**/*', handle)
                mode = scenario if scenario in ['quick', 'external'] else 'candidates'
                page.goto('http://127.0.0.1:3000/__qa_click_candidates?mode='+mode, wait_until='networkidle')
                if scenario == 'lifecycle':
                    page.locator('summary').click()
                    page.get_by_role('button', name='הוספת פוטנציאל מהמאגר', exact=True).click()
                    page.get_by_role('searchbox', name='חיפוש לפי שם במאגר', exact=True).fill('נועה')
                    select = page.get_by_role('button', name='בחירת נועה בדיקה', exact=True); select.wait_for()
                    assert page.get_by_role('button', name='שמירה כפוטנציאלית', exact=True).is_disabled()
                    select.click(); page.get_by_role('textbox', name='הערות לצוות', exact=True).fill('בהתאמה אחרת כרגע, לזכור לחזור לנועה')
                    page.get_by_role('button', name='שמירה כפוטנציאלית', exact=True).click()
                    saved = page.get_by_role('list', name='התאמות שמורות מהמאגר', exact=True); saved.wait_for()
                    assert count() == 0 and state['items'][0]['purchaseId'] is None
                    page.reload(wait_until='networkidle'); page.locator('summary').click(); saved.wait_for()
                    page.get_by_role('button', name='פתיחת פרופיל', exact=True).click(); assert page.locator('body').get_attribute('data-viewed') == '2'
                    page.get_by_role('button', name='סימון כהתאמת קליק', exact=True).click()
                    form = page.get_by_role('form', name='תיעוד התאמה מהמאגר', exact=True)
                    submit = form.get_by_role('button', name='סימון כהתאמת קליק', exact=True); assert submit.is_disabled()
                    form.get_by_role('combobox', name='רכישת קליק אישי לספירה', exact=True).select_option('10')
                    form.get_by_label('התאריך שבו ההתאמה הוצעה בפועל', exact=True).fill(DATE)
                    assert submit.is_disabled()
                    form.get_by_role('checkbox', name='ההתאמה כבר הוצעה בפועל — לספור בקליק', exact=True).check(); submit.click()
                    expect(page.get_by_role('list', name='התקדמות רכישות קליק אישי', exact=True)).to_contain_text('1 מתוך 5')
                    assert count() == 1
                    page.get_by_role('button', name='העברה לארכיון של נועה בדיקה', exact=True).click()
                    page.get_by_role('button', name='שמירה בארכיון', exact=True).click(); expect(saved).to_contain_text('בארכיון'); assert count() == 0
                    page.get_by_role('button', name='החזרה לפוטנציאל', exact=True).click(); page.get_by_role('button', name='שמירה כפוטנציאלית', exact=True).click(); expect(saved).to_contain_text('פוטנציאלית'); assert count() == 0
                    page.get_by_role('button', name='עריכת התיעוד של נועה בדיקה', exact=True).click()
                    note = page.get_by_role('textbox', name='הערות לצוות', exact=True); note.fill('טיוטה נשמרת במקרה של התנגשות')
                    state['conflict'] = True; page.get_by_role('button', name='שמירה כפוטנציאלית', exact=True).click()
                    expect(page.get_by_role('alert').first).to_contain_text('הטיוטה נשארת'); assert note.input_value() == 'טיוטה נשמרת במקרה של התנגשות'
                elif scenario == 'quick':
                    page.get_by_role('button', name='שמירה כפוטנציאלית של נועה בדיקה עבור נועם', exact=True).click()
                    page.get_by_role('textbox', name='הערה להמשך · לא חובה', exact=True).fill('לבדוק לאחר סיום הקשר הנוכחי')
                    page.get_by_role('button', name='שמירה כפוטנציאלית', exact=True).click()
                    expect(page.get_by_role('button', name='שמירה כפוטנציאלית של נועה בדיקה עבור נועם', exact=True)).to_contain_text('שמורה בקליק')
                    assert len(state['items']) == 1 and count() == 0
                elif scenario == 'external':
                    assert page.locator('input[placeholder*="מספר"]').count() == 0
                    assert not page.locator('[data-personal-meeting-editor]').get_attribute('open')
                    page.get_by_role('button', name='תיעוד התאמת קליק מחוץ למאגר', exact=True).click()
                    form = page.get_by_role('form', name='תיעוד התאמה חיצונית', exact=True)
                    form.get_by_role('textbox', name='שם האדם מחוץ למאגר · חובה', exact=True).fill('רוני חיצוני בדיקה')
                    form.get_by_label('תאריך ההתאמה · חובה', exact=True).fill(DATE)
                    checkbox = form.get_by_role('checkbox', name='ההתאמה כבר הוצעה בפועל — לספור בקליק', exact=True); assert not checkbox.is_checked(); checkbox.check()
                    form.get_by_role('textbox', name='טיב ההתאמה · הסיבה לבחירה', exact=True).fill('ערכים ושגרה דומים')
                    form.get_by_role('button', name='סימון כהתאמת קליק', exact=True).click()
                    expect(page.get_by_role('list', name='היסטוריית התאמות מחוץ למאגר', exact=True)).to_contain_text('נספרת במסלול'); assert count() == 1
                else:
                    assert page.get_by_role('heading', name='התאמות פוטנציאליות לשליחה', exact=False).count() == 0
                    assert [c['name'] for c in calls] == ['auth.me']
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, scenario)
                assert not errors, errors
                assert all(urlsplit(url).hostname in ['fonts.googleapis.com', 'fonts.gstatic.com'] for url in blocked), blocked
                assert all(c['name'] in ['auth.me', 'personalMatchmaking.candidates', 'personalMatchmaking.searchCandidates', 'personalMatchmaking.listPurchases', 'personalMatchmaking.saveCandidate', 'personalMatchmaking.saveExternalProposal'] for c in calls)
                if width == 390 and scenario in ['lifecycle', 'external']: page.screenshot(path=str(ROOT / (scenario+'-390.png')), full_page=True)
                results.append({'width': width, 'scenario': scenario, 'passed': True, 'allAPIsMocked': True, 'noDispatch': True})
                print('PASS', width, scenario, flush=True); context.close()
        browser.close()
    (ROOT / 'evidence.json').write_text(json.dumps(results, ensure_ascii=False, indent=2)+'\n')
except Exception:
    if "page" in locals() and not page.is_closed():
        (ROOT / "failure.txt").write_text(json.dumps({"url": page.url, "text": page.locator("body").inner_text(), "errors": errors, "calls": calls}, ensure_ascii=False, indent=2))
        page.screenshot(path=str(ROOT / "failure.png"), full_page=True)
    raise
finally:
    HARNESS.unlink(missing_ok=True)
