// src/lib/qr_sign.js
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Load EC P-256 private/public keys from env or files.
 * - Private key for signing: process.env.CHECKIN_PRIVATE_KEY_PEM or src/secrets/checkin_private_key.pem
 * - Public key for verification: src/secrets/checkin_public_key.pem (also exposed via /qrcheckin/config.json)
 */
export function loadKeys(){
  const rootDir = path.join(__dirname, '..');
  const defaultPriv = path.join(rootDir, 'secrets', 'checkin_private_key.pem');
  const defaultPub  = path.join(rootDir, 'secrets', 'checkin_public_key.pem');

  const privPEM = process.env.CHECKIN_PRIVATE_KEY_PEM || fs.readFileSync(defaultPriv, 'utf8');
  const pubPEM  = fs.readFileSync(defaultPub, 'utf8');

  const privateKey = crypto.createPrivateKey({ key: privPEM });
  const publicKey  = crypto.createPublicKey({ key: pubPEM });

  return { privateKey, publicKey, pubPEM };
}

/**
 * Create a compact QR payload:
 *   {
 *     v: 1,        // version
 *     rid: '...',  // reservation id
 *     sid: '...',  // slot id
 *     n:  number,  // party size
 *     ts: unix seconds issued at
 *   }
 * The signature is ECDSA P-256 over SHA-256 of the canonical JSON string (no spaces, sorted keys).
 * We encode as base64url: base64url(JSON) + '.' + base64url(SIG_DER)
 */
export function signPayload(data){
  const { privateKey } = loadKeys();
  const canonical = JSON.stringify({
    v: 1,
    rid: data.rid,
    sid: data.sid,
    n:  Number(data.n||1),
    ts: Number(data.ts || Math.floor(Date.now()/1000))
  });
  const sign = crypto.createSign('SHA256');
  sign.update(canonical);
  sign.end();
  const der = sign.sign({ key: privateKey, dsaEncoding: 'der' });
  const b64u = (buf)=> buf.toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  return b64u(Buffer.from(canonical, 'utf8')) + '.' + b64u(der);
}

/**
 * Verify a compact payload and return parsed object if valid, else null.
 */
export function verifyCompact(compact){
  try{
    const { publicKey } = loadKeys();
    const [payloadB64u, sigB64u] = compact.split('.');
    const b64d = (s)=> Buffer.from(s.replace(/-/g,'+').replace(/_/g,'/'), 'base64');
    const payloadBuf = b64d(payloadB64u);
    const sigBuf = b64d(sigB64u);
    const verify = crypto.createVerify('SHA256');
    verify.update(payloadBuf);
    verify.end();
    const ok = verify.verify({ key: publicKey }, sigBuf);
    if(!ok) return null;
    const obj = JSON.parse(payloadBuf.toString('utf8'));
    return obj;
  }catch(e){
    return null;
  }
}
