"""Current Click Map followup QA. Real React, all APIs mocked, no live writes/sends."""
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path('/tmp/click-map-followup-ui-qa')
ROOT.mkdir(parents=True, exist_ok=True)
TOKEN = 'a' * 64
URL = 'https://hilitcaspi.com/click-map#' + TOKEN
NOW = 1797266400000
DOC = {'intro': 'נועם, ריכזתי את מה שלמדנו בפגישה.', 'relationship': 'קשר עם שיחה פתוחה וזמן משותף.', 'priorities': [{'title': 'שיחה פתוחה', 'detail': 'תקשורת נעימה', 'source': 'said'}], 'flexibility': [], 'watchFor': [], 'openQuestions': ['מה זמן הנסיעה המעשי לך?'], 'compass': []}
CONTEXT = {'facts': [{'key': 'age', 'label': 'גיל', 'value': '34'}, {'key': 'city', 'label': 'מקום מגורים', 'value': 'תל אביב'}], 'dna': {'code': 'anchor', 'label': 'העוגן היציב', 'subtitle': 'יציבות, נאמנות, ביטחון'}, 'knownAnswers': {'pace': 'קצב הדרגתי', 'family': 'אין ילדים כרגע; פתיחות לילדים בעתיד', 'distance': 'העדפה לקרבת מגורים'}}
def ok(data): return {'result': {'data': {'json': data}}}
def failure(code): return {'error': {'json': {'message': 'המצב השתנה', 'code': -32009, 'data': {'code': code, 'httpStatus': 409}}}}
results = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [320, 390, 1280]:
        for scenario in ['contribution', 'contribution-conflict', 'prep-download', 'sharing']:
            print('START', width, scenario, flush=True)
            state = {'answers': {'relationship': 'תשובה שכבר נשמרה', 'futureVision': 'יום רגיל עם זמן לשיחה', 'additions': 'נקודה מקורית במילים שלי'}, 'updatedAt': NOW, 'published': scenario != 'prep-download'}
            calls, errors = [], []
            context = browser.new_context(viewport={'width': width, 'height': 900}, accept_downloads=True)
            page = context.new_page()
            page.set_default_timeout(8000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            def handle(route):
                request = route.request
                url = request.url
                if '/api/trpc/' in url:
                    names = url.split('/api/trpc/')[1].split('?')[0].split(',')
                    batch = 'batch=1' in url
                    if request.post_data:
                        inputs = json.loads(request.post_data)
                    else:
                        inputs = json.loads(parse_qs(urlsplit(url).query).get('input', ['{}'])[0])
                    outputs = []
                    for index, name in enumerate(names):
                        data = inputs.get(str(index), {}) if batch else inputs
                        data = data.get('json', {})
                        calls.append({'name': name, 'data': data, 'method': request.method})
                        saved = {'answers': state['answers'], 'updatedAt': state['updatedAt']}
                        if name == 'auth.me': out = ok({'id': 99, 'role': 'admin', 'name': 'צוות בדיקה', 'email': 'team@example.test'})
                        elif name == 'clickMap.get': out = ok({'profile': {'id': 1, 'firstName': 'נועם', 'gender': 'male', 'phone': '0501234567'}, 'profileContext': CONTEXT, 'draft': DOC, 'revision': 1, 'published': DOC, 'publishedRevision': 1, 'publishedAt': NOW, 'preparation': saved, 'response': None, 'link': {'active': True, 'expiresAt': NOW + 7776000000, 'url': URL}})
                        elif name == 'clickMap.open': out = ok({'profile': {'firstName': 'נועם', 'gender': 'male'}, 'profileContext': CONTEXT, 'published': DOC if state['published'] else None, 'publishedRevision': 1 if state['published'] else None, 'publishedAt': NOW if state['published'] else None, 'preparation': saved, 'response': None, 'expiresAt': NOW + 7776000000})
                        elif name == 'clickMap.savePreparation':
                            if scenario == 'contribution-conflict': out = failure('CONFLICT')
                            else:
                                assert data['expectedUpdatedAt'] == state['updatedAt']
                                state['answers'] = {**state['answers'], **data['answers']}
                                state['updatedAt'] += 1
                                out = ok({'saved': True, 'updatedAt': state['updatedAt']})
                        else: out = ok(None)
                        outputs.append(out)
                    route.fulfill(status=200, content_type='application/json', body=json.dumps(outputs if batch else outputs[0], ensure_ascii=False))
                elif '/api/' in url:
                    route.fulfill(status=200, content_type='application/json', body='{}')
                elif not url.startswith('http://127.0.0.1:3000'):
                    route.abort()
                else: route.continue_()
            context.route('**/*', handle)
            page.goto('http://127.0.0.1:3000' + ('/crm/click-map/1' if scenario == 'sharing' else '/click-map#' + TOKEN), wait_until='networkidle')
            if scenario.startswith('contribution'):
                page.get_by_role('article', name='מפת הקליק האישית').wait_for()
                assert page.get_by_role('heading', name='כמה מילים לפני הפגישה').count() == 0
                field = page.get_by_label('הנקודות שלך במפה · במילים שלך', exact=False)
                assert field.input_value() == 'נקודה מקורית במילים שלי'
                field.fill('תוספת חדשה שחשוב לי שתיכנס למפה')
                page.get_by_role('button', name='שמירת הנקודות והתרגולים', exact=True).click()
                writes = [call for call in calls if call['name'] == 'clickMap.savePreparation']
                if scenario == 'contribution-conflict':
                    page.get_by_role('alert').wait_for()
                    assert field.input_value() == 'תוספת חדשה שחשוב לי שתיכנס למפה'
                    assert page.get_by_role('button', name='שמירת הנקודות והתרגולים', exact=True).is_disabled()
                else:
                    page.get_by_text('הנקודות שלך נשמרו לצד המפה במילים שלך.', exact=False).wait_for()
                    assert state['answers']['relationship'] == 'תשובה שכבר נשמרה'
                    assert state['answers']['futureVision'] == 'יום רגיל עם זמן לשיחה'
                    assert writes[-1]['data']['answers'] == {'additions': 'תוספת חדשה שחשוב לי שתיכנס למפה'}
                    assert page.get_by_role('article', name='מפת הקליק האישית').get_by_text('תוספת חדשה שחשוב לי שתיכנס למפה', exact=True).count() == 1
                    field.fill('')
                    page.get_by_role('button', name='שמירת הנקודות והתרגולים', exact=True).click()
                    page.get_by_text('הנקודות שלך נשמרו לצד המפה במילים שלך.', exact=False).wait_for()
                    page.wait_for_timeout(100)
                    assert state['answers']['additions'] == ''
                    assert state['answers']['relationship'] == 'תשובה שכבר נשמרה'
            elif scenario == 'prep-download':
                page.get_by_role('heading', name='כאן נבנה יחד את מפת הקליק שלך').wait_for()
                page.get_by_text('העוגן היציב', exact=True).wait_for()
                with page.expect_download() as download:
                    page.get_by_role('button', name='הורדת דף עבודה', exact=True).click()
                path = ROOT / ('personal-worksheet-' + str(width) + '.docx')
                download.value.save_as(path)
                assert path.read_bytes().startswith(b'PK')
                assert not any(call['name'] == 'clickMap.savePreparation' for call in calls)
            else:
                before = page.get_by_role('link', name='WhatsApp לפני הפגישה', exact=True)
                after = page.get_by_role('link', name='WhatsApp המפה אחרי הפגישה', exact=True)
                for link in [before, after]:
                    address = urlsplit(link.get_attribute('href'))
                    assert address.netloc == 'wa.me' and address.path == '/972501234567'
                    assert URL in parse_qs(address.query)['text'][0]
                    assert link.get_attribute('rel') == 'noopener noreferrer'
                    assert link.get_attribute('referrerpolicy') == 'no-referrer'
                before_text = parse_qs(urlsplit(before.get_attribute('href')).query)['text'][0]
                after_text = parse_qs(urlsplit(after.get_attribute('href')).query)['text'][0]
                assert 'איזו זוגיות חשוב לך לבנות עכשיו?' not in before_text
                assert 'מה זמן הנסיעה המעשי לך?' in after_text
                assert 'לקראת הפגישה' not in after_text
                assert not any(call['name'] in ['clickMap.publish', 'clickMap.createLink', 'clickMap.save'] for call in calls)
            page.wait_for_load_state('networkidle')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert not errors, errors
            assert all(call['method'] == 'POST' for call in calls if call['name'] == 'clickMap.open')
            assert all(call['name'] == 'auth.me' or call['name'].startswith('clickMap.') for call in calls)
            if width == 390 and scenario in ['contribution', 'prep-download', 'sharing']:
                page.screenshot(path=str(ROOT / (scenario + '-390.png')), full_page=True)
            results.append({'width': width, 'scenario': scenario, 'passed': True, 'errors': errors, 'mockedAllAPIs': True})
            print('PASS', width, scenario, flush=True)
            context.close()
    browser.close()
(ROOT / 'evidence.json').write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')
