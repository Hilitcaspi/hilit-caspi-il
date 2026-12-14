# Click Map UI regression QA. Run a resident local preview on port 3000, then:
# python3 scripts/qa-click-map.py
# Requires Python Playwright and /usr/bin/chromium. ALL API calls are mocked;
# external network requests are blocked. Uses synthetic profiles only.
import json, time, re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path('/tmp/click-map-ui-qa')
ROOT.mkdir(parents=True,exist_ok=True)
TOKEN='a'*64
NOW=1797266400000
PROFILE_CONTEXT={'facts':[{'key':'age','label':'גיל','value':'34'},{'key':'city','label':'מקום מגורים','value':'תל אביב'}],'dna':{'code':'anchor','label':'העוגן היציב','subtitle':'יציבות, נאמנות, ביטחון'},'knownAnswers':{'pace':'קצב הדרגתי','family':'אין ילדים; פתיחות לילדים בעתיד','distance':'העדפה לקרבת מגורים'}}
DOC={
 'intro':'נועם, היה לי נעים להכיר אותך. ריכזתי את מה שלמדתי כדי שנוכל לדייק יחד.',
 'relationship':'קשר רציני שיש בו שיחה, זמן משותף וחום.',
 'priorities':[{'title':'שיחה פתוחה','detail':'אפשר לדבר גם אחרי אי־הבנה.','source':'said'}],
 'flexibility':[{'title':'שגרה שונה','detail':'אפשר לבחון פעילויות שונות כשיש זמן משותף.','source':'said'}],
 'watchFor':[{'title':'קצב משותף','detail':'נרצה לברר מה נעים לשני הצדדים.','source':'impression'}],
 'openQuestions':['מה זמן הנסיעה שנוח לך בפועל?'],
 'compass':[{'area':area,'summary':summary,'kind':kind,'source':source} for area,summary,kind,source in [
 ('direction','קשר רציני','anchor','said'),('communication','שיחה פתוחה','anchor','said'),('routine','זמן משותף','flexible','said'),('family','עוד נברר','clarify','open'),('lifestyle','נברר את השגרה','clarify','open'),('distance','זמן נסיעה','clarify','open')]]}

def payload(data): return {'result':{'data':{'json':data}}}
def err(code='CONFLICT'):
 return {'error':{'json':{'message':'המפה השתנתה','code':-32009,'data':{'code':code,'httpStatus':409}}}}
results=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
 for width in [320,390,1280]:
  for scenario in ['published','prep','editor','stale','invalid']:
   print('START',width,scenario,flush=True)
   state={'doc':json.loads(json.dumps(DOC)),'revision':1,'publishedRevision':1,'published':DOC,'response':None,'preparation':None,'link':False}
   calls=[];errors=[];blocked=[]
   context=browser.new_context(viewport={'width':width,'height':900},device_scale_factor=1)
   page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
   def route_handler(route):
    req=route.request;url=req.url
    if '/api/' in url:
     if '/api/trpc/' not in url:
      calls.append({'path':url.split('/api/',1)[1],'method':req.method});route.fulfill(status=200,content_type='application/json',body='{}');return
     names=url.split('/api/trpc/',1)[1].split('?')[0].split(',');batch='batch=1' in url
     inp={}
     if req.post_data:
      try:inp=json.loads(req.post_data)
      except:pass
     else:
      from urllib.parse import parse_qs,urlsplit
      try:inp=json.loads(parse_qs(urlsplit(url).query).get('input',['{}'])[0])
      except:pass
     outputs=[]
     for i,name in enumerate(names):
      body=inp.get(str(i),{}) if batch else inp
      data=body.get('json',{}) if isinstance(body,dict) else {}
      calls.append({'path':name,'method':req.method,'input':data})
      if name=='auth.me':out=payload({'id':99,'role':'admin','name':'צוות בדיקה','email':'team@example.test'})
      elif name=='clickMap.get':out=payload({'profile':{'id':1,'firstName':'נועם','gender':'male','phone':'0501234567'},'profileContext':PROFILE_CONTEXT,'draft':state['doc'],'revision':state['revision'],'published':state['published'],'publishedRevision':state['publishedRevision'],'publishedAt':NOW,'preparation':state['preparation'],'response':state['response'],'link':{'active':state['link'],'expiresAt':NOW+7776000000,'url':'https://hilitcaspi.com/click-map#'+TOKEN if state['link'] else None}})
      elif name=='clickMap.open':
       if scenario=='invalid':out=err('NOT_FOUND')
       else:out=payload({'profile':{'firstName':'נועם','gender':'male'},'profileContext':PROFILE_CONTEXT,'published':None if scenario=='prep' else state['published'],'publishedRevision':None if scenario=='prep' else state['publishedRevision'],'publishedAt':NOW,'preparation':state['preparation'],'response':state['response'],'expiresAt':NOW+7776000000})
      elif name=='clickMap.save':
       state['doc']=data['document'];state['revision']+=1;out=payload({'revision':state['revision']})
      elif name in ['clickMap.publish','clickMap.createLink']:
       state['link']=True
       if name=='clickMap.publish':state['published']=state['doc'];state['publishedRevision']=state['revision']
       out=payload({'token':TOKEN,'expiresAt':NOW+7776000000,'revision':state['revision']})
      elif name=='clickMap.revoke':state['link']=False;out=payload({'revoked':True})
      elif name=='clickMap.savePreparation':state['preparation']={'answers':{**(state['preparation']['answers'] if state['preparation'] else {}),**data['answers']},'updatedAt':NOW+len(calls)};out=payload({'saved':True,'updatedAt':state['preparation']['updatedAt']})
      elif name=='clickMap.respond':
       if scenario=='stale':out=err()
       else:state['response']={**data['response'],'revision':data['publishedRevision'],'updatedAt':NOW};out=payload({'saved':True})
      else:out=payload(None)
      outputs.append(out)
     route.fulfill(status=200,content_type='application/json',body=json.dumps(outputs if batch else outputs[0],ensure_ascii=False));return
    if not url.startswith('http://127.0.0.1:3000'):
     blocked.append(url.split('?')[0]);route.abort();return
    route.continue_()
   context.route('**/*',route_handler)
   target='/crm/click-map/1' if scenario=='editor' else '/click-map#'+TOKEN
   page.goto('http://127.0.0.1:3000'+target,wait_until='networkidle')
   if scenario=='invalid':page.get_by_role('heading',name='הקישור לא זמין כרגע').wait_for()
   elif scenario=='editor':
    page.get_by_role('heading',name='מפת הקליק · נועם').wait_for()
    page.get_by_label('הפתיחה מהילית').fill('טיוטה חדשה לבדיקה')
    assert page.get_by_role('button',name='פרסום עדכון למפה',exact=True).is_disabled()
    page.get_by_role('button',name='שמירת טיוטה',exact=True).click()
    page.get_by_text('טיוטה 2 נשמרה.',exact=False).wait_for()
    page.get_by_role('button',name='תצוגה מקדימה',exact=True).click()
    page.get_by_role('article',name='מפת הקליק האישית').wait_for()
    page.get_by_role('button',name='פרסום עדכון למפה',exact=True).click()
    page.get_by_role('button',name='אישור פרסום המפה',exact=True).click()
    page.get_by_label('הקישור האישי · לאדם המתאים בלבד',exact=False).wait_for()
    assert page.get_by_label('הקישור האישי · לאדם המתאים בלבד',exact=False).input_value().endswith('#'+TOKEN)
    page.get_by_role('button',name='ביטול הקישור הקיים',exact=True).click()
    page.get_by_role('button',name='אישור ביטול הקישור',exact=True).click()
    page.get_by_text('הקישור האישי בוטל.',exact=False).wait_for()
   elif scenario=='prep':
    page.get_by_role('heading',name='כאן נבנה יחד את מפת הקליק שלך').wait_for()
    page.get_by_role('button',name='שמירת התשובות',exact=True).wait_for()
    assert not any(c['path']=='clickMap.savePreparation' for c in calls) # profile prefills need explicit save
    page.get_by_label('איזו זוגיות חשוב לך לבנות עכשיו?',exact=False).fill('קשר עם זמן משותף')
    page.get_by_role('button',name='שמירת התשובות',exact=True).click()
    page.get_by_text('התשובות נשמרו.',exact=False).wait_for()
    assert not any(c['path'] in ['clickMap.publish','clickMap.respond'] for c in calls)
   else:
    page.get_by_role('article',name='מפת הקליק האישית').wait_for()
    assert not any(c['path']=='clickMap.respond' for c in calls)
    page.get_by_role('radio',name='יש משהו לתקן',exact=True).check()
    assert page.get_by_role('button',name='שמירת תגובה לגרסה 1',exact=True).is_disabled()
    page.get_by_label('מה נרצה לתקן או לברר?',exact=True).fill('חשוב לי לדייק את זמן הנסיעה')
    page.get_by_role('button',name='שמירת תגובה לגרסה 1',exact=True).click()
    if scenario=='stale':
     page.get_by_text('פורסמה גרסה חדשה מאז פתיחת העמוד.',exact=False).wait_for()
     assert page.locator('section[aria-label="תגובה למפה"] textarea').input_value()=='חשוב לי לדייק את זמן הנסיעה'
    else:page.get_by_text('התגובה נשמרה לגרסה 1.',exact=False).wait_for()
   page.wait_for_load_state('networkidle')
   page.wait_for_timeout(300)
   assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'),f'overflow {width} {scenario}'
   assert not errors,errors
   assert not any(c['path'] not in ['auth.me'] and not c['path'].startswith('clickMap.') for c in calls),calls
   assert all(c['method']=='POST' for c in calls if c['path']=='clickMap.open')
   assert page.locator('meta[name="robots"]').get_attribute('content').startswith('noindex')
   if width==390 and scenario in ['published','prep','editor']:page.screenshot(path=str(ROOT/f'qa-{scenario}-390.png'),full_page=True)
   results.append({'width':width,'scenario':scenario,'passed':True,'apiCalls':len(calls),'unexpectedTracking':False,'errors':errors})
   print('PASS',width,scenario,flush=True);context.close()
 browser.close()
(ROOT/'ui-qa-evidence.json').write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n')

# Privacy-boundary and fragment-identity regressions.
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path('/tmp/click-map-ui-qa')
ROOT.mkdir(parents=True,exist_ok=True)
A='a'*64; B='b'*64
NOW=1797266400000
out=[]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
 for width in [390,1280]:
  c=b.new_context(viewport={'width':width,'height':850});pg=c.new_page();calls=[];errs=[]
  pg.on('pageerror',lambda e:errs.append(str(e)))
  def handler(route):
   req=route.request;url=req.url
   if '/api/trpc/' in url:
    names=url.split('/api/trpc/')[1].split('?')[0].split(',');bat='batch=1' in url
    if req.post_data:data=json.loads(req.post_data)
    else:data={}
    ret=[]
    for i,name in enumerate(names):
     inp=data.get(str(i),{}) if bat else data;inp=inp.get('json',{})
     calls.append({'name':name,'input':inp})
     if name=='clickMap.open':
      person='רוני' if inp['token']==B else 'נועם'
      doc={'intro':person+', הנה מה שלמדתי בשיחה שלנו.','relationship':'קשר עם '+person,'priorities':[{'title':'זמן משותף','detail':'חשוב בחיפוש','source':'said'}],'flexibility':[],'watchFor':[],'openQuestions':[],'compass':[]}
      val={'profile':{'firstName':person,'gender':'female'},'published':doc,'publishedRevision':1,'publishedAt':NOW,'preparation':None,'response':None,'expiresAt':NOW+7776000000}
     elif name=='clickMap.respond':val={'saved':True}
     else:val=None
     ret.append({'result':{'data':{'json':val}}})
    route.fulfill(status=200,content_type='application/json',body=json.dumps(ret if bat else ret[0]));return
   if '/api/' in url:route.fulfill(status=200,content_type='application/json',body='{}');return
   if not url.startswith('http://127.0.0.1:3000'):route.abort();return
   route.continue_()
  c.route('**/*',handler)
  pg.goto('http://127.0.0.1:3000/personal-matchmaking',wait_until='networkidle')
  pg.evaluate("window.publicDocumentMarker=1; history.pushState({}, '', '/click-map#"+A+"')")
  pg.get_by_role('article',name='מפת הקליק האישית').wait_for()
  assert pg.evaluate('window.publicDocumentMarker') is None
  assert pg.locator('script[src*="googletagmanager"],script[src*="umami"],script[src*="debug-collector"]').count()==0
  assert pg.locator('meta[name="referrer"]').count()>0
  assert all(x.get_attribute('content')=='no-referrer' for x in pg.locator('meta[name="referrer"]').all())
  pg.get_by_role('radio',name='יש משהו לתקן',exact=True).check()
  pg.locator('section[aria-label="תגובה למפה"] textarea').fill('תגובה למפה הקודמת')
  pg.evaluate("window.location.hash='"+B+"'")
  pg.get_by_text('רוני, הנה מה שלמדתי בשיחה שלנו.',exact=True).wait_for()
  assert pg.get_by_text('נועם, הנה מה שלמדתי בשיחה שלנו.',exact=True).count()==0
  assert pg.locator('section[aria-label="תגובה למפה"] textarea').input_value()==''
  assert not pg.get_by_role('radio',name='יש משהו לתקן',exact=True).is_checked()
  pg.get_by_role('radio',name='זה מדויק לי',exact=True).check()
  pg.get_by_role('button',name='שמירת תגובה לגרסה 1',exact=True).click()
  pg.get_by_text('התגובה נשמרה לגרסה 1.',exact=False).wait_for()
  assert [x for x in calls if x['name']=='clickMap.respond'][-1]['input']['token']==B
  assert not errs,errs
  assert pg.evaluate('document.documentElement.scrollWidth <= innerWidth')
  out.append({'width':width,'publicToPrivateReload':True,'fragmentIdentityReset':True,'responseUsesCurrentBearer':True,'errors':errs})
  print('PASS navigation + identity',width,flush=True);c.close()
 b.close()
(ROOT/'navigation-evidence.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
