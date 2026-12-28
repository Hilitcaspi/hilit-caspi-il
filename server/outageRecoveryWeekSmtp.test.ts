import { describe, expect, it, vi } from "vitest";
vi.mock("./db",()=>({getDb:vi.fn(()=>{throw new Error("live DB forbidden");})}));
import { createOutageRecoveryLiveAdapters } from "./outageRecoveryLiveAdapters";
const response=(status:number,data:any)=>new Response(JSON.stringify(data),{status});
const row:any={email:"recipient@local-domain.co.il",smsConsent:false};
function setup(options:{count?:number;failAt?:number;malformed?:boolean;changed?:boolean}={}){
  let now=1000000,contactBlocked=false,fail=false;const offsets:number[]=[],contacts:string[]=[];
  const fetcher=vi.fn(async(url:any,init:any)=>{expect(init.method).toBe("GET");const u=new URL(String(url));
    if(u.pathname.includes("/contacts/")){contacts.push(String(url));return response(200,{emailBlacklisted:contactBlocked,smsBlacklisted:false});}
    expect(u.searchParams.get("limit")).toBe("100");const offset=Number(u.searchParams.get("offset"));offsets.push(offset);
    if(fail||offset===options.failAt)return response(503,{});
    const count=options.count??2578,n=Math.max(0,Math.min(100,count-offset));
    const data:any={contacts:Array.from({length:n},(_,i)=>({email:`blocked${offset+i}@local-domain.co.il`}))};
    if(!options.malformed)data.count=options.changed&&offset>0?count+1:count;
    return response(200,data);});
  const boundary={fetcher,emailSender:vi.fn(),smsSender:vi.fn(),smsBalance:vi.fn(),brevoKey:()=>"synthetic",smsReady:()=>true,now:()=>now};
  return {boundary,offsets,contacts,setNow:(n:number)=>{now=n;},setBlocked:()=>{contactBlocked=true;},setFail:()=>{fail=true;}};
}
describe("optional complete SMTP snapshot for one bounded finite run",()=>{
  it("fully paginates 2578 records once at limit100 and still GETs each contact fresh",async()=>{const s=setup();const a=createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:120000});
    expect(await a.providerSuppression(row,"email")).toMatchObject({allowed:true});expect(s.offsets).toHaveLength(26);expect(s.offsets.at(-1)).toBe(2500);
    expect(await a.providerSuppression(row,"email")).toMatchObject({allowed:true});expect(s.offsets).toHaveLength(26);expect(s.contacts).toHaveLength(2);
    s.setBlocked();expect(await a.providerSuppression(row,"email")).toMatchObject({allowed:false,reason:"provider_email_blacklist"});expect(s.contacts).toHaveLength(3);});
  it("refreshes every page on TTL expiration and never uses stale allow after error",async()=>{const s=setup({count:101}),a=createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:120000});
    expect((await a.providerSuppression(row,"email")).allowed).toBe(true);expect(s.offsets).toEqual([0,100]);
    s.setNow(1120000);s.setFail();expect((await a.providerSuppression(row,"email")).allowed).toBe(false);expect(s.offsets).toEqual([0,100,0]);
    expect((await a.providerSuppression(row,"email")).allowed).toBe(false);expect(s.offsets).toEqual([0,100,0,0]);});
  it.each([{failAt:100},{malformed:true},{changed:true}])("never allows incomplete or changing snapshot %j",async options=>{const s=setup(options),a=createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:120000});
    expect((await a.providerSuppression(row,"email")).allowed).toBe(false);expect((await a.providerSuppression(row,"email")).allowed).toBe(false);
    expect(s.offsets.filter(n=>n===0)).toHaveLength(2);expect(s.boundary.emailSender).not.toHaveBeenCalled();});
  it("default native path remains uncached",async()=>{const s=setup({count:101}),a=createOutageRecoveryLiveAdapters({} as any,s.boundary);
    expect((await a.providerSuppression(row,"email")).allowed).toBe(true);expect((await a.providerSuppression(row,"email")).allowed).toBe(true);expect(s.offsets).toEqual([0,100,0,100]);});
  it("counts distinct sender blocks separately while suppressing their shared email",async()=>{const s=setup();
    s.boundary.fetcher.mockImplementation(async(url:any)=>response(200,String(url).includes("/contacts/")
      ? {emailBlacklisted:false,smsBlacklisted:false}
      : {count:2,contacts:[{email:row.email,senderEmail:"sender-one@local.co.il",blockedAt:"2026-12-21",reason:{code:"hard_bounce"}},
        {email:row.email,senderEmail:"sender-two@local.co.il",blockedAt:"2026-12-22",reason:{code:"hard_bounce"}}]}));
    const a=createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:120000});
    expect(await a.providerSuppression({...row,email:"other@local.co.il"},"email")).toEqual({allowed:true});
    expect(await a.providerSuppression(row,"email")).toEqual({allowed:false,reason:"smtp_block"});});
  it("holds duplicate exact block records rather than mistaking them for a complete snapshot",async()=>{const s=setup();
    const item={email:"blocked@local.co.il",senderEmail:"sender@local.co.il",blockedAt:"2026-12-21",reason:{code:"hard_bounce"}};
    s.boundary.fetcher.mockImplementation(async(url:any)=>response(200,String(url).includes("/contacts/")
      ? {emailBlacklisted:false,smsBlacklisted:false} : {count:2,contacts:[item,{...item}]}));
    const a=createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:120000});
    expect(await a.providerSuppression(row,"email")).toEqual({allowed:false,reason:"provider_suppression_unavailable"});});
  it.each([0,-1,120001,Infinity,1.5])("rejects unbounded or invalid snapshot TTL %s",ttl=>{const s=setup();expect(()=>createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:ttl})).toThrow("ttl_invalid");});
  it("never checks SMS readiness or balance for unconsented recipients",async()=>{const s=setup(),a=createOutageRecoveryLiveAdapters({} as any,s.boundary,{smtpSnapshotTtlMs:120000});
    expect((await a.providerSuppression(row,"sms")).allowed).toBe(false);expect(s.boundary.fetcher).not.toHaveBeenCalled();expect(s.boundary.smsBalance).not.toHaveBeenCalled();});
});
