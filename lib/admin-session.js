import crypto from 'node:crypto';
export function adminScope(env=process.env) {
  if(env.VERCEL_ENV==='preview'){
    if(env.VERCEL_GIT_COMMIT_REF==='feat/review-email-invitations'&&env.PAYPAL_TEST_DATABASE_URL&&env.DATABASE_URL===env.PAYPAL_TEST_DATABASE_URL&&env.REVIEW_PREVIEW_PASSWORD)return 'preview';
    return null;
  }
  return env.ADMIN_PASSWORD?'production':null;
}
export function adminSecret(env=process.env){const scope=adminScope(env);return scope==='preview'?env.REVIEW_PREVIEW_PASSWORD:scope==='production'?env.ADMIN_PASSWORD:null;}
export function safeEqual(a,b){const x=Buffer.from(String(a??'')),y=Buffer.from(String(b??''));return x.length===y.length&&x.length>0&&crypto.timingSafeEqual(x,y);}
export function adminToken(env=process.env){const secret=adminSecret(env);return secret?crypto.createHmac('sha256',secret).update(adminScope(env)==='preview'?'dragemor-order-preview':'dragemor-admin').digest('hex'):null;}
export function isAdmin(req,env=process.env){const token=String(req.headers?.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('dragemor_admin='))?.slice('dragemor_admin='.length);return !!adminToken(env)&&safeEqual(token,adminToken(env));}
export function validAdminOrigin(req,env=process.env){
  const origin=String(req.headers?.origin||'');
  if(adminScope(env)==='production')return ['https://www.dragemor-pottery.de','https://dragemor-pottery.de'].includes(origin);
  return [env.VERCEL_URL,env.VERCEL_BRANCH_URL].filter(Boolean).map(host=>'https://'+host).includes(origin);
}
