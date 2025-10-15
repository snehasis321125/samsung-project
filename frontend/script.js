// Frontend uses relative /api/*. Netlify will proxy to backend as configured in netlify.toml
const issuesContainer = document.getElementById('issues');
let allIssues = [];
let showAllRendered = false;
const refreshBtn = document.getElementById('refreshIssues');
const form = document.getElementById('issueForm');
const formMsg = document.getElementById('formMsg');
const getLocationBtn = document.getElementById('getLocationBtn');
const geoMsg = document.getElementById('geoMsg');
const photoInput = form ? form.querySelector('input[name="photo_file"]') : null;
const photoHiddenUrl = form ? form.querySelector('input[name="photo_url"]') : null;
const photoPreview = document.getElementById('photoPreview');
const mapContainer = null; // map removed
let gMap = null;
let gMarker = null;
let mMap = null;
let mMarker = null;
let geoWatchId = null;
let mapInitAttempts = 0;
const MAP_INIT_MAX_ATTEMPTS = 20; // ~5s with 250ms interval

const API_BASE = (typeof window !== 'undefined' && window.BACKEND_BASE) ? window.BACKEND_BASE : '';

async function fetchJSON(url, options){
  let fullUrl = url.startsWith('http') ? url : (API_BASE + url);
  // Bust caches for GET requests by appending timestamp
  const method = (options && options.method) ? options.method.toUpperCase() : 'GET';
  if(method === 'GET'){
    const sep = fullUrl.includes('?') ? '&' : '?';
    fullUrl = `${fullUrl}${sep}_ts=${Date.now()}`;
  }
  const res = await fetch(fullUrl, Object.assign({ headers: { 'Content-Type': 'application/json' }, cache: 'no-store' }, options));
  if(!res.ok){
    const text = await res.text().catch(()=> '');
    throw new Error(`Request failed (${res.status}): ${text || res.statusText}`);
  }
  return await res.json();
}

function computeWorkflowStatus(issue){
  // Strongly prioritize numeric progress thresholds
  const p = (issue && typeof issue.progress === 'number') ? issue.progress : null;
  if(p !== null){
    if(p >= 100) return 'finished';
    if(p >= 75) return 'almost_done';
    if(p >= 50) return 'in_progress';
    if(p >= 25) return 'task_assigned';
    return 'submitted';
  }
  // Fallbacks
  if(issue && issue.workflow_status) return issue.workflow_status;
  const legacy = (issue && issue.status) ? String(issue.status).toLowerCase() : '';
  if(legacy === 'submitted' || legacy === 'task_assigned' || legacy === 'in_progress' || legacy === 'almost_done' || legacy === 'finished'){
    return legacy;
  }
  if(legacy === 'open') return 'submitted';
  if(legacy === 'in_review' || legacy === 'work_in_progress') return 'in_progress';
  if(legacy === 'resolved') return 'finished';
  return 'submitted';
}

function issueHtml(issue){
  const created = new Date(issue.created_at).toLocaleString();
  const status = computeWorkflowStatus(issue);
  const progress = typeof issue.progress === 'number' ? Math.max(0, Math.min(100, issue.progress)) : 0;
  const photoLink = issue.photo_url ? `<div><a href="#" data-photo="${encodeURIComponent(issue.photo_url)}" class="photo-link">Photo</a></div>` : '';
  return `
    <div class="issue">
      <div class="meta">#${issue.id} • ${created} <span class="status ${status}">${status}</span></div>
      <div><strong>${issue.category}</strong> — ${issue.description}</div>
      <div class="muted">Location: ${issue.location_text || '-'} ${issue.lat && issue.lng ? `(lat: ${issue.lat}, lng: ${issue.lng})` : ''}</div>
      ${photoLink}
      <div class="progressbar"><span style="width:${progress}%"></span></div>
    </div>
  `;
}

function ensureShowAllButton(){
  let btn = document.getElementById('showAllBtn');
  if(!btn){
    btn = document.createElement('button');
    btn.id = 'showAllBtn';
    btn.type = 'button';
    btn.textContent = 'Show All';
    btn.style.marginTop = '8px';
    btn.addEventListener('click', ()=>{
      showAllRendered = true;
      renderIssues();
    });
    // Insert after the issues container
    issuesContainer.parentNode.insertBefore(btn, issuesContainer.nextSibling);
  }
  return btn;
}

function renderIssues(){
  const limit = showAllRendered ? allIssues.length : 4;
  const toRender = allIssues.slice(0, limit);
  issuesContainer.innerHTML = toRender.map(issueHtml).join('');
  wirePhotoModal();
  // Toggle Show All button
  const btn = ensureShowAllButton();
  if(allIssues.length > 4 && !showAllRendered){
    btn.style.display = '';
  } else {
    btn.style.display = 'none';
  }
}

async function loadIssues(){
  try{
    const data = await fetchJSON('/api/issues');
    allIssues = Array.isArray(data.issues) ? data.issues : [];
    showAllRendered = false;
    renderIssues();
  }catch(err){
    issuesContainer.innerHTML = `<p class="muted">Failed to load issues. ${err.message}</p>`;
    const btn = document.getElementById('showAllBtn');
    if(btn) btn.style.display = 'none';
  }
}

// Manual refresh button
if(refreshBtn){
  refreshBtn.addEventListener('click', ()=>{
    loadIssues();
  });
}

// Auto-refresh when tab regains focus
window.addEventListener('focus', ()=>{
  loadIssues();
});

form.addEventListener('submit', async (e)=>{
  e.preventDefault();
  formMsg.textContent = '';
  const formData = new FormData(form);
  const payload = Object.fromEntries(formData.entries());

  // Convert numeric fields
  if(payload.lat === '') delete payload.lat; else payload.lat = Number(payload.lat);
  if(payload.lng === '') delete payload.lng; else payload.lng = Number(payload.lng);

  try{
    await fetchJSON('/api/issues', { method: 'POST', body: JSON.stringify(payload) });
    form.reset();
    if(photoPreview){ photoPreview.src = ''; photoPreview.style.display = 'none'; }
    formMsg.textContent = 'Thanks! Your report was submitted.';
    formMsg.style.color = 'var(--good)';
    await loadIssues();
  }catch(err){
    formMsg.textContent = 'Failed to submit: ' + err.message;
    formMsg.style.color = 'var(--warn)';
  }
});

loadIssues();

// Prevent stale values: clear lat/lng on page load
window.addEventListener('DOMContentLoaded', ()=>{
  wirePhotoModal();
  const latEl = form.querySelector('input[name="lat"]');
  const lngEl = form.querySelector('input[name="lng"]');
  if(latEl) latEl.value = '';
  if(lngEl) lngEl.value = '';
});

function wirePhotoModal(){
  const modal = document.getElementById('photoModal');
  const modalImg = document.getElementById('modalImg');
  const modalClose = document.getElementById('modalClose');
  if(!modal || !modalImg) return;
  const links = document.querySelectorAll('a.photo-link[data-photo]');
  links.forEach(a=>{
    a.addEventListener('click', (e)=>{
      e.preventDefault();
      const src = decodeURIComponent(a.getAttribute('data-photo'));
      modalImg.src = src;
      modal.classList.remove('hidden');
    });
  });
  if(modalClose){ modalClose.addEventListener('click', ()=> modal.classList.add('hidden')); }
  modal.addEventListener('click', (e)=>{ if(e.target === modal) modal.classList.add('hidden'); });
}

function formatCoord(n){
  try{ return Number(n).toFixed(7); }catch(_e){ return String(n); }
}

function distanceMeters(aLat, aLng, bLat, bLng){
  const toRad = (d)=> d * Math.PI / 180;
  const R = 6371000; // meters
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat/2) ** 2;
  const s2 = Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng/2) ** 2;
  const c = 2 * Math.asin(Math.sqrt(s1 + s2));
  return R * c;
}

// Handle photo file -> data URL preview, store in hidden field
if(photoInput){
  photoInput.addEventListener('change', ()=>{
    const file = photoInput.files && photoInput.files[0] ? photoInput.files[0] : null;
    if(!file){
      if(photoPreview){ photoPreview.src=''; photoPreview.style.display='none'; }
      if(photoHiddenUrl) photoHiddenUrl.value='';
      return;
    }
    const reader = new FileReader();
    reader.onload = ()=>{
      const dataUrl = reader.result;
      if(typeof dataUrl === 'string'){
        if(photoPreview){ photoPreview.src = dataUrl; photoPreview.style.display='block'; }
        if(photoHiddenUrl) photoHiddenUrl.value = dataUrl; // reuse backend field
      }
    };
    reader.readAsDataURL(file);
  });
}

// ----- Map (India) using Mappls -----
window.initMap = function initMap(){}; // no-op since map removed

function updateMarker(lat, lng){ /* map removed */ }

// Google Maps will call initMap via callback after the API script loads

// Sync map when lat/lng change manually
const latEl = form.querySelector('input[name="lat"]');
const lngEl = form.querySelector('input[name="lng"]');
function tryUpdateFromInputs(){
  const lat = latEl && latEl.value !== '' ? Number(latEl.value) : null;
  const lng = lngEl && lngEl.value !== '' ? Number(lngEl.value) : null;
  if(typeof lat === 'number' && !Number.isNaN(lat) && typeof lng === 'number' && !Number.isNaN(lng)){
    updateMarker(lat, lng);
  }
}
if(latEl) latEl.addEventListener('input', tryUpdateFromInputs);
if(lngEl) lngEl.addEventListener('input', tryUpdateFromInputs);


// ----- Reverse geocoding: Mappls first, then OpenStreetMap fallback -----
async function reverseGeocodeMappls(lat, lng){
  try{
    const key = (typeof window !== 'undefined' && window.MAPPLS_MAPS_KEY) ? window.MAPPLS_MAPS_KEY : null;
    if(!key) return null;
    const url = `https://atlas.mappls.com/api/places/geocode?latlng=${encodeURIComponent(lat)},${encodeURIComponent(lng)}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json', 'Authorization': key } });
    if(!res.ok) return null;
    const data = await res.json();
    // Mappls responses may differ; try common fields
    const addr = (data && (data.formattedAddress || data.address || (data.suggestedLocations && data.suggestedLocations[0] && data.suggestedLocations[0].placeAddress))) || null;
    return addr;
  }catch(err){
    console.warn('Mappls geocoder failed', err);
    return null;
  }
}

function buildAddressFromNominatim(data){
  if(!data) return null;
  const a = data.address || {};
  // Prefer precise street-level info, then locality hierarchy
  const parts = [];
  if(a.house_number && a.road) parts.push(`${a.house_number} ${a.road}`);
  else if(a.road) parts.push(a.road);
  if(a.neighbourhood) parts.push(a.neighbourhood);
  if(a.suburb) parts.push(a.suburb);
  if(a.village) parts.push(a.village);
  if(a.town) parts.push(a.town);
  if(a.city_district) parts.push(a.city_district);
  if(a.city) parts.push(a.city);
  if(a.state_district) parts.push(a.state_district);
  if(a.state) parts.push(a.state);
  if(a.postcode) parts.push(a.postcode);
  if(a.country) parts.push(a.country);
  const composed = parts.filter(Boolean).join(', ');
  return composed || data.display_name || null;
}

async function reverseGeocodeNominatim(lat, lng){
  try{
    const params = new URLSearchParams({ format: 'json', lat: String(lat), lon: String(lng), zoom: '18', addressdetails: '1', extratags: '0', namedetails: '0' });
    const url = `https://nominatim.openstreetmap.org/reverse?${params.toString()}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json', 'Accept-Language': 'en-IN,en;q=0.9' } });
    if(!res.ok) return null;
    const data = await res.json();
    const composed = buildAddressFromNominatim(data);
    return composed;
  }catch(err){
    console.warn('Nominatim fallback failed', err);
    return null;
  }
}

async function reverseGeocode(lat, lng){
  const m = await reverseGeocodeMappls(lat, lng);
  if(m) return m;
  const n = await reverseGeocodeNominatim(lat, lng);
  return n;
}

function setFormLatLng(lat, lng){
  const latEl = form.querySelector('input[name="lat"]');
  const lngEl = form.querySelector('input[name="lng"]');
  if(latEl) latEl.value = String(lat);
  if(lngEl) lngEl.value = String(lng);
}

async function handleGetLocation(){
  if(!navigator.geolocation){
    geoMsg.textContent = 'Geolocation not supported by this browser.';
    return;
  }
  // Warn if not secure context (required by most browsers except localhost)
  const isLocal = (location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname === '0.0.0.0' || location.hostname === '::1');
  if(location.protocol !== 'https:' && !isLocal){
    geoMsg.textContent = 'Location requires HTTPS. Please use a secure (https) site or localhost.';
    return;
  }

  // Check permission state if supported
  const hasPerm = await ensureGeoPermission();
  if(!hasPerm){
    return; // Message already set by ensureGeoPermission
  }
  geoMsg.textContent = 'Getting current location...';
  // Ensure we don't keep any old/fixed values while fetching
  if(latEl) { latEl.disabled = true; latEl.value = ''; }
  if(lngEl) { lngEl.disabled = true; lngEl.value = ''; }
  getLocationBtn.disabled = true;
  try{
    await refineLocationAccurate();
  } finally {
    getLocationBtn.disabled = false;
    if(latEl) latEl.disabled = false;
    if(lngEl) lngEl.disabled = false;
  }
}

if(getLocationBtn){
  getLocationBtn.addEventListener('click', handleGetLocation);
}


// Ask for permission if needed, and inform user if denied
async function ensureGeoPermission(){
  try{
    if(navigator.permissions && navigator.permissions.query){
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if(status.state === 'denied'){
        geoMsg.textContent = 'Location permission is blocked. Allow location in your browser/site settings and reload.';
        return false;
      }
      // If 'prompt' or 'granted', proceed. The getCurrentPosition call will trigger the prompt when needed.
      return true;
    }
    return true;
  }catch(_e){
    return true;
  }
}

// Use watchPosition briefly to refine accuracy (e.g., target <25m or 8s timeout)
async function refineLocationAccurate(){
  if(!navigator.geolocation) return;
  return await new Promise((resolve)=>{
    let best = null; // best by accuracy so far
    let lastShownAccuracy = Infinity;
    let lastGeocodeTs = 0;
    let lastLat = null;
    let lastLng = null;
    let done = false;
    const finish = async ()=>{
      if(done) return; done = true;
      if(geoWatchId !== null){ navigator.geolocation.clearWatch(geoWatchId); geoWatchId = null; }
      if(best){
        const lat = best.coords.latitude;
        const lng = best.coords.longitude;
        setFormLatLng(lat, lng);
        updateMarker(lat, lng);
        const addr = await reverseGeocode(lat, lng);
        const locEl = form.querySelector('input[name="location_text"]');
        if(addr && locEl){ locEl.value = addr; }
        geoMsg.textContent = 'Location refined and address updated.';
      }else{
        if(geoMsg.textContent.indexOf('Refining') !== -1) geoMsg.textContent = 'Location set.';
      }
      resolve();
    };

    const deadline = setTimeout(finish, 12000);
    geoWatchId = navigator.geolocation.watchPosition(async (pos)=>{
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const acc = typeof pos.coords.accuracy === 'number' ? Math.round(pos.coords.accuracy) : null;
      // First reading: show immediately
      if(!best){
        best = pos;
        setFormLatLng(lat, lng);
        updateMarker(lat, lng);
        geoMsg.textContent = `Location set from device (lat: ${formatCoord(lat)}, lng: ${formatCoord(lng)}${acc ? ` ±${acc}m` : ''}). Refining...`;
        lastShownAccuracy = acc || lastShownAccuracy;
        lastGeocodeTs = Date.now();
        const addr = await reverseGeocode(lat, lng);
        const locEl = form.querySelector('input[name="location_text"]');
        if(addr && locEl){ locEl.value = addr; }
        lastLat = lat; lastLng = lng;
      } else {
        const dist = (lastLat !== null && lastLng !== null) ? distanceMeters(lastLat, lastLng, lat, lng) : Infinity;
        const accImproved = pos.coords.accuracy && best.coords.accuracy && (pos.coords.accuracy < best.coords.accuracy - 10);
        if(accImproved || dist >= 10){
        // Significant improvement: update
          best = pos;
          setFormLatLng(lat, lng);
          updateMarker(lat, lng);
          geoMsg.textContent = `Location refined (lat: ${formatCoord(lat)}, lng: ${formatCoord(lng)}; ±${Math.round(pos.coords.accuracy)}m).`;
          lastLat = lat; lastLng = lng;
          if(Date.now() - lastGeocodeTs > 3000){
            lastGeocodeTs = Date.now();
            const addr = await reverseGeocode(lat, lng);
            const locEl = form.querySelector('input[name="location_text"]');
            if(addr && locEl){ locEl.value = addr; }
          }
        }
      }
      // If very accurate, finish early
      if(pos.coords.accuracy && pos.coords.accuracy <= 25){
        clearTimeout(deadline);
        finish();
      }
    }, (_err)=>{
      clearTimeout(deadline);
      finish();
    }, { enableHighAccuracy: true, maximumAge: 0 });
  });
}


