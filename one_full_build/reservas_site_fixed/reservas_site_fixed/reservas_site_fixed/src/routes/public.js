// src/routes/public.js
import express from 'express';
import { db, id } from '../db.js';
import dayjs from 'dayjs';

const router = express.Router();

// HOME: carrusel + últimas publicaciones + actividades
router.get('/', (req, res) => {
  const carouselPubs = db.prepare(
    `SELECT *
       FROM publication
      WHERE published = 1 AND COALESCE(home_carousel, 0) = 1
      ORDER BY COALESCE(carousel_order, 0) ASC, created_at DESC
      LIMIT 10`
  ).all();

  const pubs = db.prepare(
    `SELECT *
       FROM publication
      WHERE published = 1
      ORDER BY created_at DESC
      LIMIT 6`
  ).all();

  const acts = db.prepare(
    `SELECT *
       FROM activity
      ORDER BY created_at DESC
      LIMIT 6`
  ).all();

  res.render('index', { title: 'Inicio', carouselPubs, pubs, acts, dayjs });
});

// LISTADO PUBLICACIONES
router.get('/publicaciones', (req, res) => {
  const pubs = db.prepare(
    `SELECT *
       FROM publication
      WHERE published = 1
      ORDER BY created_at DESC`
  ).all();
  res.render('publications', { title: 'Publicidad', pubs });
});

// LISTADO ACTIVIDADES
router.get('/actividades', (req, res) => {
  const acts = db.prepare(
    `SELECT *
       FROM activity
      ORDER BY created_at DESC`
  ).all();
  res.render('activities', { title: 'Actividades', acts });
});

// DETALLE ACTIVIDAD
router.get('/actividad/:id', (req, res) => {
  const act = db.prepare('SELECT * FROM activity WHERE id = ?').get(req.params.id);
  if (!act) return res.status(404).render('404', { title: 'No encontrado' });

  const slots = db.prepare(
    `SELECT *
       FROM schedule_slot
      WHERE activity_id = ? AND published = 1
      ORDER BY start_at`
  ).all(act.id);

  res.render('activity_detail', { title: act.name, act, slots, dayjs });
});

// CHECKOUT (GET)
// Mostrar checkout de un horario
router.get('/reservar/:slotId', (req, res) => {
  const slot = db.prepare(`
    SELECT s.*, a.name AS act_name, a.id AS act_id, a.media_json
    FROM schedule_slot s
    JOIN activity a ON a.id = s.activity_id
    WHERE s.id = ?
  `).get(req.params.slotId);

  if (!slot) {
    return res.status(404).render('404', { title: 'No encontrado' });
  }

  const act = { id: slot.act_id, name: slot.act_name, media_json: slot.media_json };

  res.render('checkout', {
    title: 'Reservar',
    act,
    slot,                // <- usa slot.price_cents en la vista
    error: null,
    MP_PUBLIC_KEY: res.locals.MP_PUBLIC_KEY,
    PAYPAL_CLIENT_ID: res.locals.PAYPAL_CLIENT_ID,
    dayjs
  });
});

// CHECKOUT (POST)
// Crear la reserva del horario (con datos por persona)
router.post('/reservar/:slotId', (req, res) => {
  const slot = db.prepare(`SELECT * FROM schedule_slot WHERE id=?`).get(req.params.slotId);
  if (!slot) {
    return res.status(404).render('404', { title: 'No encontrado' });
  }

  const available = (slot.capacity_total - (slot.capacity_reserved || 0));
  const qty = parseInt(req.body.party_size || '1', 10);

  if (qty > available) {
    const act = db.prepare(`SELECT * FROM activity WHERE id=?`).get(slot.activity_id);
    return res.render('checkout', {
      title: 'Reservar',
      act,
      slot,
      error: 'No hay cupos suficientes',
      MP_PUBLIC_KEY: res.locals.MP_PUBLIC_KEY,
      PAYPAL_CLIENT_ID: res.locals.PAYPAL_CLIENT_ID,
      dayjs
    });
  }

  // Normalizar miembros (req.body.members llega como array o como objeto indexado)
  let members = [];
  if (req.body.members) {
    if (Array.isArray(req.body.members)) {
      members = req.body.members;
    } else {
      members = Object.keys(req.body.members)
        .sort((a,b)=>Number(a)-Number(b))
        .map(k => req.body.members[k]);
    }
  }

  // Validación: debe haber datos completos de cada persona
  if (members.length !== qty || members.some(m => !(m?.first_name && m?.last_name_p && m?.last_name_m && m?.age_range))) {
    const act = db.prepare(`SELECT * FROM activity WHERE id=?`).get(slot.activity_id);
    return res.render('checkout', {
      title: 'Reservar',
      act,
      slot,
      error: 'Completa los datos (nombre y apellidos) y rango de edad para cada persona.',
      MP_PUBLIC_KEY: res.locals.MP_PUBLIC_KEY,
      PAYPAL_CLIENT_ID: res.locals.PAYPAL_CLIENT_ID,
      dayjs
    });
  }

  // Bloquear cupos
  db.prepare(`UPDATE schedule_slot SET capacity_reserved = capacity_reserved + ? WHERE id=?`).run(qty, slot.id);

  const unit_price_cents = slot.price_cents || 0;

  const r = {
    id: id(),
    slot_id: slot.id,
    activity_id: slot.activity_id,
    holder_name: req.body.holder_name,
    phone: req.body.phone,
    email: req.body.email || '',
    party_size: qty,
    companions: JSON.stringify(members), // guardamos los datos por persona
    notes: req.body.notes || '',
    pay_method: req.body.pay_method || 'deposit',
    amount_cents: unit_price_cents * qty,
    status: 'pending'
  };

  db.prepare(`
    INSERT INTO reservation (id, slot_id, activity_id, holder_name, phone, email, party_size, companions, notes, pay_method, amount_cents, status)
    VALUES (@id,@slot_id,@activity_id,@holder_name,@phone,@email,@party_size,@companions,@notes,@pay_method,@amount_cents,@status)
  `).run(r);

  const act = db.prepare('SELECT * FROM activity WHERE id=?').get(slot.activity_id);

  res.render('reservation_success', {
    title: 'Reserva creada',
    r,
    members,
    slot,
    act,
    dayjs
  });
});




// BUSCAR MIS RESERVAS
router.get('/mis-reservas', (req, res) => {
  res.render('reservation_lookup', { title: 'Mis reservas', results: null, error: null });
});

router.post('/mis-reservas', (req, res) => {
  const { code, phone_last } = req.body;
  const rows = db.prepare(`
    SELECT r.*, a.name AS act_name, s.start_at, s.end_at
      FROM reservation r
      JOIN activity a      ON a.id = r.activity_id
      JOIN schedule_slot s ON s.id = r.slot_id
     WHERE r.id = ? AND substr(r.phone, length(r.phone) - 1, 2) = ?
  `).all(code, phone_last);

  if (!rows.length) {
    return res.render('reservation_lookup', { title: 'Mis reservas', results: null, error: 'No se encontró la reserva' });
  }
  res.render('reservation_lookup', { title: 'Mis reservas', results: rows, error: null });
});

// Páginas informativas
router.get('/historia', (req, res) => {
  const page = db.prepare('SELECT * FROM page WHERE slug = ?').get('historia');
  res.render('historia', { title: 'Historia', page });
});

router.get('/contacto', (req, res) => {
  res.render('contacto', { title: 'Contacto', sent: false });
});

router.post('/contacto', (req, res) => {
  const { name, email, message } = req.body;
  db.prepare('INSERT INTO contact_message (id, name, email, message) VALUES (?, ?, ?, ?)')
    .run(id(), name || '', email || '', message || '');
  res.render('contacto', { title: 'Contacto', sent: true });
});

export default router;
