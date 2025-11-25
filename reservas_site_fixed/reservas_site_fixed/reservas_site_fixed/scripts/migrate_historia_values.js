import { db } from '../src/db.js';

function colExists(table, col){
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some(c => c.name === col);
}

if(!colExists('page','values_title')){
  db.exec(`ALTER TABLE page ADD COLUMN values_title TEXT DEFAULT ''`);
  console.log('✓ page.values_title agregado');
} else {
  console.log('• page.values_title ya existe');
}

if(!colExists('page','values_text')){
  db.exec(`ALTER TABLE page ADD COLUMN values_text TEXT DEFAULT ''`);
  console.log('✓ page.values_text agregado');
} else {
  console.log('• page.values_text ya existe');
}
console.log('Migración completada');
