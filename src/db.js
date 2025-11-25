import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const db = new Database(path.join(__dirname, '..', 'data.sqlite'));

export function id(){ return randomUUID(); }

function addColumnIfMissing(table, column, definition){
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if(!cols.includes(column)){
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  } catch (e) {
    console.error(`No se pudo agregar la columna ${column} a ${table}:`, e.message);
  }
}


export function initDb(){
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY,
      name TEXT,
      description TEXT,
      location TEXT,
      base_price INTEGER DEFAULT 0,
      media_json TEXT,
      policy TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS visit_history (
    id TEXT PRIMARY KEY,
    reservation_id TEXT,
    record_at TEXT DEFAULT CURRENT_TIMESTAMP,
    activity_id TEXT,
    activity_name TEXT,
    slot_id TEXT,
    start_at TEXT,
    people_json TEXT,
    phone TEXT,
    email TEXT,
    pay_method TEXT,
    amount_cents INTEGER,
    notes TEXT
  );
    CREATE TABLE IF NOT EXISTS schedule_slot (
      id TEXT PRIMARY KEY,
      activity_id TEXT,
      start_at TEXT,
      end_at TEXT,
      capacity_total INTEGER,
      capacity_reserved INTEGER DEFAULT 0,
      price_cents INTEGER DEFAULT 0,
      published INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS publication (
      id TEXT PRIMARY KEY,
      title TEXT,
      body TEXT,
      hero_url TEXT,
      video_url TEXT,
      is_linked INTEGER DEFAULT 0,
      activity_id TEXT,
      cta_label TEXT,
      cta_url TEXT,
      published INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS traveler_post (
      id TEXT PRIMARY KEY,
      user_name TEXT,
      title TEXT,
      description TEXT,
      media_json TEXT,
      status TEXT DEFAULT 'pending',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS reservation (
      id TEXT PRIMARY KEY,
      slot_id TEXT,
      activity_id TEXT,
      holder_name TEXT,
      phone TEXT,
      email TEXT,
      party_size INTEGER,
      companions TEXT,
      notes TEXT,
      pay_method TEXT,
      amount_cents INTEGER,
      status TEXT DEFAULT 'pending',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS survey (
      token TEXT PRIMARY KEY,
      reservation_id TEXT,
      rating INTEGER,
      liked TEXT,
      improve TEXT,
      visited_more TEXT,
      recommend TEXT,
      comments TEXT,
      sent_at TEXT,
      answered_at TEXT
    );
    CREATE TABLE IF NOT EXISTS extra_visit (
      id TEXT PRIMARY KEY,
      reservation_id TEXT,
      activity_id TEXT,
      note TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS site_settings (
      id TEXT PRIMARY KEY,
      title TEXT,
      logo_url TEXT,
      navbar_color TEXT,
      phone TEXT,
      facebook_url TEXT,
      instagram_url TEXT,
      tiktok_url TEXT,
      privacy_text TEXT,
      address TEXT,
      maps_embed_url TEXT,
      survey_url TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS page (
      slug TEXT PRIMARY KEY,
      title TEXT,
      body TEXT,
      media_json TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS contact_message (
      id TEXT PRIMARY KEY,
      name TEXT,
      email TEXT,
      message TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  addColumnIfMissing('site_settings', 'survey_url', 'TEXT');
}

export function releaseCapacity(slotId, qty){
  const s = db.prepare('SELECT capacity_reserved FROM schedule_slot WHERE id=?').get(slotId);
  if(!s) return;
  const newVal = Math.max(0, (s.capacity_reserved||0) - qty);
  db.prepare('UPDATE schedule_slot SET capacity_reserved=? WHERE id=?').run(newVal, slotId);
}

export function autoExpirePending(){
  // Aquí podrías cambiar reservas pending a expired según tiempo, si quieres.
  return;
}

initDb();
