import { isAdmin,adminScope } from '../lib/admin-session.js';
export default function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  if(!isAdmin(req))return res.status(401).json({authenticated:false});
  return res.status(200).json({authenticated:true,scope:adminScope()});
}
