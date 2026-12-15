#!/usr/bin/env python3
"""Actual React + tRPC/Query and CRM QA on existing Preview, with all APIs intercepted.
No real auth, DB reads/writes, map/link publication, external navigation or messages.
"""
import copy
import json
import os
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

PROJECT = Path(__file__).resolve().parents[1]
ROOT = Path(os.getenv('QA_OUTPUT_DIR', '/home/ubuntu/click-compact-ops/browser')); ROOT.mkdir(parents=True, exist_ok=True)
HARNESS = PROJECT / 'client/src/ClickCompact.qa.tsx'
BASE = 'http://localhost:3000'
NOW = 1797330000000
MEETING = NOW - 7 * 86400000
TOKEN = 'b' * 64
DOC = {'phase': 'after', 'intro': 'מפה סינתטית לבדיקה בלבד', 'relationship': 'זוגיות עם שיחה וזמן משותף', 'priorities': [{'title': 'זמן משותף', 'detail': 'מידע סינתטי', 'source': 'said'}], 'flexibility': [], 'watchFor': [], 'openQuestions': ['איזה קצב היכרות מתאים לך?'], 'compass': []}
PHOTO = 'https://profile.example.test/synthetic.svg'
SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#c5b3db"/><circle cx="48" cy="32" r="17" fill="#f3eef8"/><path d="M15 96Q15 53 48 53Q81 53 81 96" fill="#f3eef8"/></svg>'
SINGLE = {'id': 1, 'firstName': 'נועם', 'lastName': 'בדיקה', 'email': 'owner@example.test', 'phone': '0500000000', 'age': 34, 'gender': 'male', 'city': 'תל אביב', 'education': 'bachelors', 'height': 178, 'photoUrl': PHOTO, 'isActive': True, 'isSeed': False, 'isPersonalMatchmaking': True, 'isMatchingDifficult': False, 'createdAt': MEETING, 'questionnaireCompletedAt': MEETING, 'questionnaireCompleted': True, 'questionnaireResults': {'isValid': True}, 'isPaid': True, 'databasePurchasedAt': MEETING, 'hasConsent': True, 'waitingDays': 7, 'personalMatchmakingStartedAt': MEETING, 'lastMatchAt': MEETING, 'matchHistory': [{'matchId': 90, 'opponentName': 'רוני בדיקה', 'opponentPhotoUrl': PHOTO, 'sentAt': MEETING, 'status': 'proposed', 'score': 85, 'sourceLabel': 'Boost'}]}
PERSON = {'id': 2, 'firstName': 'נועה', 'lastName': 'בדיקה', 'age': 35, 'city': 'חיפה', 'photoUrl': PHOTO, 'isActive': False}
SOURCE = '''import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import {Toaster} from "sonner";
import {trpc} from "./lib/trpc";
import Candidates from "./components/PersonalMatchmakingCandidates";
import Purchases from "./components/PersonalMatchmakingPurchases";
import Share from "./components/ClickMapQuickShare";
import "./index.css";
const q=new QueryClient({defaultOptions:{queries:{retry:false}}});
const c=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
const mode=new URLSearchParams(location.search).get("mode");
const view=(id:number)=>{document.body.dataset.viewed=String(id)};
createRoot(document.getElementById("root")!).render(<trpc.Provider client={c} queryClient={q}><QueryClientProvider client={q}><main dir="rtl" className="mx-auto max-w-3xl p-3">{mode==="collapse"?<><Purchases onFindMatch={view} onViewProfile={view}/><h2 data-testid="below-click-list">אנשי קליק נגישים מיד</h2></>:mode?.startsWith("direct")||mode==="unauthorized-direct"?<Share singleId={1} direct/>:mode?.startsWith("share")||mode==="unauthorized"?<Share singleId={1}/>:<Candidates singleId={1} firstName="נועם" onViewProfile={view}/>}</main><Toaster/></QueryClientProvider></trpc.Provider>);
'''
HTML = '''<!doctype html><html lang="he"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(type)=>type;window.__vite_plugin_react_preamble_installed__=true;</script></head><body><div id="root"></div><script type="module" src="/src/ClickCompact.qa.tsx"></script></body></html>'''
def ok(data): return {'result': {'data': {'json': data}}}
def fail(): return {'error': {'json': {'message': 'כשל סינתטי ללא כתיבה', 'code': -32603, 'data': {'code': 'INTERNAL_SERVER_ERROR', 'httpStatus': 500}}}}

class Case:
    def __init__(self, browser, width, scenario):
        self.width, self.scenario = width, scenario
        self.calls, self.errors, self.unknown, self.forwarded, self.checks = [], [], [], [], []
        self.state = {'items': [], 'external': [], 'conflict': False}
        self.context = browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block')
        self.context.add_init_script('window.open=()=>{throw new Error("QA forbids external sharing/navigation")};')
        self.context.route_web_socket('**/*', lambda socket: socket.close())
        self.context.route('**/*', self.route)
        self.page = self.context.new_page(); self.page.set_default_timeout(14000)
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
    def check(self, condition, label):
        assert condition, label
        self.checks.append(label)
    def count(self): return sum(item['status'] == 'offered' for item in self.state['items'])
    def purchase(self, id=10):
        return {'id': id, 'singleId': 1, 'fullName': 'נועם בדיקה', 'email': SINGLE['email'], 'phone': SINGLE['phone'], 'paidAt': MEETING - 1000, 'meetingAt': MEETING - (id - 10) * 86400000, 'serviceEndsAt': MEETING + 7776000000, 'status': 'active', 'proposalTarget': 5, 'deliveredPersonalCount': self.count(), 'remainingPersonalCount': max(0, 5-self.count()), 'assignedProposals': [], 'externalProposals': self.state['external'], 'priorityMeeting': False}
    def route(self, route):
        request = route.request; parsed = urlsplit(request.url)
        if parsed.path == '/__qa_click_compact': route.fulfill(status=200, content_type='text/html', body=HTML); return
        if parsed.path.startswith('/api/'):
            if parsed.path == '/api/track':
                self.calls.append({'name': 'synthetic.telemetry', 'data': None, 'method': request.method})
                route.fulfill(status=204, body=''); return
            if not parsed.path.startswith('/api/trpc/'):
                self.unknown.append({'path': parsed.path, 'method': request.method}); route.fulfill(status=503, body='{"syntheticQA":true}'); return
            names = parsed.path.split('/api/trpc/', 1)[1].split(','); batch = parse_qs(parsed.query).get('batch') == ['1']
            inputs = json.loads(request.post_data) if request.post_data else json.loads(parse_qs(parsed.query).get('input', ['{}'])[0]); outputs = []
            for index, name in enumerate(names):
                data = (inputs.get(str(index), {}) if batch else inputs).get('json', {})
                self.calls.append({'name': name, 'data': data, 'method': request.method})
                purchases = [self.purchase()] + ([self.purchase(11)] if self.scenario == 'multi-cycle' else [])
                if name == 'auth.me': out = ok({'id': 99, 'role': 'user' if self.scenario in ['unauthorized', 'unauthorized-direct'] else 'admin', 'name': 'צוות בדיקה', 'email': 'team@example.test'})
                elif name == 'personalMatchmaking.listPurchases': out = ok({'items': purchases, 'nextCursor': None})
                elif name == 'personalMatchmaking.candidates': out = ok({'items': self.state['items'], 'hasMore': False, 'purchases': purchases})
                elif name == 'personalMatchmaking.searchCandidates': out = ok({'items': [PERSON], 'hasMore': False})
                elif name == 'personalMatchmaking.saveCandidate':
                    self.check(request.method == 'POST', 'synthetic save is explicit POST')
                    if self.state['conflict']: out = fail()
                    else:
                        previous = next((item for item in self.state['items'] if item['id'] == data['id']), None)
                        if previous: self.check(data['expectedRevision'] == previous['revision'], 'original CAS revision')
                        row = {**data, 'candidateName': 'נועה בדיקה', 'age': 35, 'city': 'חיפה', 'photoUrl': PHOTO, 'isActive': False, 'revision': (previous['revision']+1) if previous else 1, 'createdAt': MEETING, 'updatedAt': NOW, 'countsTowardTarget': data['status'] == 'offered'}
                        self.state['items'] = [item for item in self.state['items'] if item['id'] != row['id']] + [row]; out = ok({'saved': True, 'revision': row['revision']})
                elif name == 'clickMap.get':
                    doc = copy.deepcopy(DOC)
                    if self.scenario in ['share-before', 'direct-before', 'crm']: doc['phase'] = 'before'
                    missing = self.scenario in ['share-missing', 'direct-missing']
                    out = fail() if self.scenario in ['share-error', 'direct-error'] else ok({'profile': {**SINGLE}, 'profileContext': {'photoUrl': PHOTO, 'facts': [], 'dna': {'code': 'anchor', 'label': 'העוגן היציב', 'subtitle': 'סינתטי'}, 'knownAnswers': {}}, 'published': None if missing else doc, 'publishedRevision': 1, 'publishedAt': NOW, 'draft': doc, 'revision': 1, 'preparation': {'answers': {}, 'updatedAt': NOW}, 'refinement': None, 'completion': None, 'response': None, 'link': {'active': not missing, 'url': 'https://hilitcaspi.com/click-map#' + TOKEN, 'expiresAt': NOW + 7776000000}})
                elif name in ['matchmaking.listSingles', 'admin.getAllSingles']: out = ok([SINGLE])
                elif name == 'matchmaking.getCrmMatchIndex': out = ok([])
                elif name == 'matchmaking.getResponseSummaries': out = ok({})
                elif name == 'matchmaking.getSinglesWithoutMatches': out = ok({'items': [SINGLE], 'total': 1, 'page': 1, 'limit': 40, 'summary': {'over14': 1, 'fromFeedback': 0, 'neverDelivered': 0, 'missingPhoto': 0, 'difficulty': 0, 'blocked': 0, 'personalMatchmaking': 1, 'vipWeekly': 0}})
                elif name == 'matchmaking.getAdminNotes': out = ok({'notes': ''})
                elif name == 'matchmaking.getTopMatchesForSingle': out = ok([])
                elif name == 'clickMap.activity': out = ok({'items': [], 'hasMore': False})
                elif name in ['profileUpdates.getAllPending', 'matchmaking.listInactiveSingles']: out = ok([])
                else:
                    self.unknown.append({'name': name, 'method': request.method}); out = fail()
                outputs.append(out)
            route.fulfill(status=200, content_type='application/json', body=json.dumps(outputs if batch else outputs[0], ensure_ascii=False)); return
        if request.url == PHOTO: route.fulfill(status=200, content_type='image/svg+xml', body=SVG); return
        if parsed.hostname == 'localhost' and parsed.port == 3000 and request.method == 'GET':
            self.forwarded.append(parsed.path); route.continue_(); return
        route.abort()
    def overflow(self, stage):
        measure = self.page.evaluate('({viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth})')
        self.check(measure['document'] <= measure['viewport'], 'no horizontal overflow: ' + stage)
    def open_share(self, id=1):
        self.page.get_by_test_id(f'click-map-quick-share-trigger-{id}').click()
        panel = self.page.get_by_test_id(f'click-map-quick-share-panel-{id}')
        expect(panel).to_be_visible(); expect(panel).to_have_attribute('aria-busy', 'false'); return panel
    def direct(self, phase=None):
        controls = self.page.get_by_test_id('click-map-direct-share-1')
        expect(controls).to_be_visible()
        before = controls.get_by_test_id('click-map-quick-share-before-1')
        after = controls.get_by_test_id('click-map-quick-share-after-1')
        expect(before).to_be_visible(); expect(after).to_be_visible()
        expect(self.page.get_by_test_id('click-map-quick-share-trigger-1')).to_have_count(0)
        self.check(any(call['name'] == 'clickMap.get' and call['method'] == 'GET' for call in self.calls), 'direct controls load read-only map without opening a menu')
        if phase is None:
            expect(before).to_be_disabled(); expect(after).to_be_disabled()
            expect(controls.locator('a[href^="https://wa.me/"]')).to_have_count(0)
            expect(controls.locator('a[href="/crm/click-map/1"]')).to_be_visible()
        else:
            link, disabled = (before, after) if phase == 'before' else (after, before)
            expect(link).to_have_attribute('target', '_blank'); expect(disabled).to_be_disabled()
            href = link.get_attribute('href'); decoded = parse_qs(urlsplit(href).query)['text'][0]
            self.check(urlsplit(href).path == '/972500000000', 'direct exact normalized recipient')
            self.check('https://hilitcaspi.com/click-map#' + TOKEN in decoded, 'direct original map link')
            self.check(('לקראת הפגישה' if phase == 'before' else 'זה הסיכום מהפגישה') in decoded, 'direct correct phase message')
            self.check('noopener' in link.get_attribute('rel') and 'noreferrer' in link.get_attribute('rel'), 'direct private native WhatsApp link')
            self.page.evaluate('''() => {document.addEventListener('click', event => {const a=event.target.closest('a[href^="https://wa.me/"]');if(a){document.body.dataset.qaShare=a.href;event.preventDefault();}}, {capture:true});}''')
            link.click()
            self.check(self.page.locator('body').get_attribute('data-qa-share') == href, 'one direct click selects the exact prepared WhatsApp link; external navigation intercepted')
        self.overflow('two visible direct controls')
    def run(self):
        self.page.goto(BASE + ('/crm/matchmaking?tab=unmatched' if self.scenario == 'crm' else '/__qa_click_compact?mode=' + self.scenario), wait_until='networkidle')
        if self.scenario == 'crm':
            self.page.get_by_role('button', name='קליק אישי', exact=False).filter(has_not=self.page.locator('[aria-expanded]')).first.click()
            top = self.page.get_by_role('button', name='רכישות קליק אישי', exact=True); expect(top).to_have_attribute('aria-expanded', 'false')
            member = self.page.locator('[data-waiting-member="1"]'); expect(member).to_be_visible()
            self.check(not any(call['name'] == 'personalMatchmaking.listPurchases' for call in self.calls), 'actual CRM never fetched collapsed purchases')
            self.direct('before'); self.overflow('actual CRM with direct sharing')
            expect(member.get_by_role('heading', name='היסטוריית התאמות', exact=True)).to_have_count(0)
            notebook = member.get_by_test_id('click-candidates-disclosure-1'); expect(notebook).to_have_attribute('aria-expanded', 'false')
            notebook.click(); member.get_by_role('button', name='הוספת פוטנציאל מהמאגר', exact=True).click()
            note = member.get_by_role('textbox', name='הערות לצוות', exact=True); note.fill('טיוטת קליק ישירה')
            notebook.click(); expect(note).to_be_hidden(); notebook.click(); expect(note).to_have_value('טיוטת קליק ישירה')
            member.get_by_role('button', name='סגירה ללא שמירה', exact=True).click(); notebook.click()
            member.get_by_role('button', name='פרופיל מלא והיסטוריה', exact=True).click()
            expect(member.get_by_role('heading', name='היסטוריית התאמות', exact=True)).to_be_visible()
            member.get_by_text('פתיחת הרשימה המלאה', exact=True).click()
            expect(member.get_by_text('התאמת בוסט', exact=True)).to_be_visible(); self.overflow('actual CRM compact sent history')
        elif self.scenario == 'collapse':
            top = self.page.get_by_role('button', name='רכישות קליק אישי', exact=True)
            expect(top).to_have_attribute('aria-expanded', 'false'); expect(self.page.get_by_test_id('below-click-list')).to_be_visible()
            self.check(not any(call['name'] == 'personalMatchmaking.listPurchases' for call in self.calls), 'no untouched purchase request')
            top.focus(); self.page.keyboard.press('Enter'); expect(top).to_have_attribute('aria-expanded', 'true')
            row = self.page.locator('[data-personal-purchase="10"]'); expect(row).to_be_visible()
            meeting = row.locator('[data-personal-meeting-editor]'); expect(meeting).not_to_have_attribute('open', '')
            meeting.locator('summary').click(); field = meeting.locator('input'); field.fill('2026-12-10T12:30')
            row.get_by_text('התאמות ומעקב', exact=True).click(); row.get_by_role('button', name='הוספת פוטנציאל מהמאגר', exact=True).click()
            note = row.get_by_role('textbox', name='הערות לצוות', exact=True); note.fill('טיוטה חשובה נשמרת בקיפול')
            top.click(); expect(row).to_be_hidden(); expect(self.page.get_by_test_id('below-click-list')).to_be_visible()
            top.click(); expect(note).to_have_value('טיוטה חשובה נשמרת בקיפול'); expect(field).to_have_value('2026-12-10T12:30'); self.overflow('reopened purchase drafts')
        elif self.scenario in ['one-cycle', 'multi-cycle']:
            self.page.get_by_role('button', name='תיעוד התאמת קליק מהמאגר', exact=True).click()
            form = self.page.get_by_role('form', name='תיעוד התאמה מהמאגר', exact=True)
            form.get_by_role('searchbox', name='חיפוש לפי שם במאגר', exact=True).fill('נועה')
            form.get_by_role('button', name='בחירת נועה בדיקה', exact=True).click()
            submit = form.get_by_role('button', name='סימון כהתאמת קליק', exact=True); expect(submit).to_be_disabled()
            if self.scenario == 'multi-cycle':
                selector = form.get_by_role('combobox'); expect(selector).to_have_value(''); selector.select_option('11'); self.check('רכישה 11' not in selector.inner_text(), 'human cycle choices without technical IDs')
            else: expect(form.get_by_role('combobox')).to_have_count(0)
            form.get_by_role('checkbox', name='ההתאמה כבר הוצעה בפועל — לספור בקליק', exact=True).check(); submit.click()
            expect(form).to_have_count(0)
            self.check(self.state['items'][0]['purchaseId'] == (11 if self.scenario == 'multi-cycle' else 10), 'same exact internal purchase ID')
            self.check(self.count() == 1, 'only explicit actual offered counts')
            self.overflow('compact saved candidate')
        elif self.scenario in ['unauthorized', 'unauthorized-direct']:
            expect(self.page.get_by_test_id('click-map-quick-share-trigger-1')).to_have_count(0)
            expect(self.page.get_by_test_id('click-map-direct-share-1')).to_have_count(0)
            self.check([call['name'] for call in self.calls] == ['auth.me'], 'unauthorized no private query')
        elif self.scenario.startswith('direct'):
            self.direct('before' if self.scenario == 'direct-before' else 'after' if self.scenario == 'direct-after' else None)
            self.check(not any(call['method'] == 'POST' for call in self.calls), 'direct sharing never mutates or creates a map or link')
        else:
            self.check(not any(call['name'] == 'clickMap.get' for call in self.calls), 'lazy map query')
            panel = self.open_share()
            if self.scenario in ['share-missing', 'share-error']:
                expect(panel.locator('a[href^="https://wa.me/"]')).to_have_count(0); expect(panel.locator('a[href="/crm/click-map/1"]')).to_be_visible()
                self.check(not any(call['method'] == 'POST' for call in self.calls), 'missing/error no automatic map or link creation')
            else:
                phase = 'before' if self.scenario == 'share-before' else 'after'
                link = self.page.get_by_test_id(f'click-map-quick-share-{phase}-1'); expect(link).to_be_visible()
                href = link.get_attribute('href'); decoded = parse_qs(urlsplit(href).query)['text'][0]
                self.check(urlsplit(href).path == '/972500000000', 'normalized exact recipient')
                self.check('https://hilitcaspi.com/click-map#' + TOKEN in decoded, 'original private fragment link')
                self.check(('לקראת הפגישה' if phase == 'before' else 'זה הסיכום מהפגישה') in decoded, 'correct stage message')
                if phase == 'before':
                    expect(panel.get_by_role('button', name='WhatsApp אחרי הפגישה', exact=True)).to_be_disabled(); self.check('פרופיל' in decoded and 'אל דאגה' in decoded, 'before missing profile explanation')
                else: self.check('איזה קצב היכרות מתאים לך?' in decoded, 'only published open questions after')
            self.overflow('expanded sharing panel')
        self.overflow('final')
        self.check(not self.errors, 'no browser runtime errors')
        self.check(not self.unknown, 'all API calls explicitly synthetic and known')
        self.check(not any(path.startswith('/api') for path in self.forwarded), 'no API was forwarded to live server')
        self.check(not any(call['name'].startswith(('clickMap.save', 'clickMap.publish', 'clickMap.create', 'clickMap.rotate')) for call in self.calls), 'sharing read-only')
        if self.width == 390 and self.scenario in ['crm', 'collapse', 'share-before', 'share-after', 'direct-before', 'direct-after', 'direct-missing', 'direct-error']:
            self.page.screenshot(path=str(ROOT / f'{self.scenario}-390.png'), full_page=True)
        return {'width': self.width, 'scenario': self.scenario, 'passed': True, 'checks': self.checks, 'calls': self.calls, 'allAPIsSynthetic': True}

assert not HARNESS.exists()
HARNESS.write_text(SOURCE)
results = []
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width in map(int, os.getenv('QA_WIDTHS', '320,390,1280').split(',')):
            for scenario in os.getenv('QA_SCENARIOS', 'crm,collapse,one-cycle,multi-cycle,share-before,share-after,share-missing,share-error,unauthorized').split(','):
                print('START', width, scenario, flush=True); case = Case(browser, width, scenario)
                try: results.append(case.run()); print('PASS', width, scenario, flush=True)
                except Exception:
                    (ROOT / 'failure.json').write_text(json.dumps({'scenario': scenario, 'width': width, 'text': case.page.locator('body').inner_text(), 'calls': case.calls, 'errors': case.errors, 'unknown': case.unknown}, ensure_ascii=False, indent=2))
                    case.page.screenshot(path=str(ROOT / 'failure.png'), full_page=True); raise
                finally: case.context.close()
        browser.close()
    (ROOT / 'evidence.json').write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')
finally: HARNESS.unlink(missing_ok=True)
