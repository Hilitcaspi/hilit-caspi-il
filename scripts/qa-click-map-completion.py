"""Click Map finalization QA. Real React/tRPC/Query; all APIs and photos mocked."""
import copy
import json
import os
import re
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path('/tmp/click-map-completion-ui-qa')
ROOT.mkdir(parents=True, exist_ok=True)
PROJECT = Path(__file__).resolve().parents[1]
TOKEN = 'a' * 64
NOW = 1797328800000
DOC = {'intro': 'נועם, בפגישה סיפרת על הרצון בשותפות ובזמן איכות.', 'relationship': 'קשר עם שיחה וזמן משותף', 'priorities': [{'title': 'שיחה פתוחה', 'detail': 'זמן לשיחה גם בשגרה', 'source': 'said'}], 'flexibility': [], 'watchFor': [], 'openQuestions': ['איזה מרחק נסיעה מתאים לך?', 'מה חשוב לך בקצב ההיכרות?'], 'compass': []}
CONTEXT = {'photoUrl': 'https://profile.example.test/portrait.png', 'facts': [{'key': 'age', 'label': 'גיל', 'value': '34'}, {'key': 'city', 'label': 'עיר מגורים', 'value': 'תל אביב'}], 'dna': {'code': 'anchor', 'label': 'העוגן היציב', 'subtitle': 'יציבות, נאמנות, ביטחון'}, 'knownAnswers': {}}
SCENARIOS = os.getenv('QA_SCENARIOS', 'inline-finalize,cancel,conflict,re-edit,before,export-print,staff,activity').split(',')
WIDTHS = [int(x) for x in os.getenv('QA_WIDTHS', '320,390,1280').split(',')]
HARNESS = PROJECT / 'client/src/ClickMapActivity.qa.tsx'
HARNESS_SOURCE = '''import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import {Toaster} from "sonner";
import {trpc} from "./lib/trpc";
import ClickMapActivity from "./components/ClickMapActivity";
import "./index.css";
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}});
const client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><main dir="rtl" className="mx-auto max-w-4xl p-4"><ClickMapActivity/></main><Toaster/></QueryClientProvider></trpc.Provider>);
'''
HTML = '''<!doctype html><html lang="he"><head><meta charset="utf-8"><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(type)=>type;window.__vite_plugin_react_preamble_installed__=true;</script></head><body><div id="root"></div><script type="module" src="/src/ClickMapActivity.qa.tsx"></script></body></html>'''
def ok(data): return {'result': {'data': {'json': data}}}
def fail(code): return {'error': {'json': {'message': 'המצב השתנה', 'code': -32009, 'data': {'code': code, 'httpStatus': 409}}}}
results = []
assert not HARNESS.exists(), 'temporary QA harness must not replace an existing file'
HARNESS.write_text(HARNESS_SOURCE)
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width in WIDTHS:
            for scenario in SCENARIOS:
                print('START', width, scenario, flush=True)
                state = {'answers': {'strength': 'חוזקה שמורה לבדיקה', 'additions': 'תוספת שמורה לבדיקה'}, 'updatedAt': NOW, 'refinement': None, 'completion': None, 'published': scenario != 'before'}
                doc = copy.deepcopy(DOC)
                if scenario in ['cancel', 'conflict']: doc['openQuestions'] = []
                if scenario == 'before': state['answers'] = {}
                if scenario in ['re-edit', 'export-print', 'staff', 'activity']:
                    modified = copy.deepcopy(doc); modified['relationship'] = 'הזוגיות בניסוח האישי שנשמר'
                    state['refinement'] = {'baseRevision': 1, 'document': modified, 'openAnswers': [{'question': q, 'answer': 'תשובה סינתטית שמורה ' + str(i)} for i, q in enumerate(doc['openQuestions'])], 'updatedAt': NOW}
                    state['completion'] = {'publishedRevision': 1, 'confirmedAt': NOW, 'isCurrent': True, 'reviewedAt': None}
                calls, errors, blocked = [], [], []
                context = browser.new_context(viewport={'width': width, 'height': 900}, accept_downloads=True)
                context.add_init_script('window.print=()=>{window.__printCalled=true};')
                page = context.new_page(); page.set_default_timeout(15000)
                page.on('pageerror', lambda error: errors.append(str(error)))
                def handle(route):
                    request = route.request; url = request.url
                    if urlsplit(url).path == '/__qa_click_map_activity':
                        route.fulfill(status=200, content_type='text/html', body=HTML); return
                    if '/api/trpc/' in url:
                        names = url.split('/api/trpc/')[1].split('?')[0].split(','); batch = 'batch=1' in url
                        inputs = json.loads(request.post_data) if request.post_data else json.loads(parse_qs(urlsplit(url).query).get('input', ['{}'])[0]); outputs = []
                        for index, name in enumerate(names):
                            data = (inputs.get(str(index), {}) if batch else inputs).get('json', {})
                            calls.append({'name': name, 'data': data, 'method': request.method})
                            public = {'profile': {'firstName': 'נועם בדיקה', 'gender': 'male'}, 'profileContext': CONTEXT if scenario != 'before' else {'facts': [], 'dna': None, 'knownAnswers': {}, 'photoUrl': None}, 'published': doc if state['published'] else None, 'publishedRevision': 1 if state['published'] else None, 'publishedAt': NOW, 'preparation': {'answers': state['answers'], 'updatedAt': state['updatedAt']}, 'refinement': state['refinement'], 'completion': state['completion'], 'response': None, 'expiresAt': NOW + 7776000000}
                            if name == 'auth.me': out = ok({'id': 99, 'role': 'admin', 'name': 'צוות בדיקה', 'email': 'team@example.test'})
                            elif name == 'clickMap.open': out = ok(public)
                            elif name == 'clickMap.get': out = ok({**public, 'profile': {**public['profile'], 'id': 1, 'phone': '0501234567'}, 'draft': doc, 'revision': 1, 'link': {'active': True, 'expiresAt': NOW + 7776000000, 'url': 'https://hilitcaspi.com/click-map#' + TOKEN}})
                            elif name in ['clickMap.saveRefinement', 'clickMap.savePreparation']:
                                if scenario == 'conflict': out = fail('CONFLICT')
                                else:
                                    assert data['expectedUpdatedAt'] == state['updatedAt'], (data, state)
                                    state['updatedAt'] += 1
                                    if state['completion']: state['completion']['isCurrent'] = False
                                    if name == 'clickMap.saveRefinement':
                                        assert data['publishedRevision'] == 1
                                        state['refinement'] = {'baseRevision': 1, 'document': data['document'], 'openAnswers': data['openAnswers'], 'updatedAt': state['updatedAt']}
                                    else: state['answers'] = {**state['answers'], **data['answers']}
                                    out = ok({'saved': True, 'updatedAt': state['updatedAt']})
                            elif name == 'clickMap.finalize':
                                assert data['expectedUpdatedAt'] == state['updatedAt'] and data['publishedRevision'] == 1
                                assert all(next((a['answer'].strip() for a in state['refinement']['openAnswers'] if a['question'] == q), '') for q in doc['openQuestions'])
                                state['updatedAt'] += 1
                                state['completion'] = {'publishedRevision': 1, 'confirmedAt': state['updatedAt'], 'isCurrent': True, 'reviewedAt': None}
                                out = ok({'saved': True, 'updatedAt': state['updatedAt'], 'completion': state['completion']})
                            elif name == 'clickMap.activity':
                                completion = state['completion']; status = 'finalized' if completion and completion['isCurrent'] else 'edited'
                                out = ok({'items': [{'singleId': 1, 'firstName': 'נועם בדיקה', 'updatedAt': state['updatedAt'], 'publishedRevision': 1, 'status': status, 'completion': completion}], 'unreadCount': 1 if completion and completion['isCurrent'] and completion['reviewedAt'] is None else 0})
                            elif name == 'clickMap.markReviewed':
                                assert data == {'singleId': 1, 'confirmedAt': state['completion']['confirmedAt']}
                                state['completion']['reviewedAt'] = NOW + 99; out = ok({'reviewed': True})
                            else: out = ok(None)
                            outputs.append(out)
                        route.fulfill(status=200, content_type='application/json', body=json.dumps(outputs if batch else outputs[0], ensure_ascii=False)); return
                    if url.startswith('https://profile.example.test/'):
                        route.fulfill(status=200, content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#c5b3db"/><circle cx="48" cy="32" r="17" fill="#f3eef8"/><path d="M15 96Q15 53 48 53Q81 53 81 96" fill="#f3eef8"/></svg>'); return
                    if '/api/' in url: route.fulfill(status=200, content_type='application/json', body='{}'); return
                    if not url.startswith('http://127.0.0.1:3000'): blocked.append(url); route.abort(); return
                    route.continue_()
                context.route('**/*', handle)
                path = '/__qa_click_map_activity' if scenario == 'activity' else '/crm/click-map/1' if scenario == 'staff' else '/click-map#' + TOKEN
                page.goto('http://127.0.0.1:3000' + path, wait_until='networkidle'); page.bring_to_front()
                if scenario in ['inline-finalize', 'cancel', 'conflict']:
                    assert page.get_by_role('button', name='עריכה ודיוק המפה', exact=True).count() == 0
                    page.get_by_role('button', name='עריכת הזוגיות הרצויה', exact=True).click()
                    field = page.get_by_role('textbox', name='הזוגיות הרצויה', exact=True); field.fill('קשר יציב עם מרחב אישי בניסוח שלי')
                    assert page.get_by_role('button', name='הורדת המפה (Word)', exact=True).is_disabled()
                    if scenario == 'cancel':
                        page.get_by_role('button', name='ביטול', exact=True).click()
                        assert not any(c['name'] == 'clickMap.saveRefinement' for c in calls)
                        assert page.get_by_role('article', name='מפת הקליק האישית').get_by_text(doc['relationship'], exact=True).count() == 1
                        page.get_by_role('button', name='סיימתי ואישרתי את המפה', exact=True).click()
                    else:
                        page.get_by_role('button', name='שמירת הסעיף', exact=True).click()
                        if scenario == 'conflict':
                            page.get_by_role('alert').wait_for()
                            assert field.input_value() == 'קשר יציב עם מרחב אישי בניסוח שלי'
                        else:
                            page.get_by_text('השינויים נשמרו במפה.', exact=False).wait_for()
                            final = page.get_by_role('button', name='סיימתי ואישרתי את המפה', exact=True)
                            assert final.is_disabled()
                            for i, q in enumerate(doc['openQuestions']): page.get_by_label(q, exact=True).fill('התשובה האישית שלי ' + str(i))
                            assert final.is_disabled()
                            page.get_by_role('button', name='שמירת ההשלמות', exact=True).click()
                            page.get_by_text('השינויים נשמרו במפה.', exact=False).wait_for()
                            final.click()
                    if scenario != 'conflict':
                        page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
                        page.reload(wait_until='networkidle')
                        page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
                elif scenario == 're-edit':
                    page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
                    page.get_by_role('button', name='עריכת תשובה: ' + doc['openQuestions'][0], exact=True).click()
                    page.get_by_label(doc['openQuestions'][0], exact=True).fill('תשובה ששונתה לאחר האישור')
                    assert page.get_by_role('button', name='סיימתי ואישרתי את המפה', exact=True).is_disabled()
                    page.get_by_role('button', name='שמירת ההשלמות', exact=True).click()
                    page.get_by_text('השינויים נשמרו במפה.', exact=False).wait_for()
                    assert not state['completion']['isCurrent']
                    addition = page.get_by_label('הנקודות שלך במפה · במילים שלך', exact=False)
                    addition.fill('תוספת אחרי שמירת תשובות')
                    assert page.get_by_role('button', name='סיימתי ואישרתי את המפה', exact=True).is_disabled()
                    page.get_by_role('button', name='שמירת הנקודות והתרגולים', exact=True).click()
                    page.get_by_text('הנקודות שלך נשמרו לצד המפה', exact=False).wait_for()
                    page.get_by_role('button', name='סיימתי ואישרתי את המפה', exact=True).click()
                    page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
                    assert [c['data']['expectedUpdatedAt'] for c in calls if c['name'] in ['clickMap.saveRefinement', 'clickMap.savePreparation', 'clickMap.finalize']] == [NOW, NOW + 1, NOW + 2]
                elif scenario == 'before':
                    page.get_by_text('אם עדיין אין לך פרופיל במאגר', exact=False).first.wait_for()
                    page.locator('textarea[aria-describedby="hint-relationship"]').fill('זוגיות עם נוכחות ושיחה')
                    page.get_by_role('button', name='שמירת התשובות', exact=True).click()
                    page.get_by_text('התשובות נשמרו.', exact=False).wait_for()
                elif scenario == 'export-print':
                    with page.expect_download() as event: page.get_by_role('button', name='הורדת המפה (Word)', exact=True).click()
                    output = ROOT / f'map-{width}.docx'; event.value.save_as(output)
                    with zipfile.ZipFile(output) as z: xml = z.read('word/document.xml').decode()
                    for text in ['הזוגיות בניסוח האישי שנשמר', 'תשובה סינתטית שמורה 0', 'הנוסח הסופי אושר']: assert text in xml, text
                    assert TOKEN not in xml
                    page.get_by_role('button', name='הדפסה או שמירה כ-PDF', exact=True).click()
                    page.locator('iframe[title="תוצר מפת קליק להדפסה"]').wait_for(state='attached')
                    frame = next(f for f in page.frames if f.parent_frame is not None)
                    frame.wait_for_function('window.__printCalled === true')
                    html = frame.content(); assert TOKEN not in html and '<textarea' not in html
                    assert 'הנוסח הסופי אושר' in html
                    if width == 390:
                        preview = context.new_page(); preview.set_viewport_size({'width': 794, 'height': 1123})
                        preview.set_content(html, wait_until='networkidle'); preview.pdf(path=str(ROOT / 'print-product.pdf'), format='A4', print_background=True)
                        preview.screenshot(path=str(ROOT / 'print-product.png'), full_page=True); preview.close()
                elif scenario == 'staff':
                    page.get_by_text('נוסח סופי אושר', exact=True).first.wait_for()
                    assert not any(c['name'] == 'clickMap.markReviewed' for c in calls)
                    page.get_by_role('button', name='סימון כנקרא', exact=True).click()
                    page.get_by_text(re.compile(r'^נקרא בצוות(?: ·|$)')).first.wait_for()
                    assert state['completion']['reviewedAt'] is not None
                elif scenario == 'activity':
                    page.get_by_text('הנוסח הסופי של נועם בדיקה אושר', exact=True).wait_for()
                    page.get_by_role('group').first.locator('summary').click()
                    page.get_by_role('link', name='מפת הקליק · נועם בדיקה', exact=True).wait_for()
                    page.get_by_role('button', name='סימון כנקרא', exact=True).click()
                    page.get_by_text(re.compile(r'^נקרא בצוות(?: ·|$)')).first.wait_for()
                    assert state['completion']['reviewedAt'] is not None
                if scenario not in ['before', 'staff', 'activity']:
                    visible = page.locator('main').inner_text()
                    for phrase in ['המפה המקורית של הילית', 'עוד נרצה לדייק', 'נברר יחד', 'נשאר לברר', 'תיאום פגישה נוספת']:
                        assert phrase not in visible, phrase
                    assert page.get_by_role('article', name='מפת הקליק האישית').count() == 1
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, scenario)
                assert not errors, errors
                assert all(urlsplit(url).hostname in ['fonts.googleapis.com', 'fonts.gstatic.com'] for url in blocked), blocked
                assert all(c['method'] == 'POST' for c in calls if c['name'] in ['clickMap.open', 'clickMap.finalize'])
                if width == 390 and scenario in ['inline-finalize', 'activity', 'staff']: page.screenshot(path=str(ROOT / f'{scenario}-390.png'), full_page=True)
                results.append({'width': width, 'scenario': scenario, 'passed': True, 'allAPIsMocked': True})
                print('PASS', width, scenario, flush=True); context.close()
        browser.close()
    (ROOT / 'evidence.json').write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')
finally:
    HARNESS.unlink(missing_ok=True)
