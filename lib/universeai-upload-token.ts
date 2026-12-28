import { createHmac,timingSafeEqual } from "node:crypto";
function secret(){const value=String(process.env.UAI_KEY||process.env.UNIVERSEAI_API_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||"");if(!value)throw new Error("Upload belum dapat digunakan.");return value}
export function issueUniverseUploadToken(userId:string,url:string,kind:string){const payload=Buffer.from(JSON.stringify({u:userId,url,kind,exp:Date.now()+3*24*60*60*1000})).toString("base64url");const signature=createHmac("sha256",secret()).update(payload).digest("hex");return payload+"."+signature}
export function verifyUniverseUploadToken(token:string,userId:string,url:string,kind:string){
 try{const [payload,signature]=String(token||"").split(".");if(!payload||!signature)return false;const expected=createHmac("sha256",secret()).update(payload).digest("hex"),a=Buffer.from(signature),b=Buffer.from(expected);if(a.length!==b.length||!timingSafeEqual(a,b))return false;const data=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));return data.u===userId&&data.url===url&&data.kind===kind&&Number(data.exp)>Date.now()}catch{return false}
}

export function readUniverseUploadToken(token:string,url:string,kind:string):string {
 try {
  const [payload,signature]=String(token||"").split(".");
  if(!payload||!signature)return "";
  const expected=createHmac("sha256",secret()).update(payload).digest("hex"),a=Buffer.from(signature),b=Buffer.from(expected);
  if(a.length!==b.length||!timingSafeEqual(a,b))return "";
  const data=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
  return data.url===url&&data.kind===kind&&Number(data.exp)>Date.now()&&typeof data.u==="string"?data.u:"";
 } catch { return ""; }
}
