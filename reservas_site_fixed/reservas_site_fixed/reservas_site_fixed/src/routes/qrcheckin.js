// src/routes/qrcheckin.js
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from '../db.js';
import dayjs from 'dayjs';
import { loadKeys, signPayload, verifyCompact } from '../lib/qr_sign.js';
import QRCode from 'qrcode';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const router = express.Router();

/**
 * GET /reserva/:id/pase
 * Render a printable pass ("comprobante") with a QR code embedding a signed payload.
 */
router.get('/reserva/:id/pase', async (req, res) => {
  const rid = req.params.id;
  const r = db.prepare(`
    SELECT r.*, s.id as slot_id, s.start_at, s.end_at, a.name AS act_name
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
    WHERE r.id = ?
  `).get(rid);
  if(!r) return res.status(404).render('404', { title: 'No encontrado' });

  const payloadCompact = signPayload({ rid: r.id, sid: r.slot_id, n: r.party_size, ts: Math.floor(Date.now()/1000) });
  // Generate a dataURL QR image
  const qrDataUrl = await QRCode.toDataURL(payloadCompact, { margin: 1, scale: 6 });

  res.render('reservation_pass', {
    title: 'Pase de acceso',
    r,
    dayjs,
    compact: payloadCompact,
    qrDataUrl
  });
});

/**
 * GET /qrcheckin/config.json
 * Returns the public key and algorithm info for the offline validator to verify signatures.
 * The service worker will cache this for offline use.
 */
router.get('/qrcheckin/config.json', (req, res) => {
  const { pubPEM } = loadKeys();
  res.json({
    alg: 'ECDSA-P256-SHA256',
    publicKeyPem: pubPEM,
    // TTL hint for caching
    fetchedAt: new Date().toISOString()
  });
});

/**
 * POST /api/checkin/sync
 * Body: { items: [{ compact, scanned_at_iso, device_id }] }
 * For each item, server verifies signature and records visit_history if not yet recorded.
 * Also marks reservation.checked_in_at = now if not set.
 */
router.post('/api/checkin/sync', express.json(), (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const results = [];

  for(const it of items){
    const { compact, scanned_at_iso, device_id } = it || {};
    const parsed = verifyCompact(compact || '');
    if(!parsed){
      results.push({ ok:false, error:'invalid_signature' });
      continue;
    }
    const { rid, sid, n } = parsed;

    const r = db.prepare(`
      SELECT r.*, s.start_at, s.end_at, a.id AS activity_id, a.name AS activity_name
      FROM reservation r
      JOIN schedule_slot s ON s.id = r.slot_id
      JOIN activity a ON a.id = s.activity_id
      WHERE r.id = ?
    `).get(rid);

    if(!r){
      results.push({ ok:false, error:'reservation_not_found', rid });
      continue;
    }

    // Deduplicate by reservation_id in visit_history
    const already = db.prepare('SELECT 1 FROM visit_history WHERE reservation_id = ? LIMIT 1').get(rid);
    if(already){
      results.push({ ok:true, dedup:true, rid });
      continue;
    }

    const nowIso = new Date().toISOString();

    // Insert history row
    db.prepare(`
      INSERT INTO visit_history
      (id, reservation_id, record_at, activity_id, activity_name, slot_id, start_at, people_json, phone, email, pay_method, amount_cents, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      r.id,
      scanned_at_iso || nowIso,
      r.activity_id,
      r.activity_name,
      r.slot_id,
      r.start_at,
      JSON.stringify({ count: Number(n||r.party_size||1) }),
      r.phone || '',
      r.email || '',
      r.pay_method || '',
      Number(r.amount_cents||0),
      `Check-in por ${device_id||'dispositivo'}`
    );

    // Mark reservation checked_in_at
    db.prepare('UPDATE reservation SET checked_in_at = ? WHERE id = ?').run(nowIso, r.id);

    results.push({ ok:true, rid });
  }

  res.json({ ok:true, results });
});

export default router;
