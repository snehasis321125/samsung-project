const adminIssues = document.getElementById('adminIssues');
const tokenInput = document.getElementById('token');
const loadBtn = document.getElementById('loadBtn');
const adminMsg = document.getElementById('adminMsg');

const API_BASE = (typeof window !== 'undefined' && window.BACKEND_BASE) ? window.BACKEND_BASE : '';

async function getJSON(path){
  const res = await fetch(API_BASE + path);
  if(!res.ok) throw new Error(`GET ${path} -> ${res.status}`);
  return await res.json();
}

async function updateIssue(id, body){
  const res = await fetch(`${API_BASE}/api/issues/${id}`,{
    method:'PUT',
    headers:{'Content-Type':'application/json','X-Admin-Token': tokenInput.value.trim()},
    body: JSON.stringify(body)
  });
  if(!res.ok){
    const t = await res.text().catch(()=> '');
    throw new Error(`UPDATE ${id} -> ${res.status}: ${t}`);
  }
  return await res.json();
}

async function deleteIssue(id){
  // Try primary DELETE /api/issues/:id first
  let res = await fetch(`${API_BASE}/api/issues/${id}`,{
    method:'DELETE',
    headers:{'X-Admin-Token': tokenInput.value.trim()}
  });
  if(res.status === 405){
    // Fallback: DELETE /api/issues?id=...
    res = await fetch(`${API_BASE}/api/issues?id=${encodeURIComponent(id)}`,{
      method:'DELETE',
      headers:{'X-Admin-Token': tokenInput.value.trim()}
    });
  }
  if(res.status === 405){
    // Fallback 2: DELETE /api/issues/delete?id=...
    res = await fetch(`${API_BASE}/api/issues/delete?id=${encodeURIComponent(id)}`,{
      method:'DELETE',
      headers:{'X-Admin-Token': tokenInput.value.trim()}
    });
  }
  if(res.status === 405){
    // Fallback 3: POST /api/issues/delete with JSON {id}
    res = await fetch(`${API_BASE}/api/issues/delete`,{
      method:'POST',
      headers:{'X-Admin-Token': tokenInput.value.trim(), 'Content-Type': 'application/json'},
      body: JSON.stringify({ id })
    });
  }
  if(res.status === 405){
    // Fallback 4: GET /api/issues/delete?id=...
    res = await fetch(`${API_BASE}/api/issues/delete?id=${encodeURIComponent(id)}`,{
      method:'GET',
      headers:{'X-Admin-Token': tokenInput.value.trim()}
    });
  }
  if(!res.ok){
    let t = '';
    try{
      // Prefer JSON error if present
      const maybe = await res.json();
      t = typeof maybe === 'object' ? (maybe.error || maybe.message || JSON.stringify(maybe)) : String(maybe);
    }catch(_e){
      // Fallback to text; might be HTML
      t = await res.text().catch(()=> '');
    }
    throw new Error(`DELETE ${id} -> ${res.status}: ${t}`);
  }
  // Some endpoints may return empty or non-JSON; tolerate that
  try{
    return await res.json();
  }catch(_e){
    return { ok: true };
  }
}

function issueRow(issue){
  const wrap = document.createElement('div');
  wrap.className = 'issue';
  wrap.innerHTML = `
    <div class="meta">#${issue.id} • ${new Date(issue.created_at).toLocaleString()}</div>
    <div><strong>${issue.category}</strong> — ${issue.description}</div>
    <div class="row">
      <label>Status
        <select data-role="status">
          <option value="submitted" ${issue.status==='submitted'?'selected':''}>submitted</option>
          <option value="task_assigned" ${issue.status==='task_assigned'?'selected':''}>task_assigned</option>
          <option value="in_progress" ${issue.status==='in_progress'?'selected':''}>in_progress</option>
          <option value="almost_done" ${issue.status==='almost_done'?'selected':''}>almost_done</option>
          <option value="finished" ${issue.status==='finished'?'selected':''}>finished</option>
        </select>
      </label>
      <label>Progress
        <input type="range" min="0" max="100" step="1" value="${issue.progress||0}" data-role="progress" />
        <span data-role="progress-val">${issue.progress||0}%</span>
      </label>
    </div>
    <div class="row">
      <button data-role="save">Save</button>
      <button data-role="delete" style="margin-left:8px;color:#b00020">Delete</button>
    </div>
  `;
  // live update % label
  const progEl = wrap.querySelector('[data-role="progress"]');
  const progVal = wrap.querySelector('[data-role="progress-val"]');
  if(progEl && progVal){
    progEl.addEventListener('input', ()=>{
      const val = Number(progEl.value);
      progVal.textContent = `${val}%`;
      // Auto-set status based on thresholds
      const statusEl = wrap.querySelector('[data-role="status"]');
      if(statusEl){
        let s = 'submitted';
        if(val >= 100) s = 'finished';
        else if(val >= 75) s = 'almost_done';
        else if(val >= 50) s = 'in_progress';
        else if(val >= 25) s = 'task_assigned';
        statusEl.value = s;
      }
    });
  }
  wrap.querySelector('[data-role="save"]').addEventListener('click', async()=>{
    adminMsg.textContent = '';
    try{
      const status = wrap.querySelector('[data-role="status"]').value;
      const progress = Number(wrap.querySelector('[data-role="progress"]').value);
      await updateIssue(issue.id, { status, progress });
      adminMsg.textContent = `#${issue.id} updated.`;
    }catch(e){
      adminMsg.textContent = e.message;
    }
  });
  wrap.querySelector('[data-role="delete"]').addEventListener('click', async()=>{
    if(!confirm(`Delete issue #${issue.id}? This cannot be undone.`)) return;
    adminMsg.textContent = '';
    try{
      await deleteIssue(issue.id);
      adminMsg.textContent = `#${issue.id} deleted.`;
      // Reload list to reflect soft delete filter
      await new Promise(r=> setTimeout(r, 150));
      loadIssues();
    }catch(e){
      adminMsg.textContent = e.message;
    }
  });
  return wrap;
}

async function loadIssues(){
  const token = tokenInput.value.trim();
  if(!token){
    adminMsg.textContent = 'Enter admin token to manage issues.';
    return;
  }
  adminIssues.innerHTML='Loading...';
  try{
    const data = await getJSON('/api/issues');
    adminIssues.innerHTML = '';
    data.issues.forEach(iss=> adminIssues.appendChild(issueRow(iss)));
  }catch(e){
    adminIssues.innerHTML = e.message;
  }
}

if(loadBtn) loadBtn.addEventListener('click', loadIssues);


