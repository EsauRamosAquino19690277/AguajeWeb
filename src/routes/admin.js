// src/routes/admin.js
import express from 'express';
import { db, id, releaseCapacity, autoExpirePending } from '../db.js';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import dayjs from 'dayjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const router = express.Router();


// ---- Subidas (imágenes / video) ----
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'public', 'uploads')),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = path.extname(safe) || '';
    cb(null, unique + ext.toLowerCase());
  }
});
const fileFilter = (req, file, cb) => {
  /image\//.test(file.mimetype) || /video\//.test(file.mimetype) ? cb(null, true) : cb(new Error('Tipo no permitido'));
};
const upload = multer({ storage, fileFilter, limits: { fileSize: 15 * 1024 * 1024 } });

function parsePagination(req){
  const allowed = [10,25,50,100];
  const pageSize = allowed.includes(Number(req.query.pageSize)) ? Number(req.query.pageSize) : 10;
  const page = Math.max(1, parseInt(req.query.page || '1', 10));
  const offset = (page - 1) * pageSize;
  return { page, pageSize, offset };
}

// ---- Auth mínima ----
function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.redirect('/admin/login');
}

router.get('/login', (req, res) => res.render('admin/login', { title: 'Admin - Login', error: null }));
router.post('/login', (req, res) => {
  const pass = req.body.password || '';
  if (pass === (process.env.ADMIN_PASSWORD || 'admin123')) {
    req.session.isAdmin = true;
    return res.redirect('/admin');
  }
  res.render('admin/login', { title: 'Admin - Login', error: 'Clave incorrecta' });
});

router.get('/logout', (req, res) => { req.session.destroy(() => res.redirect('/')); });

// ---- Dashboard ----
// NO usamos r.activity_id. Juntamos reservation -> schedule_slot -> activity
router.get('/', requireAdmin, (req, res) => {
  const { page, pageSize } = parsePagination(req);
  const total = db.prepare(`
    SELECT COUNT(1) AS c
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
  `).get().c || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * pageSize;
  const upcoming = db.prepare(`
    SELECT r.*, a.name AS act_name, s.start_at, s.end_at
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
    ORDER BY s.start_at ASC
    LIMIT ? OFFSET ?
  `).all(pageSize, offset);
  res.render('admin/dashboard', { title: 'Admin - Panel', upcoming, dayjs, page: currentPage, pageSize, totalPages, total });
});

// ---- Ajustes del sitio ----
// POST /ajustes
router.post('/ajustes', requireAdmin, upload.single('logo_file'), (req, res) => {
  // <-- ¡IMPORTANTE! SIEMPRE req.body, no "body" a secas
  const {
    title = '',
    navbar_color = '',
    phone = '',
    facebook_url = '',
    instagram_url = '',
    tiktok_url = '',
    survey_url = '',
    privacy_text = '',
    address = '',
    maps_embed_url = ''
  } = req.body;

  // Si subieron logo, lo guardamos; si no, respetamos el anterior
  const logo_url = req.file ? ('/uploads/' + req.file.filename) : '';

  // Acepta solo "embed" de Google Maps (evita pegar una URL de mapa normal)
  const maps = (typeof maps_embed_url === 'string' &&
                maps_embed_url.startsWith('https://www.google.com/maps/embed?'))
               ? maps_embed_url : '';

  const row = db.prepare('SELECT id FROM site_settings WHERE id=?').get('default');

  if (row) {
    db.prepare(`
      UPDATE site_settings
         SET title = ?,
             navbar_color = ?,
             phone = ?,
             facebook_url = ?,
      instagram_url = ?,
      tiktok_url = ?,
      survey_url = ?,
      privacy_text = ?,
      address = ?,
      maps_embed_url = ?,
             logo_url = COALESCE(NULLIF(?, ''), logo_url)
       WHERE id = 'default'
    `).run(
      title, navbar_color, phone,
      facebook_url, instagram_url, tiktok_url,
      survey_url, privacy_text, address, maps,
      logo_url
    );
  } else {
    db.prepare(`
      INSERT INTO site_settings
      (id, title, navbar_color, phone, facebook_url, instagram_url, tiktok_url, survey_url, privacy_text, address, maps_embed_url, logo_url)
      VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      title, navbar_color, phone,
      facebook_url, instagram_url, tiktok_url,
      survey_url, privacy_text, address, maps, logo_url
    );
  }

  res.redirect('/admin/ajustes');
});

// GET /ajustes  -> muestra el formulario de ajustes del sitio
router.get('/ajustes', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM site_settings WHERE id=?').get('default') || {};
  res.render('admin/settings', { title: 'Admin - Ajustes', s: row });
});


// ---- Páginas (Historia) ----
router.get('/paginas', requireAdmin, (req, res) => {
  const historia = db.prepare('SELECT * FROM page WHERE slug=?').get('historia');
  res.render('admin/pages', { title: 'Admin - Páginas', historia });
});

router.post('/paginas/historia', requireAdmin, upload.array('media_files', 12), (req, res) => {
  const { title, body, media_json } = req.body;
  let media = [];
  if (req.files && req.files.length) media = req.files.map(f => '/uploads/' + f.filename);
  else if (media_json) { try { media = JSON.parse(media_json); } catch { media = []; } }

  const exists = db.prepare('SELECT slug FROM page WHERE slug=?').get('historia');
  if (exists) {
    db.prepare('UPDATE page SET title=?, body=?, media_json=?, updated_at=CURRENT_TIMESTAMP WHERE slug=?')
      .run(title, body, JSON.stringify(media), 'historia');
  } else {
    db.prepare('INSERT INTO page (slug, title, body, media_json) VALUES (?,?,?,?)')
      .run('historia', title, body, JSON.stringify(media));
  }
  res.redirect('/admin/paginas');
});

const requireAdminPub = (typeof requireAdmin === 'function')
  ? requireAdmin
  : (req, res, next) => {
      if (req.session && req.session.isAdmin) return next();
      return res.redirect('/admin/login');
    };

// Si ya existe "upload" (multer) en tu admin.js, lo reutilizamos.
// Si no existe, creamos un "upload" NO-OP (no rompe, pero no sube archivos).
const uploadAny = (typeof upload !== 'undefined' && upload?.fields)
  ? upload
  : { fields: () => (req, res, next) => next() };

// ---- Publicaciones ----
router.get('/publicaciones', requireAdmin, (req, res) => {
  const pubs = db.prepare(`
    SELECT id, title, body, hero_url, video_url, is_linked, activity_id, cta_label, cta_url,
           published, COALESCE(home_carousel,0) AS home_carousel, COALESCE(carousel_order,0) AS carousel_order
      FROM publication
     ORDER BY created_at DESC
  `).all();
  res.render('admin/publications', { title: 'Admin - Publicaciones', pubs });
});
// CREAR publicación
router.post(
  '/publicaciones',
  requireAdmin,
  upload.fields([{ name: 'hero_file', maxCount: 1 }, { name: 'video_file', maxCount: 1 }]),
  (req, res) => {
    const title = (req.body.title || '').trim();
    const body  = (req.body.body  || '').trim();

    // Soporta mode=solo|link y compatibilidad con is_linked=0|1
    const mode = (req.body.mode || req.body.type || '').toLowerCase();
    let is_linked = (mode === 'link' || mode === 'enlaza' || mode === 'link_activity');
    if (req.body.is_linked !== undefined) {
      is_linked = (req.body.is_linked === '1' || req.body.is_linked === 'true');
    }

    const activity_id = is_linked ? (req.body.activity_id || null) : null;
    const cta_label   = is_linked ? (req.body.cta_label   || '')  : '';
    let   cta_url     = is_linked ? (req.body.cta_url     || '')  : '';

    if (is_linked && activity_id && !cta_url) {
      cta_url = `/actividad/${activity_id}`;
    }

    const published      = (req.body.published === '1' || req.body.published === 'on');
    const home_carousel  = req.body.home_carousel ? 1 : 0;
    const carousel_order = parseInt(req.body.carousel_order || '0', 10);

    let heroPath  = (req.body.hero_url  || '').trim();
    if (req.files?.hero_file?.[0])  heroPath  = '/uploads/' + req.files.hero_file[0].filename;

    let videoPath = (req.body.video_url || '').trim();
    if (req.files?.video_file?.[0]) videoPath = '/uploads/' + req.files.video_file[0].filename;

    db.prepare(`
      INSERT INTO publication
        (id, title, body, hero_url, video_url, is_linked, activity_id, cta_label, cta_url, published, home_carousel, carousel_order)
      VALUES
        (?,  ?,     ?,    ?,        ?,         ?,         ?,           ?,         ?,       ?,         ?,              ?)
    `).run(
      id(),
      title,
      body,
      heroPath,
      videoPath,
      is_linked ? 1 : 0,
      activity_id,
      cta_label,
      cta_url,
      published ? 1 : 0,
      home_carousel,
      carousel_order
    );

    res.redirect('/admin/publicaciones');
  }
);

// (opcional) eliminar
router.post('/publicaciones/:id/delete', requireAdmin, (req,res)=>{
  db.prepare('DELETE FROM publication WHERE id=?').run(req.params.id);
  res.redirect('/admin/publicaciones');
});

// ---- Publicaciones de turistas ----
router.get('/turistas', requireAdmin, (req, res) => {
  const status = ['pending','approved','denied'].includes(String(req.query.status)) ? req.query.status : 'pending';
  const { page, pageSize } = parsePagination(req);
  const total = db.prepare('SELECT COUNT(1) AS c FROM traveler_post WHERE status = ?').get(status).c || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * pageSize;
  const list = db.prepare(`
    SELECT *
      FROM traveler_post
     WHERE status = ?
     ORDER BY datetime(created_at) DESC
     LIMIT ? OFFSET ?
  `).all(status, pageSize, offset).map(p => ({
    ...p,
    media: (() => { try { return JSON.parse(p.media_json || '[]'); } catch { return []; } })()
  }));
  res.render('admin/tourists', { title: 'Admin - Turistas', list, status, page: currentPage, pageSize, total, totalPages, dayjs });
});

router.post('/turistas/:id/status', requireAdmin, (req, res) => {
  const allowed = ['approved', 'denied', 'pending'];
  const newStatus = allowed.includes(req.body.status) ? req.body.status : 'pending';
  db.prepare('UPDATE traveler_post SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(newStatus, req.params.id);
  res.redirect('back');
});

// ---- Actividades ----
router.get('/actividades', requireAdmin, (req, res) => {
  const acts = db.prepare('SELECT * FROM activity ORDER BY created_at DESC').all();
  res.render('admin/activities', { title: 'Admin - Actividades', acts });
});

router.post('/actividades', requireAdmin, upload.array('media_files', 12), (req, res) => {
  const { name, description, location, base_price, media_json, policy } = req.body;
  let mediaList = [];
  if (req.files && req.files.length) mediaList = req.files.map(f => '/uploads/' + f.filename);
  else if (media_json) { try { mediaList = JSON.parse(media_json); } catch { mediaList = []; } }

  db.prepare('INSERT INTO activity (id,name,description,location,base_price,media_json,policy) VALUES (?,?,?,?,?,?,?)')
    .run(id(), name, description || '', location || '', parseInt(base_price || '0', 10), JSON.stringify(mediaList), policy || '');
  res.redirect('/admin/actividades');
});

router.post('/actividades/:id/delete', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM activity WHERE id=?').run(req.params.id);
  res.redirect('/admin/actividades');
});

// ---- Horarios ----
router.get('/slots/:actId', requireAdmin, (req, res) => {
  const act = db.prepare('SELECT * FROM activity WHERE id=?').get(req.params.actId);
  const slots = db.prepare('SELECT * FROM schedule_slot WHERE activity_id=? ORDER BY start_at').all(req.params.actId);
  res.render('admin/slots', { title: 'Admin - Horarios', act, slots });
});

router.post('/slots/:actId', requireAdmin, (req, res) => {
  const { start_at, end_at, capacity_total, price_cents, published } = req.body;
  db.prepare('INSERT INTO schedule_slot (id,activity_id,start_at,end_at,capacity_total,capacity_reserved,price_cents,published) VALUES (?,?,?,?,?,?,?,?)')
    .run(id(), req.params.actId, start_at, end_at, parseInt(capacity_total, 10), 0, parseInt(price_cents || '0', 10), published ? 1 : 0);
  res.redirect('/admin/slots/' + req.params.actId);
});

router.post('/slots/:slotId/delete', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM schedule_slot WHERE id=?').run(req.params.slotId);
  res.redirect('back');
});

// ---- Reservas ----
// (Todas las consultas obtienen la actividad a partir del slot)
router.get('/reservas', requireAdmin, (req, res) => {
  const { page, pageSize } = parsePagination(req);
  const total = db.prepare(`
    SELECT COUNT(1) AS c
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
  `).get().c || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * pageSize;
  const list = db.prepare(`
    SELECT r.*, a.name AS act_name, s.start_at, s.end_at
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
    ORDER BY s.start_at DESC
    LIMIT ? OFFSET ?
  `).all(pageSize, offset);
  res.render('admin/reservations', { title: 'Admin - Reservas', list, dayjs, page: currentPage, pageSize, total, totalPages });
});

router.get('/reservas/:id', requireAdmin, (req, res) => {
  const r = db.prepare(`
    SELECT r.*, a.name AS act_name, s.start_at, s.end_at, s.id AS slot_id
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
    WHERE r.id = ?
  `).get(req.params.id);
  const acts = db.prepare('SELECT * FROM activity ORDER BY name').all();
  res.render('admin/reservation_detail', { title: 'Admin - Reserva', r, acts, dayjs });
});

router.post('/reservas/:id/confirm', requireAdmin, (req, res) => {
  const r = db.prepare(`
    SELECT r.*, a.name AS act_name, s.start_at, s.id AS slot_id
    FROM reservation r
    JOIN schedule_slot s ON s.id = r.slot_id
    JOIN activity a ON a.id = s.activity_id
    WHERE r.id = ?
  `).get(req.params.id);

  if (r) {
    // 1) marcar pagada
    db.prepare('UPDATE reservation SET status=? WHERE id=?').run('paid', req.params.id);

    // 2) registrar en historial
    try {
      const people = [];
      if (r.holder_name) people.push({ name: r.holder_name, age_band: null });
      if (r.companions) {
        String(r.companions)
          .split(',')
          .map(x => x.trim())
          .filter(Boolean)
          .forEach(n => people.push({ name: n, age_band: null }));
      }

      db.prepare(`
        INSERT INTO visit_history
        (id, reservation_id, activity_id, activity_name, slot_id, start_at, people_json, phone, email, pay_method, amount_cents, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id(),
        r.id,
        r.activity_id,
        r.act_name,
        r.slot_id,
        r.start_at,
        JSON.stringify(people),
        r.phone || '',
        r.email || '',
        r.pay_method || 'deposit',
        r.amount_cents || 0,
        r.notes || ''
      );
    } catch (e) {
      console.error('historial insert error', e);
    }
  }

  res.redirect('/admin/reservas/' + req.params.id);
});

router.post('/reservas/:id/cancel', requireAdmin, (req, res) => {
  const r = db.prepare('SELECT * FROM reservation WHERE id=?').get(req.params.id);
  if (r) {
    releaseCapacity(r.slot_id, r.party_size || 1);
    db.prepare('UPDATE reservation SET status=? WHERE id=?').run('canceled', r.id);
  }
  res.redirect('/admin/reservas/' + req.params.id);
});

router.post('/reservas/:id/extra', requireAdmin, (req, res) => {
  const { activity_id, note } = req.body;
  db.prepare('INSERT INTO extra_visit (id,reservation_id,activity_id,note,visited_at) VALUES (?,?,?,?,?)')
    .run(id(), req.params.id, activity_id, note || '', (req.body.visited_at || null));
  res.redirect('/admin/reservas/' + req.params.id);
});

// ---- Encuestas (placeholder) ----
router.get('/encuestas', requireAdmin, (req, res) => {
  const answered = db.prepare('SELECT * FROM survey ORDER BY sent_at DESC').all();
  res.render('admin/surveys', { title: 'Admin - Encuestas', answered });
});

// ---- Contactos ----
router.get('/contactos', requireAdmin, (req, res) => {
  const msgs = db.prepare('SELECT * FROM contact_message ORDER BY created_at DESC').all();
  res.render('admin/contacts', { title: 'Admin - Contactos', msgs });
});
router.get('/historial', requireAdmin, (req, res) => {
  const list = db.prepare('SELECT * FROM visit_history ORDER BY datetime(record_at) DESC').all();
  res.render('admin/history', { title: 'Admin - Historial', list, dayjs });
});

router.post('/historial/add', requireAdmin, (req, res) => {
  const {
    record_at = '',
    activity_id = '',
    activity_name = '',
    slot_id = '',
    start_at = '',
    people_json = '[]',
    phone = '',
    email = '',
    pay_method = '',
    amount_cents = 0,
    notes = ''
  } = req.body;

  let safePeople = '[]';
  try { safePeople = JSON.stringify(JSON.parse(people_json)); }
  catch { safePeople = JSON.stringify([{ name: String(people_json).slice(0, 60) }]); }

  db.prepare(`
    INSERT INTO visit_history
    (id, reservation_id, record_at, activity_id, activity_name, slot_id, start_at, people_json, phone, email, pay_method, amount_cents, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id(), null, record_at || null, activity_id, activity_name, slot_id, start_at,
    safePeople, phone, email, pay_method, Number(amount_cents || 0), notes
  );

  res.redirect('/admin/historial');
});

router.post('/historial/:id/delete', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM visit_history WHERE id=?').run(req.params.id);
  res.redirect('/admin/historial');
});

export default router;
