"""Real React Click Map refinement QA; every API/photo mocked, no live writes/sends."""
import copy, json, zipfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path('/tmp/click-map-refinement-ui-qa')
ROOT.mkdir(parents=True, exist_ok=True)
TOKEN = 'a' * 64
NOW = 1797328800000
DOC = {'intro': 'סיכום פגישת בדיקה סינתטית', 'relationship': 'קשר עם שיחה וזמן משותף', 'priorities': [{'title': 'שיחה פתוחה', 'detail': 'זמן לשיחה גם בשגרה', 'source': 'said'}], 'flexibility': [], 'watchFor': [], 'openQuestions': ['איזה מרחק נסיעה מתאים לך?', 'מה חשוב לך בקצב ההיכרות?'], 'compass': []}
CONTEXT = {'photoUrl': 'https://profile.example.test/portrait.png', 'facts': [{'key': 'age', 'label': 'גיל', 'value': '34'}, {'key': 'city', 'label': 'עיר מגורים', 'value': 'תל אביב'}, {'key': 'about', 'label': 'עליי', 'value': 'תיאור סינתטי לבדיקת הפירוט'}], 'dna': {'code': 'anchor', 'label': 'העוגן היציב', 'subtitle': 'יציבות, נאמנות, ביטחון'}, 'knownAnswers': {}}
def ok(data): return {'result': {'data': {'json': data}}}
def fail(code): return {'error': {'json': {'message': 'המצב השתנה', 'code': -32009, 'data': {'code': code, 'httpStatus': 409}}}}
results=[]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [320,390,1280]:
        for scenario in ['edit-save-reload','edit-conflict','before-save','cross-form-cas','export-print','stale','staff']:
            print('START',width,scenario,flush=True)
            state={'answers': {'strength': 'חוזקה שמורה לבדיקה', 'additions': 'תוספת שמורה לבדיקה'}, 'updatedAt':NOW, 'refinement':None, 'published':scenario!='before-save'}
            if scenario=='before-save': state['answers']={}
            if scenario in ['export-print','stale','staff']:
                modified=copy.deepcopy(DOC);modified['relationship']='הזוגיות בניסוח האישי שנשמר'
                state['refinement']={'baseRevision':0 if scenario=='stale' else 1,'document':modified,'openAnswers':[{'question':DOC['openQuestions'][0],'answer':'עד ארבעים דקות נסיעה'},{'question':DOC['openQuestions'][1],'answer':'פגישה שבועית בקצב נעים'}],'updatedAt':NOW}
            calls=[];errors=[]; blocked=[]
            context=browser.new_context(viewport={'width':width,'height':900},accept_downloads=True)
            context.add_init_script("window.print=()=>{window.__printCalled=true};")
            page=context.new_page();page.set_default_timeout(10000)
            page.on('pageerror',lambda error:errors.append(str(error)))
            def handle(route):
                request=route.request;url=request.url
                if '/api/trpc/' in url:
                    names=url.split('/api/trpc/')[1].split('?')[0].split(',');batch='batch=1' in url
                    inputs=json.loads(request.post_data) if request.post_data else json.loads(parse_qs(urlsplit(url).query).get('input',['{}'])[0]);outputs=[]
                    for index,name in enumerate(names):
                        data=(inputs.get(str(index),{}) if batch else inputs).get('json',{})
                        calls.append({'name':name,'data':data,'method':request.method})
                        prep={'answers':state['answers'],'updatedAt':state['updatedAt']}
                        public={'profile':{'firstName':'נועם בדיקה','gender':'male'},'profileContext':CONTEXT if scenario!='before-save' else {'facts':[],'dna':None,'knownAnswers':{},'photoUrl':None},'published':DOC if state['published'] else None,'publishedRevision':1 if state['published'] else None,'publishedAt':NOW if state['published'] else None,'preparation':prep,'refinement':state['refinement'],'response':None,'expiresAt':NOW+7776000000}
                        if name=='auth.me':out=ok({'id':99,'role':'admin','name':'צוות בדיקה','email':'team@example.test'})
                        elif name=='clickMap.open':out=ok(public)
                        elif name=='clickMap.get':out=ok({**public,'profile':{**public['profile'],'id':1,'phone':'0501234567'},'draft':DOC,'revision':1,'link':{'active':True,'expiresAt':NOW+7776000000,'url':'https://hilitcaspi.com/click-map#'+TOKEN}})
                        elif name=='clickMap.saveRefinement':
                            if scenario=='edit-conflict':out=fail('CONFLICT')
                            else:
                                assert data['expectedUpdatedAt']==state['updatedAt'],(data,state)
                                assert data['publishedRevision']==1
                                state['updatedAt']+=1
                                state['refinement']={'baseRevision':1,'document':data['document'],'openAnswers':data['openAnswers'],'updatedAt':state['updatedAt']}
                                out=ok({'saved':True,'updatedAt':state['updatedAt']})
                        elif name=='clickMap.savePreparation':
                            assert data['expectedUpdatedAt']==state['updatedAt'],(data,state)
                            state['answers']={**state['answers'],**data['answers']};state['updatedAt']+=1
                            out=ok({'saved':True,'updatedAt':state['updatedAt']})
                        else:out=ok(None)
                        outputs.append(out)
                    route.fulfill(status=200,content_type='application/json',body=json.dumps(outputs if batch else outputs[0],ensure_ascii=False))
                elif url.startswith('https://profile.example.test/'):
                    # Tiny synthetic avatar fixture, never an actual customer's photo.
                    route.fulfill(status=200,content_type='image/svg+xml',body='<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#c5b3db"/><circle cx="48" cy="32" r="17" fill="#f3eef8"/><path d="M15 96Q15 53 48 53Q81 53 81 96" fill="#f3eef8"/></svg>')
                elif '/api/' in url:route.fulfill(status=200,content_type='application/json',body='{}')
                elif not url.startswith('http://127.0.0.1:3000'):blocked.append(url);route.abort()
                else:route.continue_()
            context.route('**/*',handle)
            page.goto('http://127.0.0.1:3000'+('/crm/click-map/1' if scenario=='staff' else '/click-map#'+TOKEN),wait_until='networkidle')
            if scenario.startswith('edit'):
                page.get_by_role('button',name='עריכה ודיוק המפה',exact=True).click()
                page.get_by_label('הזוגיות שחשוב לי לבנות',exact=True).fill('קשר יציב עם מרחב אישי בניסוח שלי')
                question=page.get_by_label(DOC['openQuestions'][0],exact=True);question.fill('נסיעה של עד חצי שעה')
                assert page.get_by_role('button',name='הורדת המפה (Word)',exact=True).is_disabled()
                page.get_by_role('button',name='שמירת הדיוקים והתשובות',exact=True).click()
                if scenario=='edit-conflict':
                    page.get_by_role('alert').wait_for();assert question.input_value()=='נסיעה של עד חצי שעה'
                    assert page.get_by_role('button',name='שמירת הדיוקים והתשובות',exact=True).is_disabled()
                    assert len([c for c in calls if c['name']=='clickMap.saveRefinement'])==1
                else:
                    page.get_by_text('הדיוקים והתשובות שלך נשמרו במפה ומופיעים גם אצל הילית.',exact=False).wait_for()
                    assert state['answers']['strength']=='חוזקה שמורה לבדיקה'
                    page.reload(wait_until='networkidle')
                    page.get_by_role('button',name='עריכה ודיוק המפה',exact=True).wait_for()
                    assert page.get_by_label(DOC['openQuestions'][0],exact=True).input_value()=='נסיעה של עד חצי שעה'
                    assert page.get_by_role('article',name='מפת הקליק האישית').first.get_by_text('קשר יציב עם מרחב אישי בניסוח שלי',exact=True).count()==1
                    page.get_by_label(DOC['openQuestions'][0],exact=True).fill('')
                    page.get_by_role('button',name='שמירת הדיוקים והתשובות',exact=True).click()
                    page.get_by_text('הדיוקים והתשובות שלך נשמרו במפה ומופיעים גם אצל הילית.',exact=False).wait_for()
                    assert state['refinement']['openAnswers'][0]['answer']==''
            elif scenario=='before-save':
                page.get_by_text('אם עדיין אין לך פרופיל במאגר',exact=False).first.wait_for()
                field=page.locator('textarea[aria-describedby="hint-relationship"]');field.fill('זוגיות עם נוכחות ושיחה')
                page.get_by_role('button',name='שמירת התשובות',exact=True).click()
                page.get_by_text('התשובות נשמרו.',exact=False).wait_for()
                page.reload(wait_until='networkidle')
                page.get_by_text('התשובות שכבר נתת',exact=False).click()
                assert page.locator('textarea[aria-describedby="hint-relationship"]').input_value()=='זוגיות עם נוכחות ושיחה'
            elif scenario=='cross-form-cas':
                question=page.get_by_label(DOC['openQuestions'][0],exact=True);question.fill('חצי שעה')
                page.get_by_role('button',name='שמירת הדיוקים והתשובות',exact=True).click()
                page.get_by_text('הדיוקים והתשובות שלך נשמרו במפה',exact=False).wait_for()
                addition=page.get_by_label('הנקודות שלך במפה · במילים שלך',exact=False);addition.fill('התוספת החדשה שלי')
                page.get_by_role('button',name='שמירת הנקודות והתרגולים',exact=True).click()
                page.get_by_text('הנקודות שלך נשמרו לצד המפה',exact=False).wait_for()
                question.fill('ארבעים דקות')
                page.get_by_role('button',name='שמירת הדיוקים והתשובות',exact=True).click()
                page.get_by_text('הדיוקים והתשובות שלך נשמרו במפה',exact=False).wait_for()
                assert state['answers']['additions']=='התוספת החדשה שלי'
                assert state['refinement']['openAnswers'][0]['answer']=='ארבעים דקות'
                assert [c['data']['expectedUpdatedAt'] for c in calls if c['name'] in ['clickMap.savePreparation','clickMap.saveRefinement']]==[NOW,NOW+1,NOW+2]
            elif scenario=='export-print':
                with page.expect_download() as event:page.get_by_role('button',name='הורדת המפה (Word)',exact=True).click()
                path=ROOT/f'map-{width}.docx';event.value.save_as(path)
                with zipfile.ZipFile(path) as z:xml=z.read('word/document.xml').decode()
                for text in ['הזוגיות בניסוח האישי שנשמר','עד ארבעים דקות נסיעה','פגישה שבועית בקצב נעים','חוזקה שמורה לבדיקה','תוספת שמורה לבדיקה','העוגן היציב']:assert text in xml,text
                assert TOKEN not in xml
                page.get_by_role('button',name='הדפסה או שמירה כ-PDF',exact=True).click()
                page.locator('iframe[title="תוצר מפת קליק להדפסה"]').wait_for(state='attached')
                frame=next(f for f in page.frames if f.parent_frame is not None)
                frame.wait_for_function('window.__printCalled === true')
                html=frame.content();assert TOKEN not in html;assert 'srcdoc' in frame.url or frame.url=='about:blank';assert '<textarea' not in html
                for text in ['הזוגיות בניסוח האישי שנשמר','עד ארבעים דקות נסיעה','חוזקה שמורה לבדיקה']:assert text in html
                if width==390:
                    # A tall element screenshot inside a tiny frame can capture its
                    # parent page outside frame bounds. Render the exact srcdoc alone.
                    preview=context.new_page()
                    preview.set_viewport_size({'width':794,'height':1123})
                    preview.set_content(html,wait_until='networkidle')
                    preview.pdf(path=str(ROOT/'print-product.pdf'),format='A4',print_background=True)
                    preview.screenshot(path=str(ROOT/'print-product-390.png'),full_page=True)
                    preview.close()
                assert not any(c['name'] in ['clickMap.savePreparation','clickMap.saveRefinement'] for c in calls)
            elif scenario=='stale':
                page.get_by_text('הילית פרסמה גרסה חדשה.',exact=False).wait_for()
                assert page.get_by_role('article',name='מפת הקליק האישית').filter(has_text=DOC['relationship']).count()>=1
                assert page.get_by_label(DOC['openQuestions'][0],exact=True).input_value()=='עד ארבעים דקות נסיעה'
            else:
                page.get_by_role('region',name='הגרסה האישית השמורה לצוות',exact=True).wait_for()
                assert not any(c['name'] in ['clickMap.save','clickMap.publish','clickMap.createLink'] for c in calls)
            if scenario not in ['before-save','staff']:
                photo=page.get_by_role('img',name='תמונת הפרופיל של נועם בדיקה',exact=True)
                assert photo.get_attribute('referrerpolicy')=='no-referrer'
                assert page.get_by_role('region',name='מה כבר ידוע מהפרופיל שלך').evaluate('(e)=>e.getBoundingClientRect().top')<page.get_by_role('region',name='הורדת התוצר והדפסה').evaluate('(e)=>e.getBoundingClientRect().top')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(width,scenario)
            assert not errors,errors
            assert all(c['method']=='POST' for c in calls if c['name']=='clickMap.open')
            assert all(urlsplit(url).hostname in ['fonts.googleapis.com','fonts.gstatic.com'] for url in blocked),blocked
            if width==390 and scenario in ['edit-save-reload','before-save','staff']:page.screenshot(path=str(ROOT/f'{scenario}-390.png'),full_page=True)
            results.append({'width':width,'scenario':scenario,'passed':True,'errors':errors,'allAPIsMocked':True})
            print('PASS',width,scenario,flush=True);context.close()
    browser.close()
(ROOT/'evidence.json').write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n')
