#!/usr/bin/env python3
"""Synthetic Chromium QA for actual Click Map preferences/phase UI.

Runs the existing Preview only. All /api and external requests are handled before
navigation; service workers and websockets are blocked. Never starts a server,
authenticates a real account, writes a DB, publishes/deploys, or opens sharing links.
Artifacts contain synthetic data only, under the private qa-preferences directory.
Based on qa-click-map-completion.py, without writing a temporary app harness.
"""
import copy
import json
import os
import time
import traceback
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('/home/ubuntu/click-map-all-ops/qa-preferences')
BASE = 'http://localhost:3000'
TOKEN = 'b' * 64
NOW = 1797328800000
YES = 'מה כן · מה חשוב לי למצוא'
NO = 'מה לא · מה לא מתאים לי'
SCENARIOS = os.getenv('QA_SCENARIOS', 'after-cancel,after-save,after-failure,before-published,before-unpublished,staff-before,staff-after,after-export').split(',')
WIDTHS = [int(value) for value in os.getenv('QA_WIDTHS', '320,390,1280').split(',')]
DOC = {
    'phase': 'after',
    'intro': 'נועם בדיקה, זו מפה סינתטית לבדיקת ממשק בלבד.',
    'relationship': 'קשר עם שיחה וזמן משותף',
    'lookingFor': [{'title': 'שיחה רגועה סינתטית', 'detail': 'זמן לשיחה בשגרה', 'source': 'said', 'topic': 'communication', 'kind': 'important'}],
    'notForMe': [{'title': 'מרחק לא מתאים סינתטי', 'detail': 'גבול שנאמר במפורש בבדיקה', 'source': 'profile', 'topic': 'distance', 'kind': 'boundary'}],
    'priorities': [{'title': 'זמן משותף סינתטי', 'detail': 'ללא נתוני אדם אמיתי', 'source': 'said'}],
    'flexibility': [], 'watchFor': [],
    'openQuestions': ['איזה קצב היכרות מתאים לך?'], 'compass': [],
}
PROFILE_CONTEXT = {
    'photoUrl': 'https://profile.example.test/synthetic-portrait.svg',
    'facts': [{'key': 'age', 'label': 'גיל', 'value': '34'}, {'key': 'city', 'label': 'עיר מגורים', 'value': 'עיר בדיקה'}],
    'dna': {'code': 'anchor', 'label': 'העוגן היציב', 'subtitle': 'יציבות, נאמנות, ביטחון'},
    'knownAnswers': {},
}
SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#c5b3db"/><circle cx="48" cy="32" r="17" fill="#f3eef8"/><path d="M15 96Q15 53 48 53Q81 53 81 96" fill="#f3eef8"/></svg>'


def ok(data):
    return {'result': {'data': {'json': data}}}


def fail(code='INTERNAL_SERVER_ERROR'):
    return {'error': {'json': {'message': 'כשל סינתטי בבדיקה בלבד', 'code': -32603, 'data': {'code': code, 'httpStatus': 500}}}}


class Case:
    def __init__(self, browser, width, scenario):
        self.width, self.scenario = width, scenario
        self.directory = ROOT / f'{scenario}-{width}'
        self.directory.mkdir(parents=True, exist_ok=True)
        os.chmod(self.directory, 0o700)
        self.calls, self.page_errors, self.blocked, self.unknown_api = [], [], [], []
        self.forwarded, self.artifacts, self.checks, self.overflows = [], [], [], []
        self.started = time.monotonic()
        self.doc = copy.deepcopy(DOC)
        if scenario in ('before-published', 'staff-before'):
            self.doc['phase'] = 'before'
            self.doc['intro'] = 'מידע סינתטי ידוע לקראת הפגישה, ללא סיכום פגישה.'
        self.state = {'answers': {}, 'updatedAt': NOW, 'published': scenario != 'before-unpublished', 'refinement': None, 'completion': None, 'revision': 1, 'draft': copy.deepcopy(self.doc), 'failNext': scenario == 'after-failure'}
        if scenario.startswith('after-'):
            self.state['refinement'] = {'baseRevision': 1, 'document': copy.deepcopy(self.doc), 'openAnswers': [{'question': self.doc['openQuestions'][0], 'answer': 'תשובה סינתטית שמורה'}], 'updatedAt': NOW}
            self.state['completion'] = {'publishedRevision': 1, 'confirmedAt': NOW, 'isCurrent': True, 'reviewedAt': None}
        if scenario == 'before-published':
            stale = copy.deepcopy(DOC)
            stale['lookingFor'][0]['title'] = 'דיוק ישן שאסור להציג לפני הפגישה'
            self.state['refinement'] = {'baseRevision': 1, 'document': stale, 'openAnswers': [], 'updatedAt': NOW}
            self.state['completion'] = {'publishedRevision': 1, 'confirmedAt': NOW, 'isCurrent': True, 'reviewedAt': None}
        if scenario == 'after-export':
            self.state['refinement']['document']['lookingFor'][0].update(title='העדפה אישית עדכנית לייצוא', detail='פירוט אישי סינתטי לייצוא', topic='values', kind='flexible', source='written')
            self.state['refinement']['document']['notForMe'] = []
            self.state['answers'] = {'lookingFor': 'תשובת כן סינתטית לייצוא', 'notForMe': 'תשובת לא סינתטית לייצוא'}
        self.context = browser.new_context(viewport={'width': width, 'height': 900}, accept_downloads=True, service_workers='block')
        self.context.add_init_script('window.print=()=>{window.__printCalled=true};window.open=()=>{throw new Error("QA forbids external window.open")};')
        self.context.route_web_socket('**/*', lambda socket: socket.close())
        self.context.route('**/*', self.route)
        self.page = self.context.new_page()
        self.page.set_default_timeout(12000)
        self.page.on('pageerror', lambda error: self.page_errors.append(str(error)))

    def check(self, condition, label):
        assert condition, label
        self.checks.append(label)

    def route(self, route):
        request, parsed = route.request, urlsplit(route.request.url)
        if parsed.path.startswith('/api/') or parsed.path == '/api':
            if not parsed.path.startswith('/api/trpc/'):
                self.unknown_api.append({'url': request.url, 'method': request.method})
                route.fulfill(status=503, content_type='application/json', body='{"syntheticQA":true}'); return
            names = parsed.path.split('/api/trpc/', 1)[1].split(',')
            batch = parse_qs(parsed.query).get('batch') == ['1']
            inputs = json.loads(request.post_data) if request.post_data else json.loads(parse_qs(parsed.query).get('input', ['{}'])[0])
            outputs = []
            for index, name in enumerate(names):
                data = (inputs.get(str(index), {}) if batch else inputs).get('json', {})
                self.calls.append({'name': name, 'data': data, 'method': request.method})
                public = {'profile': {'firstName': 'נועם בדיקה', 'gender': 'male'}, 'profileContext': PROFILE_CONTEXT if self.scenario != 'before-unpublished' else {'photoUrl': None, 'facts': [], 'dna': None, 'knownAnswers': {}}, 'published': self.doc if self.state['published'] else None, 'publishedRevision': 1 if self.state['published'] else None, 'publishedAt': NOW if self.state['published'] else None, 'preparation': {'answers': self.state['answers'], 'updatedAt': self.state['updatedAt']}, 'refinement': self.state['refinement'], 'completion': self.state['completion'], 'response': None, 'expiresAt': NOW + 7776000000}
                if name == 'auth.me':
                    out = ok({'id': 99, 'role': 'admin', 'name': 'צוות בדיקה סינתטי', 'email': 'team@example.test'})
                elif name == 'clickMap.open': out = ok(public)
                elif name == 'clickMap.get':
                    out = ok({**public, 'profile': {**public['profile'], 'id': 1, 'phone': '0500000000'}, 'draft': self.state['draft'], 'revision': self.state['revision'], 'link': {'active': True, 'expiresAt': NOW + 7776000000, 'url': 'https://hilitcaspi.com/click-map#' + TOKEN}})
                elif name in ('clickMap.saveRefinement', 'clickMap.savePreparation'):
                    assert request.method == 'POST'
                    assert data['token'] == TOKEN and data['expectedUpdatedAt'] == self.state['updatedAt'], (name, data, self.state['updatedAt'])
                    if self.state['failNext']:
                        self.state['failNext'] = False; out = fail()
                    else:
                        self.state['updatedAt'] += 1
                        if self.state['completion']: self.state['completion']['isCurrent'] = False
                        if name == 'clickMap.saveRefinement':
                            assert data['publishedRevision'] == 1
                            for key in ('lookingFor', 'notForMe'):
                                assert len(data['document'].get(key, [])) <= 12
                                assert all(set(point) == {'title', 'detail', 'source', 'topic', 'kind'} for point in data['document'].get(key, []))
                            self.state['refinement'] = {'baseRevision': 1, 'document': data['document'], 'openAnswers': data['openAnswers'], 'updatedAt': self.state['updatedAt']}
                        else: self.state['answers'] = {**self.state['answers'], **data['answers']}
                        out = ok({'saved': True, 'updatedAt': self.state['updatedAt']})
                elif name == 'clickMap.finalize':
                    assert request.method == 'POST'
                    assert data == {'token': TOKEN, 'publishedRevision': 1, 'expectedUpdatedAt': self.state['updatedAt']}
                    assert self.doc['phase'] != 'before' and self.state['refinement']
                    assert all(answer['answer'].strip() for answer in self.state['refinement']['openAnswers'])
                    self.state['updatedAt'] += 1
                    self.state['completion'] = {'publishedRevision': 1, 'confirmedAt': self.state['updatedAt'], 'isCurrent': True, 'reviewedAt': None}
                    out = ok({'saved': True, 'updatedAt': self.state['updatedAt'], 'completion': self.state['completion']})
                elif name == 'clickMap.save':
                    assert request.method == 'POST'
                    assert data['singleId'] == 1 and data['expectedRevision'] == self.state['revision']
                    self.state['revision'] += 1
                    self.state['draft'] = data['document']
                    out = ok({'saved': True, 'revision': self.state['revision']})
                else:
                    self.unknown_api.append({'name': name, 'method': request.method})
                    out = fail('FORBIDDEN')
                outputs.append(out)
            route.fulfill(status=200, content_type='application/json', body=json.dumps(outputs if batch else outputs[0], ensure_ascii=False)); return
        if request.url == PROFILE_CONTEXT['photoUrl']:
            route.fulfill(status=200, content_type='image/svg+xml', body=SVG); return
        if parsed.scheme in ('http', 'https') and parsed.hostname == 'localhost' and parsed.port == 3000:
            self.forwarded.append({'path': parsed.path, 'method': request.method})
            route.continue_(); return
        self.blocked.append(request.url)
        route.abort()

    def button(self, name):
        return self.page.get_by_role('button', name=name, exact=True)

    def field(self, section, name, index=1):
        return self.page.get_by_label(f'{section}: {name} {index}', exact=True)

    def overflow(self, stage):
        measurement = self.page.evaluate('({viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth})')
        measurement.update(stage=stage)
        self.overflows.append(measurement)
        self.check(measurement['document'] <= measurement['viewport'], f'no horizontal overflow: {stage}')

    def mutations(self, name=None):
        return [call for call in self.calls if call['name'] in ('clickMap.saveRefinement', 'clickMap.savePreparation', 'clickMap.finalize', 'clickMap.save') and (name is None or call['name'] == name)]

    def saved(self):
        self.page.get_by_text('השינויים נשמרו במפה.', exact=False).wait_for()
        expect(self.page.get_by_role('form', name='עריכת סעיף במפה', exact=True)).to_have_count(0)
        expect(self.button('הורדת המפה (Word)')).to_be_enabled()
        self.check(not self.state['completion']['isCurrent'], 'successful save clears current final approval')

    def edit(self, section, title, topic, kind):
        self.button('עריכת ' + section).click()
        self.field(section, 'כותרת').fill(title)
        self.field(section, 'פירוט').fill('פירוט שנערך בפועל בשדה סינתטי')
        self.field(section, 'תחום').select_option(topic)
        self.field(section, 'משמעות בחיפוש').select_option(kind)
        expect(self.button('הורדת המפה (Word)')).to_be_disabled()
        expect(self.button('סיימתי ואישרתי את המפה')).to_be_disabled()
        self.overflow('active preference edit')

    def snapshot(self, name, full_page=True):
        path = self.directory / name
        self.page.screenshot(path=str(path), full_page=full_page)
        self.artifacts.append(str(path))
        return path

    def download(self, button, filename, contains=(), excludes=()):
        before = len(self.mutations())
        with self.page.expect_download(timeout=20000) as event:
            self.button(button).click()
        path = self.directory / filename
        event.value.save_as(path)
        with zipfile.ZipFile(path) as document:
            xml = document.read('word/document.xml').decode()
        for value in contains: self.check(value in xml, 'DOCX contains: ' + value)
        for value in (*excludes, TOKEN, 'profile.example.test'): self.check(value not in xml, 'DOCX omits: ' + value)
        self.check(before == len(self.mutations()), 'download causes no API mutation')
        self.artifacts.append(str(path))

    def print_product(self, contains=(), excludes=()):
        before = len(self.mutations())
        self.button('הדפסה או שמירה כ-PDF').click()
        frame_element = self.page.locator('iframe[title="תוצר מפת קליק להדפסה"]')
        frame_element.wait_for(state='attached')
        frame = frame_element.element_handle().content_frame()
        frame.wait_for_function('window.__printCalled === true')
        html = frame.content()
        for value in contains: self.check(value in html, 'print contains: ' + value)
        for value in (*excludes, TOKEN, '<textarea', '<button'): self.check(value not in html, 'print omits: ' + value)
        path = self.directory / 'print-product.html'
        path.write_text(html + '\n'); self.artifacts.append(str(path))
        self.check(before == len(self.mutations()), 'printing causes no API mutation')
        if self.width == 390:
            preview = self.context.new_page()
            preview.set_viewport_size({'width': 794, 'height': 1123})
            preview.set_content(html, wait_until='networkidle')
            pdf = self.directory / 'print-product.pdf'
            preview.pdf(path=str(pdf), format='A4', print_background=True)
            self.artifacts.append(str(pdf)); preview.close()

    def prepare(self):
        form = self.page.get_by_role('form', name='שאלות הכנה אישיות', exact=True)
        expect(form).to_be_visible()
        yes, no = self.page.locator('textarea[aria-describedby="hint-lookingFor"]'), self.page.locator('textarea[aria-describedby="hint-notForMe"]')
        expect(yes).to_be_editable(); expect(no).to_be_editable()
        yes.fill('תשובת כן חדשה סינתטית'); no.fill('תשובת לא חדשה סינתטית')
        self.overflow('preparation editable')
        expect(self.button('הדפסה או שמירה כ-PDF')).to_be_disabled()
        self.button('שמירת התשובות').click()
        self.page.get_by_text('התשובות נשמרו.', exact=False).wait_for()
        expect(self.button('שמירת התשובות')).to_be_disabled()
        expect(self.button('הדפסה או שמירה כ-PDF')).to_be_enabled()
        self.check(self.state['answers']['lookingFor'] == 'תשובת כן חדשה סינתטית' and self.state['answers']['notForMe'] == 'תשובת לא חדשה סינתטית', 'preparation saves actual yes/no answers')
        self.check(not self.mutations('clickMap.saveRefinement') and not self.mutations('clickMap.finalize'), 'before mode never saves refinement or finalizes')
        self.page.reload(wait_until='networkidle')
        self.page.get_by_role('form', name='שאלות הכנה אישיות', exact=True).wait_for()
        self.page.locator('summary').filter(has_text='התשובות שכבר נתת').click()
        expect(self.page.locator('textarea[aria-describedby="hint-lookingFor"]')).to_have_value('תשובת כן חדשה סינתטית')
        expect(self.page.locator('textarea[aria-describedby="hint-notForMe"]')).to_have_value('תשובת לא חדשה סינתטית')
        self.check(True, 'preparation answers persist across reload')

    def staff_share(self, before):
        expect(self.page.get_by_role('link', name='WhatsApp לפני הפגישה', exact=True)).to_be_visible()
        if before:
            expect(self.button('WhatsApp המפה אחרי הפגישה')).to_be_disabled()
            expect(self.page.get_by_role('link', name='WhatsApp המפה אחרי הפגישה', exact=True)).to_have_count(0)
        else:
            expect(self.page.get_by_role('link', name='WhatsApp המפה אחרי הפגישה', exact=True)).to_be_visible()
        links = self.page.get_by_role('link').filter(has_text='WhatsApp').all()
        for link in links:
            value = urlsplit(link.get_attribute('href'))
            text = parse_qs(value.query)['text'][0]
            self.check(value.hostname == 'wa.me' and link.get_attribute('target') == '_blank', 'share is a manual external link, never opened by QA')
            if before: self.check('זה הסיכום מהפגישה שלנו' not in text, 'before share has no after-meeting claim')
        self.check(True, 'published phase controls appropriate sharing links')

    def run(self):
        path = '/crm/click-map/1' if self.scenario.startswith('staff-') else '/click-map#' + TOKEN
        self.page.goto(BASE + path, wait_until='networkidle')
        if self.scenario.startswith('staff-'):
            expect(self.page.get_by_role('form', name='עריכת טיוטת מפת הקליק', exact=True)).to_be_visible()
        elif self.scenario == 'before-unpublished':
            self.page.get_by_role('heading', name='כאן נבנה יחד את מפת הקליק שלך', exact=True).wait_for()
        else:
            self.page.get_by_role('article', name='מפת הקליק האישית', exact=True).wait_for()
        self.overflow('initial')
        if self.scenario == 'after-cancel':
            original = copy.deepcopy(self.state)
            for section in (YES, NO):
                self.edit(section, 'עריכה זמנית לביטול', 'appearance', 'flexible')
                self.button('ביטול').click()
                expect(self.page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True)).to_be_visible()
                self.check(self.state == original and not self.mutations(), 'cancel restores unchanged state: ' + section)
                self.check('עריכה זמנית לביטול' not in self.page.locator('main').inner_text(), 'cancel removes unsaved rendered value')
            # Test the real 12-point UI ceiling and blank-title validation without saving.
            self.button('עריכת ' + NO).click()
            add = self.button('הוספת נקודה מתוך ' + NO)
            for _ in range(11): add.click()
            expect(add).to_be_disabled()
            self.check(self.page.get_by_role('textbox', name=NO + ': כותרת', exact=False).count() == 12, 'owner preference ceiling is 12')
            self.check(self.field(NO, 'כותרת', 2).evaluate('(el)=>el.validity.valueMissing'), 'new preference title is required')
            self.button('הסרת נקודה 12 מתוך ' + NO).click()
            expect(add).to_be_enabled()
            self.button('ביטול').click()
            self.check(self.state == original and not self.mutations(), 'limit exercise cancellation sends no write')
        elif self.scenario in ('after-save', 'after-failure'):
            self.page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
            self.edit(YES, 'כן אישי שנשמר בפועל', 'values', 'flexible')
            self.button('שמירת הסעיף').click()
            if self.scenario == 'after-failure':
                self.page.get_by_role('alert').filter(has_text='השמירה לא הושלמה').wait_for()
                expect(self.field(YES, 'כותרת')).to_have_value('כן אישי שנשמר בפועל')
                expect(self.field(YES, 'תחום')).to_have_value('values')
                expect(self.field(YES, 'משמעות בחיפוש')).to_have_value('flexible')
                expect(self.button('שמירת הסעיף')).to_be_enabled()
                self.check(self.state['updatedAt'] == NOW and self.state['completion']['isCurrent'], 'failure keeps stored state unchanged')
                self.check(self.state['refinement']['document']['lookingFor'][0]['title'] == DOC['lookingFor'][0]['title'], 'failed save does not alter stored preference')
                self.button('שמירת הסעיף').click()
            self.saved()
            actual = self.state['refinement']['document']['lookingFor'][0]
            self.check(actual == {'title': 'כן אישי שנשמר בפועל', 'detail': 'פירוט שנערך בפועל בשדה סינתטי', 'topic': 'values', 'kind': 'flexible', 'source': 'written'}, 'owner yes save persists actual title/topic/kind/written source')
            self.edit(NO, 'לא אישי שנשמר בפועל', 'lifestyle', 'boundary')
            self.button('שמירת הסעיף').click(); self.saved()
            self.check(self.state['refinement']['document']['notForMe'][0]['title'] == 'לא אישי שנשמר בפועל' and self.state['refinement']['document']['notForMe'][0]['source'] == 'written', 'owner no save persists actual value and written source')
            expect(self.button('סיימתי ואישרתי את המפה')).to_be_enabled()
            self.button('סיימתי ואישרתי את המפה').click()
            self.page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
            self.check(self.state['completion']['isCurrent'], 'preferences can be refinalized after settled saves')
            self.page.reload(wait_until='networkidle')
            self.page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
            self.check('כן אישי שנשמר בפועל' in self.page.locator('main').inner_text() and 'לא אישי שנשמר בפועל' in self.page.locator('main').inner_text(), 'actual owner preferences and final approval persist on reload')
            if self.width == 390 and self.scenario == 'after-save': self.snapshot('afterprefs390.png')
        elif self.scenario in ('before-published', 'before-unpublished'):
            expect(self.button('סיימתי ואישרתי את המפה')).to_have_count(0)
            expect(self.button('עריכת ' + YES)).to_have_count(0)
            expect(self.button('עריכת ' + NO)).to_have_count(0)
            self.check('אם עדיין אין לך פרופיל במאגר' in self.page.locator('main').inner_text(), 'before view explains pending profile information')
            if self.scenario == 'before-published':
                visible = self.page.locator('main').inner_text()
                self.check(DOC['lookingFor'][0]['title'] in visible and DOC['notForMe'][0]['title'] in visible, 'before published shows actual stored yes/no preferences')
                self.check('דיוק ישן שאסור להציג לפני הפגישה' not in visible and 'המפה אושרה בנוסח הסופי שלך' not in visible, 'before published ignores old refinement and completion')
            else:
                visible = self.page.locator('main').inner_text()
                self.check('עדיין לא פורט כאן מה חשוב לך למצוא' in visible and 'עדיין לא פורט כאן מה לא מתאים לך' in visible, 'unpublished prep has neutral missing preference copy')
                self.check(DOC['lookingFor'][0]['title'] not in visible and DOC['notForMe'][0]['title'] not in visible, 'unpublished prep infers no synthetic draft preference')
            self.prepare()
            common = ('תשובת כן חדשה סינתטית', 'תשובת לא חדשה סינתטית')
            preferences = (DOC['lookingFor'][0]['title'], DOC['notForMe'][0]['title']) if self.state['published'] else ()
            self.download('הורדת דף עבודה', 'worksheet.docx', (*common, *preferences))
            export_name = 'הורדת המפה (Word)' if self.state['published'] else 'הורדת התשובות (Word)'
            self.download(export_name, 'preparation-export.docx', (*common, *preferences), ('דיוק ישן שאסור להציג לפני הפגישה', 'הנוסח הסופי אושר'))
            self.print_product((*common, *preferences, 'מידע ידוע ושאלות הכנה'), ('דיוק ישן שאסור להציג לפני הפגישה', 'הנוסח הסופי אושר'))
            if self.width == 390 and self.scenario == 'before-published': self.snapshot('beforepublished390.png')
        elif self.scenario.startswith('staff-'):
            before = self.scenario == 'staff-before'
            self.staff_share(before)
            phase = self.page.get_by_label('שלב המפה', exact=True)
            expect(phase).to_have_value('before' if before else 'after')
            for section, title, topic, kind, source in ((YES, 'העדפת צוות סינתטית', 'appearance', 'flexible', 'profile'), (NO, 'גבול צוות סינתטי', 'routine', 'boundary', 'said')):
                self.field(section, 'כותרת').fill(title)
                self.field(section, 'תחום').select_option(topic)
                self.field(section, 'משמעות בחיפוש').select_option(kind)
                self.field(section, 'מקור').select_option(source)
            phase.select_option('after' if before else 'before')
            self.overflow('staff draft preference and phase edit')
            self.button('שמירת טיוטה').click()
            self.page.get_by_text('טיוטה 2 נשמרה.', exact=False).wait_for()
            expect(self.button('שמירת טיוטה')).to_be_disabled()
            self.check(self.state['draft']['phase'] == ('after' if before else 'before'), 'staff phase switch persists in draft')
            self.check(self.state['draft']['lookingFor'][0]['source'] == 'profile' and self.state['draft']['lookingFor'][0]['topic'] == 'appearance' and self.state['draft']['lookingFor'][0]['kind'] == 'flexible', 'staff yes title/topic/kind/source saved')
            self.check(self.state['draft']['notForMe'][0]['source'] == 'said' and self.state['draft']['notForMe'][0]['topic'] == 'routine' and self.state['draft']['notForMe'][0]['kind'] == 'boundary', 'staff no title/topic/kind/source saved')
            self.staff_share(before)  # Draft editing must not change the published sharing state.
            self.check(self.doc['phase'] == ('before' if before else 'after'), 'staff draft save does not publish or change sharing phase')
            self.page.reload(wait_until='networkidle')
            expect(self.page.get_by_label('שלב המפה', exact=True)).to_have_value('after' if before else 'before')
            expect(self.field(YES, 'כותרת')).to_have_value('העדפת צוות סינתטית')
            expect(self.field(NO, 'כותרת')).to_have_value('גבול צוות סינתטי')
            self.check(True, 'staff preferences and phase persist across reload')
        elif self.scenario == 'after-export':
            self.page.get_by_role('heading', name='המפה אושרה בנוסח הסופי שלך', exact=True).wait_for()
            values = ('העדפה אישית עדכנית לייצוא', 'פירוט אישי סינתטי לייצוא', 'תשובת כן סינתטית לייצוא', 'תשובת לא סינתטית לייצוא', 'הנוסח הסופי אושר', 'ערכים וכיוון הקשר', 'יש מקום לגמישות')
            excluded = (DOC['lookingFor'][0]['title'], DOC['notForMe'][0]['title'])
            self.download('הורדת המפה (Word)', 'after-preferences.docx', values, excluded)
            self.print_product(values, excluded)
            self.check(not self.mutations(), 'after export and print do not write any API')
        else: raise ValueError('Unknown QA scenario: ' + self.scenario)
        self.overflow('settled final state')
        self.check(not self.page_errors, 'no browser pageErrors')
        self.check(not self.unknown_api, 'no unrecognized API request')
        self.check(all(urlsplit(value).hostname in ('fonts.googleapis.com', 'fonts.gstatic.com') for value in self.blocked), 'all external requests intercepted; only font requests aborted')
        self.check(not any(record['path'].startswith('/api') for record in self.forwarded), 'zero live API requests forwarded')
        self.check(all(call['name'] in ('clickMap.saveRefinement', 'clickMap.savePreparation', 'clickMap.finalize', 'clickMap.save') for call in self.mutations()), 'only authorized synthetic mutations exercised')

    def evidence(self, passed, error=None):
        return {'scenario': self.scenario, 'width': self.width, 'height': 900, 'passed': passed, 'elapsedSeconds': round(time.monotonic() - self.started, 2), 'assertionCount': len(self.checks), 'checks': self.checks, 'horizontalOverflow': self.overflows, 'pageErrors': self.page_errors, 'syntheticAPICalls': self.calls, 'apiCallCount': len(self.calls), 'syntheticMutationCount': len(self.mutations()), 'liveAPICallsForwarded': 0, 'unrecognizedAPI': self.unknown_api, 'blockedExternalRequests': self.blocked, 'artifacts': self.artifacts, 'error': error}


def main():
    ROOT.mkdir(parents=True, exist_ok=True); os.chmod(ROOT, 0o700)
    results = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width in WIDTHS:
            for scenario in SCENARIOS:
                print(f'START {scenario} {width}x900', flush=True)
                case = Case(browser, width, scenario)
                try:
                    case.run()
                    results.append(case.evidence(True))
                    print(f'PASS {scenario} {width} ({len(case.checks)} checks)', flush=True)
                except Exception:
                    error = traceback.format_exc()
                    print(f'FAIL {scenario} {width}\n{error}', flush=True)
                    try:
                        case.snapshot('failure-synthetic.png')
                        path = case.directory / 'failure-dom.txt'
                        path.write_text(case.page.locator('main').inner_text() + '\n')
                        case.artifacts.append(str(path))
                    except Exception: pass
                    results.append(case.evidence(False, error))
                finally:
                    (case.directory / 'evidence.json').write_text(json.dumps(results[-1], ensure_ascii=False, indent=2) + '\n')
                    case.context.close()
        browser.close()
    summary = {'generatedAt': datetime.now(timezone.utc).isoformat(), 'preview': BASE, 'isolation': {'allAPIsInterceptedBeforeNavigate': True, 'externalRequestsInterceptedBeforeNavigate': True, 'serviceWorkersBlocked': True, 'webSocketsBlocked': True, 'realAuthentication': False, 'liveDatabaseWrites': 0, 'liveAPICallsForwarded': 0, 'sharingLinksOpened': 0, 'serverStartOrRestart': False, 'myBrowserUsed': False}, 'counts': {'cases': len(results), 'passed': sum(result['passed'] for result in results), 'failed': sum(not result['passed'] for result in results), 'assertions': sum(result['assertionCount'] for result in results), 'apiCalls': sum(result['apiCallCount'] for result in results), 'syntheticMutations': sum(result['syntheticMutationCount'] for result in results), 'pageErrors': sum(len(result['pageErrors']) for result in results), 'horizontalOverflowFailures': sum(measurement['document'] > measurement['viewport'] for result in results for measurement in result['horizontalOverflow'])}, 'script': str(Path(__file__).resolve()), 'artifactRoot': str(ROOT), 'results': results}
    summary['log'] = str(ROOT / 'final.log')
    summary['visualReviewPaths'] = [str(ROOT / 'before-published-390/beforepublished390.png'), str(ROOT / 'after-save-390/afterprefs390.png')]
    (ROOT / 'evidence.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')
    print('SUMMARY ' + json.dumps(summary['counts']), flush=True)
    return 1 if summary['counts']['failed'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
