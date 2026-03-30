/* ═══════════════════════════════════════════════
   TurnoApp — Main Application Logic
   ═══════════════════════════════════════════════ */

// ─── State ────────────────────────────────────────
const state = {
  services: [
    { id: 1, name: 'Caja General',   prefix: 'A', color: '#6366f1', timePerTurn: 5 },
    { id: 2, name: 'Atención al Cliente', prefix: 'B', color: '#10b981', timePerTurn: 8 },
    { id: 3, name: 'Administración', prefix: 'C', color: '#f59e0b', timePerTurn: 10 },
    { id: 4, name: 'Médico General', prefix: 'D', color: '#ef4444', timePerTurn: 15 },
  ],
  queues: {},           // { serviceId: [{ id, number, serviceId, time, attended, cancelled }] }
  currentTurn: null,   // { ...turn }
  history: [],         // attended/cancelled turns
  counters: {},        // { serviceId: number }
  editingServiceId: null,
  selectedColor: '#6366f1',
  stats: { hourly: {} },
};

// ─── Bootstrap ───────────────────────────────────
function init() {
  loadFromStorage();
  state.services.forEach(s => {
    if (!state.queues[s.id]) state.queues[s.id] = [];
    if (!state.counters[s.id]) state.counters[s.id] = 0;
  });
  renderAll();
  startClocks();
  bindEvents();
  updateTopbarBadge();
}

// ─── Persistence ─────────────────────────────────
function saveToStorage() {
  const data = {
    services: state.services,
    queues: state.queues,
    currentTurn: state.currentTurn,
    history: state.history,
    counters: state.counters,
    stats: state.stats,
  };
  try { localStorage.setItem('turnoapp_v1', JSON.stringify(data)); } catch(e) {}
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem('turnoapp_v1');
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.services) state.services = data.services;
    if (data.queues) state.queues = data.queues;
    if (data.currentTurn) state.currentTurn = data.currentTurn;
    if (data.history) state.history = data.history;
    if (data.counters) state.counters = data.counters;
    if (data.stats) state.stats = data.stats;
  } catch(e) {}
}

// ─── Navigation ─────────────────────────────────
const VIEWS = ['admin', 'kiosk', 'display', 'stats', 'settings'];
const VIEW_LABELS = {
  admin: 'Panel Admin',
  kiosk: 'Kiosko',
  display: 'Pantalla pública',
  stats: 'Estadísticas',
  settings: 'Servicios',
};

function switchView(viewId) {
  VIEWS.forEach(v => {
    document.getElementById(`view-${v}`)?.classList.toggle('active', v === viewId);
    document.getElementById(`nav-${v}`)?.classList.toggle('active', v === viewId);
  });
  document.getElementById('topbarTitle').textContent = VIEW_LABELS[viewId] || viewId;
  if (viewId === 'stats') renderStats();
  if (viewId === 'display') renderDisplay();
  closeSidebar();
}

// ─── Sidebar (mobile) ────────────────────────────
function openSidebar() {
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebarOverlay').classList.add('show');
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarOverlay').classList.remove('show');
}

// ─── Queue Logic ─────────────────────────────────
function issueTicket(serviceId) {
  const svc = state.services.find(s => s.id === serviceId);
  if (!svc) return;

  state.counters[serviceId] = (state.counters[serviceId] || 0) + 1;
  const num = String(state.counters[serviceId]).padStart(3, '0');
  const ticketNum = `${svc.prefix}-${num}`;

  const turn = {
    id: Date.now(),
    number: ticketNum,
    serviceId,
    serviceName: svc.name,
    time: new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }),
    timestamp: Date.now(),
    attended: false,
    cancelled: false,
  };

  state.queues[serviceId].push(turn);

  // Hourly stats
  const hour = new Date().getHours();
  state.stats.hourly[hour] = (state.stats.hourly[hour] || 0) + 1;

  saveToStorage();
  renderAdmin();
  renderDisplay();
  updateTopbarBadge();
  showTicketModal(turn, serviceId, svc);
}

function callNext() {
  // Find first queued turn across all services (FIFO)
  let oldest = null;
  Object.values(state.queues).forEach(q => {
    q.forEach(t => {
      if (!t.attended && !t.cancelled) {
        if (!oldest || t.timestamp < oldest.timestamp) oldest = t;
      }
    });
  });

  if (!oldest) { showToast('No hay turnos en cola', 'info'); return; }

  state.currentTurn = oldest;
  renderCurrentTurn();
  renderDisplay();
  renderAdmin();
  showToast(`Llamando turno ${oldest.number}`, 'success');

  // Bell sound
  playBeep();
}

function markAttended() {
  if (!state.currentTurn) return;
  const { serviceId, id } = state.currentTurn;
  state.queues[serviceId] = state.queues[serviceId].filter(t => t.id !== id);
  state.currentTurn.attended = true;
  state.currentTurn.finishTime = Date.now();
  state.history.push({ ...state.currentTurn });
  state.currentTurn = null;
  saveToStorage();
  renderCurrentTurn();
  renderAdmin();
  renderDisplay();
  updateTopbarBadge();
  showToast('Turno marcado como atendido ✓', 'success');
}

function markCancelled() {
  if (!state.currentTurn) return;
  const { serviceId, id } = state.currentTurn;
  state.queues[serviceId] = state.queues[serviceId].filter(t => t.id !== id);
  state.currentTurn.cancelled = true;
  state.history.push({ ...state.currentTurn });
  state.currentTurn = null;
  saveToStorage();
  renderCurrentTurn();
  renderAdmin();
  renderDisplay();
  updateTopbarBadge();
  showToast('Turno cancelado', 'error');
}

function recallTurn() {
  if (!state.currentTurn) return;
  showToast(`Re-llamando turno ${state.currentTurn.number}...`, 'info');
  playBeep();
}

function totalQueue() {
  return Object.values(state.queues)
    .reduce((acc, q) => acc + q.filter(t => !t.attended && !t.cancelled).length, 0);
}

// ─── Render — Admin ──────────────────────────────
function renderAdmin() {
  const grid = document.getElementById('queueGrid');
  grid.innerHTML = '';
  state.services.forEach(svc => {
    const q = (state.queues[svc.id] || []).filter(t => !t.attended && !t.cancelled);
    const isCurrent = state.currentTurn?.serviceId === svc.id;

    const card = document.createElement('div');
    card.className = 'queue-card';
    if (isCurrent) card.style.borderColor = svc.color + '55';

    card.innerHTML = `
      <div class="queue-card-header">
        <div class="queue-service-name">
          <span class="queue-badge" style="background:${svc.color}">${svc.prefix}</span>
          ${escHtml(svc.name)}
        </div>
        <span class="queue-count-badge">${q.length} en cola</span>
      </div>
      <div class="queue-list">
        ${q.length === 0
          ? '<div class="queue-empty">Sin turnos en espera</div>'
          : q.slice(0, 8).map(t => `
              <div class="queue-item ${state.currentTurn?.id === t.id ? 'active-turn' : ''}">
                <span class="queue-item-num">${escHtml(t.number)}</span>
                <span class="queue-item-time">${escHtml(t.time)}</span>
              </div>`).join('')
        }
        ${q.length > 8 ? `<div class="queue-empty">+${q.length - 8} más...</div>` : ''}
      </div>
    `;
    grid.appendChild(card);
  });

  // Date header
  const now = new Date();
  document.getElementById('adminDate').textContent =
    now.toLocaleDateString('es-AR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

// ─── Render — Current Turn Banner ────────────────
function renderCurrentTurn() {
  const ct = state.currentTurn;
  const numEl = document.getElementById('ctNumber');
  const svcEl = document.getElementById('ctService');
  const attendBtn = document.getElementById('btnAttended');
  const cancelBtn = document.getElementById('btnCancel');
  const recallBtn = document.getElementById('btnRecall');

  if (ct) {
    numEl.textContent = ct.number;
    svcEl.textContent = ct.serviceName;
    attendBtn.disabled = false;
    cancelBtn.disabled = false;
    recallBtn.disabled = false;
    document.getElementById('currentTurnBanner').style.borderColor =
      (state.services.find(s => s.id === ct.serviceId)?.color || 'var(--primary)') + '55';
  } else {
    numEl.textContent = '—';
    svcEl.textContent = 'Sin turno activo';
    attendBtn.disabled = true;
    cancelBtn.disabled = true;
    recallBtn.disabled = true;
    document.getElementById('currentTurnBanner').style.borderColor = '';
  }
}

// ─── Render — Kiosk ──────────────────────────────
function renderKiosk() {
  const grid = document.getElementById('kioskGrid');
  grid.innerHTML = '';
  state.services.forEach(svc => {
    const q = (state.queues[svc.id] || []).filter(t => !t.attended && !t.cancelled);
    const btn = document.createElement('button');
    btn.className = 'kiosk-service-btn';
    btn.style.setProperty('--service-color', svc.color);
    btn.setAttribute('data-service-id', svc.id);
    btn.innerHTML = `
      <span class="kiosk-queue-num">${q.length} en cola</span>
      <div class="kiosk-icon" style="background:${svc.color}20; color:${svc.color};">
        <span style="font-size:22px;font-weight:900">${escHtml(svc.prefix)}</span>
      </div>
      <div class="kiosk-service-title">${escHtml(svc.name)}</div>
      <div class="kiosk-service-info">~${svc.timePerTurn * q.length + svc.timePerTurn} min de espera</div>
    `;
    btn.addEventListener('click', () => issueTicket(svc.id));
    grid.appendChild(btn);
  });
}

// ─── Render — Display ────────────────────────────
function renderDisplay() {
  const numEl = document.getElementById('displayNumber');
  const svcEl = document.getElementById('displayServiceName');
  const qList = document.getElementById('displayQueue');

  if (state.currentTurn) {
    numEl.textContent = state.currentTurn.number;
    svcEl.textContent = state.currentTurn.serviceName;
  } else {
    numEl.textContent = '---';
    svcEl.textContent = 'Esperando próximo turno';
  }

  // Upcoming queue
  let waiting = [];
  Object.values(state.queues).forEach(q => {
    q.forEach(t => {
      if (!t.attended && !t.cancelled && state.currentTurn?.id !== t.id) waiting.push(t);
    });
  });
  waiting.sort((a, b) => a.timestamp - b.timestamp);

  if (waiting.length === 0) {
    qList.innerHTML = '<div class="display-queue-empty">Sin turnos pendientes</div>';
  } else {
    qList.innerHTML = waiting.slice(0, 8).map((t, i) => `
      <div class="display-queue-item">
        <div>
          <div class="dq-number">${escHtml(t.number)}</div>
          <div class="dq-service">${escHtml(t.serviceName)}</div>
        </div>
        <span class="dq-pos">${i + 1}°</span>
      </div>
    `).join('');
  }
}

// ─── Stats — Computation (pure, no DOM) ─────────
function computeStats() {
  const attended = state.history.filter(t => t.attended);
  const cancelled = state.history.filter(t => t.cancelled);
  const allIssued = state.history.length + totalQueue() + (state.currentTurn ? 1 : 0);
  const avgWait = attended.length > 0
    ? Math.round(attended.reduce((acc, t) => {
        const wait = t.finishTime ? (t.finishTime - t.timestamp) / 60000 : 0;
        return acc + wait;
      }, 0) / attended.length)
    : 0;
  return { attended: attended.length, cancelled: cancelled.length, allIssued, avgWait };
}

// ─── Render — Stats ──────────────────────────────
function renderStats() {
  const { attended, cancelled, allIssued, avgWait } = computeStats();

  document.getElementById('statTotal').textContent = allIssued;
  document.getElementById('statAttended').textContent = attended;
  document.getElementById('statCancelled').textContent = cancelled;
  document.getElementById('statAvgWait').textContent = `${avgWait} min`;

  const now = new Date();
  document.getElementById('statsDate').textContent =
    now.toLocaleDateString('es-AR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  drawActivityChart();
  renderBreakdown(allIssued);
}

function drawActivityChart() {
  const canvas = document.getElementById('activityChart');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const hours = Array.from({length: 24}, (_, i) => i);
  const vals = hours.map(h => state.stats.hourly[h] || 0);
  const maxVal = Math.max(...vals, 1);

  const padL = 36, padR = 16, padT = 16, padB = 32;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const barW = chartW / 24 - 4;

  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (chartH / 4) * i;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.font = '10px Inter, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(maxVal * (1 - i / 4)), padL - 4, y + 4);
  }

  // Bars
  vals.forEach((val, i) => {
    const x = padL + i * (chartW / 24) + 2;
    const barH = val === 0 ? 2 : (val / maxVal) * chartH;
    const y = padT + chartH - barH;

    const grad = ctx.createLinearGradient(0, y, 0, padT + chartH);
    grad.addColorStop(0, '#6366f1cc');
    grad.addColorStop(1, '#8b5cf655');
    ctx.fillStyle = val > 0 ? grad : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, [3, 3, 0, 0]);
    ctx.fill();

    // Hour labels every 4
    if (i % 4 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${String(i).padStart(2,'0')}h`, x + barW/2, H - 8);
    }
  });
}

function renderBreakdown(total) {
  const list = document.getElementById('breakdownList');
  list.innerHTML = '';
  state.services.forEach(svc => {
    const q = (state.queues[svc.id] || []).length;
    const hist = state.history.filter(t => t.serviceId === svc.id).length;
    const count = q + hist + (state.currentTurn?.serviceId === svc.id ? 1 : 0);
    const pct = total > 0 ? (count / total) * 100 : 0;

    const el = document.createElement('div');
    el.className = 'breakdown-item';
    el.innerHTML = `
      <span class="breakdown-dot" style="background:${svc.color}"></span>
      <span class="breakdown-name">${escHtml(svc.name)}</span>
      <div class="breakdown-bar-wrap">
        <div class="breakdown-bar" style="width:${pct}%;background:${svc.color}"></div>
      </div>
      <span class="breakdown-count">${count}</span>
    `;
    list.appendChild(el);
  });
}

// ─── Render — Services ───────────────────────────
function renderServices() {
  const list = document.getElementById('servicesList');
  list.innerHTML = '';

  if (state.services.length === 0) {
    list.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:32px">Sin servicios. Agregue uno con el botón superior.</p>';
    return;
  }

  state.services.forEach(svc => {
    const item = document.createElement('div');
    item.className = 'service-item';
    item.innerHTML = `
      <span class="service-dot" style="background:${svc.color}"></span>
      <div class="service-info">
        <div class="service-item-name">${escHtml(svc.name)}</div>
        <div class="service-item-detail">Prefijo: ${escHtml(svc.prefix)} · ${svc.timePerTurn} min/turno</div>
      </div>
      <div class="service-actions">
        <button class="icon-btn edit" data-id="${svc.id}" title="Editar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
        </button>
        <button class="icon-btn delete" data-id="${svc.id}" title="Eliminar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
            <path d="M10 11v6"/><path d="M14 11v6"/>
          </svg>
        </button>
      </div>
    `;

    item.querySelector('.edit').addEventListener('click', () => editService(svc.id));
    item.querySelector('.delete').addEventListener('click', () => deleteService(svc.id));
    list.appendChild(item);
  });
}

// ─── Service CRUD ────────────────────────────────
function openServiceModal(id = null) {
  state.editingServiceId = id;
  const isEdit = id !== null;
  document.getElementById('serviceModalTitle').textContent = isEdit ? 'Editar Servicio' : 'Nuevo Servicio';

  const svc = isEdit ? state.services.find(s => s.id === id) : null;
  document.getElementById('serviceName').value  = svc?.name   || '';
  document.getElementById('servicePrefix').value = svc?.prefix || '';
  document.getElementById('serviceTime').value   = svc?.timePerTurn || 5;
  setColorPicker(svc?.color || '#6366f1');

  openModal('serviceModal');
}

function editService(id) { openServiceModal(id); }

function deleteService(id) {
  if (!confirm('¿Eliminar este servicio? Se eliminará su cola también.')) return;
  state.services = state.services.filter(s => s.id !== id);
  delete state.queues[id];
  delete state.counters[id];
  if (state.currentTurn?.serviceId === id) state.currentTurn = null;
  saveToStorage();
  renderServices();
  renderAdmin();
  renderKiosk();
  renderCurrentTurn();
  showToast('Servicio eliminado', 'error');
}

function saveService() {
  const name   = document.getElementById('serviceName').value.trim();
  const prefix = document.getElementById('servicePrefix').value.trim().toUpperCase();
  const time   = parseInt(document.getElementById('serviceTime').value, 10) || 5;
  const color  = state.selectedColor;

  if (!name) { showToast('Ingrese un nombre de servicio', 'error'); return; }
  if (!prefix) { showToast('Ingrese un prefijo', 'error'); return; }

  // Validar unicidad del prefijo
  const duplicate = state.services.find(s => s.prefix === prefix && s.id !== state.editingServiceId);
  if (duplicate) { showToast(`El prefijo "${prefix}" ya está en uso por "${duplicate.name}"`, 'error'); return; }

  if (state.editingServiceId !== null) {
    const svc = state.services.find(s => s.id === state.editingServiceId);
    if (svc) { svc.name = name; svc.prefix = prefix; svc.color = color; svc.timePerTurn = time; }
  } else {
    const newId = Date.now();
    state.services.push({ id: newId, name, prefix, color, timePerTurn: time });
    state.queues[newId] = [];
    state.counters[newId] = 0;
  }

  saveToStorage();
  closeModal('serviceModal');
  renderServices();
  renderAdmin();
  renderKiosk();
  showToast(state.editingServiceId ? 'Servicio actualizado' : 'Servicio creado', 'success');
  state.editingServiceId = null;
}

// ─── Color Picker ────────────────────────────────
function setColorPicker(color) {
  state.selectedColor = color;
  document.querySelectorAll('.color-opt').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.color === color);
  });
}

// ─── Modals ──────────────────────────────────────
function openModal(id) {
  document.getElementById(id).classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
  document.body.style.overflow = '';
}

// ─── Ticket Modal ────────────────────────────────
function showTicketModal(turn, serviceId, svc) {
  const q = (state.queues[serviceId] || []).filter(t => !t.attended && !t.cancelled);
  const pos = q.findIndex(t => t.id === turn.id);
  const ahead = pos > 0 ? pos : 0;
  const waitMin = (ahead + 1) * svc.timePerTurn;

  document.getElementById('ticketNumber').textContent = turn.number;
  document.getElementById('ticketService').textContent = svc.name;
  document.getElementById('ticketTime').textContent = turn.time;
  document.getElementById('ticketAhead').textContent = ahead;
  document.getElementById('ticketWait').textContent = `~${waitMin} min`;

  openModal('ticketModal');
}

// ─── Clocks ──────────────────────────────────────
function startClocks() {
  const updateClock = () => {
    const now = new Date();
    const fmt = now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const el = document.getElementById('displayClock');
    if (el) el.textContent = fmt;
  };
  updateClock();
  setInterval(updateClock, 1000);
}

// ─── Topbar badge ────────────────────────────────
function updateTopbarBadge() {
  document.getElementById('topbarBadge').textContent = totalQueue();
}

// ─── Toast ───────────────────────────────────────
function showToast(msg, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const icons = {
    success: '✓',
    error: '✗',
    info: 'ℹ',
  };
  toast.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${escHtml(msg)}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(20px)';
    toast.style.transition = '300ms ease';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ─── Beep ─────────────────────────────────────────
function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const notes = [523, 659, 784]; // C5, E5, G5 major chord
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.1, ctx.currentTime + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.5);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.5);
    });
  } catch(e) {}
}

// ─── Utility ─────────────────────────────────────
function escHtml(str) {
  if (typeof str !== 'string') return str ?? '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ─── Render All ──────────────────────────────────
function renderAll() {
  renderAdmin();
  renderCurrentTurn();
  renderKiosk();
  renderDisplay();
  renderServices();
}

// ─── Reset day ───────────────────────────────────
function resetDay() {
  if (!confirm('¿Reiniciar el día? Se borrarán todos los turnos e historial.')) return;
  state.services.forEach(s => {
    state.queues[s.id] = [];
    state.counters[s.id] = 0;
  });
  state.history = [];
  state.currentTurn = null;
  state.stats.hourly = {};
  saveToStorage();
  renderAll();
  showToast('Día reiniciado exitosamente', 'success');
}

// ─── Bind Events ─────────────────────────────────
function bindEvents() {
  // Navigation
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      const view = link.dataset.view;
      if (view) switchView(view);
    });
  });

  // Mobile sidebar
  document.getElementById('menuToggle').addEventListener('click', openSidebar);
  document.getElementById('sidebarOverlay').addEventListener('click', closeSidebar);

  // Admin actions
  document.getElementById('callNextBtn').addEventListener('click', callNext);
  document.getElementById('btnAttended').addEventListener('click', markAttended);
  document.getElementById('btnCancel').addEventListener('click', markCancelled);
  document.getElementById('btnRecall').addEventListener('click', recallTurn);

  // Stats
  document.getElementById('resetDayBtn').addEventListener('click', resetDay);

  // Settings
  document.getElementById('addServiceBtn').addEventListener('click', () => openServiceModal(null));
  document.getElementById('serviceModalClose').addEventListener('click', () => closeModal('serviceModal'));
  document.getElementById('serviceModalCancel').addEventListener('click', () => closeModal('serviceModal'));
  document.getElementById('saveServiceBtn').addEventListener('click', saveService);

  // Ticket modal close
  document.getElementById('ticketClose').addEventListener('click', () => closeModal('ticketModal'));
  document.getElementById('ticketModal').addEventListener('click', e => {
    if (e.target === document.getElementById('ticketModal')) closeModal('ticketModal');
  });
  document.getElementById('serviceModal').addEventListener('click', e => {
    if (e.target === document.getElementById('serviceModal')) closeModal('serviceModal');
  });

  // Color picker
  document.querySelectorAll('.color-opt').forEach(btn => {
    btn.addEventListener('click', () => setColorPicker(btn.dataset.color));
  });

  // Prefix auto-uppercase
  document.getElementById('servicePrefix').addEventListener('input', function() {
    this.value = this.value.toUpperCase();
  });
}

// ─── Start ───────────────────────────────────────
document.addEventListener('DOMContentLoaded', init);
