// src/lib/qr_sign.js
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function loadKeys(){
  const root = path.join(__dirname, '..');
  const privPEM = process.env.CHECKIN_PRIVATE_KEY_PEM || fs.readFileSync(path.join(root,'secrets','checkin_private_key.pem'),'utf8');
  const pubPEM  = fs.readFileSync(path.join(root,'secrets','checkin_public_key.pem'),'utf8');
  const privateKey = crypto.createPrivateKey({ key: privPEM });
  const publicKey  = crypto.createPublicKey({ key: pubPEM });
  return { privateKey, publicKey, pubPEM };
}

export function signPayload(data){
  const { privateKey } = loadKeys();
  const canonical = JSON.stringify({ v:1, rid:data.rid, sid:data.sid, n:Number(data.n||1), ts:Number(data.ts||Math.floor(Date.now()/1000)) });
  const s = crypto.createSign('SHA256');
  s.update(canonical);
  s.end();
  const der = s.sign({ key: privateKey, dsaEncoding:'der' });
  const b64u = (buf)=> buf.toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  return b64u(Buffer.from(canonical,'utf8')) + '.' + b64u(der);
}

export function verifyCompact(compact){
  try{
    const { publicKey } = loadKeys();
    const [p, s] = compact.split('.');
    const b64d = (x)=> Buffer.from(x.replace(/-/g,'+').replace(/_/g,'/'),'base64');
    const payloadBuf = b64d(p);
    const sigBuf = b64d(s);
    const v = crypto.createVerify('SHA256');
    v.update(payloadBuf); v.end();
    const ok = v.verify({ key: publicKey }, sigBuf);
    if(!ok) return null;
    return JSON.parse(payloadBuf.toString('utf8'));
  }catch(e){ return null; }
}
