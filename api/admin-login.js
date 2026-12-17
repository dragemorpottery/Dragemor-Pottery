import { adminSecret, adminToken, adminScope, safeEqual } from '../lib/admin-session.js';
export default function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='POST')return res.status(405).json({ok:false,message:'Methode nicht erlaubt.'});
  const secret=adminSecret();
  if(!secret)return res.status(503).json({ok:false,message:'Dieser Verwaltungszugang ist nicht eingerichtet.'});
  if(!safeEqual(req.body?.password,secret))return res.status(401).json({ok:false,message:'Passwort ist nicht korrekt.'});
  res.setHeader('Set-Cookie',`dragemor_admin=${adminToken()}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);
  return res.status(200).json({ok:true,scope:adminScope()});
}
