import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { lifecycleMarketingSettings, lifecycleRunClaims, emailLog } from "../drizzle/schema";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import { OUTAGE_RECOVERY_ENDS_AT } from "../shared/outageRecovery";
vi.mock("./db", () => ({ getDb: vi.fn(() => { throw new Error("live DB forbidden"); }) }));
vi.mock("../shared/growApiSecurity", () => ({ GROW_API_CHECKOUT_SUSPENDED: false }));
vi.mock("./outageRecovery", async importOriginal => ({ ...(await importOriginal<any>()),
  readOutageLaunchApproval: vi.fn(), readOutagePromotion: vi.fn() }));
import { readOutageLaunchApproval, readOutagePromotion, OUTAGE_LAUNCH_SETTING, OUTAGE_LAUNCH_APPROVAL_KEY } from "./outageRecovery";
import { outageRecoveryClaimKeys, qualifiedOutageMetadata } from "./outageRecoveryCampaign";
import { OUTAGE_WEEK_APPROVAL_KEY, OUTAGE_WEEK_AUTHORIZATION_AT, OUTAGE_WEEK_CAMPAIGN, OUTAGE_WEEK_PRODUCT,
  outageWeekPayloadSchema, outageWeekMetadataSchema, outageRecoveryWeekAudienceHash, outageRecoveryWeekPayloadHash,
  outageRecoveryWeekNativeContentHash, approveOutageRecoveryWeek, stageOutageRecoveryWeek, readOutageRecoveryWeekGate,
  createOutageRecoveryWeekLiveAdapters, runOutageRecoveryWeek, qualifiedOutageWeekMetadata,
  verifyOutageWeekSources, verifyOutageWeekChannelConsent, isOutageWeekSmsHour, type OutageWeekPayload,
  type OutageWeekCandidate } from "./outageRecoveryWeek";
import { buildOutageRecoveryWeekNewsletter, buildOutageRecoveryWeekSms, outageRecoveryWeekOfferUrl } from "./outageRecoveryWeekContent";
import { dnaEmailConsentKey } from "./dnaEmailConsent";
const now = OUTAGE_WEEK_AUTHORIZATION_AT + 60000, cutoff = now - 1000, uid = "existing-native-owner";
const email = "local-recipient@local-domain.co.il";
const historical = { payloadHash: "a".repeat(64), startedAt: now - 3600000, payload: { taskUid: uid } };
const candidate = (patch: any = {}): OutageWeekCandidate => ({ email, name: "נועם מקומי", phone: "0501234567",
  sources: [{source:"singles",reference:"9",at:cutoff-1000}],
  channelConsents:{email:{source:"singles.consentEmailMarketing",reference:"9",at:null,observedAt:cutoff}}, ...patch });
const payload = (candidates = [candidate()]): OutageWeekPayload => ({ version:1,campaign:OUTAGE_WEEK_CAMPAIGN,code:"LOVE20",percent:20,
  endsAt:OUTAGE_RECOVERY_ENDS_AT,userAuthorizationAt:OUTAGE_WEEK_AUTHORIZATION_AT,contentHash:outageRecoveryWeekNativeContentHash(),
  audienceHash:outageRecoveryWeekAudienceHash(candidates),audienceFrom:cutoff-7*24*3600000,audienceCutoff:cutoff,
  audiencePolicy:"last7day_identified_registrations_dna_attempts_interest_v1",pricingPolicy:"after_verified_credit",plusPolicy:"excluded",
  taskUid:uid,originalLaunchPayloadHash:historical.payloadHash,originalLaunchStartedAt:historical.startedAt });
const query = (q:any) => new MySqlDialect().sqlToQuery(q);
function storage() {
  const records = new Map<string,any>(), rows:any[] = [], logs:any[] = [], keys = new Set<string>(), writes:any[] = [], sqls:string[] = [];
  let owner:any={name:"israel-site-lifecycle",lifecycleCronTaskUid:uid,isEnabled:true,minMarketingGapHours:20}, blocked=0, sourceOkay=true,consentOkay=true;
  const db:any = {};
  db.select=()=>{let table:any,w:any;const chain:any={from:(t:any)=>{table=t;return chain;},where:(q:any)=>{w=query(q);return chain;},orderBy:()=>chain,
    limit:async()=>{
      if(table===lifecycleMarketingSettings)return Array.isArray(owner)?owner:owner?[owner]:[];
      if(table===lifecycleRunClaims){const record=records.get(w.params[0]);return record?[record]:[];}
      if(table===purchaseRecoveryRecipients){
        if(w.sql.includes(" > ")||w.sql.includes(">")){const channel=w.sql.includes("email_state")?"email":"sms",after=Number(w.params[w.params.length-1]);
          return rows.filter(r=>r.id>after&&r[`${channel}State`]==="queued").map(r=>({...r}));}
        if(typeof w.params[0]==="number")return rows.filter(r=>r.id===w.params[0]).map(r=>({...r}));
        return rows.filter(r=>r.campaignKey===w.params[0]&&r.email===w.params[1]&&r.product===w.params[2]).map(r=>({...r}));
      }
      throw new Error("unexpected SELECT");}};return chain;};
  db.execute=vi.fn(async(q:any)=>{const w=query(q);sqls.push(w.sql);
    if(w.sql.includes("INSERT IGNORE INTO lifecycle_message_keys")){const key=String(w.params[0]);if(keys.has(key))return [{affectedRows:0}];keys.add(key);return [{affectedRows:1}];}
    if(w.sql.includes("lifecycle_recipient_locks"))return [{affectedRows:1}];
    if(w.sql.includes("SELECT CASE"))return [[{blocked}],[]];
    if(w.sql.includes("consentEmailMarketing=1"))return [consentOkay?[{id:9}]:[],[]];
    if(w.sql.includes("FROM singles"))return [sourceOkay?[{id:9}]:[],[]];
    if(w.sql.includes("FROM payment_leads"))return [sourceOkay?[{id:17,email,product:"database"}]:[],[]];
    if(w.sql.includes("SELECT message_key"))return [consentOkay?[{message_key:w.params[0]}]:[],[]];
    if(w.sql.includes("SELECT email,phone"))return [consentOkay?[{email,phone:"0501234567",smsConsent:true,emailConsent:true,
      metadata:JSON.stringify({consentedAt:cutoff-1000,smsConsent:true,emailConsent:true})}]:[],[]];
    throw new Error(`unexpected SQL ${w.sql}`);
  });
  db.insert=(table:any)=>({values:async(value:any)=>{writes.push({table,value});
    if(table===lifecycleRunClaims){if(records.has(value.runKey))throw new Error("duplicate");records.set(value.runKey,value);return [{affectedRows:1}];}
    if(table===purchaseRecoveryRecipients){rows.push({...value,id:rows.length+1});return [{insertId:rows.length}];}
    if(table===emailLog){logs.push({...value,id:logs.length+1});return [{insertId:logs.length}];}
    throw new Error("unexpected INSERT");}});
  db.update=(table:any)=>({set:(values:any)=>({where:async(q:any)=>{const w=query(q);sqls.push(w.sql);writes.push({table,values});
    if(table===purchaseRecoveryRecipients){const id=Number(w.params[0]),r=rows.find(r=>r.id===id);if(!r)return [{affectedRows:0}];
      const stateField=w.sql.includes("email_state")?"emailState":"smsState";
      const expected=w.params.includes("processing")?"processing":"queued";
      if(r[stateField]!==expected)return [{affectedRows:0}];Object.assign(r,values);return [{affectedRows:1}];}
    if(table===emailLog){Object.assign(logs[0],values);return [{affectedRows:1}];}throw new Error("unexpected UPDATE");}})});
  db.transaction=async(fn:any)=>{const oldKeys=new Set(keys),oldRows=rows.map(r=>({...r})),oldRecords=new Map(records);
    try{return await fn(db);}catch(e){keys.clear();oldKeys.forEach(k=>keys.add(k));rows.splice(0,rows.length,...oldRows);records.clear();oldRecords.forEach((v,k)=>records.set(k,v));throw e;}};
  return {db,records,rows,logs,keys,writes,sqls,owner:(o:any)=>{owner=o;},blocked:(n:number)=>{blocked=n;},source:(b:boolean)=>{sourceOkay=b;},consent:(b:boolean)=>{consentOkay=b;}};
}
function boundary() {const fetcher=vi.fn(async(url:any,init:any)=>{expect(init.method).toBe("GET");return new Response(JSON.stringify(String(url).includes("/contacts/")?
  {emailBlacklisted:false,smsBlacklisted:false}:{contacts:[],count:0}),{status:200});});
  return {fetcher,emailSender:vi.fn(async()=>({success:true,messageIds:["<real-1@smtp.provider>"]})),smsSender:vi.fn(async()=>({accepted:true,providerRunId:"sms-real-1",error:null})),
    smsBalance:vi.fn(async()=>20),brevoKey:()=>"synthetic",smsReady:()=>true,now:()=>now};}
async function prepare(s:ReturnType<typeof storage>,candidates=[candidate()]) {
  const p=payload(candidates),hash=outageRecoveryWeekPayloadHash(p);
  await approveOutageRecoveryWeek(s.db,{payload:p,approvedPayloadHash:hash,confirmedContent:true,confirmedAudience:true,confirmedWeeklySend:true},now);
  await stageOutageRecoveryWeek(s.db,{candidates,approvedPayloadHash:hash},now);
  return {hash,input:{featureEnabled:true,managedTaskVerified:true,taskUid:uid,approvedPayloadHash:hash,dryRun:false,now}};
}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("network forbidden");}));
  process.env.JWT_SECRET="synthetic-isolated-secret";
  vi.mocked(readOutageLaunchApproval).mockResolvedValue(historical as any);
  vi.mocked(readOutagePromotion).mockResolvedValue({active:true,startedAt:historical.startedAt,endsAt:OUTAGE_RECOVERY_ENDS_AT} as any);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe("weekly approval and immutable staging",()=>{
  it("uses separate approval only, never rewrites original proof/settings/approval",async()=>{const s=storage();await prepare(s);
    expect(s.records.has(OUTAGE_WEEK_APPROVAL_KEY)).toBe(true);expect(s.writes.filter(w=>w.table===lifecycleRunClaims)).toHaveLength(1);
    expect(s.writes.some(w=>w.table===lifecycleMarketingSettings)).toBe(false);
    expect(s.records.has(OUTAGE_LAUNCH_SETTING)).toBe(false);expect(s.records.has(OUTAGE_LAUNCH_APPROVAL_KEY)).toBe(false);
    expect(s.rows[0]).toMatchObject({campaignKey:OUTAGE_WEEK_CAMPAIGN,product:OUTAGE_WEEK_PRODUCT,emailState:"queued",smsState:"held"});});
  it("rejects refresh/renewal of weekly approval",async()=>{const s=storage();const {hash}=await prepare(s);
    await expect(approveOutageRecoveryWeek(s.db,{payload:payload(),approvedPayloadHash:hash,confirmedContent:true,confirmedAudience:true,confirmedWeeklySend:true},now+1)).rejects.toThrow("existing_approval");});
  it.each(["changed-hash","changed-content","changed-from","unknown-field"])("rejects strict payload %s before writes",async mode=>{const s=storage(),p:any=payload();
    if(mode==="changed-content")p.contentHash="f".repeat(64);if(mode==="changed-from")p.audienceFrom++;if(mode==="unknown-field")p.unapproved=true;
    let hash="b".repeat(64);if(mode!=="changed-hash"&&outageWeekPayloadSchema.safeParse(p).success)hash=outageRecoveryWeekPayloadHash(p);
    await expect(approveOutageRecoveryWeek(s.db,{payload:p,approvedPayloadHash:hash,confirmedContent:true,confirmedAudience:true,confirmedWeeklySend:true},now)).rejects.toThrow();expect(s.writes).toHaveLength(0);});
  it("requires exact snapshot hash and refuses altered staging",async()=>{const s=storage();const {hash}=await prepare(s);
    await expect(stageOutageRecoveryWeek(s.db,{candidates:[candidate({name:"changed"})],approvedPayloadHash:hash},now)).rejects.toThrow("snapshot_unapproved");
    expect(s.rows).toHaveLength(1);});
  it("staging is idempotent and never resets accepted/unknown states",async()=>{const s=storage();const {hash}=await prepare(s);s.rows[0].emailState="accepted";
    expect(await stageOutageRecoveryWeek(s.db,{candidates:[candidate()],approvedPayloadHash:hash},now+1)).toMatchObject({inserted:0,existing:1});expect(s.rows[0].emailState).toBe("accepted");});
  it("holds without unique enabled same UID owner or unchanged active original promotion",async()=>{const s=storage();await prepare(s);
    for(const o of [null,{name:"another",isEnabled:true},[{name:"israel-site-lifecycle",isEnabled:true},{name:"duplicate",isEnabled:true}]]){
      s.owner(o);expect((await readOutageRecoveryWeekGate(s.db,uid,outageRecoveryWeekNativeContentHash(),now)).active).toBe(false);}
    s.owner({name:"israel-site-lifecycle",isEnabled:true});vi.mocked(readOutagePromotion).mockResolvedValue({active:false} as any);
    expect((await readOutageRecoveryWeekGate(s.db,uid,outageRecoveryWeekNativeContentHash(),now)).active).toBe(false);});
  it("never infers DNA consent from mere results and rejects missing identity bridge",()=>{expect(outageWeekMetadataSchema.safeParse({version:1}).success).toBe(false);
    expect(()=>outageRecoveryWeekAudienceHash([candidate({sources:[{source:"dna_quiz_results",reference:"2",at:cutoff}]})])).toThrow();
    expect(()=>outageRecoveryWeekAudienceHash([candidate(),candidate()])).toThrow("duplicate_identity");});
});
describe("weekly actual native worker cross-wave and dispatch safety",()=>{
  it("sends registered singles with signed optout, shared notice and tracking; old validator still rejects weekly rows",async()=>{const s=storage(),b=boundary();const {input}=await prepare(s);
    const a=createOutageRecoveryWeekLiveAdapters(s.db,b,{smtpSnapshotTtlMs:120000});
    expect(await runOutageRecoveryWeek(s.db,input,a)).toMatchObject({campaign:OUTAGE_WEEK_CAMPAIGN,claims:1,accepted:1});
    expect(s.rows[0]).toMatchObject({emailState:"accepted",emailProviderMessageId:"<real-1@smtp.provider>"});
    const mail:any=(b.emailSender.mock.calls as any)[0][0];expect(mail.versions).toHaveLength(1);
    expect(mail.versions[0].htmlContent).toContain("רציתי להחזיר לכם קצת אהבה");expect(mail.versions[0].htmlContent).toContain("אין להשיב למייל זה");
    expect(mail.versions[0].htmlContent).toContain("/api/email/click/1?trackingToken=");expect(mail.versions[0].htmlContent).toContain("unsubscribe?token=unsubscribe_v1_");
    const gate=await readOutageRecoveryWeekGate(s.db,uid,a.contentHash,now);expect(qualifiedOutageMetadata(s.rows[0],"email",gate,now,"processing")).toBeNull();
    expect(await runOutageRecoveryWeek(s.db,input,a)).toMatchObject({claims:0});expect(b.emailSender).toHaveBeenCalledOnce();expect(b.smsBalance).not.toHaveBeenCalled();});
  it("does not duplicate a recipient already permanently claimed by old wave",async()=>{const s=storage(),b=boundary();const {input}=await prepare(s);
    outageRecoveryClaimKeys(email,"email").forEach(k=>s.keys.add(k));
    expect(await runOutageRecoveryWeek(s.db,input,createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({claims:0,accepted:0});expect(b.emailSender).not.toHaveBeenCalled();});
  it("dry-run has no writes, claims, providers or audit inserts",async()=>{const s=storage(),b=boundary();const {input}=await prepare(s);const writes=s.writes.length;
    expect(await runOutageRecoveryWeek(s.db,{...input,dryRun:true},createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({eligible:1,claims:0});
    expect(s.writes).toHaveLength(writes);expect(s.keys.size).toBe(0);expect(b.emailSender).not.toHaveBeenCalled();});
  it.each(["source","consent","local"])("refreshes %s before claim and refuses stale staging",async mode=>{const s=storage(),b=boundary();const {input}=await prepare(s);
    if(mode==="source")s.source(false);if(mode==="consent")s.consent(false);if(mode==="local")s.blocked(1);
    expect(await runOutageRecoveryWeek(s.db,input,createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({claims:0,accepted:0});expect(b.emailSender).not.toHaveBeenCalled();});
  it("retains permanent claims on uncertain provider outcome without retry",async()=>{const s=storage(),b=boundary();const {input}=await prepare(s);
    b.emailSender.mockImplementation(async()=>{throw new Error("uncertain timeout");});const a=createOutageRecoveryWeekLiveAdapters(s.db,b);
    expect(await runOutageRecoveryWeek(s.db,input,a)).toMatchObject({claims:1,unknown:1});expect(s.keys.size).toBe(1);
    await runOutageRecoveryWeek(s.db,input,a);expect(b.emailSender).toHaveBeenCalledOnce();});
  it("requires independently proven SMS consent, real receipt and original email/phone claims",async()=>{const s=storage(),b=boundary();const c=candidate({channelConsents:{sms:{source:"outage_interest",reference:"1",at:cutoff-1000,phone:"0501234567"}}});
    const {input}=await prepare(s,[c]);expect(await runOutageRecoveryWeek(s.db,input,createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({claims:1,accepted:1});
    expect(b.smsSender).toHaveBeenCalledOnce();expect(b.emailSender).not.toHaveBeenCalled();expect(s.keys.size).toBe(2);
    expect(s.rows[0].smsProviderMessageId).toBe("sms-real-1");expect(s.sqls.join()).toContain("sms_optouts");});
  it("old-wave phone claim prevents weekly SMS even under a different email",async()=>{const s=storage(),b=boundary();const c=candidate({channelConsents:{sms:{source:"outage_interest",reference:"1",at:cutoff-1000,phone:"0501234567"}}});
    const {input}=await prepare(s,[c]);s.keys.add(outageRecoveryClaimKeys("old-recipient@local.co.il","sms","0501234567")[1]);
    expect(await runOutageRecoveryWeek(s.db,input,createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({claims:0,accepted:0});
    expect(b.smsSender).not.toHaveBeenCalled();expect(s.keys.size).toBe(1);});
  it("weekly SMS quiet hours hold before provider suppression or claim",async()=>{const s=storage(),b=boundary();const c=candidate({channelConsents:{sms:{source:"outage_interest",reference:"1",at:cutoff-1000,phone:"0501234567"}}});
    const {input}=await prepare(s,[c]);const late=Date.parse("2026-12-28T20:00:00+02:00");vi.setSystemTime(late);
    expect(await runOutageRecoveryWeek(s.db,{...input,now:late},createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({claims:0,accepted:0});
    expect(b.smsBalance).not.toHaveBeenCalled();expect(b.fetcher).not.toHaveBeenCalled();expect(b.smsSender).not.toHaveBeenCalled();});
  it("holds changed active promotion at the fresh pre-provider dispatch boundary",async()=>{const s=storage(),b=boundary();const {input}=await prepare(s);let contacts=0;
    b.fetcher.mockImplementation(async(url:any)=>{if(String(url).includes("/contacts/")&&++contacts===3)vi.mocked(readOutagePromotion).mockResolvedValue({active:false} as any);
      return new Response(JSON.stringify(String(url).includes("/contacts/")?{emailBlacklisted:false,smsBlacklisted:false}:{contacts:[],count:0}),{status:200});});
    expect(await runOutageRecoveryWeek(s.db,input,createOutageRecoveryWeekLiveAdapters(s.db,b))).toMatchObject({claims:1,unknown:1});expect(b.emailSender).not.toHaveBeenCalled();});
});
describe("weekly source proofs",()=>{
  it("checks linked DNA exact reference and holds any conflicting FK/session identity",async()=>{const metadata:any={outageWeekSources:[{source:"dna_quiz_results",reference:"7",at:cutoff,identity:{source:"crm_leads",reference:"5"}}]};
    const db:any={execute:vi.fn(async(q:any)=>{expect(query(q).sql).toContain("c.quizSessionId=q.sessionId");return [[{source:"crm_leads",reference:5,email}],[]];})};
    expect(await verifyOutageWeekSources(db,{email} as any,metadata)).toBe(true);db.execute.mockResolvedValue([[{source:"crm_leads",reference:5,email},{source:"singles",reference:8,email:"conflict@local.co.il"}],[]]);
    expect(await verifyOutageWeekSources(db,{email} as any,metadata)).toBe(false);});
  it("reuses identified native payment source verification without failed-payment-only condition",async()=>{const s=storage();expect(await verifyOutageWeekSources(s.db,{email} as any,
    {outageWeekSources:[{source:"payment_leads",reference:"17",at:cutoff}],channelConsents:{}} as any)).toBe(true);expect(s.sqls.join()).not.toContain("status='failed'");});
  it("DNA email consent needs exact affirmative durable key and timestamp, not CRM existence",async()=>{const s=storage(),key=dnaEmailConsentKey(email),metadata:any={channelConsents:{email:{source:"dna-email-consent:v1",reference:key,at:cutoff}}};
    expect(await verifyOutageWeekChannelConsent(s.db,{email} as any,metadata,"email")).toBe(true);metadata.channelConsents.email.reference="dna-email-consent:v1:wrong";
    expect(await verifyOutageWeekChannelConsent(s.db,{email} as any,metadata,"email")).toBe(false);});
  it("preserves a singles flag observation after cutoff without inventing a consent-grant time",async()=>{const s=storage();
    const c=candidate({channelConsents:{email:{source:"singles.consentEmailMarketing",reference:"9",at:null,observedAt:cutoff+100}}});
    await prepare(s,[c]);const gate=await readOutageRecoveryWeekGate(s.db,uid,outageRecoveryWeekNativeContentHash(),now);
    const metadata=qualifiedOutageWeekMetadata(s.rows[0],"email",gate,now,"queued");
    expect(metadata?.channelConsents.email).toEqual(c.channelConsents.email);
    expect(await verifyOutageWeekChannelConsent(s.db,s.rows[0],metadata!,"email")).toBe(true);
    const consentSql=s.sqls.filter(text=>text.includes("consentEmailMarketing=1"));
    expect(consentSql.length).toBeGreaterThan(0);expect(consentSql.every(text=>!text.includes("createdAt")&&!text.includes("updatedAt"))).toBe(true);
    s.consent(false);expect(await verifyOutageWeekChannelConsent(s.db,s.rows[0],metadata!,"email")).toBe(false);});
  it.each([cutoff-1,now+1])("rejects observation outside real cutoff/approval bounds: %s",async observedAt=>{const s=storage();
    const c=candidate({channelConsents:{email:{source:"singles.consentEmailMarketing",reference:"9",at:null,observedAt}}}),p=payload([c]),hash=outageRecoveryWeekPayloadHash(p);
    await approveOutageRecoveryWeek(s.db,{payload:p,approvedPayloadHash:hash,confirmedContent:true,confirmedAudience:true,confirmedWeeklySend:true},now);
    await expect(stageOutageRecoveryWeek(s.db,{candidates:[c],approvedPayloadHash:hash},now)).rejects.toThrow("channel_consent_unproven");expect(s.rows).toHaveLength(0);});
  it("rejects relabeling registration time as singles consent time",()=>{expect(()=>outageRecoveryWeekAudienceHash([
    candidate({channelConsents:{email:{source:"singles.consentEmailMarketing",reference:"9",at:cutoff}}})])).toThrow();});
  it.each(["2026-12-28T08:59:59+02:00","2026-12-28T20:00:00+02:00"])("holds SMS outside Israel 9–20: %s",stamp=>{expect(isOutageWeekSmsHour(Date.parse(stamp))).toBe(false);});
  it.each(["2026-12-28T09:00:00+02:00","2026-12-28T19:59:59+02:00"])("allows SMS within Israel 9–20: %s",stamp=>{expect(isOutageWeekSmsHour(Date.parse(stamp))).toBe(true);});
});
describe("weekly owner-authorized copy",()=>{
  const input=(channel:"email"|"sms")=>({code:"LOVE20" as const,endsAt:OUTAGE_RECOVERY_ENDS_AT,offerUrl:outageRecoveryWeekOfferUrl(channel),unsubscribeUrl:"https://hilitcaspi.com/unsubscribe?token=synthetic-signed"});
  it("includes warm apology, exact deadline, five products, Plus exclusion and authorized LOVE299 without universal attempt claim",()=>{
    const mail=buildOutageRecoveryWeekNewsletter(input("email")),sms=buildOutageRecoveryWeekSms(input("sms"));
    for(const text of [mail.textContent,sms]){expect(text).toContain("רציתי להחזיר לכם קצת אהבה");expect(text).toContain("הטבה כזו עוד לא הייתה, והיא לא תחזור");
      expect(text).toContain("LOVE20");expect(text).toContain("LOVE299");expect(text).toContain("299₪");expect(text).toContain("23:59");expect(text).toContain("Plus");}
    expect(mail.textContent).toContain("גם אם רק הצטרפתם");expect(mail.htmlContent).toContain("972552442334");expect(mail.htmlContent).toContain("אין להשיב למייל זה");});
  it("rejects preview/external unsubscribe and changed expiry",()=>{expect(()=>buildOutageRecoveryWeekNewsletter({...input("email"),unsubscribeUrl:"https://hilitcaspi.com/unsubscribe?preview=1"})).toThrow();
    expect(()=>buildOutageRecoveryWeekNewsletter({...input("email"),endsAt:OUTAGE_RECOVERY_ENDS_AT+1000})).toThrow();});
});
