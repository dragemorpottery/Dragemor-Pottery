import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const scope = () => process.env.VERCEL_ENV === 'preview' ? 'preview' : 'production';
const previewSignature = exp => crypto.createHmac('sha256', process.env.REVIEW_PREVIEW_PASSWORD).update('review-preview:'+exp).digest('hex');
const isAdmin = req => {
  if (scope()==='preview') {
    if (!process.env.REVIEW_PREVIEW_PASSWORD) return false;
    const value = String(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('dp_review_preview='))?.slice('dp_review_preview='.length) || '';
    const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(value);
    if(!match || Number(match[1])<=Math.floor(Date.now()/1000)) return false;
    return crypto.timingSafeEqual(Buffer.from(match[2],'hex'),Buffer.from(previewSignature(match[1]),'hex'));
  }
  if (!process.env.ADMIN_PASSWORD) return false;
  const token = String(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('dragemor_admin='))?.slice('dragemor_admin='.length) || '';
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const expected = crypto.createHmac('sha256', process.env.ADMIN_PASSWORD).update('dragemor-admin').digest('hex');
  return crypto.timingSafeEqual(Buffer.from(token,'hex'),Buffer.from(expected,'hex'));
};
const clean = (x, max) => typeof x === 'string' ? x.trim().slice(0,max) : '';
const publicRow = r => ({display_name:r.display_name,rating:r.rating,body:r.body,created_at:r.submitted_at,verified:r.scope==='production'&&!String(r.invoice_ref).startsWith('MARKET-'),market:String(r.invoice_ref).startsWith('MARKET-')});
const sameOrigin = req => {
  const origin = req.headers.origin;
  const host = String(req.headers.host || '');
  return origin === 'https://' + host || (process.env.VERCEL_ENV !== 'production' && origin === 'http://' + host);
};
async function ensure(sql) {
  await sql.query("CREATE TABLE IF NOT EXISTS shop_reviews (id BIGSERIAL PRIMARY KEY, scope TEXT NOT NULL CHECK (scope IN ('production','preview')), invoice_ref TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL, rating SMALLINT CHECK (rating BETWEEN 1 AND 5), display_name TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','pending','published','rejected')), moderation_reason TEXT, submitted_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(scope,invoice_ref))");
}
export async function serveReviews(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const admin = isAdmin(req);
  const type = clean(req.body?.type,60);
  const stage = scope();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({error:'Methode nicht erlaubt.'});
  if (req.method === 'POST' && (!sameOrigin(req) || !String(req.headers['content-type']||'').includes('application/json'))) return res.status(403).json({error:'Unzulässige Anfrage.'});
  if(req.method==='POST' && type==='reviews-preview-login') {
    if(stage!=='preview' || !process.env.REVIEW_PREVIEW_PASSWORD) return res.status(403).json({error:'Testanmeldung nicht verfügbar.'});
    const password=clean(req.body?.password,200);
    if(!crypto.timingSafeEqual(Buffer.from(hash(password),'hex'),Buffer.from(hash(process.env.REVIEW_PREVIEW_PASSWORD),'hex'))) return res.status(401).json({error:'Testpasswort ungültig.'});
    const exp=String(Math.floor(Date.now()/1000)+3600);
    res.setHeader('Set-Cookie','dp_review_preview='+exp+'.'+previewSignature(exp)+'; Path=/api/send; HttpOnly; Secure; SameSite=Strict; Max-Age=3600');
    return res.status(200).json({success:true});
  }
  const mode = req.query?.mode;
  if ((mode === 'admin' || ['reviews-invite','reviews-moderate'].includes(type)) && !admin) return res.status(401).json({error:'Bitte in der Verwaltung anmelden.',preview:stage==='preview'});
  try {
    if (!process.env.DATABASE_URL) throw new Error('Review database missing');
    const sql = neon(process.env.DATABASE_URL);
    await ensure(sql);
    if (req.method === 'GET') {
      if (mode === 'admin') {
        const rows = await sql.query("SELECT id,invoice_ref,rating,display_name,body,status,moderation_reason,submitted_at FROM shop_reviews WHERE scope=$1 AND status <> 'invited' ORDER BY submitted_at DESC LIMIT 300",[stage]);
        return res.status(200).json({reviews:rows,preview:stage==='preview'});
      }
      const rows = await sql.query("SELECT scope,invoice_ref,rating,display_name,body,submitted_at FROM shop_reviews WHERE scope=$1 AND status='published' ORDER BY submitted_at DESC LIMIT 100",[stage]);
      const [stats] = await sql.query("SELECT COUNT(*)::int AS count,AVG(rating)::float AS average FROM shop_reviews WHERE scope=$1 AND status='published'",[stage]);
      return res.status(200).json({reviews:rows.map(publicRow),count:stats.count,average:stats.average,preview:stage==='preview'});
    }
    if (type === 'reviews-invite') {
      let ref;
      if (stage === 'preview') {
        ref = 'DEMO-' + crypto.randomBytes(10).toString('hex');
      } else {
        const number = clean(req.body?.invoice,80);
        if (!number) return res.status(400).json({error:'Bitte die Rechnungsnummer eingeben.'});
        // Only fulfilled live Stripe or captured live PayPal purchases, never test invoices.
        const rows = await sql.query("SELECT i.id FROM invoices i WHERE i.invoice_number=$1 AND (i.stripe_session_id LIKE 'cs_live_%' OR EXISTS (SELECT 1 FROM paypal_orders p WHERE i.stripe_session_id='paypal_'||p.id AND p.sandbox=false AND p.capture_id IS NOT NULL)) LIMIT 2",[number]);
        if (rows.length!==1) return res.status(404).json({error:'Keine eindeutige bezahlte Live-Rechnung gefunden.'});
        ref = String(rows[0].id);
      }
      const token = crypto.randomBytes(32).toString('hex');
      const rows = await sql.query("INSERT INTO shop_reviews (scope,invoice_ref,token_hash,expires_at) VALUES ($1,$2,$3,NOW()+INTERVAL '60 days') ON CONFLICT (scope,invoice_ref) DO UPDATE SET token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at WHERE shop_reviews.status='invited' RETURNING id",[stage,ref,hash(token)]);
      if (!rows.length) return res.status(409).json({error:'Zu dieser Bestellung wurde bereits eine Bewertung abgegeben.'});
      return res.status(200).json({token,preview:stage==='preview'});
    }
    if (type === 'reviews-market-submit') {
      const name = clean(req.body?.name,60) || 'Anonym';
      const body = clean(req.body?.body,1500);
      const rating = Number(req.body?.rating);
      if (clean(req.body?.website,200)) return res.status(400).json({error:'Bitte versuche es erneut.'});
      if (!Number.isInteger(rating) || rating<1 || rating>5 || body.length<10 || req.body?.publishConsent!==true || req.body?.marketVisit!==true) return res.status(400).json({error:'Bitte Sterne, mindestens zehn Zeichen, Marktbesuch und Veröffentlichung bestätigen.'});
      // Store a short time-bucket digest, never the raw network address.
      const rateKey = process.env.REVIEW_RATE_LIMIT_SECRET || (stage === 'production' ? process.env.ADMIN_PASSWORD : '');
      if (!rateKey) throw new Error('Review rate limit key missing');
      const ip = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown').slice(0,128);
      const bucket = Math.floor(Date.now()/300000);
      const key = crypto.createHmac('sha256',rateKey).update('market-review:'+stage+':'+ip+':'+bucket).digest('hex');
      const ref = 'MARKET-' + key;
      const rows = await sql.query("INSERT INTO shop_reviews (scope,invoice_ref,token_hash,expires_at,rating,display_name,body,status,submitted_at) VALUES ($1,$2,$3,NOW(),$4,$5,$6,'pending',NOW()) ON CONFLICT (scope,invoice_ref) DO NOTHING RETURNING id",[stage,ref,hash(crypto.randomBytes(32)),rating,name,body]);
      if (!rows.length) return res.status(429).json({error:'Für diese Verbindung wurde gerade eine Markt-Bewertung eingereicht. Bitte versuche es später erneut.'});
      return res.status(200).json({success:true});
    }
    if (type === 'reviews-submit') {
      const token = clean(req.body?.token,64);
      const name = clean(req.body?.name,60) || 'Anonym';
      const body = clean(req.body?.body,1500);
      const rating = Number(req.body?.rating);
      if (!/^[a-f0-9]{64}$/.test(token) || !Number.isInteger(rating) || rating<1 || rating>5 || body.length<10 || req.body?.publishConsent!==true) return res.status(400).json({error:'Bitte Sterne, mindestens zehn Zeichen und die Veröffentlichung bestätigen.'});
      const rows = await sql.query("UPDATE shop_reviews SET rating=$1,display_name=$2,body=$3,status='pending',submitted_at=NOW() WHERE scope=$4 AND token_hash=$5 AND status='invited' AND expires_at>NOW() RETURNING id",[rating,name,body,stage,hash(token)]);
      if (!rows.length) return res.status(400).json({error:'Der Bewertungslink ist ungültig, abgelaufen oder wurde bereits benutzt.'});
      return res.status(200).json({success:true});
    }
    if (type === 'reviews-moderate') {
      const id = clean(String(req.body?.id||''),30);
      const status = req.body?.status;
      const reason = clean(req.body?.reason,100);
      const allowed = ['Personenbezogene Daten','Beleidigung oder rechtswidriger Inhalt','Spam oder sachfremder Inhalt'];
      if (!/^[0-9]+$/.test(id) || !['published','rejected'].includes(status) || (status==='rejected' && !allowed.includes(reason))) return res.status(400).json({error:'Ungültige Moderation.'});
      const rows = await sql.query("UPDATE shop_reviews SET status=$1,moderation_reason=$2 WHERE id=$3::bigint AND scope=$4 AND status IN ('pending','published','rejected') RETURNING id",[status,status==='rejected'?reason:null,id,stage]);
      return rows.length ? res.status(200).json({success:true}) : res.status(404).json({error:'Bewertung nicht gefunden.'});
    }
    return res.status(400).json({error:'Unbekannte Aktion.'});
  } catch (e) {
    console.error('Shop reviews:',e.code||e.name);
    return res.status(503).json({error:'Bewertungen sind vorübergehend nicht verfügbar.'});
  }
}
