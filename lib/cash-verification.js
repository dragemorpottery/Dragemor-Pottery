import crypto from 'node:crypto';
import {isIP} from 'node:net';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const mac=(secret,value)=>crypto.createHmac('sha256',secret).update(value).digest('hex');
const binding=({ids,customer,id},secret)=>mac(secret,JSON.stringify(['cash-identity',id,[...ids].sort(),customer]));
const codeHash=(id,code,secret)=>mac(secret,JSON.stringify(['cash-code',id,code]));
const secretOK=secret=>typeof secret==='string'&&secret.length>=32;

export async function ensureCashVerification(sql){
  await sql`CREATE TABLE IF NOT EXISTS cash_verification (
    id TEXT PRIMARY KEY, binding TEXT NOT NULL, code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS cash_verification_limits (
    key TEXT NOT NULL, bucket BIGINT NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY(key,bucket)
  )`;
}
async function allow(sql,key,max){
  const [row]=await sql`INSERT INTO cash_verification_limits(key,bucket,count)
    VALUES (${key},floor(extract(epoch from NOW())/900)::bigint,1)
    ON CONFLICT(key,bucket) DO UPDATE SET count=cash_verification_limits.count+1
    WHERE cash_verification_limits.count < ${max} RETURNING count`;
  if(!row)throw fail('Zu viele Code-Anfragen. Bitte versuche es in einigen Minuten erneut.',429);
}
export async function sendCashCode(email,code,{preview=false}={}){
  const response=await fetch('https://api.resend.com/emails',{
    method:'POST',signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({from:'Dragemor Pottery <kontakt@dragemor-pottery.de>',to:[email],
      subject:(preview?'[TEST] ':'')+'Dein Bestätigungscode – Dragemor Pottery',
      text:'Dein Bestätigungscode lautet: '+code+'\n\nEr ist 15 Minuten gültig. Gib ihn im Shop ein, um deine E-Mail-Adresse zu bestätigen und die Abholbestellung abzuschließen. Es wurde noch keine Bestellung ausgelöst. Wenn du keinen Code angefordert hast, kannst du diese Nachricht ignorieren.'})
  });
  if(!response.ok)throw fail('Der Code konnte noch nicht zugestellt werden. Bitte versuche es später erneut.',503);
}
export async function issueCashCode(sql,order,{secret=process.env.CASH_CODE_SECRET,ip='',send=sendCashCode,preview=false}={}){
  if(!secretOK(secret))throw fail('Die E-Mail-Bestätigung ist derzeit nicht verfügbar.',503);
  await ensureCashVerification(sql);
  await sql`DELETE FROM cash_verification WHERE expires_at<NOW()-INTERVAL '1 day'`;
  await sql`DELETE FROM cash_verification_limits WHERE bucket<floor(extract(epoch from NOW())/900)::bigint-96`;
  await allow(sql,'email:'+mac(secret,order.customer.email),3);
  await allow(sql,'ip:'+mac(secret,isIP(ip)?ip:'unknown'),12);
  await allow(sql,'all',80);
  const code=String(crypto.randomInt(0,1000000)).padStart(6,'0');
  const hash=codeHash(order.id,code,secret);
  const [row]=await sql`INSERT INTO cash_verification(id,binding,code_hash,expires_at)
    VALUES (${order.id},${binding(order,secret)},${hash},NOW()+INTERVAL '15 minutes')
    ON CONFLICT(id) DO UPDATE SET binding=EXCLUDED.binding,code_hash=EXCLUDED.code_hash,attempts=0,
      expires_at=EXCLUDED.expires_at,verified_at=NULL,created_at=NOW()
    WHERE cash_verification.verified_at IS NULL
      AND cash_verification.created_at<NOW()-INTERVAL '45 seconds'
    RETURNING id`;
  if(!row)throw fail('Ein Code wurde bereits angefordert. Warte bitte kurz oder verwende deinen vorhandenen Code.',429);
  try{await send(order.customer.email,code,{preview});}
  catch(error){await sql`DELETE FROM cash_verification WHERE id=${order.id} AND code_hash=${hash} AND verified_at IS NULL`;throw error;}
}
export async function verifyCashCode(sql,order,code,{secret=process.env.CASH_CODE_SECRET}={}){
  if(!secretOK(secret))throw fail('Die E-Mail-Bestätigung ist derzeit nicht verfügbar.',503);
  if(typeof code!=='string'||!/^\d{6}$/.test(code))throw fail('Bitte gib den sechsstelligen Bestätigungscode ein.',400);
  await ensureCashVerification(sql);
  const hash=codeHash(order.id,code,secret);
  const [row]=await sql`UPDATE cash_verification SET
    attempts=attempts+CASE WHEN code_hash=${hash} THEN 0 ELSE 1 END,
    verified_at=CASE WHEN code_hash=${hash} THEN COALESCE(verified_at,NOW()) ELSE verified_at END
    WHERE id=${order.id} AND binding=${binding(order,secret)} AND expires_at>NOW() AND attempts<5
    RETURNING code_hash=${hash} AS valid`;
  if(!row?.valid)throw fail('Der Code ist falsch, abgelaufen oder wurde zu oft eingegeben. Bitte prüfe ihn oder fordere einen neuen Code an.',403);
}
