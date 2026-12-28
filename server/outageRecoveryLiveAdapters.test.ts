import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { emailLog, lifecycleMarketingSettings, lifecycleRunClaims } from "../drizzle/schema";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import { OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_ENDS_AT, OUTAGE_RECOVERY_COHORT_FROM } from "../shared/outageRecovery";
vi.mock("./db", () => ({ getDb: vi.fn(() => { throw new Error("live DB forbidden"); }) }));
vi.mock("../shared/growApiSecurity", () => ({ GROW_API_CHECKOUT_SUSPENDED: false }));
import { createOutageRecoveryLiveAdapters, readOutageSmtpBlocks, runNativeOutageRecoveryHeartbeat,
  outageRecoveryNativeContentHash, outageEmailTrackingToken, recordOutageRecoveryProviderStatus, type OutageLiveBoundary } from "./outageRecoveryLiveAdapters";
import { createOutageRecoveryService, outageRecoveryPayloadHash, OUTAGE_LAUNCH_SETTING, OUTAGE_LAUNCH_APPROVAL_KEY,
  OUTAGE_CONDITIONAL_AUTHORIZATION_AT, readOutageLaunchApproval } from "./outageRecovery";
import { qualifiedOutageMetadata, verifyOutageAttemptSources, type OutageCampaignGate } from "./outageRecoveryCampaign";

const now = Date.parse("2026-12-28T13:00:00+02:00"), uid = "native-owner-existing";
const email = "buyer@local.invalid-domain.co.il";
const proof = {version:1,provider:"grow",mode:"production",kind:"provider_process_and_wallet_ready",
  checkoutOpenedAt:now-5000,verifiedAt:now-3000,checkoutBindingVerified:true,providerAcknowledged:true,walletUiOpened:true,
  checkoutProofHash:"d".repeat(64),providerProofHash:"e".repeat(64)};
const proofJson = JSON.stringify(proof);
const payload = {contentHash:outageRecoveryNativeContentHash(),audienceHash:"c".repeat(64),pricingPolicy:"after_verified_credit" as const,
  plusPolicy:"excluded" as const,taskUid:uid,audienceCutoff:now-2000,conditionalUserAuthorizationAt:OUTAGE_CONDITIONAL_AUTHORIZATION_AT,
  restorationEvidence:{version:1 as const,provider:"grow" as const,mode:"production" as const,kind:"provider_process_and_wallet_ready" as const,
    reference:"grow:proof:original",evidenceHash:createHash("sha256").update(proofJson).digest("hex"),checkoutOpenedAt:proof.checkoutOpenedAt,
    verifiedAt:proof.verifiedAt,checkoutBindingVerified:true as const,providerAcknowledged:true as const,walletUiOpened:true as const}};
const hash = outageRecoveryPayloadHash(payload);
const approval = {version:1,payload,payloadHash:hash,confirmedGrow:true,confirmedContent:true,confirmedAudience:true,
  confirmedPricing:true,confirmedLaunchNow:true,startedAt:now-1000,endsAt:OUTAGE_RECOVERY_ENDS_AT};
const gate:OutageCampaignGate={active:true,suspended:false,taskUid:uid,startedAt:now-1000,endsAt:OUTAGE_RECOVERY_ENDS_AT,
  payloadHash:hash,contentHash:payload.contentHash,audienceHash:payload.audienceHash,audienceCutoff:payload.audienceCutoff};
const metadata = () => ({version:1,outageApprovedAudienceHash:payload.audienceHash,outageAttemptSources:[{source:"payment_leads",reference:"17",at:now-6000}],
  outageAudienceCutoff:payload.audienceCutoff,channelConsents:{email:{source:"singles.consentEmailMarketing",reference:"9",at:now-7000}}});
function recipient(patch:any={}):any {return {id:1,campaignKey:OUTAGE_RECOVERY_CAMPAIGN,email,name:"לקוח מקומי",phone:"0501234567",product:"database",
  evidence:"identified_purchase_attempt",evidenceAt:now-6000,consentSource:"approved-channel-evidence-v1",emailConsent:true,smsConsent:false,
  suppressionReason:null,offerCode:"LOVE20",sendAt:now-900,sendExpiresAt:OUTAGE_RECOVERY_ENDS_AT,scheduleCronTaskUid:uid,
  emailState:"queued",smsState:"held",emailProviderMessageId:null,emailSentAt:null,metadata:JSON.stringify(metadata()),...patch};}
const query = (q:any) => new MySqlDialect().sqlToQuery(q);
function strictDb(patch:any={}) {
  let row=recipient(patch), owner:any={name:"israel-site-lifecycle",lifecycleCronTaskUid:uid,isEnabled:true,minMarketingGapHours:20};
  let launch:any={name:OUTAGE_LAUNCH_SETTING,isEnabled:true,launchedAt:approval.startedAt};
  let savedApproval:any=approval, savedProof=proofJson;
  const keys=new Set<string>(),logs:any[]=[],sqls:string[]=[];let refreshes=0,txs=0, auditFail=false;
  let hook:((n:number)=>void)|undefined;
  const db:any={};
  db.select=()=>{let table:any,w:any;const chain:any={from:(t:any)=>{table=t;return chain;},where:(q:any)=>{w=query(q);return chain;},
    orderBy:()=>chain,limit:async()=>{
      if(table===lifecycleMarketingSettings){return w.params.includes(OUTAGE_LAUNCH_SETTING)?(launch?[launch]:[]):owner?[owner]:[];}
      if(table===lifecycleRunClaims){return w.params.includes(payload.restorationEvidence.reference)
        ?[{status:"completed",resultJson:savedProof}]:savedApproval?[{resultJson:JSON.stringify(savedApproval),status:"completed"}]:[];}
      if(table===purchaseRecoveryRecipients){
        if(w.sql.includes(" > ")||w.sql.includes(">")) {
          const channel=w.sql.includes("email_state")?"email":"sms",after=Number(w.params[w.params.length-1]);
          return row.id>after && row[`${channel}State`]==="queued" && row.scheduleCronTaskUid===uid?[{...row}]:[];
        }
        hook?.(++refreshes);return [{...row}];
      }
      throw new Error("unexpected SELECT table");}};return chain;};
  db.execute=vi.fn(async(q:any)=>{const w=query(q);sqls.push(w.sql);
    if(w.sql.includes("FROM payment_leads")){return [[{id:17,email,product:"database",at:now-6000}],[]];}
    if(w.sql.includes("SELECT id FROM singles")){return [[{id:9}],[]];}
    if(w.sql.includes("SELECT CASE")){return [[{blocked:0}],[]];}
    if(w.sql.includes("INSERT IGNORE INTO lifecycle_message_keys")) {const key=String(w.params[0]);if(keys.has(key))return [{affectedRows:0}];keys.add(key);return [{affectedRows:1}];}
    if(w.sql.includes("lifecycle_recipient_locks"))return [{affectedRows:1}];
    throw new Error(`unexpected SQL: ${w.sql}`);
  });
  db.transaction=async(fn:any)=>{txs++;const old=new Set(keys),before={...row};try{return await fn(db);}catch(e){keys.clear();old.forEach(k=>keys.add(k));row=before;throw e;}};
  db.insert=(table:any)=>({values:async(value:any)=>{if(table!==emailLog)throw new Error("unexpected insert");
    expect(value.status).toBe("cancelled");logs.push({...value,id:logs.length+1});return [{insertId:logs.length}];}});
  db.update=(table:any)=>({set:(values:any)=>({where:async(q:any)=>{const w=query(q);sqls.push(w.sql);
    if(table===purchaseRecoveryRecipients){
      const expected=w.params.includes("processing")?"processing":"queued";
      if(row.emailState!==expected)return [{affectedRows:0}];
      if(expected==="queued") {
        expect(w.sql).toContain("schedule_cron_task_uid");expect(w.sql).toContain("metadata");expect(w.sql).toContain("send_expires_at");
        expect(w.sql).toContain("offer_code");expect(w.sql).toContain("evidence_at");
      }
      Object.assign(row,values);return [{affectedRows:1}];
    }
    if(table===emailLog){if(auditFail&&values.sentAt)throw new Error("postsend DB failure");Object.assign(logs[0],values);return [{affectedRows:1}];}
    throw new Error("unexpected UPDATE table");}})});
  return {db,keys,logs,sqls,row:()=>row,mutate:(p:any)=>Object.assign(row,p),hook:(h:any)=>{hook=h;},owner:(p:any)=>{owner=p;},
    launch:(p:any)=>{launch=p;},approval:(p:any)=>{savedApproval=p;},proof:(p:string)=>{savedProof=p;},auditFail:()=>{auditFail=true;},txs:()=>txs};
}
const response=(status:number,data:any)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
function boundaries() {const calls:string[]=[];const emailSender=vi.fn(async()=>({success:true,messageIds:["<real-123@smtp.provider>"]}));
  const smsSender=vi.fn(async()=>({accepted:true,providerRunId:"real-sms-123",error:null}));
  const smsBalance=vi.fn(async()=>20);
  const fetcher=vi.fn(async(url:any,init:any)=>{calls.push(String(url));expect(init.method).toBe("GET");
    if(String(url).includes("/contacts/"))return response(200,{emailBlacklisted:false,smsBlacklisted:false});
    return response(200,{contacts:[],count:0});});
  return {calls,emailSender,smsSender,smsBalance,fetcher,brevoKey:()=>"synthetic-no-network",smsReady:()=>true,now:()=>now};}
const run = {featureEnabled:true,managedTaskVerified:true,taskUid:uid,approvedPayloadHash:hash,dryRun:false,now};
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);process.env.JWT_SECRET="local-isolated-secret-not-production";
  vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("network forbidden");}));});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe("actual native worker with strict DB/provider boundaries",()=>{
  it("accepts exactly one real email receipt, tracks natively, retains permanent claim, never reenrolls or sends twice",async()=>{
    const s=strictDb(),b=boundaries(),a=createOutageRecoveryLiveAdapters(s.db,b);
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a})).toMatchObject({claims:1,accepted:1,unknown:0});
    expect(s.row()).toMatchObject({emailState:"accepted",emailProviderMessageId:"<real-123@smtp.provider>",smsConsent:false});
    expect(b.emailSender).toHaveBeenCalledOnce();expect(b.smsSender).not.toHaveBeenCalled();expect(b.smsBalance).not.toHaveBeenCalled();
    const sent:any=b.emailSender.mock.calls[0][0];expect(sent.versions).toHaveLength(1);
    expect(sent.versions[0].htmlContent).toContain("/api/email/open/1?trackingToken=");
    expect(sent.versions[0].htmlContent).toContain("/api/email/click/1?trackingToken=");
    expect(sent.versions[0].htmlContent).toContain("אין להשיב למייל זה");expect(sent.versions[0].htmlContent).toContain("972552442334");
    expect(sent.versions[0].htmlContent).toContain("unsubscribe?token=unsubscribe_v1_");expect(sent.versions[0].htmlContent).not.toContain("preview=1");
    expect(s.logs[0].status).toBe("sent");expect(JSON.parse(s.logs[0].errorMessage).providerMessageId).toBe("<real-123@smtp.provider>");
    expect(outageEmailTrackingToken(email)).toBe(outageEmailTrackingToken(` ${email.toUpperCase()} `));
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a})).toMatchObject({claims:0,accepted:0});
    expect(b.emailSender).toHaveBeenCalledOnce();expect(s.sqls.join()).not.toMatch(/DELETE|REPLACE/);
  });
  it("dry run and unverified owner do not claim/send or insert audit",async()=>{
    const s=strictDb(),b=boundaries(),a=createOutageRecoveryLiveAdapters(s.db,b);
    expect(await runNativeOutageRecoveryHeartbeat({...run,dryRun:true},{db:s.db,adapters:a})).toMatchObject({eligible:1,claims:0});
    expect(s.keys.size).toBe(0);expect(s.logs).toHaveLength(0);expect(b.emailSender).not.toHaveBeenCalled();
    s.owner({...{name:"israel-site-lifecycle",isEnabled:false}});
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a})).toMatchObject({skipped:"paused_or_unverified"});
  });
  it.each(["emailConsent","metadata","uid","code","window","phone","identity","owner"])("holds %s mutation after irreversible claim",async(kind)=>{
    const s=strictDb(),b=boundaries(),a=createOutageRecoveryLiveAdapters(s.db,b);
    s.hook((n:number)=>{if(n===2){const patches:any={emailConsent:{emailConsent:false},metadata:{metadata:JSON.stringify({...metadata(),outageApprovedAudienceHash:"f".repeat(64)})},
      uid:{scheduleCronTaskUid:"new-owner"},code:{offerCode:"OTHER"},window:{sendExpiresAt:OUTAGE_RECOVERY_ENDS_AT+1},phone:{phone:"0509999999"},identity:{email:"someone@local.co.il"}};
      if(kind==="owner")s.owner({name:"israel-site-lifecycle",isEnabled:false});else s.mutate(patches[kind]);}});
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a})).toMatchObject({claims:1,accepted:0});
    expect(s.keys.size).toBe(1);expect(b.emailSender).not.toHaveBeenCalled();
    await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a});expect(b.emailSender).not.toHaveBeenCalled();
  });
  it("rechecks consent after audit creation at final provider boundary",async()=>{
    const s=strictDb(),b=boundaries(),a=createOutageRecoveryLiveAdapters(s.db,b);s.hook((n:number)=>{if(n===4)s.mutate({emailConsent:false});});
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a})).toMatchObject({claims:1,accepted:0,unknown:1});
    expect(s.logs[0].status).toBe("cancelled");expect(b.emailSender).not.toHaveBeenCalled();
  });
  it.each(["timeout","missing","duplicate","multi","blocked","audit-failure"])("retains permanent hold for %s with no retry",async(mode)=>{
    const s=strictDb(),b=boundaries(),a=createOutageRecoveryLiveAdapters(s.db,b);
    if(mode==="timeout")b.emailSender.mockRejectedValue(new Error("unknown timeout"));
    if(mode==="missing")b.emailSender.mockResolvedValue({success:true,messageIds:[]});
    if(mode==="duplicate")b.emailSender.mockResolvedValue({success:true,duplicate:true,messageIds:["<real-123@smtp.provider>"]} as any);
    if(mode==="multi")b.emailSender.mockResolvedValue({success:true,messageIds:["real-one","real-two"]});
    if(mode==="blocked")b.emailSender.mockResolvedValue({success:true,messageIds:["blocked"]});
    if(mode==="audit-failure")s.auditFail();
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a})).toMatchObject({claims:1,accepted:0,unknown:1});
    expect(s.keys.size).toBe(1);await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:a});expect(b.emailSender).toHaveBeenCalledOnce();
    if(mode==="audit-failure")expect(s.row().emailProviderMessageId).toBe("<real-123@smtp.provider>");
  });
  it.each(["dna","outage-interest","wrong-hash","expired","missing-code","missing-uid","outside-range","extra-metadata"])("rejects broad or unbound candidate %s before claims",async(mode)=>{
    const patches:any={dna:{evidence:"dna_submitted"},"outage-interest":{evidence:"outage_interest_submitted"},"wrong-hash":{metadata:JSON.stringify({...metadata(),outageApprovedAudienceHash:"f".repeat(64)})},
      expired:{sendExpiresAt:now},"missing-code":{offerCode:null},"missing-uid":{scheduleCronTaskUid:null},"outside-range":{evidenceAt:OUTAGE_RECOVERY_COHORT_FROM-1},
      "extra-metadata":{metadata:JSON.stringify({...metadata(),anonymousVisit:"invented"})}};
    const s=strictDb(patches[mode]),b=boundaries();
    expect(await runNativeOutageRecoveryHeartbeat(run,{db:s.db,adapters:createOutageRecoveryLiveAdapters(s.db,b)})).toMatchObject({claims:0,accepted:0});
    expect(b.emailSender).not.toHaveBeenCalled();expect(b.smsSender).not.toHaveBeenCalled();
  });
});

describe("provider read-only suppression and pagination",()=>{
  it("reads every SMTP page and fails closed on incomplete count/error",async()=>{
    const b=boundaries();b.fetcher.mockImplementation(async(url:any)=>{const offset=Number(new URL(url).searchParams.get("offset"));
      return response(200,{contacts:offset===0?Array.from({length:100},(_,i)=>({email:`block${i}@local.co.il`})):[{email}],count:101});});
    expect((await readOutageSmtpBlocks(b)).has(email)).toBe(true);expect(b.fetcher).toHaveBeenCalledTimes(2);
    b.fetcher.mockResolvedValue(response(200,{contacts:[],count:101}));await expect(readOutageSmtpBlocks(b)).rejects.toThrow("incomplete");
    b.fetcher.mockResolvedValue(response(503,{}));await expect(readOutageSmtpBlocks(b)).rejects.toThrow("unavailable");
  });
  it.each(["email-blacklist","malformed","failed","smtp-block"])("holds %s without unblock/enroll",async(mode)=>{
    const s=strictDb(),b=boundaries();b.fetcher.mockImplementation(async(url:any,init:any)=>{expect(init.method).toBe("GET");
      if(String(url).includes("/contacts/"))return mode==="failed"?response(503,{}):response(200,mode==="malformed"?{}:{emailBlacklisted:mode==="email-blacklist",smsBlacklisted:false});
      return response(200,{contacts:mode==="smtp-block"?[{email}]:[],count:mode==="smtp-block"?1:0});});
    expect(await createOutageRecoveryLiveAdapters(s.db,b).providerSuppression(recipient(),"email")).toMatchObject({allowed:false});
    expect(b.emailSender).not.toHaveBeenCalled();
  });
  it("zero SMS consent makes no readiness or suppression requests; independent SMS ignores email blacklist only",async()=>{
    const s=strictDb(),b=boundaries(),a=createOutageRecoveryLiveAdapters(s.db,b);
    expect(await a.providerSuppression(recipient(),"sms")).toMatchObject({allowed:false});expect(b.fetcher).not.toHaveBeenCalled();expect(b.smsBalance).not.toHaveBeenCalled();
    b.fetcher.mockResolvedValue(response(200,{emailBlacklisted:true,smsBlacklisted:false}));
    expect(await a.providerSuppression(recipient({smsConsent:true}),"sms")).toMatchObject({allowed:true});
    expect(b.smsBalance).toHaveBeenCalledOnce();b.smsBalance.mockResolvedValue(null as any);
    expect(await a.providerSuppression(recipient({smsConsent:true}),"sms")).toMatchObject({allowed:false});
  });
});

describe("durable substantive restoration binding",()=>{
  it("records authenticated provider status only on exact accepted receipt; no last-email fallback or Purchase",async()=>{
    const texts:string[]=[],values:any[]=[];
    const db:any={execute:vi.fn(async(q:any)=>{const w=query(q);texts.push(w.sql);
      if(w.sql.includes("SELECT id FROM purchase_recovery_recipients"))return [[{id:1}],[]];return [{affectedRows:1}];}),
      update:()=>({set:(v:any)=>{values.push(v);return {where:async()=>[{affectedRows:1}]};}})};
    db.transaction=async(fn:any)=>fn(db);
    const event={email,messageId:"<real-id@provider>",status:"hard_bounce",at:now-1};
    expect(await recordOutageRecoveryProviderStatus(db,event,false,now)).toBe(false);expect(db.execute).not.toHaveBeenCalled();
    expect(await recordOutageRecoveryProviderStatus(db,event,true,now)).toBe(true);
    expect(texts[0]).toContain("email_provider_message_id");expect(texts[0]).toContain("email_state='accepted'");
    expect(texts.join()).not.toMatch(/ORDER BY|Purchase|completed_payments/);
    expect(values).toEqual([{emailConsent:false,updatedAt:now}]);expect(texts.join()).toContain("providerStatus");
    expect(texts.join()).toContain("email_state IN ('draft','held','queued')");
    db.execute.mockResolvedValue([[],[]]);expect(await recordOutageRecoveryProviderStatus(db,{...event,messageId:"unknown-id"},true,now)).toBe(false);
  });

  it("rejects corrupted or missing actual audit even with every confirmation true",async()=>{
    const s=strictDb();s.proof(JSON.stringify({...proof,walletUiOpened:false}));
    expect(await readOutageLaunchApproval(s.db)).toBeNull();
    s.launch(null);s.approval(null);
    await expect(createOutageRecoveryService({getDb:async()=>s.db,suspended:()=>false,now:()=>now}).approveLaunch({payload,approvedPayloadHash:hash,
      confirmedGrow:true,confirmedContent:true,confirmedAudience:true,confirmedPricing:true,confirmedLaunchNow:true})).rejects.toThrow("outage_restoration_unproven");
  });
  it("binds evidence, fixed authorization and cutoff in approved hash; no new user-fixed gate",()=>{
    expect(outageRecoveryPayloadHash({...payload,audienceCutoff:payload.audienceCutoff-1})).not.toBe(hash);
    expect(()=>outageRecoveryPayloadHash({...payload,conditionalUserAuthorizationAt:now} as any)).toThrow();
    expect(()=>outageRecoveryPayloadHash({...payload,restorationEvidence:{...payload.restorationEvidence,kind:"health_only"}} as any)).toThrow();
    expect(()=>outageRecoveryPayloadHash({...payload,restorationEvidence:{...payload.restorationEvidence,walletUiOpened:false}} as any)).toThrow();
    expect(()=>outageRecoveryPayloadHash({...payload,confirmedUserSaysFixed:true} as any)).toThrow();
  });
  it("requires original reservation HMAC, not current CRM/FK identity inference",async()=>{
    const r=recipient(),m=metadata() as any;m.outageAttemptSources=[{source:"checkout_reservations",reference:"a".repeat(64),at:now-6000}];
    const owned={reservationKey:createHmac("sha256",process.env.JWT_SECRET!).update(["checkout-reservation-v1",email,"database_bundle"].join("\0")).digest("hex"),scopeKind:"database_bundle",attemptId:"original",bindingHmac:"b".repeat(64)};
    const db:any={execute:vi.fn(async()=>[[owned],[]])};expect(await verifyOutageAttemptSources(db,r,m)).toBe(true);
    owned.reservationKey="a".repeat(64);expect(await verifyOutageAttemptSources(db,r,m)).toBe(false);
    expect(query(db.execute.mock.calls[0][0]).sql).toContain("diagnostic_test=0");
  });
  it("accepts channel-specific email optout without vetoing independent SMS metadata",()=>{
    const m:any=metadata();m.channelConsents.sms={source:"lifecycle_run_claims",reference:"original:sms:consent",at:now-7000,phone:"0501234567"};
    const r=recipient({emailConsent:false,smsConsent:true,smsState:"queued",suppressionReason:"email_unsubscribed",metadata:JSON.stringify(m)});
    expect(qualifiedOutageMetadata(r,"sms",gate,now,"queued")).not.toBeNull();
    m.channelConsents.sms.phone="0509999999";r.metadata=JSON.stringify(m);
    expect(qualifiedOutageMetadata(r,"sms",gate,now,"queued")).toBeNull();
  });
});
