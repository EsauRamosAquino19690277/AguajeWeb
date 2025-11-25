// /public/qrcheckin/checkin.js
const logEl = document.getElementById('log');
const detailsEl = document.getElementById('details');
const recentList = document.getElementById('recentList');
const statusBadge = document.getElementById('status-badge');
const cameraBadge = document.getElementById('camera-badge');

function log(msg){ 
  const t = new Date().toLocaleTimeString(); 
  logEl.textContent += `[${t}] ${msg}\n`; 
  logEl.scrollTop = logEl.scrollHeight;
}

function b64uToBytes(s){ return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0)); }
function bytesToHex(buf){ return [...buf].map(b=>b.toString(16).padStart(2,'0')).join(''); }

async function loadConfig(){
  const res = await fetch('/qrcheckin/config.json');
  const cfg = await res.json();
  return cfg;
}

async function importPublicKeyPem(pem){
  const b64 = pem.replace(/-----BEGIN PUBLIC KEY-----/,'').replace(/-----END PUBLIC KEY-----/,'').replace(/\s+/g,'');
  const der = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
  return crypto.subtle.importKey(
    'spki',
    der,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true, ['verify']
  );
}

function parseCompact(compact){
  const [payloadB64u, sigB64u] = compact.split('.');
  const payload = JSON.parse(new TextDecoder().decode(b64uToBytes(payloadB64u)));
  const sig = b64uToBytes(sigB64u);
  return { payload, sig, payloadB64u, sigB64u };
}

async function verifyCompact(compact, publicKey){
  try{
    const { payload, sig, payloadB64u } = parseCompact(compact);
    const ok = await crypto.subtle.verify(
      { name:'ECDSA', hash:'SHA-256' },
      publicKey,
      sig,
      b64uToBytes(payloadB64u)
    );
    return { ok, payload };
  }catch(e){
    return { ok:false, error:e.message };
  }
}

function getStore(){
  const raw = localStorage.getItem('qrcheckin_store') || '{}';
  const s = JSON.parse(raw);
  s.checked = s.checked || {}; // map by reservation id
  s.queue = s.queue || [];     // pending sync items
  s.recent = s.recent || [];
  return s;
}
function setStore(s){ localStorage.setItem('qrcheckin_store', JSON.stringify(s)); }

function addRecent(item){
  const s = getStore();
  s.recent.unshift(item);
  s.recent = s.recent.slice(0, 10);
  setStore(s);
  renderRecent();
}

function renderRecent(){
  const s = getStore();
  recentList.innerHTML = '';
  for(const it of s.recent){
    const li = document.createElement('li');
    li.textContent = `${it.rid} · ${new Date(it.at).toLocaleString()}`;
    recentList.appendChild(li);
  }
}

async function doCheckin(compact, publicKey){
  const { ok, payload, error } = await verifyCompact(compact, publicKey);
  if(!ok){
    detailsEl.textContent = 'Firma inválida.';
    log('Firma inválida: ' + (error || ''));
    return;
  }
  // dedupe by reservation id
  const s = getStore();
  if(s.checked[payload.rid]){
    detailsEl.textContent = `Ya registrado: ${payload.rid}`;
    log('Duplicado ignorado ' + payload.rid);
    return;
  }
  const item = {
    compact,
    scanned_at_iso: new Date().toISOString(),
    device_id: (s.device_id || (s.device_id = crypto.randomUUID()))
  };
  s.checked[payload.rid] = item.scanned_at_iso;
  s.queue.push(item);
  setStore(s);
  addRecent({ rid: payload.rid, at: Date.now() });

  detailsEl.innerHTML = `
    <div><strong>Reserva:</strong> ${payload.rid}</div>
    <div><strong>Personas:</strong> ${payload.n}</div>
    <div><strong>Slot:</strong> ${payload.sid}</div>
    <div class="muted">Guardado offline. Se sincronizará al tener internet.</div>
  `;
  log('OK offline: ' + payload.rid);
}

async function trySync(){
  const s = getStore();
  if(s.queue.length === 0){
    log('Nada que sincronizar.');
    return;
  }
  if(!navigator.onLine){
    log('Sin conexión; no se puede sincronizar aún.');
    return;
  }
  const items = s.queue.slice(0, 20); // batch
  try{
    const resp = await fetch('/api/checkin/sync', {
      method: 'POST',
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({ items })
    });
    const data = await resp.json();
    if(data.ok){
      // Remove synced items optimistically
      s.queue = s.queue.slice(items.length);
      setStore(s);
      log('Sincronizados: ' + items.length);
    }else{
      log('Error en sync: ' + JSON.stringify(data));
    }
  }catch(e){
    log('Excepción en sync: ' + e.message);
  }
}

function updateOnlineStatus(){
  statusBadge.textContent = navigator.onLine ? 'online' : 'offline';
  statusBadge.style.background = navigator.onLine ? '#e6ffe6' : '#ffe6e6';
}

async function init(){
  updateOnlineStatus();
  window.addEventListener('online', ()=>{ updateOnlineStatus(); trySync(); });
  window.addEventListener('offline', updateOnlineStatus);

  // Service worker
  if('serviceWorker' in navigator){
    try{
      await navigator.serviceWorker.register('/qrcheckin/sw.js');
      log('SW registrado');
    }catch(e){ log('SW error: '+e.message); }
  }

  renderRecent();

  const cfg = await loadConfig();
  const publicKey = await importPublicKeyPem(cfg.publicKeyPem);

  // Camera
  const video = document.getElementById('preview');
  const startBtn = document.getElementById('startCam');
  const fileInput = document.getElementById('fileInput');
  const syncBtn = document.getElementById('syncBtn');
  syncBtn.addEventListener('click', trySync);

  let detectorSupported = ('BarcodeDetector' in window);
  cameraBadge.textContent = detectorSupported ? 'cam: OK' : 'cam: fallback';

  let mediaStream = null;
  let scanTimer = null;

  async function startCamera(){
    try{
      mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio:false });
      video.srcObject = mediaStream;
      video.play();
      if(detectorSupported){
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        if(scanTimer) clearInterval(scanTimer);
        scanTimer = setInterval(async ()=>{
          try{
            const codes = await detector.detect(video);
            if(codes && codes.length){
              const rawValue = codes[0].rawValue;
              await doCheckin(rawValue, publicKey);
            }
          }catch(e){ /* ignore per frame */ }
        }, 800);
      }else{
        log('BarcodeDetector no soportado; usa subida de imagen.');
      }
    }catch(e){
      log('Error cámara: ' + e.message);
    }
  }

  startBtn.addEventListener('click', startCamera);

  // Fallback: read image file -> extract QR using offscreen canvas and (optional) shape detection is not standard; we allow manual paste
  fileInput.addEventListener('change', async (ev)=>{
    const file = ev.target.files[0];
    if(!file) return;
    // We can't decode QR without a lib; allow reading text from image via prompt
    const text = prompt('No hay decodificador local. Pega aquí el contenido del QR si tu app te lo dio:', '');
    if(text){
      await doCheckin(text, publicKey);
    }
  });

  log('Listo.');
}

init();
