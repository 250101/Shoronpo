/*
 * Shoronpo · Preview del obrador — interfaz.
 * Una sola aplicación con el calendario de producción en el centro, armada sobre cómo
 * trabaja hoy el obrador (planilla semanal con tarea, cantidad, equipo y tiempo).
 * El motor trabaja en memoria (variable db) y el MVP operativo persiste el
 * documento versionado en Supabase mediante persistence.js.
 */
(function () {
  'use strict';
  const E = window.PlanEngine;
  let db = window.ShoronpoSeed.createSeed();
  let TODAY = db.settings.today;
  const persistence = window.ShoronpoPlanningPersistence;
  let idCounter = 0;
  const newId = (p) => p + '-n' + (++idCounter);

  // ======================================================================
  // Estado de la interfaz
  // ======================================================================
  const lastOrderDate = () => db.daily_sales_imports.map((i) => i.date).sort().pop() || TODAY;
  const ui = {
    view: 'plan', step: { consumo: 1, plan: 1, dia: 1 }, week: E.mondayOf(TODAY), day: TODAY,
    filters: { person: '', product: '', category: '', supplier: '' },
    drawerTask: null, highlight: new Set(), drag: null,
    cmp: { mode: 'sameDay', date: lastOrderDate(), customUnit: 'day', customA: '2026-11-09', customB: '2026-11-16', filters: { client: '', category: '' } },
    monthly: { a: 'noviembre', b: 'septiembre', category: '' },
    importState: { date: TODAY, fileName: '', matrix: null, review: null, tab: 'all', replace: false, done: null, error: '' },
    warehouseImport: null,
    ordersSupplier: '', ordersOnlyIssues: false,
    mTab: 'elaborados', mOpen: new Set(), mf: { search: '', category: '', frequency: '', validation: '', onlyAlerts: false }, tplSel: 'INVIERNO_A',
    incF: { search: '', status: '', severity: '', type: '', from: '', to: '' },
    closingNotes: {}, incidentsReviewed: {}, notesDraft: {}
  };
  const undoStack = [];

  // ======================================================================
  // Utilidades
  // ======================================================================
  const byId = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const nf = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
  const fmt = (v) => nf.format(Number(v) || 0);
  const DF = {
    short: new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
    long: new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
    day: new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    wd: new Intl.DateTimeFormat('es-ES', { weekday: 'long', timeZone: 'UTC' }),
    month: new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  };
  const asDate = (iso) => new Date(iso + 'T12:00:00Z');
  const fd = (iso, style = 'short') => (iso ? DF[style].format(asDate(iso)).replace(/\./g, '') : '');
  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const hm = E.hm;
  const opts = (list, sel, empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + list.map((o) => {
    const v = typeof o === 'object' ? o.value : o, l = typeof o === 'object' ? o.label : o;
    return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`;
  }).join('');
  const nowStamp = () => TODAY + ' ' + new Date().toTimeString().slice(0, 5);
  const personName = (id) => (id === 'ALL' ? 'Todos' : (E.person(db, id) || { name: id || 'Sin asignar' }).name);
  const isClosed = (date) => db.daily_closures.some((c) => c.date === date);
  const activePeople = () => db.people.filter((x) => x.active !== false);
  const productOptions = () => db.master_products.map((p) => ({ value: p.id, label: p.name }));
  const supplierOptions = () => db.suppliers.map((s) => ({ value: s.id, label: s.name }));
  const peopleOptions = () => activePeople().map((p) => ({ value: p.id, label: p.name }));
  const availOptions = () => Object.entries(E.AVAILABILITY).map(([v, a]) => ({ value: v, label: a.label }));
  const AV_ICON = { ok: '✓', low: '◐', missing: '✕' };
  const title = (t) => E.taskTitle(db, t);
  /** Lee tiempos escritos como en la planilla: "2:30", "2h30", "45min", "1,5". */
  function parseHM(v) {
    const s = String(v || '').trim().toLowerCase().replace(',', '.');
    let m = s.match(/^(\d+):(\d{1,2})/); if (m) return Number(m[1]) * 60 + Number(m[2]);
    m = s.match(/^(\d+)\s*h\s*(\d+)?/); if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
    m = s.match(/^(\d+)\s*min/); if (m) return Number(m[1]);
    m = s.match(/^(\d+(?:\.\d+)?)$/); if (m) return Math.round(Number(m[1]) * 60);
    return NaN;
  }

  let schedCache = new Map();
  const sched = (date) => { if (!schedCache.has(date)) schedCache.set(date, E.scheduleDay(db, date)); return schedCache.get(date); };

  function supChip(id, compact) {
    const s = E.supplier(db, id);
    if (!s) return '';
    return compact
      ? `<span class="sup-dot" style="--sc:${s.color}" title="${esc(s.name)}"><b aria-hidden="true">${esc(s.code)}</b><span class="sr-only">${esc(s.name)}</span></span>`
      : `<span class="sup-chip" style="--sc:${s.color}"><b aria-hidden="true">${esc(s.code)}</b>${esc(s.name)}</span>`;
  }
  const supChips = (ids, compact) => ids.map((i) => supChip(i, compact)).join('');
  const sclass = (s) => E.normalizeText(s).replace(/\s/g, '-');
  const kindBadge = (k) => `<span class="kind kind-${k}"><span aria-hidden="true">${E.KINDS[k].icon}</span> ${E.KINDS[k].label}</span>`;
  const sevBadge = (s) => `<span class="sev sev-${E.normalizeText(s)}">${esc(s)}</span>`;
  const catColor = (c) => ({ Caldos: '#c96f1d', 'Proteínas': '#c0392b', Verduras: '#1f9157', Fideos: '#b7830b', Rellenos: '#8e44ad', Salsas: '#1f7fc4', Postres: '#d35400', Aceites: '#7f8c1a', Bebidas: '#16a085' }[c] || '#8a95a8');
  const taskColor = (t) => { const p = E.product(db, t.productId); return p ? catColor(p.category) : t.kind === 'limpieza' ? '#2a9d94' : '#8a95a8'; };
  const peopleChips = (ids) => ids.map((pid) => `<span class="person-chip" title="${esc(personName(pid))}">${esc(personName(pid))}</span>`).join('');
  const stripe = (t) => { const ids = E.taskSupplierIds(db, t); return ids.length ? `<span class="stripe" aria-hidden="true">${ids.map((i) => `<i style="background:${(E.supplier(db, i) || {}).color}"></i>`).join('')}</span>` : ''; };

  function toast(msg, withUndo) {
    const el = byId('toast');
    el.innerHTML = esc(msg) + (withUndo && undoStack.length ? ' <button type="button" class="toast-undo" data-action="undo">Deshacer</button>' : '');
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 4200);
  }
  function mutate(label, fn, o = {}) {
    if (persistence && !persistence.canWrite) {
      toast('Tu rol tiene acceso de solo lectura.');
      return;
    }
    undoStack.push({ label, snapshot: structuredClone(db) });
    if (undoStack.length > 40) undoStack.shift();
    if (fn() === false) { undoStack.pop(); return; }
    if (!o.silent) toast(label, true);
    render();
    if (persistence) persistence.scheduleSave(db);
  }
  const renumber = (date) => E.tasksOn(db, date).forEach((x, k) => { x.order = k + 1; });

  function useDatabase(nextDb) {
    db = nextDb;
    ui.warehouseImport = null;
    byId('warehouseFile').value = '';
    TODAY = db.settings.today;
    ui.week = E.mondayOf(TODAY);
    ui.day = TODAY;
    ui.cmp.date = lastOrderDate();
    ui.importState.date = TODAY;
    ui.importState.done = null;
    ui.importState.matrix = null;
    ui.importState.review = null;
    ui.notesDraft = {};
    ui.closingNotes = {};
    ui.incidentsReviewed = {};
    ui.drawerTask = null;
    ui.highlight = new Set();
    schedCache = new Map();
    undoStack.length = 0;
  }

  // ======================================================================
  // Modal
  // ======================================================================
  let modal = null;
  function field(def) {
    const { label, name, type = 'text', value = '', wide, hint, attrs = '' } = def;
    let c;
    if (type === 'select') c = `<select name="${name}" ${attrs}>${opts(def.options, value, def.empty)}</select>`;
    else if (type === 'textarea') c = `<textarea name="${name}" rows="${def.rows || 3}" ${attrs}>${esc(value)}</textarea>`;
    else c = `<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}>`;
    return `<label class="mfield${wide ? ' wide' : ''}" data-field="${name}"><span>${esc(label)}</span>${c}${hint ? `<small>${hint}</small>` : ''}</label>`;
  }
  const peopleField = (name, selected, label = 'Personas (equipo)') => `<fieldset class="mfield wide people-field" data-field="${name}"><legend>${esc(label)}</legend><div class="toggle-chips">${activePeople().map((x) => `<label class="chip-check"><input type="checkbox" name="${name}" value="${x.id}" ${selected.includes(x.id) ? 'checked' : ''}><span>${esc(x.name)}</span></label>`).join('')}</div></fieldset>`;
  function openModal(cfg) {
    modal = { ...cfg, opener: document.activeElement };
    byId('modalEyebrow').textContent = cfg.eyebrow || '';
    byId('modalTitle').textContent = cfg.title;
    byId('modalFields').innerHTML = cfg.body;
    byId('modalError').textContent = '';
    byId('modalSubmit').textContent = cfg.submitLabel || 'Guardar';
    byId('modalSubmit').className = cfg.danger ? 'danger-btn' : 'primary';
    byId('modalCancel').textContent = cfg.cancelLabel || 'Cancelar';
    byId('modalForm').classList.toggle('modal-wide', Boolean(cfg.wide));
    byId('modalBackdrop').hidden = false;
    if (cfg.onOpen) cfg.onOpen(byId('modalForm'));
    const first = byId('modalFields').querySelector('input:not([disabled]):not([type=checkbox]),select,textarea');
    (first || byId('modalSubmit')).focus();
  }
  function closeModal() { if (!modal) return; const o = modal.opener; byId('modalBackdrop').hidden = true; modal = null; if (o && document.contains(o)) o.focus(); }
  function confirmBox({ title: t, message, confirmLabel = 'Confirmar', danger = false, cancelLabel = 'Cancelar' }) {
    return new Promise((resolve) => openModal({ eyebrow: 'Confirmar', title: t, body: `<div class="wide confirm-text">${message}</div>`, submitLabel: confirmLabel, cancelLabel, danger, onSubmit: () => { resolve(true); }, onCancel: () => resolve(false) }));
  }
  const modalValues = () => {
    const d = {};
    for (const el of byId('modalForm').elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') { if (el.closest('.people-field')) { d[el.name] = d[el.name] || []; if (el.checked) d[el.name].push(el.value); } else d[el.name] = el.checked; }
      else d[el.name] = el.value;
    }
    return d;
  };

  // ======================================================================
  // Navegación: módulos con pasos fijos y "Volver"
  // ======================================================================
  // Cada módulo tiene sus pasos en orden. Anterior/Siguiente recorren los pasos;
  // cualquier salto a otro lugar (enlace, menú, abrir un día o una tarea) guarda
  // dónde estabas para poder volver con un clic.
  const MODULES = {
    consumo: {
      name: 'Consumo',
      steps: [
        { label: 'Cargar pedidos del día', render: () => stepCargar(), status: () => { const last = lastOrderDate(); return { state: last >= E.addDays(TODAY, -1) ? 'ok' : 'warn', text: 'último ' + fd(last) }; } },
        { label: 'Comparar pedidos', render: () => renderCompare(), status: () => { const n = E.compare(db, ui.cmp).anomalies.length; return n ? { state: 'warn', text: n + ' para revisar' } : { state: 'ok', text: 'sin rarezas' }; } },
        { label: 'Consumo mensual', render: () => renderMonthly(), status: () => ({ state: 'info', text: 'hoja CANTIDADES' }) },
        { label: 'Previsión de la semana', render: () => stepConsumoPrevision(), status: () => { const n = E.coverage(db, ui.week).filter((r) => r.state === 'falta').length; return n ? { state: 'warn', text: n + ' no cubren' } : { state: 'ok', text: 'cubierto' }; } }
      ],
      next: { label: 'Plan semanal · Ajustar producción', loc: () => ({ view: 'plan', step: 3 }) }
    },
    plan: {
      name: 'Plan semanal',
      steps: [
        { label: 'Semana y plantilla', render: () => stepWeek(ui.week), status: () => { const n = E.weekTasks(db, ui.week).length; return n ? { state: 'ok', text: n + ' tareas' } : { state: 'warn', text: 'sin plan' }; } },
        { label: 'Previsión', render: () => stepPrevision(ui.week), status: () => { const n = E.coverage(db, ui.week).filter((r) => r.state === 'falta').length; return n ? { state: 'warn', text: n + ' no cubren' } : { state: 'ok', text: 'cubierto' }; } },
        { label: 'Ajustar producción', render: () => stepAdjust(ui.week), status: () => { const n = weekQtyWarnings(ui.week).length; return n ? { state: 'warn', text: n + ' cantidad rara' } : { state: 'info', text: 'cantidades y equipo' }; } },
        { label: 'Carga y horario', render: () => stepLoad(ui.week), status: () => { const n = weekLoadIssues(ui.week); return n ? { state: 'warn', text: n + ' avisos' } : { state: 'ok', text: 'todo entra' }; } },
        { label: 'Materias primas', render: () => stepOrders(ui.week), status: () => { const n = weekMissing(ui.week).length; return n ? { state: 'warn', text: n + ' por pedir' } : { state: 'ok', text: 'disponible' }; } },
        { label: 'Confirmar plan', render: () => stepConfirm(ui.week), status: () => { const p = weekPlan(ui.week); return p && p.status === 'Confirmado' ? { state: 'ok', text: 'confirmado' } : { state: 'info', text: p ? p.status.toLowerCase() : 'pendiente' }; } }
      ],
      next: { label: 'Día de producción', loc: () => ({ view: 'dia', step: 1, day: firstDayOfWeek(ui.week) }) }
    },
    dia: {
      name: 'Día de producción',
      steps: [
        { label: 'Horario', render: () => dayStepSchedule(ui.day), status: () => { const s = sched(ui.day); const n = s.overPeople.length + s.conflicts.length; return n ? { state: 'warn', text: n + ' avisos' } : { state: 'ok', text: hm(s.totalMinutes) + ' TOT' }; } },
        { label: 'Ejecución', render: () => dayStepExec(ui.day), status: () => { const p = E.dayProgress(db, ui.day); return { state: p.total && p.done === p.total ? 'ok' : 'info', text: p.done + ' de ' + p.total + ' hechas' }; } },
        { label: 'Notas e incidencias', render: () => dayStepNotes(ui.day), status: () => { const n = E.dayIncidents(db, ui.day).filter((i) => i.status !== 'Resuelta').length; return n ? { state: 'warn', text: n + ' abiertas' } : { state: 'ok', text: 'sin abiertas' }; } },
        { label: 'Cierre', render: () => dayStepClose(ui.day), status: () => (isClosed(ui.day) ? { state: 'ok', text: 'cerrado' } : { state: 'info', text: 'abierto' }) }
      ],
      next: { label: 'Día siguiente', loc: () => ({ view: 'dia', step: 1, day: E.nextWorkday(db, ui.day) }) }
    }
  };
  const VIEW_NAMES = { consumo: 'Consumo', plan: 'Plan semanal', dia: 'Día de producción', incidencias: 'Incidencias', maestro: 'Maestro' };
  const MASTER_TABS = { elaborados: 'Elaborados', plantillas: 'Plantillas', materias: 'Materias primas', proveedores: 'Proveedores', personas: 'Personas', planilla: 'Vista planilla' };
  const backStack = [];
  const weekPlan = (monday) => db.weekly_plans.find((p) => p.weekStart === monday);
  const firstDayOfWeek = (monday) => (TODAY >= monday && TODAY <= E.addDays(monday, 6) ? TODAY : E.weekDates(monday).find((d) => E.isWorkday(db, d)) || monday);
  const weekWorkdays = (monday) => E.weekDates(monday).filter((d) => E.weekday(d) < 5 || E.tasksOn(db, d).length);
  const weekQtyWarnings = (monday) => E.weekTasks(db, monday).filter((t) => E.isOpenWork(t) && E.qtyWarning(db, t));
  function weekWarnings(monday) {
    const out = [];
    for (const d of weekWorkdays(monday)) {
      const s = sched(d);
      for (const pid of s.overPeople) { const l = s.load.get(pid); out.push({ d, t: null, pid, w: personName(pid) + ' tiene ' + hm(l.active) + ' de trabajo y su turno es de ' + hm(l.shift) }); }
      for (const t of E.tasksOn(db, d)) { const r = s.byTask.get(t.id); if (r && E.isOpenWork(t)) for (const w of r.warnings.filter((x) => !x.startsWith('Falta pedir'))) out.push({ d, t, w }); }
    }
    return out;
  }
  const weekLoadIssues = (monday) => weekWarnings(monday).length;
  const weekMissing = (monday) => { const seen = new Map(); for (const g of E.supplierOrders(db, monday < TODAY ? TODAY : monday, E.addDays(monday, 6))) for (const d of g.days) for (const i of d.items) if (i.material.availability === 'missing') seen.set(i.material.id, i.material); return [...seen.values()]; };

  const here = () => ({ view: ui.view, step: ui.step[ui.view] || 0, week: ui.week, day: ui.day, mTab: ui.mTab, drawerTask: ui.drawerTask, scroll: window.scrollY });
  const sameLoc = (a, b) => a.view === b.view && a.step === b.step && (a.view !== 'plan' || a.week === b.week) && (a.view !== 'dia' || a.day === b.day) && (a.view !== 'maestro' || a.mTab === b.mTab);
  function locLabel(l) {
    if (MODULES[l.view]) {
      const st = MODULES[l.view].steps[l.step - 1];
      const when = l.view === 'plan' ? ' · semana del ' + fd(l.week, 'day') : l.view === 'dia' ? ' · ' + fd(l.day) : '';
      return VIEW_NAMES[l.view] + ' › ' + l.step + '. ' + st.label + when;
    }
    return VIEW_NAMES[l.view] + (l.view === 'maestro' ? ' › ' + MASTER_TABS[l.mTab] : '');
  }
  /** Cambia de lugar. push=true guarda el lugar actual para poder volver. */
  function navigate(patch, { push = true } = {}) {
    return confirmLeaveNotes().then((ok) => {
      if (!ok) return false;
      const before = here();
      const view = patch.view || ui.view;
      if (patch.step !== undefined && MODULES[view]) ui.step[view] = Math.min(Math.max(1, patch.step), MODULES[view].steps.length);
      if (patch.week) ui.week = E.mondayOf(patch.week);
      if (patch.day) ui.day = patch.day;
      if (patch.mTab) ui.mTab = patch.mTab;
      if (patch.filters) ui.filters = patch.filters;
      ui.view = view;
      if ('drawerTask' in patch) ui.drawerTask = patch.drawerTask;
      else if (before.view !== view || !['plan', 'dia'].includes(view)) ui.drawerTask = null;
      if (push && !sameLoc(before, here())) { backStack.push(before); if (backStack.length > 30) backStack.shift(); }
      render();
      window.scrollTo({ top: patch.scroll || 0 });
      return true;
    });
  }
  function goBack() {
    const l = backStack.pop();
    if (!l) return;
    navigate(l, { push: false }).then((ok) => { if (!ok) backStack.push(l); });
  }
  const stepTo = (n) => navigate({ step: n }, { push: false });
  function renderSteps() {
    for (const key of Object.keys(MODULES)) {
      const stepsEl = byId(key + 'Steps'), foot = byId(key + 'Foot');
      if (key !== ui.view) { stepsEl.innerHTML = ''; foot.innerHTML = ''; continue; }
      const mod = MODULES[key], cur = ui.step[key];
      stepsEl.innerHTML = '<ol>' + mod.steps.map((s, i) => {
        const st = s.status();
        return `<li><button type="button" class="step ${i + 1 === cur ? 'current' : ''} ${i + 1 < cur ? 'past' : ''}" data-action="step-go" data-step="${i + 1}" ${i + 1 === cur ? 'aria-current="step"' : ''}><span class="step-num">${i + 1}</span><span class="step-text"><b>${esc(s.label)}</b><small class="st-${st.state}">${st.state === 'ok' ? '✓ ' : st.state === 'warn' ? '! ' : ''}${esc(st.text)}</small></span></button></li>`;
      }).join('') + '</ol>';
      const prev = mod.steps[cur - 2], next = mod.steps[cur];
      foot.innerHTML = `<div>${prev ? `<button type="button" class="secondary" data-action="step-prev">‹ ${cur - 1}. ${esc(prev.label)}</button>` : ''}</div>
        <span class="step-count">Paso ${cur} de ${mod.steps.length}</span>
        <div>${next ? `<button type="button" class="primary" data-action="step-next">${cur + 1}. ${esc(next.label)} ›</button>` : mod.next ? `<button type="button" class="primary" data-action="module-next">Seguir: ${esc(mod.next.label)} ›</button>` : ''}</div>`;
    }
  }
  function renderBack() {
    const bar = byId('backBar');
    const l = backStack[backStack.length - 1];
    bar.hidden = !l;
    bar.innerHTML = l ? `<button type="button" class="back-btn" data-action="go-back">← Volver a <b>${esc(locLabel(l))}</b></button>${backStack.length > 1 ? `<span class="muted small">${backStack.length} lugares atrás</span>` : ''}` : '';
  }
  function confirmLeaveNotes() {
    const dirty = Object.keys(ui.notesDraft);
    if (!dirty.length) return Promise.resolve(true);
    return confirmBox({ title: 'Hay notas sin guardar', message: `<p>Las notas del ${dirty.map((d) => fd(d)).join(', ')} tienen cambios sin guardar. Si seguís, se pierden.</p>`, confirmLabel: 'Descartar y seguir', danger: true })
      .then((ok) => { if (ok) ui.notesDraft = {}; return ok; });
  }
  const VIEWS = {};
  function render() {
    schedCache = new Map();
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + ui.view));
    document.querySelectorAll('.main-nav [data-go]').forEach((b) => { b.classList.toggle('active', b.dataset.go === ui.view); if (b.dataset.go === ui.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    VIEWS[ui.view]();
    renderSteps();
    renderBack();
    renderDrawer();
    const issues = db.master_products.filter((p) => E.productIssues(db, p).some((i) => !/validar|revisar|receta/i.test(i))).length + db.materials.filter((m) => m.availability === 'missing').length;
    byId('navMaster').textContent = issues || '';
    byId('navIncidents').textContent = db.incidents.filter((i) => i.status !== 'Resuelta').length || '';
    const nextWeek = E.addDays(E.mondayOf(TODAY), 7);
    byId('navPlan').textContent = E.weekTasks(db, nextWeek).length ? '' : '!';
    byId('navPlan').title = E.weekTasks(db, nextWeek).length ? '' : 'La semana próxima todavía no tiene plan';
    byId('undoBtn').disabled = !undoStack.length;
    byId('undoBtn').title = undoStack.length ? 'Deshacer: ' + undoStack[undoStack.length - 1].label : 'Nada para deshacer';
  }
  const weekTitle = (monday) => (monday === E.mondayOf(TODAY) ? 'Esta semana' : monday === E.addDays(E.mondayOf(TODAY), 7) ? 'Semana próxima' : 'Semana') + ' · ' + fd(monday, 'day') + ' – ' + fd(E.addDays(monday, 4), 'day');

  // ======================================================================
  // 2 · PLAN SEMANAL
  // ======================================================================
  function taskMatches(t) {
    if (ui.view !== 'plan' || ui.step.plan !== 3) return true;
    const f = ui.filters;
    if (f.person && !E.taskPeople(db, t).includes(f.person)) return false;
    if (f.product && t.productId !== f.product) return false;
    if (f.category && (E.product(db, t.productId) || {}).category !== f.category) return false;
    if (f.supplier && !E.taskSupplierIds(db, t).includes(f.supplier)) return false;
    return true;
  }
  const anyFilter = () => Object.values(ui.filters).some(Boolean);
  function filterNote(list) {
    if (!anyFilter() || ui.view !== 'plan') return '';
    const n = list.filter(taskMatches);
    return `<div class="alert info"><b>${n.length} tareas</b> coinciden con el filtro. El resto queda atenuado.</div>`;
  }
  function renderPlan() {
    const p = weekPlan(ui.week);
    byId('planTitle').textContent = weekTitle(ui.week);
    byId('planEyebrow').textContent = 'Módulo 2 · Plan semanal' + (p ? ' · ' + p.status : '');
    const step = ui.step.plan;
    byId('planFilters').hidden = step !== 3;
    if (step === 3) {
      const f = ui.filters;
      byId('fPerson').innerHTML = opts(peopleOptions(), f.person, 'Todas');
      byId('fProduct').innerHTML = opts(productOptions(), f.product, 'Todos');
      byId('fCategory').innerHTML = opts(db.settings.categories, f.category, 'Todas');
      byId('fSupplier').innerHTML = opts(supplierOptions(), f.supplier, 'Todos');
      const cats = [...new Set(E.weekTasks(db, ui.week).map((t) => (E.product(db, t.productId) || {}).category).filter(Boolean))];
      byId('calLegend').innerHTML = cats.map((c) => `<button type="button" class="legend-btn ${f.category === c ? 'active' : ''}" data-action="filter-category" data-id="${esc(c)}" aria-pressed="${f.category === c}"><span class="cat-dot" style="background:${catColor(c)}"></span>${esc(c)}</button>`).join('') +
        '<span class="legend-note"><span class="st-sample no-producida">No producida</span><span class="st-sample paralelo">∥ en paralelo</span></span>';
    }
    byId('calSummary').innerHTML = '';
    byId('calBody').innerHTML = '';
    MODULES.plan.steps[step - 1].render();
  }
  VIEWS.plan = renderPlan;

  // ----------------------------------------------------------------- Paso 1: semana y plantilla
  function monthHtml(monday) {
    const ref = E.addDays(monday, 3);
    const from = E.monthStart(ref), to = E.monthEnd(ref);
    const head = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => `<div class="mhead" aria-hidden="true">${d}</div>`).join('');
    return `<section class="card"><div class="card-head"><div><p class="eyebrow">Vista del mes</p><h2>${esc(cap(DF.month.format(asDate(ref))))}</h2></div><div class="button-row tight"><button type="button" class="icon-button" data-action="month-prev" aria-label="Mes anterior">‹</button><button type="button" class="icon-button" data-action="month-next" aria-label="Mes siguiente">›</button></div></div>
      <div class="month" role="grid" aria-label="Mes">${head}${E.monthGrid(ref).map((d) => {
      const s = sched(d), inMonth = d >= from && d <= to, inWeek = E.mondayOf(d) === monday;
      const prods = E.tasksOn(db, d).filter((t) => t.kind === 'produccion');
      const closed = isClosed(d), np = prods.filter((t) => t.status === 'No producida').length;
      const inc = E.dayIncidents(db, d).filter((i) => i.status !== 'Resuelta').length;
      return `<div class="mcell ${inMonth ? '' : 'out'} ${d === TODAY ? 'today' : ''} ${s.closedDay ? 'off' : ''} ${inWeek ? 'sel-week' : ''}" data-drop-date="${d}" role="gridcell" aria-label="${esc(cap(fd(d, 'long')))}">
        <button type="button" class="mdate" data-action="pick-week" data-date="${d}" aria-label="Elegir la semana del ${esc(fd(d, 'long'))}">${Number(d.slice(8))}</button>
        <div class="mflags">${closed ? '<span class="flag ok" title="Día cerrado">✓</span>' : ''}${s.overloaded && !s.closedDay ? '<span class="flag over" title="Personas por encima de su turno o avisos">⚠</span>' : ''}${np ? `<span class="flag miss" title="${np} no producida(s)">✕${np}</span>` : ''}${inc ? `<span class="flag inc" title="${inc} incidencia(s) abiertas">!${inc}</span>` : ''}</div>
        ${s.closedDay ? '<p class="muted small">Sin turno</p>' : `<div class="mtot" title="TOT HORAS">${s.totalMinutes ? hm(s.totalMinutes) : ''}</div>`}
        <div class="mchips">${prods.slice(0, 4).map((t) => `<button type="button" class="mchip st-${sclass(t.status)} ${ui.highlight.has(t.id) ? 'new' : ''}" style="--cc:${taskColor(t)}" draggable="${closed ? 'false' : 'true'}" data-task="${t.id}" data-action="open-task" data-id="${t.id}"><span>${esc(title(t))}</span><b>${esc(E.qtyLabel(t))}</b></button>`).join('')}${prods.length > 4 ? `<span class="muted small">+${prods.length - 4} más</span>` : ''}</div>
      </div>`;
    }).join('')}</div><p class="hint">Tocá el número de un día para elegir esa semana. Podés arrastrar una producción a otro día.</p></section>`;
  }
  function stepWeek(monday) {
    const tasks = E.weekTasks(db, monday), p = weekPlan(monday);
    const ref = E.addDays(monday, 3);
    const weeks = [...new Set(E.dateRange(E.monthStart(ref), E.monthEnd(ref)).map(E.mondayOf))];
    const strip = `<div class="week-strip">${weeks.map((w) => { const n = E.weekTasks(db, w).length, wp = weekPlan(w); return `<button type="button" class="wk ${w === monday ? 'active' : ''} ${n ? '' : 'empty'}" data-action="pick-week" data-date="${w}"><b>${esc(fd(w, 'day'))}</b><small>${n ? esc(wp ? wp.status : 'con plan') + ' · ' + n + ' tareas' : 'sin plan'}</small></button>`; }).join('')}</div>`;
    let card;
    if (!tasks.length) card = templateChooser(monday);
    else {
      let total = 0; for (const d of weekWorkdays(monday)) total += sched(d).totalMinutes;
      card = `<section class="card"><div class="card-head"><div><p class="eyebrow">Semana con plan</p><h2>${esc(p ? p.template : 'Plan manual')}</h2></div><span class="pill ${p && p.status === 'Confirmado' ? 'ok' : 'info'}">${esc(p ? p.status : 'Sin estado')}</span></div>
        <div class="kpi-row"><article><span>Tareas</span><strong>${tasks.length}</strong></article><article><span>TOT HORAS</span><strong>${hm(total)}</strong></article><article><span>Hechas</span><strong>${tasks.filter((t) => t.status === 'Hecha').length}</strong></article><article><span>No producidas</span><strong>${tasks.filter((t) => t.status === 'No producida').length}</strong></article></div>
        <details class="replace-tpl"><summary>Reemplazar las tareas pendientes con una plantilla</summary>${templateChooser(monday, true)}</details></section>`;
    }
    byId('calSummary').innerHTML = strip + card;
    byId('calBody').innerHTML = monthHtml(monday);
  }
  function suggestedTemplate(monday) {
    const prev = weekPlan(E.addDays(monday, -7));
    if (prev && /Invierno A/.test(prev.template)) return 'INVIERNO_B';
    if (prev && /Invierno B/.test(prev.template)) return 'INVIERNO_A';
    const month = Number(monday.slice(5, 7));
    return month >= 5 && month <= 9 ? 'VERANO' : 'INVIERNO_A';
  }
  function templateChooser(monday, inline) {
    const sug = suggestedTemplate(monday);
    const closedWeek = E.weekDates(monday).some(isClosed);
    return `<section class="${inline ? '' : 'card '}template-card">
      ${inline ? '' : `<p class="eyebrow">Semana sin plan</p><h2>Crear la semana del ${esc(fd(monday, 'day'))} desde una plantilla de temporada</h2>
      <p class="hint">Como hacen hoy: se copia la semana modelo de "PROD. MAESTRA" y después se ajusta en los pasos siguientes.</p>`}
      <div class="template-grid">${db.templates.map((tpl) => {
        const mins = tpl.tasks.reduce((s, x) => s + (x.minutes || 0), 0);
        return `<article class="tpl ${tpl.id === sug ? 'suggested' : ''}"><h3>${esc(tpl.name)}${tpl.id === sug ? ' <span class="pill info">sugerida</span>' : ''}</h3><p class="muted">${tpl.tasks.length} tareas · ${hm(mins)} TOT HORAS</p>
          <ul class="mini-list">${[0, 1, 2, 3, 4].map((d) => `<li><span>${['Lun', 'Mar', 'Mié', 'Jue', 'Vie'][d]}</span><b>${tpl.tasks.filter((x) => x.day === d).length} tareas</b></li>`).join('')}</ul>
          <button type="button" class="${tpl.id === sug ? 'primary' : 'secondary'} wide" data-action="apply-template" data-template="${tpl.id}" data-week="${monday}" ${closedWeek ? 'disabled' : ''}>Usar ${esc(tpl.name)}</button></article>`;
      }).join('')}</div>
      <button type="button" class="text-button" data-action="go-templates">Ver o editar las plantillas</button>
    </section>`;
  }
  async function applyTemplate(monday, templateId) {
    const tpl = db.templates.find((x) => x.id === templateId);
    const existing = E.weekTasks(db, monday).filter((t) => t.status === 'Pendiente');
    const ok = await confirmBox({ title: 'Crear semana desde ' + tpl.name, message: `<p>Se crean <b>${tpl.tasks.length} tareas</b> de lunes a viernes (semana del ${esc(fd(monday, 'day'))}) con las cantidades, personas y tiempos de la plantilla.</p>${existing.length ? `<p class="warn-text">La semana ya tiene ${existing.length} tareas pendientes: se reemplazan.</p>` : ''}<p class="muted">Después seguís con el paso 2: revisar la previsión.</p>`, confirmLabel: 'Crear semana' });
    if (!ok) return;
    let created = [];
    mutate('Semana creada desde ' + tpl.name, () => {
      db.daily_tasks = db.daily_tasks.filter((t) => !existing.includes(t));
      created = E.applyTemplate(db, monday, templateId, () => newId('t')).filter((t) => !isClosed(t.date));
      db.daily_tasks.push(...created);
      for (const d of E.weekDates(monday)) renumber(d);
      const plan = weekPlan(monday);
      if (plan) { plan.template = 'Plantilla ' + tpl.name; plan.status = 'Borrador'; } else db.weekly_plans.push({ weekStart: monday, template: 'Plantilla ' + tpl.name, status: 'Borrador' });
      ui.highlight = new Set(created.map((t) => t.id));
      ui.week = monday;
      ui.step.plan = 2;
    }, { silent: true });
    toast(created.length + ' tareas creadas. Paso 2: revisá la previsión.', true);
  }

  // ----------------------------------------------------------------- Paso 2: previsión
  function stepPrevision(monday, sumId = 'calSummary', bodyId = 'calBody') {
    const rows = E.coverage(db, monday);
    const hasPlan = E.weekTasks(db, monday).length > 0;
    const firstDay = E.weekDates(monday).find((d) => d >= TODAY && E.isWorkday(db, d)) || monday;
    const falta = rows.filter((r) => r.state === 'falta');
    byId(sumId).innerHTML = `<div class="card"><div class="formula"><b>Objetivo</b> = consumo diario (media de los pedidos de Rizal y Sants de las últimas 4 semanas) × días de cobertura + stock mínimo. <b>Disponible</b> = almacén actual − pedidos reservados + producción planificada.</div>
        <p class="hint">${hasPlan ? `${falta.length ? `<b>${falta.length} elaborados no cubren el consumo.</b> Añadí lo que falte o seguí al paso 3 para ajustar cantidades.` : 'Todo lo que tiene consumo queda cubierto.'}` : `La semana todavía no tiene plan. <button type="button" class="text-button" data-action="go-plan-create" data-date="${monday}">Crearla desde plantilla (Plan semanal › 1)</button>`} El almacén suma cierres de producción y descuenta pedidos despachados.</p></div>`;
    byId(bodyId).innerHTML = `<div class="cov-table">
        <div class="cov-head" aria-hidden="true"><span>Elaborado</span><span>Consumo / día</span><span>Cobertura</span><span>Objetivo</span><span>Stock</span><span>Planificado</span><span>Diferencia</span><span></span></div>
        ${rows.map((r) => `<article class="cov-line ${r.state}">
          <div class="cov-name"><span class="cat-dot" style="background:${catColor(r.product.category)}"></span><strong>${esc(r.product.name)}</strong><small>${esc(r.product.category)} · ${esc(r.product.frequency)}</small></div>
          <div data-l="Consumo / día">${r.state === 'na' ? '—' : fmt(r.daily) + ' ' + esc(r.product.unit)}</div>
          <div data-l="Cobertura">${r.product.coverageDays} días</div>
          <div data-l="Objetivo">${r.state === 'na' ? '—' : fmt(r.target)}</div>
          <div data-l="Stock">${fmt(r.stock)}${r.reserved ? `<small class="negative"> − ${fmt(r.reserved)} reservado</small>` : ''}</div>
          <div data-l="Planificado">${fmt(r.planned)}</div>
          <div data-l="Diferencia" class="${r.state === 'falta' ? 'negative' : r.state === 'sobra' ? 'low-text' : ''}">${r.state === 'na' ? 'sin previsión' : (r.diff > 0 ? '+' : '') + fmt(r.diff)} <span class="pill ${r.state === 'falta' ? 'bad' : r.state === 'sobra' ? 'warn' : r.state === 'ok' ? 'ok' : 'info'}">${{ falta: 'Falta', sobra: 'Sobra', ok: 'Cubierto', na: 'Según pedido' }[r.state]}</span></div>
          <div>${r.state === 'falta' && hasPlan ? `<button type="button" class="secondary small-btn" data-action="new-task" data-kind="produccion" data-product="${r.product.id}" data-qty="${r.suggestion}" data-date="${firstDay}">Añadir ${fmt(r.suggestion)}</button>` : ''}</div>
        </article>`).join('')}
      </div>`;
  }

  // ----------------------------------------------------------------- Paso 3: ajustar
  function stepAdjust(monday) {
    const tasks = E.weekTasks(db, monday);
    if (!tasks.length) { byId('calBody').innerHTML = '<div class="card empty-step"><h2>La semana está vacía</h2><p class="hint">Primero hay que crearla desde una plantilla.</p><button type="button" class="primary" data-action="step-go" data-step="1">Ir al paso 1</button></div>'; return; }
    const dates = weekWorkdays(monday);
    let total = 0; for (const d of dates) total += sched(d).totalMinutes;
    const falta = E.coverage(db, monday).filter((r) => r.state === 'falta').length;
    const qw = weekQtyWarnings(monday);
    byId('calSummary').innerHTML = `<div class="step-intro"><span><b>TOT HORAS ${hm(total)}</b> · ${tasks.filter((t) => t.kind === 'produccion' && E.isActive(t)).length} producciones</span>
      ${falta ? `<button type="button" class="pill bad" data-action="step-go" data-step="2">Previsión: ${falta} no cubren ›</button>` : '<span class="pill ok">Previsión cubierta</span>'}
      ${qw.map((t) => `<button type="button" class="pill warn" data-action="open-task" data-id="${t.id}">⚠ ${esc(title(t))} ${esc(E.qtyLabel(t))} · ${esc(fd(t.date))}</button>`).join('')}</div>${filterNote(tasks)}`;
    byId('calBody').innerHTML = `<div class="week week-sheet">${dates.map((d) => {
      const s = sched(d), ts = E.tasksOn(db, d), closed = isClosed(d);
      return `<section class="wday ${d === TODAY ? 'today' : ''} ${s.closedDay ? 'off' : ''}" data-drop-date="${d}" aria-label="${esc(cap(fd(d, 'long')))}">
        <header><button type="button" class="wday-title" data-action="open-day" data-date="${d}" title="Abrir el día"><span>${esc(cap(DF.wd.format(asDate(d))))}</span><strong>${esc(fd(d, 'day'))}</strong></button>${d === TODAY ? '<span class="pill info">Hoy</span>' : ''}${closed ? '<span class="pill ok">Cerrado</span>' : ''}</header>
        <div class="tot ${s.overloaded ? 'over' : ''}"><span>TOT HORAS</span><b>${hm(s.totalMinutes)}</b></div>
        <div class="wlist">${ts.map((t) => weekRow(t, s, closed)).join('') || '<p class="muted small">Sin tareas.</p>'}</div>
        ${!closed ? `<button type="button" class="add-btn" data-action="new-task" data-kind="produccion" data-date="${d}">+ Añadir</button>` : ''}
      </section>`;
    }).join('')}</div><p class="hint">Cada fila es como en la planilla: tarea, cantidad, equipo y tiempo. − / + cambia una tanda y recalcula el tiempo. Arrastrá entre días o usá ◀ ▶; ▲ ▼ cambian el orden. La carga por persona se revisa en el paso 4.</p>`;
  }

  function weekRow(t, s, locked) {
    const r = s.byTask.get(t.id);
    const isProd = t.kind === 'produccion';
    const conflict = r && r.warnings.some((w) => !w.startsWith('Falta pedir'));
    const b = E.taskBlocks(db, t);
    return `<article class="wcard kind-${t.kind} st-${sclass(t.status)} ${taskMatches(t) ? '' : 'dim'} ${conflict ? 'conflict' : ''} ${ui.highlight.has(t.id) ? 'new' : ''}" style="--cc:${taskColor(t)}" data-task="${t.id}" draggable="${locked ? 'false' : 'true'}">
      <button type="button" class="wcard-main" data-action="open-task" data-id="${t.id}">
        <strong>${esc(title(t))}</strong>
        <span class="wqty">${esc(E.qtyLabel(t) || '—')}</span>
        <span class="wppl">${esc(E.taskPeople(db, t).map(personName).join(' / ') || 'sin asignar')}</span>
        <span class="wtime">${hm(t.minutes)}${t.minutesEstimated ? '<i title="Tiempo estimado"> est.</i>' : ''}${r && r.parallel ? ' <span title="En paralelo">∥</span>' : ''}${r ? ' · ' + r.startTime + '–' + r.endTime : ''}</span>
        ${t.status !== 'Pendiente' ? `<span class="wstate">${esc(t.status)}</span>` : ''}
        ${conflict ? `<span class="warn-text">⚠ ${esc(r.warnings.filter((w) => !w.startsWith('Falta pedir'))[0])}</span>` : b.missing.length && E.isOpenWork(t) ? `<span class="warn-text">✕ Falta pedir ${esc(b.missing.map((m) => m.name).join(', '))}</span>` : ''}
        ${E.taskIncidents(db, t.id).some((i) => i.status !== 'Resuelta') ? '<span class="warn-text">! incidencia</span>' : ''}
      </button>
      ${locked ? '' : `<div class="wtools">
        ${isProd && Number(t.qty) > 0 ? `<button type="button" data-action="lot-minus" data-id="${t.id}" aria-label="Una tanda menos de ${esc(title(t))}" title="Una tanda menos">−</button><button type="button" data-action="lot-plus" data-id="${t.id}" aria-label="Una tanda más de ${esc(title(t))}" title="Una tanda más">+</button>` : ''}
        <button type="button" data-action="move-day" data-dir="-1" data-id="${t.id}" aria-label="Mover ${esc(title(t))} al día anterior" title="Día anterior">◀</button>
        <button type="button" data-action="task-up" data-id="${t.id}" aria-label="Subir ${esc(title(t))}" title="Antes">▲</button>
        <button type="button" data-action="task-down" data-id="${t.id}" aria-label="Bajar ${esc(title(t))}" title="Después">▼</button>
        <button type="button" data-action="move-day" data-dir="1" data-id="${t.id}" aria-label="Mover ${esc(title(t))} al día siguiente" title="Día siguiente">▶</button>
      </div>`}
    </article>`;
  }

  // ----------------------------------------------------------------- Paso 4: carga y horario
  function stepLoad(monday) {
    const dates = weekWorkdays(monday);
    const people = activePeople();
    let total = 0, capTot = 0;
    for (const d of dates) { total += sched(d).totalMinutes; capTot += sched(d).capacity; }
    const warnings = weekWarnings(monday);
    byId('calSummary').innerHTML = `<div class="kpi-row">
      <article><span>TOT HORAS de la semana</span><strong>${hm(total)}</strong><small>suma de tiempos, como en la planilla</small></article>
      <article><span>Horas de turno</span><strong>${hm(capTot)}</strong><small>${people.length} personas</small></article>
      <article class="${warnings.length ? 'bad' : ''}"><span>Avisos</span><strong>${warnings.length}</strong><small>${warnings.length ? 'resolvelos abajo' : 'todo entra en los turnos'}</small></article></div>`;
    const cell = (pid, d) => {
      const l = sched(d).load.get(pid);
      if (!l || !(l.shift || l.active || l.parallel)) return '<td class="muted">—</td>';
      const over = l.active > l.shift;
      return `<td class="${over ? 'over' : ''}"><b>${hm(l.active)}</b>${l.parallel ? ` <small>+${hm(l.parallel)} ∥</small>` : ''}<small class="of">de ${l.shift ? hm(l.shift) : 'sin turno'}</small></td>`;
    };
    byId('calBody').innerHTML = `<section class="card"><div class="card-head"><div><p class="eyebrow">Horas de trabajo por persona</p><h2>¿Entra todo en los turnos?</h2></div><p class="muted small">∥ = tareas en paralelo (no ocupan a la persona)</p></div>
      <div class="scroll-x"><table class="load-table"><thead><tr><th>Persona</th>${dates.map((d) => `<th><button type="button" class="text-button" data-action="open-day" data-date="${d}">${esc(cap(fd(d)))}</button></th>`).join('')}</tr></thead>
      <tbody>${people.map((x) => `<tr><th>${esc(x.name)}<small>${esc(x.shiftStart)}–${esc(x.shiftEnd)}</small></th>${dates.map((d) => cell(x.id, d)).join('')}</tr>`).join('')}
      <tr class="tot-row"><th>TOT HORAS</th>${dates.map((d) => `<td class="${sched(d).overloaded ? 'over' : ''}"><b>${hm(sched(d).totalMinutes)}</b></td>`).join('')}</tr></tbody></table></div></section>
      <section class="card"><p class="eyebrow">Avisos de horario</p><h2>${warnings.length ? 'Para resolver antes de confirmar' : 'Sin avisos'}</h2>
        ${warnings.map(({ d, t, w }) => `<div class="warn-line"><span class="pill info">${esc(fd(d))}</span><span>${t ? `<b>${esc(title(t))}</b> ` : ''}<span class="warn-text">${esc(w)}</span></span>${t ? `<button type="button" class="secondary small-btn" data-action="open-task" data-id="${t.id}">Ajustar</button>` : `<button type="button" class="secondary small-btn" data-action="open-day" data-date="${d}">Ver día</button>`}</div>`).join('') || '<p class="empty">Cada persona termina dentro de su turno.</p>'}
        <p class="hint">"Ajustar" abre la tarea: podés cambiar el equipo, el tiempo, la hora o pasarla a otro día.</p></section>`;
  }

  // ----------------------------------------------------------------- Paso 5: materias primas
  function orderText(g) {
    return 'Pedido Shoronpo obrador — ' + g.supplier.name + '\n' + g.days.map((d) => 'PARA ' + DF.wd.format(asDate(d.date)).toUpperCase() + ' ' + fd(d.date, 'day') + ':\n' + d.items.map((i) => '  ' + i.material.name.toUpperCase() + ' ' + fmt(i.qty) + ' ' + i.material.unit).join('\n')).join('\n');
  }
  const weekOrders = (monday) => E.supplierOrders(db, monday < TODAY ? TODAY : monday, E.addDays(monday, 6));
  function stepOrders(monday) {
    const groups = weekOrders(monday).filter((g) => (!ui.ordersSupplier || g.supplier.id === ui.ordersSupplier) && (!ui.ordersOnlyIssues || g.needsOrder));
    const missing = weekMissing(monday);
    byId('calSummary').innerHTML = `<div class="toolbar"><label>Proveedor<select id="ordersSupplier">${opts(supplierOptions(), ui.ordersSupplier, 'Todos')}</select></label><label class="check-field"><input id="ordersOnlyIssues" type="checkbox" ${ui.ordersOnlyIssues ? 'checked' : ''}> Solo con faltantes</label></div>
      ${missing.length ? `<div class="alert warning"><b>Falta pedir:</b> ${missing.map((m) => esc(m.name)).join(', ')}. Cuando esté pedido, cambiá su estado a "Disponible".</div>` : ''}
      <div class="alert info">Las cantidades salen de <b>recetas de ejemplo</b> deducidas de la hoja PEDIDOS (caldo de 100 L = carcasas 70 kg, alitas 25 kg, pollo entero 12 kg). Hay que validarlas con el escandallo.</div>`;
    byId('calBody').innerHTML = `<div class="master-grid">${groups.map((g) => `<article class="card group-card" style="--sc:${g.supplier.color}">
        <div class="card-head">${supChip(g.supplier.id)}<span class="muted small">${esc(g.supplier.deliveryDays)}</span></div>
        <p class="muted small">${esc(g.supplier.contact)}</p>
        ${g.days.map((d) => `<div class="order-day"><h3>Para ${esc(fd(d.date, 'long'))}</h3>${d.items.map((i) => `<div class="mat-line"><span><b>${esc(i.material.name)}</b> ${fmt(i.qty)} ${esc(i.material.unit)}<small>${esc(i.products.join(', '))}</small></span><label><span class="sr-only">Disponibilidad de ${esc(i.material.name)}</span><select class="avail-select ${i.material.availability}" data-change="material-availability" data-id="${i.material.id}">${opts(availOptions(), i.material.availability)}</select></label></div>`).join('')}</div>`).join('') || '<p class="empty">Nada que pedir para la producción pendiente.</p>'}
        ${g.days.length ? `<button type="button" class="secondary" data-action="order-text" data-id="${g.supplier.id}">Ver texto del pedido</button>` : ''}
      </article>`).join('') || '<div class="card empty">Nada coincide con los filtros.</div>'}</div>`;
  }

  // ----------------------------------------------------------------- Paso 6: confirmar
  function stepConfirm(monday) {
    const tasks = E.weekTasks(db, monday), p = weekPlan(monday);
    const falta = E.coverage(db, monday).filter((r) => r.state === 'falta');
    const load = weekLoadIssues(monday), missing = weekMissing(monday), qw = weekQtyWarnings(monday);
    const checks = [
      [tasks.length > 0, 'Semana creada', tasks.length ? tasks.length + ' tareas' : 'Todavía no hay tareas', 1],
      [!falta.length, 'Previsión cubierta', falta.length ? falta.length + ' elaborados no cubren el consumo: ' + falta.slice(0, 4).map((r) => r.product.name).join(', ') + (falta.length > 4 ? '…' : '') : 'Todo cubierto', 2],
      [!qw.length, 'Cantidades revisadas', qw.length ? qw.map((t) => title(t) + ' ' + E.qtyLabel(t)).join(', ') + ': revisar posible error' : 'Sin cantidades raras', 3],
      [!load, 'Entra en los turnos', load ? load + ' avisos de horario o personas por encima del turno' : 'Todo entra', 4],
      [!missing.length, 'Materias primas', missing.length ? 'Falta pedir: ' + missing.map((m) => m.name).join(', ') : 'Todo disponible o pedido', 5]
    ];
    const pending = checks.filter((c) => !c[0]).length;
    const confirmed = p && p.status === 'Confirmado';
    byId('calBody').innerHTML = `<div class="close-layout"><section class="card"><p class="eyebrow">Antes de confirmar</p><h2>${pending ? pending + ' punto(s) para revisar' : 'Todo listo'}</h2>
      <div class="checklist">${checks.map(([ok, label, detail, step]) => `<div class="check ${ok ? 'ok' : 'todo'}"><span aria-hidden="true">${ok ? '✓' : '!'}</span><div><strong>${esc(label)}</strong><small>${esc(detail)}</small></div>${ok ? '' : `<button type="button" class="secondary small-btn" data-action="step-go" data-step="${step}">Ir al paso ${step}</button>`}</div>`).join('')}</div>
      <p class="hint">Podés confirmar igual con puntos pendientes: quedan anotados como observaciones.</p></section>
      <aside class="card close-aside"><h2>Plan de la semana</h2><p class="muted">${esc(p ? p.template : 'Sin plan')} · ${esc(p ? p.status : '—')}</p>
        ${confirmed ? `<div class="alert ok"><b>Plan confirmado.</b> ${esc(p.confirmedAt || '')}</div><button type="button" class="text-button" data-action="unconfirm-plan">Volver a borrador</button>`
        : `<button type="button" class="primary wide" data-action="confirm-plan" ${tasks.length ? '' : 'disabled'}>Confirmar plan de la semana</button>`}
      </aside></div>`;
  }

  // ======================================================================
  // 3 · DÍA DE PRODUCCIÓN
  // ======================================================================
  function renderDia() {
    const date = ui.day;
    byId('dayTitle').textContent = cap(fd(date, 'long'));
    byId('dayEyebrow').textContent = 'Módulo 3 · Día de producción' + (date === TODAY ? ' · hoy' : '');
    byId('dayState').innerHTML = isClosed(date) ? '<span class="pill ok">Día cerrado</span>' : date > TODAY ? '<span class="pill info">Día futuro</span>' : '<span class="pill warn">Abierto</span>';
    byId('daySummary').innerHTML = '';
    byId('dayBody').innerHTML = '';
    MODULES.dia.steps[ui.step.dia - 1].render();
  }
  VIEWS.dia = renderDia;
  function dayKpis(date) {
    const s = sched(date), progress = E.dayProgress(db, date);
    return `<div class="kpi-row">
      <article><span>TOT HORAS</span><strong>${hm(s.totalMinutes)}</strong><small>suma de tiempos de las tareas</small></article>
      <article class="${s.overPeople.length ? 'bad' : ''}"><span>Por encima del turno</span><strong>${s.overPeople.length}</strong><small>${esc(s.overPeople.map(personName).join(', ') || 'nadie')}</small></article>
      <article class="${s.conflicts.length ? 'bad' : ''}"><span>Avisos de horario</span><strong>${s.conflicts.length}</strong><small>${s.conflicts.length ? 'revisá las tareas marcadas' : 'todo entra'}</small></article>
      <article><span>Ejecución</span><strong>${progress.pct}%</strong><small>${progress.done} de ${progress.total} hechas</small></article>
    </div>${isClosed(date) ? `<div class="alert ok"><b>Día cerrado.</b> Las tareas quedan como registro. <button type="button" class="text-button" data-action="reopen-day" data-date="${date}">Reabrir</button></div>` : ''}${s.closedDay ? '<div class="alert info">Nadie tiene turno en el obrador este día.</div>' : ''}`;
  }
  function dayStepSchedule(date) {
    const s = sched(date), tasks = E.tasksOn(db, date);
    byId('daySummary').innerHTML = dayKpis(date);
    if (s.closedDay || !tasks.length) { byId('dayBody').innerHTML = `<div class="card empty-step"><h2>${tasks.length ? 'Sin turno' : 'Sin tareas este día'}</h2><button type="button" class="secondary" data-action="go-plan-week" data-date="${date}">Ver el plan de esa semana</button></div>`; return; }
    const startH = Math.floor(Math.min(s.dayStart, ...[...s.byTask.values()].map((r) => r.start)) / 60);
    const endH = Math.ceil(Math.max(s.dayEnd, s.lastEnd) / 60);
    const span = Math.max(60, (endH - startH) * 60);
    const pos = (m) => (((m - startH * 60) / span) * 100).toFixed(2) + '%';
    const wid = (a, b) => (((b - a) / span) * 100).toFixed(2) + '%';
    const hours = []; for (let h = startH; h <= endH; h++) hours.push(h);
    const block = (t, r) => `<button type="button" class="tblock kind-${t.kind} st-${sclass(t.status)} ${r.parallel ? 'parallel' : ''} ${r.warnings.some((w) => !w.startsWith('Falta')) ? 'conflict' : ''}" style="left:${pos(r.start)};width:${wid(r.start, r.end)};--sc:${taskColor(t)}" data-action="open-task" data-id="${t.id}" title="${esc(title(t) + ' · ' + r.startTime + '–' + r.endTime + (r.parallel ? ' (en paralelo)' : ''))}"><b>${esc(title(t))}</b><span>${r.startTime}–${r.endTime}</span></button>`;
    const rows = s.staff.map((x) => {
      const mine = tasks.filter((t) => s.byTask.has(t.id) && s.byTask.get(t.id).people.includes(x.id));
      const l = s.load.get(x.id);
      return `<div class="tl-row"><span class="tl-label"><b>${esc(x.name)}</b><small>${esc(x.shiftStart)}–${esc(x.shiftEnd)} · ${hm(l.active)}${l.active > l.shift ? ' ⚠' : ''}</small></span><div class="tl-track">${hours.map((h) => `<i class="tl-line" style="left:${pos(h * 60)}"></i>`).join('')}<span class="tl-band" style="left:${pos(E.timeToMinutes(x.shiftStart))};width:${wid(E.timeToMinutes(x.shiftStart), E.timeToMinutes(x.shiftEnd))}"></span>${mine.filter((t) => s.byTask.get(t.id).parallel).map((t) => block(t, s.byTask.get(t.id))).join('')}${mine.filter((t) => !s.byTask.get(t.id).parallel).map((t) => block(t, s.byTask.get(t.id))).join('')}</div></div>`;
    }).join('');
    const unassigned = tasks.filter((t) => s.byTask.has(t.id) && !s.byTask.get(t.id).people.some((pid) => s.staff.some((x) => x.id === pid)));
    byId('dayBody').innerHTML = `<section class="card timeline-card" aria-label="Horario del día"><div class="card-head"><div><p class="eyebrow">Horario sugerido</p><h2>Quién hace qué y cuándo</h2></div><p class="muted small">Las franjas rayadas (∥) corren en paralelo: caldo al fuego, máquina de fideos. Tocá una tarea para ajustarla.</p></div>
      <div class="timeline scroll-x"><div class="tl-inner"><div class="tl-hours"><span></span><div class="tl-track">${hours.map((h) => `<i style="left:${pos(h * 60)}">${String(h).padStart(2, '0')}</i>`).join('')}</div></div>${rows}
      ${unassigned.length ? `<div class="tl-row"><span class="tl-label"><b>Sin persona</b><small>asignar</small></span><div class="tl-track">${unassigned.map((t) => block(t, s.byTask.get(t.id))).join('')}</div></div>` : ''}</div></div></section>`;
  }
  function dayStepExec(date) {
    const closed = isClosed(date), tasks = E.tasksOn(db, date), progress = E.dayProgress(db, date);
    byId('daySummary').innerHTML = `<div class="step-intro"><span><b>${progress.done} de ${progress.total}</b> tareas hechas</span><span class="muted">Marcá cada tarea al terminarla y anotá lo realizado. Si algo no se hizo, "No producida" (queda en rojo).</span></div>${closed ? '<div class="alert ok"><b>Día cerrado:</b> solo lectura.</div>' : ''}`;
    byId('dayBody').innerHTML = `<section class="card" aria-label="Ejecución"><div class="card-head"><div><p class="eyebrow">Ejecución</p><h2>Tareas del día (en orden)</h2></div>${closed ? '' : `<div class="button-row tight"><button type="button" class="secondary" data-action="new-task" data-date="${date}" data-kind="otra">+ Tarea</button><button type="button" class="primary" data-action="new-task" data-date="${date}" data-kind="produccion">+ Producción</button></div>`}</div>
      <div class="exec-list">${tasks.map((t, i) => execRow(t, sched(date).byTask.get(t.id), i, tasks.length, closed)).join('') || '<p class="empty">Sin tareas.</p>'}</div></section>`;
  }
  function dayStepNotes(date) {
    const closed = isClosed(date);
    const saved = (db.daily_notes.find((n) => n.date === date) || {}).text || '';
    const draft = ui.notesDraft[date];
    const incs = E.dayIncidents(db, date);
    const mats = E.supplierOrders(db, date, date).filter((g) => g.days.length);
    byId('dayBody').innerHTML = `<div class="day-layout"><div>
      <section class="card"><div class="card-head"><div><p class="eyebrow">Incidencias del día</p><h2>${incs.length ? incs.length + ' registradas' : 'Sin incidencias'}</h2></div>${closed ? '' : '<button type="button" class="primary" data-action="new-incident">+ Registrar incidencia</button>'}</div>
        ${incs.map((i) => incidentCard(i, false)).join('') || '<p class="empty">Si algo sale mal en una tarea (se quemó, faltó materia prima, máquina), registralo acá o desde la tarea.</p>'}</section></div>
      <aside class="day-side">
      <section class="card"><div class="card-head"><div><p class="eyebrow">Notas del día</p><h2>Sobrantes, avisos y pedidos</h2></div><span id="dayNotesStatus" class="save-state"></span></div>
        <textarea id="dayNotes" rows="5" aria-label="Notas del día" ${closed ? 'disabled' : ''} placeholder="Ej. Quedaron 93 uds de huevos y 20 L de caldo.">${esc(draft !== undefined ? draft : saved)}</textarea>
        <div class="button-row"><button type="button" class="primary" data-action="notes-save" id="dayNotesSave">Guardar notas</button><button type="button" class="text-button" data-action="notes-discard" id="dayNotesDiscard">Descartar</button></div></section>
      <section class="card"><p class="eyebrow">Materias primas de hoy</p><h2>Lo que tiene que haber llegado</h2>
        ${mats.map((g) => `<div class="mat-group" style="--sc:${g.supplier.color}">${supChip(g.supplier.id)}${g.days[0].items.map((i) => `<div class="mat-line"><span>${esc(i.material.name)}<small>${fmt(i.qty)} ${esc(i.material.unit)} · ${esc(i.products.join(', '))}</small></span><label><span class="sr-only">Disponibilidad de ${esc(i.material.name)}</span><select class="avail-select ${i.material.availability}" data-change="material-availability" data-id="${i.material.id}">${opts(availOptions(), i.material.availability)}</select></label></div>`).join('')}</div>`).join('') || '<p class="empty">Nada pendiente con receta cargada.</p>'}
        <p class="hint">Cantidades según recetas de ejemplo: validar con el escandallo.</p></section>
      </aside></div>`;
    updateNotesStatus();
  }

  function execRow(t, r, i, n, locked) {
    const inc = E.taskIncidents(db, t.id).filter((x) => x.status !== 'Resuelta').length;
    const measurable = t.kind === 'produccion' && Number(t.qty) > 0;
    return `<article class="exec st-${sclass(t.status)} ${taskMatches(t) ? '' : 'dim'}" data-task="${t.id}" ${locked ? '' : 'draggable="true"'}>
      ${locked ? '<span></span>' : `<div class="order-tools"><span class="drag-handle" aria-hidden="true" title="Arrastrar para reordenar">⋮⋮</span><button type="button" class="icon-button sm" data-action="task-up" data-id="${t.id}" ${i === 0 ? 'disabled' : ''} aria-label="Subir ${esc(title(t))}">▲</button><button type="button" class="icon-button sm" data-action="task-down" data-id="${t.id}" ${i === n - 1 ? 'disabled' : ''} aria-label="Bajar ${esc(title(t))}">▼</button></div>`}
      <div class="exec-time"><strong>${r ? r.startTime : '—'}</strong><small>${hm(t.minutes)}${r && r.parallel ? ' ∥' : ''}</small></div>
      <button type="button" class="exec-main" data-action="open-task" data-id="${t.id}">
        <span class="exec-tags">${kindBadge(t.kind)}<span class="cat-dot" style="background:${taskColor(t)}"></span>${inc ? `<span class="pill bad">! ${inc} incidencia${inc > 1 ? 's' : ''}</span>` : ''}</span>
        <strong>${esc(title(t))}</strong>
        <span>${esc(E.qtyLabel(t) || '—')} · ${esc(E.taskPeople(db, t).map(personName).join(' / ') || 'sin asignar')}</span>
        ${r && r.warnings.length && E.isOpenWork(t) ? `<span class="warn-text">⚠ ${esc(r.warnings.join(' · '))}</span>` : ''}
      </button>
      <div class="exec-side">
        <label><span class="sr-only">Estado de ${esc(title(t))}</span><select class="status-select st-${sclass(t.status)}" data-change="task-status" data-id="${t.id}" ${locked ? 'disabled' : ''}>${opts(E.STATUSES, t.status)}</select></label>
        ${measurable && t.status === 'Hecha' ? `<label class="actual"><span>Realizado (${esc(t.unit)})</span><input type="number" min="0" step="any" value="${t.actualQty ?? ''}" placeholder="anotar" data-change="task-actual" data-id="${t.id}" ${locked ? 'disabled' : ''} aria-label="Cantidad realizada de ${esc(title(t))}"></label>` : ''}
        ${locked ? '' : `<button type="button" class="text-button" data-action="new-incident" data-task="${t.id}">+ Incidencia</button>`}
      </div>
    </article>`;
  }
  function updateNotesStatus() {
    const el = byId('dayNotesStatus');
    if (!el) return;
    const dirty = ui.notesDraft[ui.day] !== undefined;
    const saved = db.daily_notes.find((n) => n.date === ui.day);
    el.className = 'save-state ' + (dirty ? 'dirty' : 'clean');
    el.textContent = dirty ? '● Cambios sin guardar' : saved ? '✓ Guardado ' + saved.updatedAt.slice(11) : 'Sin notas';
    byId('dayNotesSave').disabled = !dirty;
    byId('dayNotesDiscard').disabled = !dirty;
  }

  // ----------------------------------------------------------------- Paso 4 del día: cierre
  const closeCtx = (date) => ({ notesDirty: ui.notesDraft[date] !== undefined, closingNotes: byId('closingNotes') ? byId('closingNotes').value : '', incidentsReviewed: ui.incidentsReviewed[date] });
  function dayStepClose(date) {
    const rec = db.daily_closures.find((c) => c.date === date);
    const s = E.closureSummary(db, date);
    const locked = Boolean(rec), next = E.nextWorkday(db, date);
    byId('daySummary').innerHTML = `<div class="kpi-row">
        <article><span>TOT HORAS planificadas</span><strong>${hm(s.plannedMinutes)}</strong><small>${s.tasks.length} tareas</small></article>
        <article><span>Hecho</span><strong>${s.pct}%</strong><small>${hm(s.doneMinutes)} de tareas hechas</small></article>
        <article class="${s.pending.length ? 'bad' : ''}"><span>Sin terminar</span><strong>${s.pending.length}</strong><small>pendientes o en curso</small></article>
        <article class="${s.notProduced.length ? 'bad' : ''}"><span>No producidas</span><strong>${s.notProduced.length}</strong><small>${esc(s.notProduced.map((t) => title(t)).join(', ') || 'ninguna')}</small></article>
      </div>${rec ? `<div class="alert ok"><b>Cerrado ${esc(rec.closedAt.slice(11))}</b> por ${esc(rec.closedBy)}. <button type="button" class="text-button" data-action="reopen-day" data-date="${date}">Reabrir</button></div>` : ''}`;
    const notesValue = rec ? rec.notes : (ui.closingNotes[date] ?? ((db.daily_notes.find((n) => n.date === date) || {}).text || ''));
    byId('dayBody').innerHTML = `<div class="close-layout"><div id="closeBody">
      <section class="card"><h2>Tareas del día</h2>
        ${s.tasks.map((t) => { const meas = t.kind === 'produccion' && Number(t.qty) > 0; const dev = meas && t.status === 'Hecha' && t.actualQty !== null && t.actualQty !== undefined ? E.round(t.actualQty - t.qty, 1) : null; return `<div class="close-row st-${sclass(t.status)}">
          <div><strong>${E.KINDS[t.kind].icon} ${esc(title(t))}</strong><small>${esc(E.qtyLabel(t) || '—')} · ${esc(E.taskPeople(db, t).map(personName).join(' / ') || 'sin asignar')} · ${hm(t.minutes)}</small></div>
          <label><span class="sr-only">Estado</span><select class="status-select st-${sclass(t.status)}" data-change="task-status" data-id="${t.id}" ${locked ? 'disabled' : ''}>${opts(E.STATUSES, t.status)}</select></label>
          ${meas ? `<label class="actual"><span>Realizado</span><input type="number" min="0" step="any" value="${t.actualQty ?? ''}" placeholder="${t.status === 'Hecha' ? 'anotar' : '—'}" data-change="task-actual" data-id="${t.id}" ${locked || t.status !== 'Hecha' ? 'disabled' : ''} aria-label="Realizado de ${esc(title(t))}"></label>` : '<span></span>'}
          <span class="dev ${dev ? (dev > 0 ? 'positive' : 'negative') : ''}">${dev ? (dev > 0 ? '+' : '') + fmt(dev) + ' ' + esc(t.unit) : dev === 0 ? 'Sin desvío' : ''}</span></div>`; }).join('') || '<p class="empty">Sin tareas.</p>'}
        ${!locked && s.pendingOnly.length ? `<button type="button" class="secondary" data-action="carry-over">Pasar ${s.pendingOnly.length} pendiente(s) al ${esc(fd(next))}</button>` : ''}
      </section>
      ${s.openIncidents.length && !locked ? `<section class="card"><h2>Incidencias abiertas</h2>${s.openIncidents.map((i) => `<div class="warn-line"><span>${sevBadge(i.severity)}</span><span><b>${esc(i.title)}</b></span><button type="button" class="text-button" data-action="step-go" data-step="3">Ver</button></div>`).join('')}
        <label class="check-field"><input type="checkbox" data-change="incidents-reviewed" ${ui.incidentsReviewed[date] ? 'checked' : ''}> Revisé las incidencias abiertas</label></section>` : ''}
      </div>
      <aside class="card close-aside">
        <h2>Comprobaciones</h2>
        <div id="closeChecklist" class="checklist" aria-live="polite"></div>
        <label class="field"><span>Notas de cierre: sobrantes y avisos</span><textarea id="closingNotes" rows="4" ${locked ? 'disabled' : ''} placeholder="Ej. Quedaron 93 uds de huevos y 20 L de caldo.">${esc(notesValue)}</textarea></label>
        <button type="button" class="primary wide" id="closeDayBtn" data-action="close-day">Guardar cierre del día</button>
      </aside></div>
      <section class="card"><h2>Cierres guardados</h2><div id="closeHistory"><div class="history">${db.daily_closures.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map((c) => `<details><summary><b>${esc(cap(fd(c.date)))}</b><span>${c.pct}% · ${hm(c.doneMinutes)} de ${hm(c.plannedMinutes)}</span>${(c.checks || []).some((x) => !x.ok) ? '<span class="pill warn">con observaciones</span>' : '<span class="pill ok">completo</span>'}</summary>
      <p>${esc(c.notes || 'Sin notas.')}</p>${(c.products || []).length ? `<ul class="mini-list">${c.products.map((x) => `<li><span>${esc(x.title)} · ${esc(x.status)}</span><b>${x.actual === null || x.actual === undefined ? '—' : fmt(x.actual)} / ${fmt(x.planned)}</b></li>`).join('')}</ul>` : ''}
      <button type="button" class="text-button" data-action="open-day" data-date="${c.date}">Ver el día</button></details>`).join('')}</div></div></section>`;
    renderChecklist();
  }
  function renderChecklist() {
    const date = ui.day;
    if (!byId('closeChecklist')) return;
    const rec = db.daily_closures.find((c) => c.date === date);
    const checks = rec && rec.checks && rec.checks.length ? rec.checks : E.closureChecks(db, date, closeCtx(date));
    byId('closeChecklist').innerHTML = checks.map((c) => `<div class="check ${c.ok ? 'ok' : 'todo'}"><span aria-hidden="true">${c.ok ? '✓' : '!'}</span><div><strong>${esc(c.label)}</strong><small>${esc(c.detail)}</small></div></div>`).join('');
    const btn = byId('closeDayBtn');
    btn.disabled = Boolean(rec) || date > TODAY || !E.tasksOn(db, date).length;
    btn.textContent = rec ? 'Día cerrado' : date > TODAY ? 'No se puede cerrar un día futuro' : 'Guardar cierre del día';
  }
  async function closeDay() {
    const date = ui.day;
    if (isClosed(date)) return;
    const checks = E.closureChecks(db, date, closeCtx(date));
    const failing = checks.filter((c) => !c.ok);
    const s = E.closureSummary(db, date);
    if (s.production.some((t) => t.status === 'Hecha' && Number(t.actualQty) > 0 && !E.usesMasterUnit(db, t))) {
      toast('Revisá las cantidades de producción y cargalas en la unidad del Maestro antes de cerrar.');
      return;
    }
    const notes = byId('closingNotes').value.trim();
    if (!(await confirmBox({ title: failing.length ? 'El cierre no está completo' : 'Guardar el cierre', message: (failing.length ? `<div class="alert warning"><b>Faltan ${failing.length} comprobación(es):</b><ul>${failing.map((c) => `<li><b>${esc(c.label)}:</b> ${esc(c.detail)}</li>`).join('')}</ul></div><p>Podés volver y completarlas, o guardar igualmente con observaciones.</p>` : '<p>Todas las comprobaciones están completas.</p>') + `<p>Hecho: <b>${s.pct}%</b> de las horas planificadas.</p>`, confirmLabel: failing.length ? 'Guardar con observaciones' : 'Guardar cierre', danger: failing.length > 0, cancelLabel: 'Volver' }))) return;
    mutate('Cierre guardado: ' + fd(date), () => {
      db.daily_closures.push({ id: newId('c'), date, plannedMinutes: s.plannedMinutes, doneMinutes: s.doneMinutes, pct: s.pct, notes, closedAt: nowStamp(), closedBy: 'Usuario del preview', checks: checks.map((c) => ({ id: c.id, label: c.label, ok: c.ok, detail: c.detail })), products: s.production.map((t) => ({ title: title(t), planned: t.qty, actual: t.actualQty, status: t.status })) });
      db.warehouse_movements = db.warehouse_movements || [];
      for (const t of s.production.filter((task) => task.status === 'Hecha' && Number(task.actualQty) > 0)) {
        if (db.warehouse_movements.some((m) => m.type === 'production' && m.referenceId === t.id)) continue;
        db.warehouse_movements.push({ id: newId('wm'), date, productId: t.productId, qty: Number(t.actualQty), unit: t.unit, type: 'production', referenceId: t.id, note: 'Cierre de producción', createdAt: nowStamp() });
      }
      delete ui.closingNotes[date];
    });
  }
  async function carryOver() {
    const date = ui.day, next = E.nextWorkday(db, date);
    const pending = E.tasksOn(db, date).filter((t) => t.status === 'Pendiente');
    if (!(await confirmBox({ title: 'Pasar pendientes', message: `<p>${pending.length} tarea(s) quedan <b>Movidas</b> y se crean pendientes el <b>${esc(fd(next, 'long'))}</b>:</p><ul>${pending.map((t) => `<li>${esc(title(t))}</li>`).join('')}</ul>`, confirmLabel: 'Pasar al ' + fd(next) }))) return;
    mutate(pending.length + ' tarea(s) pasan al ' + fd(next), () => {
      for (const t of pending) { t.status = 'Movida'; t.notes = (t.notes ? t.notes + ' · ' : '') + 'Pasa al ' + fd(next); db.daily_tasks.push({ ...t, id: newId('t'), date: next, status: 'Pendiente', actualQty: null, source: 'movida', notes: 'Viene del ' + fd(date), order: 999, people: t.people.slice() }); }
      renumber(next);
    });
  }

  // ======================================================================
  // 1 · CONSUMO
  // ======================================================================
  function renderConsumo() {
    const step = ui.step.consumo;
    byId('salesImportStatic').hidden = step !== 1;
    byId('salesBody').innerHTML = '';
    MODULES.consumo.steps[step - 1].render();
  }
  VIEWS.consumo = renderConsumo;
  function stepConsumoPrevision() {
    byId('salesBody').innerHTML = `<div class="week-nav"><button class="icon-button" type="button" data-action="week-prev" aria-label="Semana anterior">‹</button><div class="week-nav-label"><strong>${esc(weekTitle(ui.week))}</strong><span>la misma semana que el Plan semanal</span></div><button class="icon-button" type="button" data-action="week-next" aria-label="Semana siguiente">›</button><button type="button" class="text-button" data-action="week-today">Esta semana</button></div><div id="cPrevSum"></div><div id="cPrevBody"></div>`;
    stepPrevision(ui.week, 'cPrevSum', 'cPrevBody');
  }
  function stepCargar() { byId('salesBody').innerHTML = '<p class="hint">Cada día se cargan los pedidos de Rizal y Sants. Con eso se calcula el consumo que usa la previsión del plan semanal.</p>'; renderImport(); }

  // ======================================================================
  // PANEL DE TAREA
  // ======================================================================
  function renderDrawer() {
    const t = ui.drawerTask && E.task(db, ui.drawerTask);
    const drawer = byId('drawer');
    if (!t) { drawer.hidden = true; document.body.classList.remove('drawer-open'); return; }
    drawer.hidden = false;
    document.body.classList.add('drawer-open');
    const r = sched(t.date).byTask.get(t.id);
    const locked = isClosed(t.date);
    const p = E.product(db, t.productId);
    byId('drawerEyebrow').textContent = E.KINDS[t.kind].label + ' · ' + cap(fd(t.date, 'long'));
    byId('drawerTitle').textContent = title(t);
    const ch = (f) => `data-tchange="${f}" data-id="${t.id}" ${locked ? 'disabled' : ''}`;
    const mats = E.taskMaterials(db, t);
    const ids = E.taskPeople(db, t);
    byId('drawerBody').innerHTML = `
      ${locked ? '<div class="alert ok">Día cerrado: solo lectura.</div>' : ''}
      ${r && r.warnings.length ? `<div class="alert warning">${r.warnings.map((w) => '⚠ ' + esc(w)).join('<br>')}</div>` : ''}
      <section class="dsec">
        <div class="schedule-box"><div><span>Horario sugerido</span><strong>${r ? r.startTime + ' – ' + r.endTime : '—'}</strong></div><div><span>Tiempo</span><strong>${hm(t.minutes)}${r && r.parallel ? ' · en paralelo' : ''}</strong></div><div><span>Equipo</span><strong>${esc(ids.map(personName).join(', ') || 'sin asignar')}</strong></div></div>
        <div class="grid2">
          <label class="field"><span>Tipo</span><select ${ch('kind')}>${opts(Object.entries(E.KINDS).map(([v, k]) => ({ value: v, label: k.label })), t.kind)}</select></label>
          ${t.kind === 'produccion' || t.kind === 'paso' ? `<label class="field"><span>Elaborado</span><select ${ch('productId')}>${opts(productOptions(), t.productId, 'Elegí')}</select></label>` : `<label class="field"><span>Tarea</span><input type="text" value="${esc(t.title)}" ${ch('title')}></label>`}
          ${t.kind === 'paso' ? `<label class="field"><span>Paso</span><input type="text" value="${esc(t.step)}" ${ch('step')} placeholder="Mise en place, colar, pelar, envasar…"></label>` : ''}
        </div>
        <div class="qty-row">
          <label class="field"><span>Cantidad${t.unit ? ' (' + esc(t.unit) + ')' : ''}</span><input type="number" min="0" step="any" value="${t.qty ?? ''}" ${ch('qty')} id="drawerQty" placeholder="—"></label>
          ${t.kind === 'produccion' && p && p.batch ? `<div class="stepper"><button type="button" class="icon-button" data-action="lot-minus" data-id="${t.id}" ${locked ? 'disabled' : ''} aria-label="Una tanda menos">−</button><span>tanda ${fmt(p.batch)} ${esc(p.unit)}</span><button type="button" class="icon-button" data-action="lot-plus" data-id="${t.id}" ${locked ? 'disabled' : ''} aria-label="Una tanda más">+</button></div>` : ''}
        </div>
        <label class="field"><span>Cantidad en texto (como en la planilla)</span><input type="text" value="${esc(t.qtyText)}" ${ch('qtyText')} placeholder="Ej. 4F 1G (+1G), 1 bolsa, según pedido"></label>
        <div class="grid2">
          <label class="field"><span>Tiempo (h:mm)</span><input type="text" inputmode="numeric" value="${hm(t.minutes)}" ${ch('minutes')} id="drawerMinutes"></label>
          <label class="field"><span>En paralelo</span><select ${ch('parallel')}>${opts([{ value: '', label: 'Según el elaborado' + (p && p.parallel ? ' (sí)' : ' (no)') }, { value: 'si', label: 'Sí: no ocupa a la persona' }, { value: 'no', label: 'No: ocupa a la persona' }], t.parallel === null || t.parallel === undefined ? '' : t.parallel ? 'si' : 'no')}</select></label>
        </div>
        <p class="hint" id="qtyPreview">${t.minutesManual ? 'Tiempo cargado a mano.' : 'Tiempo estimado en proporción a la cantidad.'} Al cambiar la cantidad se recalcula en proporción; si escribís el tiempo, queda fijo.</p>
        <fieldset class="field people-field"><legend>Equipo (personas)</legend><div class="toggle-chips">${activePeople().map((x) => `<button type="button" class="${ids.includes(x.id) ? 'on' : ''}" aria-pressed="${ids.includes(x.id)}" data-action="task-person" data-id="${t.id}" data-person="${x.id}" ${locked ? 'disabled' : ''}>${esc(x.name)}${E.worksOn(x, t.date) ? '' : ' (sin turno)'}</button>`).join('')}</div></fieldset>
        <div class="grid2">
          <label class="field"><span>Fecha</span><input type="date" value="${t.date}" ${ch('date')}></label>
          <label class="field"><span>Hora fija (opcional)</span><input type="time" value="${esc(t.fixedStart || '')}" ${ch('fixedStart')}></label>
          <label class="field"><span>Estado</span><select class="status-select st-${sclass(t.status)}" ${ch('status')}>${opts(E.STATUSES, t.status)}</select></label>
          ${t.kind === 'produccion' && Number(t.qty) > 0 ? `<label class="field"><span>Realizado (${esc(t.unit)})</span><input type="number" min="0" step="any" value="${t.actualQty ?? ''}" placeholder="—" ${ch('actualQty')} ${t.status !== 'Hecha' ? 'disabled' : ''}></label>` : ''}
        </div>
        <label class="field"><span>Observaciones</span><textarea rows="2" ${ch('notes')}>${esc(t.notes)}</textarea></label>
      </section>
      ${p ? `<section class="dsec"><h3>${esc(p.name)}</h3><p class="muted small">${esc(p.category)} · tanda ${fmt(p.batch)} ${esc(p.unit)} · ${esc(p.frequency)} · caduca ${esc(p.shelfFresh || '—')}${p.shelfFrozen ? ' (congelado ' + esc(p.shelfFrozen) + ')' : ''}</p>
        ${mats.length ? mats.map((m) => `<div class="mat-line"><span>${supChip(m.supplier && m.supplier.id, true)} ${esc(m.material.name)}<small>${fmt(m.qty)} ${esc(m.material.unit)}</small></span><label><span class="sr-only">Disponibilidad</span><select class="avail-select ${m.material.availability}" data-change="material-availability" data-id="${m.material.id}">${opts(availOptions(), m.material.availability)}</select></label></div>`).join('') + '<p class="hint">Receta de ejemplo: validar.</p>' : '<p class="empty">Sin receta cargada (el Excel no las incluye).</p>'}</section>` : ''}
      <section class="dsec"><div class="card-head"><h3>Incidencias de esta tarea</h3>${locked ? '' : `<button type="button" class="text-button" data-action="new-incident" data-task="${t.id}">+ Registrar</button>`}</div>
        ${E.taskIncidents(db, t.id).map((i) => incidentCard(i, true)).join('') || '<p class="empty">Sin incidencias.</p>'}</section>
      ${locked ? '' : `<div class="button-row"><button type="button" class="secondary" data-action="duplicate-task" data-id="${t.id}">Duplicar</button><button type="button" class="secondary" data-action="reschedule-task" data-id="${t.id}">Mover a otro día</button><button type="button" class="text-button danger-text" data-action="delete-task" data-id="${t.id}">Eliminar</button></div>`}`;
  }
  function openTask(id) { ui.drawerTask = id; render(); const c = byId('drawer').querySelector('[data-action="drawer-close"]'); if (c) c.focus(); }

  function reorder(id, delta) {
    const t = E.task(db, id); if (!t || isClosed(t.date)) return;
    const list = E.tasksOn(db, t.date);
    const i = list.indexOf(t), j = i + delta;
    if (j < 0 || j >= list.length) return;
    mutate('Orden cambiado: ' + title(t), () => { [list[i], list[j]] = [list[j], list[i]]; list.forEach((x, k) => { x.order = k + 1; }); }, { silent: true });
    const btn = document.querySelector(`[data-action="${delta < 0 ? 'task-up' : 'task-down'}"][data-id="${id}"]:not([disabled])`);
    if (btn) btn.focus();
  }
  function moveTo(id, date, beforeId) {
    const t = E.task(db, id);
    if (!t) return;
    if (isClosed(t.date) || isClosed(date)) { toast('No se puede mover desde o hacia un día cerrado.'); return; }
    if (date < TODAY && t.date >= TODAY) { toast('No se puede mover una tarea a un día pasado.'); return; }
    mutate(title(t) + (date !== t.date ? ' movida al ' + fd(date) : ' reordenada'), () => {
      const from = t.date;
      t.date = date;
      const list = E.tasksOn(db, date).filter((x) => x.id !== id);
      const pos = beforeId ? list.findIndex((x) => x.id === beforeId) : list.length;
      list.splice(pos < 0 ? list.length : pos, 0, t);
      list.forEach((x, k) => { x.order = k + 1; });
      if (from !== date) renumber(from);
    });
  }
  function moveDays(id, dir) {
    const t = E.task(db, id); if (!t) return;
    let d = E.addDays(t.date, dir);
    for (let i = 0; i < 7 && E.weekday(d) > 4; i++) d = E.addDays(d, dir);
    moveTo(id, d);
  }
  function changeLots(id, delta) {
    const t = E.task(db, id); if (!t || t.kind !== 'produccion' || isClosed(t.date)) return;
    const p = E.product(db, t.productId); if (!p || !(p.batch > 0)) return;
    const next = Math.max(p.batch, Math.round((Number(t.qty) || 0) / p.batch + delta) * p.batch);
    if (next === Number(t.qty)) return;
    const before = t.minutes;
    mutate(title(t) + ': ' + fmt(next) + ' ' + t.unit, () => { setQty(t, next); }, { silent: true });
    const r = sched(t.date).byTask.get(t.id);
    toast(`${title(t)}: ${fmt(next)} ${t.unit} · ${hm(t.minutes)} (antes ${hm(before)}) · ${r.startTime}–${r.endTime}`, true);
  }
  function setQty(t, qty) {
    const newMinutes = E.scaledMinutes(db, t, qty);
    t.qty = qty;
    if (!t.minutesManual) t.minutes = newMinutes;
    else if (t.baseQty > 0) t.minutes = newMinutes;
  }

  function newTaskModal(date, kind, preset = {}) {
    const isProd = kind === 'produccion';
    const p0 = E.product(db, preset.productId) || db.master_products.find((p) => p.id === 'karaage') || db.master_products[0];
    const qty0 = preset.qty || p0.batch;
    openModal({
      eyebrow: 'Calendario', title: isProd ? 'Añadir producción' : 'Añadir tarea', wide: true, submitLabel: 'Añadir',
      body: (isProd ? field({ label: 'Elaborado', name: 'productId', type: 'select', value: p0.id, options: productOptions() }) + field({ label: 'Cantidad', name: 'qty', type: 'number', value: qty0, attrs: 'min="0" step="any"' })
        : field({ label: 'Tipo', name: 'kind', type: 'select', value: 'otra', options: [{ value: 'otra', label: 'Otra tarea' }, { value: 'limpieza', label: 'Limpieza' }, { value: 'paso', label: 'Paso de un elaborado' }] }) + field({ label: 'Tarea o paso', name: 'title', value: '', hint: 'Ej. Revisar salsas, Inventario, Colar caldo' }) + field({ label: 'Elaborado (si es un paso)', name: 'productId', type: 'select', value: '', options: productOptions(), empty: 'Ninguno' })) +
        field({ label: 'Tiempo (h:mm)', name: 'minutes', value: hm(isProd ? E.scaledMinutes(db, { productId: p0.id, kind: 'produccion', minutes: p0.baseMinutes }, qty0) : 30) }) +
        field({ label: 'Fecha', name: 'date', type: 'date', value: date }) + peopleField('people', isProd && p0.owner ? [p0.owner] : []) + '<div class="wide" id="newTaskInfo"></div>',
      onOpen: (form) => newTaskInfo(form),
      onChange: (form, name) => {
        if (name === 'productId' && isProd) { const p = E.product(db, form.elements.productId.value); form.elements.qty.value = p.batch; form.querySelectorAll('input[name=people]').forEach((c) => { c.checked = c.value === p.owner; }); }
        if (isProd && (name === 'productId' || name === 'qty')) { const p = E.product(db, form.elements.productId.value); form.elements.minutes.value = hm(E.scaledMinutes(db, { productId: p.id, kind: 'produccion', minutes: p.baseMinutes }, Number(form.elements.qty.value) || p.batch)); }
        newTaskInfo(form);
      },
      onSubmit: (v) => {
        if (!v.date) return 'Elegí una fecha.';
        if (isClosed(v.date)) return 'Ese día está cerrado.';
        const minutes = parseHM(v.minutes);
        if (!(minutes > 0)) return 'Escribí el tiempo como en la planilla, por ejemplo 2:30.';
        let t;
        if (isProd) {
          const p = E.product(db, v.productId);
          if (!(Number(v.qty) > 0)) return 'La cantidad tiene que ser mayor que cero.';
          t = { id: newId('t'), date: v.date, order: 999, kind: 'produccion', productId: p.id, step: '', title: '', qty: Number(v.qty), unit: p.unit, qtyText: '', people: v.people || [], minutes, minutesManual: false, baseQty: Number(v.qty), baseMinutes: minutes, parallel: null, fixedStart: '', status: 'Pendiente', notes: '', actualQty: null, source: 'manual' };
        } else {
          if (!v.title.trim() && !(v.kind === 'paso' && v.productId)) return 'Escribí qué tarea es.';
          if (v.kind === 'paso' && !v.productId) return 'Elegí el elaborado al que pertenece el paso.';
          const p = E.product(db, v.productId);
          t = { id: newId('t'), date: v.date, order: 999, kind: v.kind, productId: v.kind === 'paso' ? p.id : null, step: v.kind === 'paso' ? v.title.trim() || 'Paso' : '', title: v.kind === 'paso' ? '' : v.title.trim(), qty: null, unit: p ? p.unit : '', qtyText: '', people: v.people || [], minutes, minutesManual: true, baseQty: null, baseMinutes: minutes, parallel: null, fixedStart: '', status: 'Pendiente', notes: '', actualQty: null, source: 'manual' };
        }
        mutate('Añadida: ' + title(t) + ' · ' + fd(t.date), () => { db.daily_tasks.push(t); renumber(t.date); ui.highlight = new Set([t.id]); ui.drawerTask = t.id; });
        return null;
      }
    });
  }
  function newTaskInfo(form) {
    const info = byId('newTaskInfo');
    if (!info || !form.elements.qty) return;
    const p = E.product(db, form.elements.productId.value);
    const cov = E.coverage(db, E.mondayOf(form.elements.date.value || TODAY)).find((c) => c.product.id === p.id);
    info.innerHTML = `<div class="form-info">Tanda estándar ${fmt(p.batch)} ${esc(p.unit)} · tiempo de referencia ${hm(p.baseMinutes)} · ${esc(p.frequency)}${cov && cov.state !== 'na' ? `<br>Previsión de esa semana: objetivo ${fmt(cov.target)}, disponible ${fmt(cov.available)} (${cov.diff > 0 ? '+' : ''}${fmt(cov.diff)} ${esc(p.unit)})` : ''}</div>`;
  }
  function rescheduleModal(id) {
    const t = E.task(db, id);
    openModal({
      eyebrow: 'Mover', title: title(t),
      body: '<p class="wide">Queda marcada como <b>Movida</b> en este día y se crea igual, pendiente, en la fecha elegida.</p>' + field({ label: 'Nueva fecha', name: 'date', type: 'date', value: E.nextWorkday(db, t.date) }) + field({ label: 'Motivo', name: 'reason', type: 'textarea', value: '', wide: true }),
      submitLabel: 'Mover',
      onSubmit: (v) => {
        if (!v.date || v.date === t.date) return 'Elegí una fecha distinta.';
        if (isClosed(v.date)) return 'Ese día está cerrado.';
        mutate('Movida al ' + fd(v.date) + ': ' + title(t), () => {
          t.status = 'Movida';
          t.notes = (t.notes ? t.notes + ' · ' : '') + 'Pasa al ' + fd(v.date) + (v.reason ? ': ' + v.reason.trim() : '');
          const copy = { ...t, id: newId('t'), date: v.date, status: 'Pendiente', actualQty: null, source: 'movida', notes: 'Viene del ' + fd(t.date) + (v.reason ? ': ' + v.reason.trim() : ''), order: 999, people: t.people.slice() };
          db.daily_tasks.push(copy); renumber(v.date); ui.drawerTask = copy.id;
        });
        return null;
      }
    });
  }

  // ----------------------------------------------------------------- Consumo: comparar, mensual y carga
  function describe(label) {
    if (label.startsWith('week:')) { const w = label.slice(5); return 'Semana ' + fd(w, 'day') + ' – ' + fd(E.addDays(w, 4), 'day'); }
    if (label.startsWith('avg:')) return 'Media de los 4 ' + DF.wd.format(asDate(label.slice(4).split(',')[0])) + ' anteriores';
    return cap(fd(label, 'long'));
  }
  function renderCompare() {
    const c = ui.cmp;
    const dates = [...new Set(db.daily_sales_imports.map((i) => i.date))].sort();
    const lastOf = (wd) => dates.filter((d) => E.weekday(d) === wd).pop();
    const res = E.compare(db, c);
    const pctText = (p) => (p === null ? 'nuevo' : (p > 0 ? '+' : '') + fmt(p) + '%');
    const cls = (d) => (d > 0 ? 'positive' : d < 0 ? 'negative' : '');
    const f = c.filters;
    byId('salesBody').innerHTML = `<div class="card">
        <div class="segmented wrap" role="tablist" aria-label="Tipo de comparación">${Object.entries(E.COMPARE_MODES).map(([k, l]) => `<button type="button" role="tab" class="${c.mode === k ? 'active' : ''}" aria-selected="${c.mode === k}" data-action="cmp-mode" data-mode="${k}">${esc(l)}</button>`).join('')}</div>
        ${c.mode === 'custom' ? `<div class="toolbar flat"><label>Comparar<select data-change="cmp-set" data-key="customUnit">${opts([{ value: 'day', label: 'Días' }, { value: 'week', label: 'Semanas' }], c.customUnit)}</select></label><label>Periodo A<input type="date" value="${c.customA}" data-change="cmp-set" data-key="customA"></label><label>Periodo B<input type="date" value="${c.customB}" data-change="cmp-set" data-key="customB"></label></div>`
        : `<div class="toolbar flat"><label>${c.mode === 'week' ? 'Semana que contiene el día' : 'Día'}<input type="date" value="${c.date}" max="${dates[dates.length - 1]}" data-change="cmp-set" data-key="date"></label><div class="quick-days"><span>Último:</span>${['lun', 'mar', 'mié', 'jue', 'vie'].map((n, i) => lastOf(i) ? `<button type="button" class="${c.date === lastOf(i) ? 'active' : ''}" data-action="cmp-date" data-date="${lastOf(i)}">${n}</button>` : '').join('')}</div></div>`}
        <div class="toolbar flat"><label>Restaurante<select data-change="cmp-filter" data-key="client">${opts(db.restaurants, f.client, 'Todos')}</select></label><label>Categoría<select data-change="cmp-filter" data-key="category">${opts(db.settings.categories, f.category, 'Todas')}</select></label></div>
        <p class="hint">Pedidos diarios de los restaurantes al obrador. <b>Datos de ejemplo</b> generados a partir del consumo mensual real hasta que se carguen los reales.</p>
      </div>
      <div class="kpi-row"><article><span>A</span><strong class="small-strong">${esc(describe(res.labelA))}</strong></article><article><span>B</span><strong class="small-strong">${esc(describe(res.labelB))}</strong></article>
        <article><span>Más suben</span><small>${res.increases.map((r) => esc(r.label) + ' ' + pctText(r.pct)).join(' · ') || '—'}</small></article><article><span>Más bajan</span><small>${res.decreases.map((r) => esc(r.label) + ' ' + pctText(r.pct)).join(' · ') || '—'}</small></article></div>
      ${res.anomalies.length ? `<div class="alert warning"><b>Para revisar:</b> ${res.anomalies.slice(0, 6).map((a) => esc(a.label) + ' (' + pctText(a.pct) + ')').join(' · ')}. ¿Pedido puntual o error de carga?</div>` : ''}
      <div class="card"><div class="cmp-rows">${res.rows.map((r) => { const max = Math.max(r.a, r.b, 1); return `<div class="cmp-row ${r.anomaly ? 'anomaly' : ''}"><div class="cmp-name"><strong>${esc(r.label)}</strong>${r.anomaly ? '<span class="pill warn">revisar</span>' : ''}</div><div class="cmp-bars"><span class="bar a" style="width:${(r.a / max) * 100}%"></span><span class="bar b" style="width:${(r.b / max) * 100}%"></span></div><div class="cmp-nums"><span>${fmt(r.a)}</span><span>${fmt(r.b)} ${esc(r.unit)}</span><b class="${cls(r.diff)}">${pctText(r.pct)}</b></div></div>`; }).join('') || '<p class="empty">Sin pedidos con estos filtros.</p>'}</div><p class="hint"><span class="bar-key a"></span> A · <span class="bar-key b"></span> B. Cada barra se compara dentro de su propio elaborado (las unidades son distintas).</p></div>`;
  }

  function renderMonthly() {
    const cols = ['noviembre', 'enero', 'marzo', 'Media invierno', 'mayo', 'julio', 'septiembre'];
    const m = ui.monthly;
    const rows = E.monthlyCompare(db, m.a, m.b, m.category);
    byId('salesBody').innerHTML = `<div class="card"><div class="toolbar flat">
        <label>Mes A<select data-change="monthly-set" data-key="a">${opts(cols, m.a)}</select></label><label>Mes B<select data-change="monthly-set" data-key="b">${opts(cols, m.b)}</select></label>
        <label>Categoría<select data-change="monthly-set" data-key="category">${opts(db.settings.categories, m.category, 'Todas')}</select></label></div>
        <p class="hint">Consumo mensual real por elaborado (hoja CANTIDADES). Las notas son las que tienen escritas al lado en el Excel.</p></div>
      <div class="sheet scroll-x"><table class="sheet-table plain"><thead><tr><th>Elaborado</th>${cols.map((c) => `<th class="number">${esc(cap(c))}</th>`).join('')}<th class="number">${esc(cap(m.a))} → ${esc(cap(m.b))}</th><th>Notas</th></tr></thead><tbody>
      ${rows.map((r) => { const mc = db.monthly_consumption.find((x) => x.productId === r.product.id); return `<tr><td><span class="cat-dot" style="background:${catColor(r.product.category)}"></span> ${esc(r.product.name)} <small class="muted">${esc(mc.unitNote || r.product.unit)}</small></td>${cols.map((c) => `<td class="number ${c === m.a || c === m.b ? 'hl' : ''}">${mc.months[c] === null || mc.months[c] === undefined ? '—' : fmt(mc.months[c])}</td>`).join('')}<td class="number ${r.diff > 0 ? 'positive' : r.diff < 0 ? 'negative' : ''}">${r.pct === null ? '—' : (r.pct > 0 ? '+' : '') + fmt(r.pct) + '%'}</td><td class="note-cell">${esc((r.notes || []).join(' · '))}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }

  // ----------------------------------------------------------------- Cargar pedidos
  function sampleCsv(date) {
    return { name: 'pedidos-ejemplo-' + date + '.csv', text: ['Restaurante;Producto;Unidad;Cantidad', 'Rizal;Karaage marinado;kg;7,5', 'Rizal;Caldo de pollo;L;60', 'Rizal;Huevos ramen;uds;90', 'Sants;Caldo pollo;L;45', 'Sants;Chashu de cerdo;kg;4,2', 'Sants;Nikumiso;kg;6', 'Rizal;Menma;kg;5', 'Sants;Salsa de sésamo;kg;5,5', 'Rizal;Karaage marinado;kg;7,5', 'Sants;Ramen de ternera;uds;20', 'Rizal;Shoyu dare;L;doce', 'Sants;Gelatina casera;L;3'].join('\n') };
  }
  function loadMatrix(matrix, name) {
    Object.assign(ui.importState, { fileName: name, matrix, done: null, replace: false, tab: 'all' });
    ui.importState.review = E.reviewImport(db, matrix, ui.importState.date);
    ui.importState.error = ui.importState.review.error || '';
    renderImport();
    byId('importReview').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function readFile(file) {
    if (!file) return;
    const name = file.name, lower = name.toLowerCase(), reader = new FileReader();
    const fail = (msg) => { Object.assign(ui.importState, { review: null, fileName: name, error: msg }); renderImport(); };
    if (lower.endsWith('.csv') || lower.endsWith('.txt')) { reader.onload = () => loadMatrix(E.parseCsv(reader.result), name); reader.readAsText(file); }
    else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      if (!window.XLSX) { fail('No se pudo abrir el Excel porque el lector no está disponible sin conexión. Guardalo como CSV y probá de nuevo.'); return; }
      reader.onload = () => { try { const b = window.XLSX.read(new Uint8Array(reader.result), { type: 'array' }); loadMatrix(window.XLSX.utils.sheet_to_json(b.Sheets[b.SheetNames[0]], { header: 1, raw: false, defval: '' }), name); } catch (e) { fail('No pudimos leer el Excel. Puede estar dañado o protegido. Probá guardándolo como CSV.'); } };
      reader.readAsArrayBuffer(file);
    } else fail('Este tipo de archivo no se puede leer. Usá un Excel (.xlsx) o un CSV.');
  }
  function renderImport() {
    const st = ui.importState;
    byId('importDate').value = st.date;
    const prev = db.daily_sales_imports.find((i) => i.date === st.date);
    byId('importDateInfo').innerHTML = prev ? `<div class="alert warning"><b>Este día ya tiene pedidos cargados</b> (${prev.rows} filas). Si subís otro archivo vas a tener que confirmar que lo reemplaza.</div>` : '';
    byId('importHistory').innerHTML = db.daily_sales_imports.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8).map((i) => `<div class="history-line"><span>${esc(cap(fd(i.date)))}<small>${i.status === 'dispatched' ? 'Despachado' : 'Reservado'}</small></span><b>${i.rows} filas</b>${i.status !== 'dispatched' ? `<button type="button" class="text-button" data-action="dispatch-order" data-id="${i.id}">Despachar</button>` : ''}</div>`).join('');
    const box = byId('importReview');
    if (st.done) { box.innerHTML = `<div class="card center"><div class="success-mark" aria-hidden="true">✓</div><h2>${st.done.rows} filas cargadas para el ${esc(fd(st.done.date, 'long'))}</h2><p>${st.done.skipped ? st.done.skipped + ' filas no se importaron por errores o repeticiones.' : 'Todas las filas eran válidas.'}</p><div class="button-row center"><button class="primary" type="button" data-action="import-compare">Comparar con el mismo día de la semana anterior</button><button class="secondary" type="button" data-action="import-reset">Cargar otro día</button></div></div>`; return; }
    if (st.error) { box.innerHTML = `<div class="card"><div class="alert danger"><b>No se puede importar ${esc(st.fileName)}</b><br>${esc(st.error)}</div><button class="secondary" type="button" data-action="import-reset">Elegir otro archivo</button></div>`; return; }
    if (!st.review) { box.innerHTML = ''; return; }
    const r = st.review;
    const vis = st.tab === 'all' ? r.rows : st.tab === 'ok' ? r.valid : st.tab === 'invalid' ? r.invalid.concat(r.ignored || []) : r.duplicates;
    const dispatched = r.previousImport && r.previousImport.status === 'dispatched';
    const blocked = (r.dayAlreadyLoaded && !st.replace) || dispatched;
    box.innerHTML = `<div class="card"><div class="card-head"><div><p class="eyebrow">Revisar antes de guardar</p><h2>${esc(st.fileName)}</h2><p class="muted">Pedidos del ${esc(fd(st.date, 'long'))}</p></div><button class="text-button" type="button" data-action="import-reset">Cambiar archivo</button></div>
      <div class="chip-row"><span>Columnas reconocidas:</span>${r.columns.recognized.map((c) => `<span class="pill ok">${esc(c.label)} ← “${esc(c.column)}”</span>`).join('')}</div>
      <div class="count-row">${[['all', r.rows.length, 'filas leídas', ''], ['ok', r.valid.length, 'productos se importan', 'ok'], ['invalid', r.invalid.length + (r.ignored || []).length, 'omitidas o con error', 'bad'], ['dup', r.duplicates.length, 'lotes sumados', 'warn']].map(([k, n, l, c]) => `<button type="button" class="count-box ${c} ${st.tab === k ? 'active' : ''}" data-action="import-tab" data-tab="${k}"><strong>${n}</strong>${l}</button>`).join('')}</div>
      <div class="row-list">${vis.map((row) => `<div class="import-row ${row.state}"><span class="line-no">Fila ${row.line}</span><span><strong>${esc(row.productName || '—')}</strong><small>${esc(row.client || 'Sin restaurante')}</small></span><span class="row-qty">${Number.isNaN(row.qty) ? esc(row.qtyRaw || '—') : fmt(row.qty)} ${esc(row.unit)}</span><span class="row-state">${row.state === 'ok' ? '✓ Correcta' : (row.state === 'invalid' ? '✕ ' : row.state === 'ignored' ? '— ' : 'Σ ') + esc(row.problem)}</span></div>`).join('') || '<p class="empty">No hay filas en este grupo.</p>'}</div>
      ${r.dayAlreadyLoaded ? `<div class="alert danger"><b>El ${esc(fd(st.date, 'long'))} ya tiene una carga</b> (${r.previousImport.rows} filas).${dispatched ? '<p>Ya fue despachada y no puede reemplazarse.</p>' : `<label class="check-field"><input type="checkbox" data-change="import-replace" ${st.replace ? 'checked' : ''}> Quiero reemplazar la carga anterior por este archivo</label>`}</div>` : ''}
      <div class="review-actions"><p>${r.valid.length ? `Se importarán <b>${r.valid.length}</b> productos. ${r.duplicates.length ? `<b>${r.duplicates.length}</b> lotes ya fueron sumados.` : ''}` : 'No hay filas válidas.'}</p><button class="primary" type="button" data-action="import-confirm" ${!r.valid.length || blocked ? 'disabled' : ''}>Confirmar importación</button></div></div>`;
  }
  async function confirmImport() {
    const st = ui.importState, r = st.review;
    if (!r || !r.valid.length || (r.dayAlreadyLoaded && !st.replace)) return;
    if (!(await confirmBox({ title: 'Confirmar importación', message: `<p>Vas a cargar <b>${r.valid.length} filas</b> de pedidos para el <b>${esc(fd(st.date, 'long'))}</b>.</p>${r.dayAlreadyLoaded ? '<p class="warn-text">La carga anterior de ese día se reemplaza.</p>' : ''}`, confirmLabel: 'Importar' }))) return;
    mutate('Pedidos cargados para el ' + fd(st.date), () => {
      if (r.dayAlreadyLoaded) { const old = db.daily_sales_imports.filter((i) => i.date === st.date).map((i) => i.id); db.daily_sales_rows = db.daily_sales_rows.filter((row) => !old.includes(row.importId)); db.daily_sales_imports = db.daily_sales_imports.filter((i) => i.date !== st.date); }
      const importId = newId('imp');
      for (const row of r.valid) db.daily_sales_rows.push({ id: newId('s'), importId, date: st.date, sourceDate: row.sourceDate || '', client: row.client, productId: row.productId, unit: row.unit, qty: row.qty });
      const skipped = r.invalid.length + (r.ignored || []).length;
      db.daily_sales_imports.push({ id: importId, date: st.date, fileName: st.fileName, rows: r.valid.length, invalid: skipped, merged: r.duplicates.length, status: 'loaded', dispatchedAt: null, importedAt: nowStamp(), importedBy: 'Usuario del preview' });
      ui.importState = { ...st, review: null, matrix: null, done: { date: st.date, rows: r.valid.length, skipped } };
    });
  }

  async function dispatchOrder(id) {
    const order = db.daily_sales_imports.find((i) => i.id === id);
    if (!order || order.status === 'dispatched') return;
    const rows = db.daily_sales_rows.filter((r) => r.importId === id);
    if (rows.some((row) => !E.usesMasterUnit(db, row))) {
      toast('Este pedido tiene cantidades en una unidad anterior. Volvé a cargarlo con las unidades del Maestro.');
      return;
    }
    const requested = new Map();
    for (const row of rows) requested.set(row.productId, (requested.get(row.productId) || 0) + Number(row.qty));
    const shortages = [...requested].map(([productId, qty]) => ({ productId, qty, stock: E.warehouseStock(db, productId) })).filter((x) => x.stock < x.qty);
    const warning = shortages.length ? `<div class="alert warning"><b>Stock insuficiente en ${shortages.length} producto(s).</b><ul>${shortages.map((x) => `<li>${esc((E.product(db, x.productId) || { name: x.productId }).name)}: ${fmt(x.stock)} disponibles / ${fmt(x.qty)} pedidos</li>`).join('')}</ul></div>` : '';
    if (!(await confirmBox({ title: 'Despachar pedido', message: `${warning}<p>Al confirmar se descontarán definitivamente <b>${rows.length} líneas</b> del almacén.</p>`, confirmLabel: shortages.length ? 'Despachar igualmente' : 'Confirmar despacho', danger: shortages.length > 0 }))) return;
    mutate('Pedido despachado: ' + fd(order.date), () => {
      db.warehouse_movements = db.warehouse_movements || [];
      for (const row of rows) db.warehouse_movements.push({ id: newId('wm'), date: order.date, productId: row.productId, qty: -Number(row.qty), unit: row.unit, type: 'dispatch', referenceId: row.id, orderId: order.id, note: row.client, createdAt: nowStamp() });
      order.status = 'dispatched';
      order.dispatchedAt = nowStamp();
    });
  }

  // ======================================================================
  // MAESTRO
  // ======================================================================
  const ENTITIES = { product: 'master_products', material: 'materials', supplier: 'suppliers', person: 'people' };
  const NUMERIC = ['batch', 'coverageDays', 'stockMin', 'stockMax', 'stock', 'qtyPerBatch'];
  const mIn = (entity, row, f, type = 'text', extra = '') => `<input type="${type}" value="${esc(row[f] ?? '')}" data-mchange="${entity}:${f}" data-id="${row.id}" ${extra} aria-label="${esc(f)}">`;
  const mSel = (entity, row, f, list, empty) => `<select data-mchange="${entity}:${f}" data-id="${row.id}" aria-label="${esc(f)}">${opts(list, row[f], empty)}</select>`;

  const warehouseNumber = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 });

  async function readWarehouseFile(file) {
    if (!file || !ui.warehouseImport) return;
    const request = { fileName: file.name, loading: true };
    ui.warehouseImport = request;
    renderWarehouseImport();
    try {
      if (!/\.xlsx?$/i.test(file.name)) throw new Error('Elegí un archivo .xlsx o .xls.');
      if (!window.XLSX) throw new Error('El lector de Excel no está disponible. Recargá Producción y volvé a intentar.');
      const book = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
      for (const sheet of book.SheetNames) {
        const matrix = window.XLSX.utils.sheet_to_json(book.Sheets[sheet], { header: 1, raw: true, defval: '' });
        if (!E.reviewWarehouseImport(db, matrix).error) {
          request.matrix = matrix;
          break;
        }
      }
      if (!request.matrix) throw new Error('No encontré una hoja con las columnas Producto, Total y Unidad y filas de almacén.');
    } catch (error) {
      request.error = error instanceof Error ? error.message : 'No se pudo leer el Excel.';
    } finally {
      request.loading = false;
      if (ui.warehouseImport === request) renderWarehouseImport();
    }
  }

  function renderWarehouseImport() {
    const canImport = ui.mTab === 'elaborados' && persistence?.canWrite;
    const state = ui.warehouseImport;
    const button = byId('warehouseImportOpen');
    button.hidden = !canImport;
    button.setAttribute('aria-expanded', String(Boolean(canImport && state)));
    byId('warehouseImportPanel').hidden = !canImport || !state;
    const box = byId('warehouseImportReview');
    if (!canImport || !state) { box.innerHTML = ''; return; }
    if (state.error) { box.innerHTML = `<p class="alert danger">${esc(state.error)}</p>`; return; }
    if (state.loading) { box.textContent = 'Leyendo el archivo…'; return; }
    if (state.done) { box.textContent = state.done; return; }
    if (!state.matrix) { box.innerHTML = ''; return; }
    const review = E.reviewWarehouseImport(db, state.matrix);
    if (review.error) { box.textContent = review.error; return; }
    const changed = review.valid.filter((row) => row.delta !== 0).length;
    const issues = review.rows.length - review.valid.length;
    box.innerHTML = `<p><b>${esc(state.fileName)}</b> · ${changed} saldos para actualizar${issues ? ` · ${issues} filas con problemas` : ''}</p>
      <div class="row-list">${review.rows.map((row) => `<div class="import-row ${row.problem ? 'invalid' : ''}"><span class="line-no">Fila ${row.line}</span><b>${esc(row.name || 'Sin producto')}</b><span>${Number.isFinite(row.qty) ? warehouseNumber.format(row.qty) : '—'} ${esc(row.unit)}</span><span class="row-state">${row.problem ? esc(row.problem) : `Saldo anterior: ${warehouseNumber.format(row.current)} ${esc(row.unit)}`}</span></div>`).join('')}</div>
      ${changed ? `<button class="primary" type="button" data-action="warehouse-import-apply">${issues ? 'Aplicar filas válidas' : 'Aplicar saldos'}</button>` : '<p>No hay saldos válidos con cambios.</p>'}`;
  }

  async function applyWarehouseImport() {
    const state = ui.warehouseImport;
    if (!state?.matrix || !persistence?.canWrite) return;
    const review = E.reviewWarehouseImport(db, state.matrix);
    const changes = () => E.reviewWarehouseImport(db, state.matrix).valid?.filter((row) => row.delta !== 0) || [];
    const reviewed = changes();
    if (!reviewed.length) return;
    const issues = review.rows.length - review.valid.length;
    if (!(await confirmBox({ title: 'Actualizar almacén', message: `<p>Se ajustará el saldo actual de ${reviewed.length} productos al Total del Excel. ${issues ? `Las ${issues} filas con problemas quedan sin aplicar. ` : ''}Verificá que el archivo corresponda al conteo actual.</p>`, confirmLabel: 'Aplicar saldos' }))) return;
    if (ui.warehouseImport !== state || JSON.stringify(reviewed) !== JSON.stringify(changes())) {
      toast('El almacén cambió. Revisá los nuevos saldos antes de confirmar.');
      renderWarehouseImport();
      return;
    }
    mutate('Almacén actualizado', () => {
      const importId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.warehouse_movements ||= [];
      for (const row of reviewed) {
        db.warehouse_movements.push({ id: importId + ':' + row.productId, referenceId: importId, date: TODAY, productId: row.productId, unit: row.unit, qty: row.delta, type: 'stock_count', countedQty: row.qty, previousQty: row.current, sourceFile: state.fileName, createdAt });
      }
      ui.warehouseImport = { done: `${reviewed.length} saldos actualizados. Consultá el indicador de guardado para confirmar que quedaron en Shoronpo.` };
      byId('warehouseFile').value = '';
    });
  }

  function renderMaster() {
    renderWarehouseImport();
    const prods = db.master_products;
    const incomplete = prods.filter((p) => E.productIssues(db, p).some((i) => !/validar|revisar|receta/i.test(i)));
    const noRecipe = prods.filter((p) => !E.recipeOf(db, p.id).length);
    const missing = db.materials.filter((m) => m.availability === 'missing');
    byId('masterAlerts').innerHTML = [[incomplete.length, incomplete.length === 1 ? 'elaborado incompleto' : 'elaborados incompletos', 'bad', 'elaborados'], [noRecipe.length, 'sin receta (el Excel no las trae)', 'warn', 'elaborados'], [missing.length, missing.length === 1 ? 'materia prima por pedir' : 'materias primas por pedir', 'bad', 'materias'], [db.templates.length, 'plantillas de temporada', 'ok', 'plantillas']]
      .map(([n, l, c, tab]) => `<button type="button" class="alert-pill ${n ? c : 'ok'}" data-action="master-alert" data-tab="${tab}"><b>${n}</b> ${l}</button>`).join('');
    document.querySelectorAll('[data-master-tab]').forEach((b) => { b.classList.toggle('active', b.dataset.masterTab === ui.mTab); b.setAttribute('aria-selected', b.dataset.masterTab === ui.mTab); });
    const m = ui.mf;
    byId('masterToolbar').hidden = ui.mTab === 'plantillas';
    byId('masterCategory').innerHTML = opts(db.settings.categories, m.category, 'Todas');
    byId('masterFrequency').innerHTML = opts(db.settings.frequencies, m.frequency, 'Todas');
    byId('masterValidation').value = m.validation;
    byId('masterOnlyAlerts').checked = m.onlyAlerts;
    const prodTab = ['elaborados', 'planilla'].includes(ui.mTab);
    for (const id of ['masterCategory', 'masterFrequency', 'masterValidation']) byId(id).closest('label').hidden = !prodTab;
    byId('masterAdd').textContent = { elaborados: 'Añadir elaborado', planilla: 'Añadir elaborado', materias: 'Añadir materia prima', proveedores: 'Añadir proveedor', personas: 'Añadir persona', plantillas: '' }[ui.mTab];
    const q = E.normalizeText(m.search);
    const list = prods.filter((p) => {
      if (q && !E.normalizeText([p.name, p.category, ...(p.aliases || []), ...E.recipeOf(db, p.id).map((r) => (E.material(db, r.materialId) || {}).name)].join(' ')).includes(q)) return false;
      if (m.category && p.category !== m.category) return false;
      if (m.frequency && p.frequency !== m.frequency) return false;
      if (m.validation && p.validation !== m.validation) return false;
      if (m.onlyAlerts && !E.productIssues(db, p).length) return false;
      return true;
    });
    const body = byId('masterBody');
    if (ui.mTab === 'elaborados') body.innerHTML = `<p class="summary-line"><b>${list.length}</b> de ${prods.length} elaborados · datos del Excel (TIEMPOS, CANTIDADES, caducidades)</p><div class="master-grid">${list.map(productCard).join('') || '<div class="card empty">Nada coincide.</div>'}</div>`;
    else if (ui.mTab === 'planilla') body.innerHTML = planilla(list);
    else if (ui.mTab === 'plantillas') body.innerHTML = templatesView();
    else if (ui.mTab === 'materias') body.innerHTML = materialsView(q);
    else if (ui.mTab === 'proveedores') body.innerHTML = suppliersView(q);
    else body.innerHTML = peopleView(q);
  }
  VIEWS.maestro = renderMaster;

  function productCard(p) {
    const issues = E.productIssues(db, p);
    const open = ui.mOpen.has(p.id);
    const mc = db.monthly_consumption.find((x) => x.productId === p.id);
    const months = mc ? ['noviembre', 'enero', 'marzo', 'mayo', 'julio', 'septiembre'].map((k) => [k, mc.months[k]]) : [];
    const maxM = Math.max(1, ...months.map(([, v]) => v || 0));
    const pt = p.phases ? E.phaseTotals(p) : null;
    return `<article class="card pcard" style="--sc:${catColor(p.category)}" id="product-${p.id}">
      <div class="pcard-head"><div><h2>${esc(p.name)}</h2><p class="muted">${esc(p.category)} · ${esc(p.frequency)} · tanda ${fmt(p.batch)} ${esc(p.unit)}</p></div>
        <label><span class="sr-only">Validación</span><select class="validation v-${E.normalizeText(p.validation)}" data-mchange="product:validation" data-id="${p.id}">${opts(E.VALIDATION, p.validation)}</select></label></div>
      ${issues.length ? `<div class="issue-row">${issues.map((i) => `<span class="issue">${esc(i)}</span>`).join('')}</div>` : ''}
      <dl class="specs">
        <div><dt>Tiempo de referencia</dt><dd>${hm(p.baseMinutes)}${p.baseQty ? ' / ' + fmt(p.baseQty) + ' ' + esc(p.unit) : ''}</dd></div>
        <div><dt>En paralelo</dt><dd>${p.parallel ? 'Sí' : 'No'}</dd></div>
        <div><dt>Stock actual / mín. / máx.</dt><dd>${warehouseNumber.format(E.warehouseStock(db, p.id))} / ${fmt(p.stockMin)} / ${fmt(p.stockMax)} ${esc(p.unit)}</dd></div>
        <div><dt>Cobertura</dt><dd>${p.coverageDays} días</dd></div>
        <div><dt>Caduca fresco</dt><dd>${esc(p.shelfFresh || '—')}</dd></div>
        <div><dt>Congelado</dt><dd>${esc(p.shelfFrozen || '—')}</dd></div>
        <div><dt>Envase</dt><dd>${esc(p.container || '—')}</dd></div>
        <div><dt>Responsable</dt><dd>${esc(p.owner ? personName(p.owner) : '—')}</dd></div>
      </dl>
      ${months.length ? `<div class="spark" aria-label="Consumo mensual">${months.map(([k, v]) => `<div title="${esc(cap(k))}: ${v === null || v === undefined ? 'sin dato' : fmt(v) + ' ' + esc(p.unit)}"><i style="height:${v ? Math.max(6, (v / maxM) * 100) : 2}%"></i><span>${esc(k.slice(0, 3))}</span></div>`).join('')}</div><p class="muted small">Consumo mensual${mc.notes && mc.notes.length ? ' · ' + esc(mc.notes.join(' · ')) : ''}</p>` : ''}
      <button type="button" class="secondary" data-action="toggle-product" data-id="${p.id}" aria-expanded="${open}" aria-controls="pdetail-${p.id}">${open ? 'Cerrar ficha' : 'Abrir ficha, tiempos y receta'}</button>
      ${open ? `<div class="pdetail" id="pdetail-${p.id}">
        <div class="form-grid">
          <label><span>Nombre</span>${mIn('product', p, 'name')}</label>
          <label><span>Categoría</span>${mSel('product', p, 'category', db.settings.categories)}</label>
          <label><span>Unidad</span>${mSel('product', p, 'unit', db.settings.units)}</label>
          ${p.previousVolume ? '<p class="wide hint">Unidad operativa en kg. Revisá la tanda y los límites de stock a partir de cantidades pesadas.</p>' : ''}
          <label><span>Tanda estándar</span>${mIn('product', p, 'batch', 'number', 'min="0" step="any"')}</label>
          <label><span>Frecuencia</span>${mSel('product', p, 'frequency', db.settings.frequencies)}</label>
          <label><span>Cobertura (días)</span>${mIn('product', p, 'coverageDays', 'number', 'min="1"')}</label>
          <label><span>Stock mínimo</span>${mIn('product', p, 'stockMin', 'number', 'min="0" step="any"')}</label>
          <label><span>Stock máximo</span>${mIn('product', p, 'stockMax', 'number', 'min="0" step="any"')}</label>
          <label><span>Saldo base manual</span>${mIn('product', p, 'stock', 'number', 'min="0" step="any"')}</label>
          <label><span>Tiempo de referencia (h:mm)</span><input type="text" value="${hm(p.baseMinutes)}" data-mchange="product:baseMinutes" data-id="${p.id}"></label>
          <label><span>En paralelo</span><select data-mchange="product:parallel" data-id="${p.id}">${opts([{ value: 'no', label: 'No: ocupa a la persona' }, { value: 'si', label: 'Sí: olla, máquina' }], p.parallel ? 'si' : 'no')}</select></label>
          <label><span>Responsable habitual</span>${mSel('product', p, 'owner', peopleOptions(), 'Sin asignar')}</label>
          <label><span>Caducidad fresco</span>${mIn('product', p, 'shelfFresh')}</label>
          <label><span>Caducidad congelado</span>${mIn('product', p, 'shelfFrozen')}</label>
          <label><span>Envase</span>${mIn('product', p, 'container')}</label>
        </div>
        ${p.phases ? `<h3>Tiempos por fase (hoja TIEMPOS, tanda ${esc(p.phasesBatch)})</h3><div class="phases">${E.PHASES.map(([k, label, passive]) => `<label class="${passive ? 'passive' : ''}"><span>${esc(label)}${passive ? ' · sin persona' : ''}</span><input type="text" value="${p.phases[k] ? hm(p.phases[k]) : ''}" placeholder="no aplica" data-pchange="${k}" data-id="${p.id}"></label>`).join('')}</div><p class="muted small">Activo ${hm(pt.active)} · abatidor ${hm(pt.passive)}. En la planilla semanal suelen repartirse en tareas separadas (mise en place, producción, envasar).</p>` : ''}
        <h3>Receta por tanda de ${fmt(p.batch)} ${esc(p.unit)}</h3>
        <div class="recipe">${E.recipeOf(db, p.id).map((r) => { const mt = E.material(db, r.materialId); const s = E.supplier(db, mt.supplierId); return `<div class="recipe-row" style="--sc:${s ? s.color : '#999'}">
          <label><span class="sr-only">Materia prima</span><select data-change="recipe-material" data-id="${r.id}">${opts(db.materials.map((x) => ({ value: x.id, label: x.name })), r.materialId)}</select></label>
          <label class="qty-cell"><span class="sr-only">Cantidad por tanda</span><input type="number" min="0" step="any" value="${r.qtyPerBatch}" data-change="recipe-qty" data-id="${r.id}"><span>${esc(mt.unit)}</span></label>
          <label><span class="sr-only">Proveedor</span><select data-mchange="material:supplierId" data-id="${mt.id}">${opts(supplierOptions(), mt.supplierId)}</select></label>
          <label><span class="sr-only">Disponibilidad</span><select class="avail-select ${mt.availability}" data-change="material-availability" data-id="${mt.id}">${opts(availOptions(), mt.availability)}</select></label>
          <button type="button" class="icon-button danger-icon" data-action="recipe-remove" data-id="${r.id}" aria-label="Quitar ${esc(mt.name)}">✕</button></div>`; }).join('') || '<p class="empty">Sin receta: cargarla desde el escandallo.</p>'}</div>
        <div class="button-row"><button type="button" class="secondary" data-action="recipe-add" data-id="${p.id}">+ Materia prima</button><button type="button" class="text-button danger-text" data-action="product-delete" data-id="${p.id}">Eliminar elaborado</button></div>
      </div>` : ''}
    </article>`;
  }

  function planilla(list) {
    const cols = [['name', 'Elaborado', 'text'], ['category', 'Categoría', db.settings.categories], ['unit', 'Unidad', db.settings.units], ['batch', 'Tanda', 'number'], ['frequency', 'Frecuencia', db.settings.frequencies], ['coverageDays', 'Cobertura (días)', 'number'], ['stockMin', 'Stock mín.', 'number'], ['stockMax', 'Stock máx.', 'number'], ['stock', 'Stock', 'number'], ['shelfFresh', 'Caduca fresco', 'text'], ['shelfFrozen', 'Congelado', 'text'], ['owner', 'Responsable', peopleOptions()], ['validation', 'Validación', E.VALIDATION]];
    return `<p class="hint">La información del Excel madre, editable celda por celda.</p><div class="sheet scroll-x"><table class="sheet-table"><thead><tr>${cols.map((c) => `<th>${c[1]}</th>`).join('')}<th>Tiempo ref.</th><th>Alertas</th></tr></thead><tbody>
      ${list.map((p) => `<tr>${cols.map(([k, , type]) => `<td class="${(type === 'number' && k === 'batch' && !(p[k] > 0)) || (k === 'owner' && !p[k]) ? 'bad' : ''}">${Array.isArray(type) ? mSel('product', p, k, type, k === 'owner' ? '—' : undefined) : mIn('product', p, k, type, type === 'number' ? 'min="0" step="any"' : '')}</td>`).join('')}<td><input type="text" value="${hm(p.baseMinutes)}" data-mchange="product:baseMinutes" data-id="${p.id}" aria-label="Tiempo de referencia"></td><td>${E.productIssues(db, p).length ? `<span class="pill warn" title="${esc(E.productIssues(db, p).join(' · '))}">${E.productIssues(db, p).length}</span>` : '<span class="pill ok">✓</span>'}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  function templatesView() {
    const tpl = db.templates.find((x) => x.id === ui.tplSel) || db.templates[0];
    const days = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
    return `<div class="toolbar"><label>Plantilla<select data-change="tpl-select">${opts(db.templates.map((x) => ({ value: x.id, label: x.name })), tpl.id)}</select></label><span class="muted">${tpl.tasks.length} tareas · ${hm(tpl.tasks.reduce((s, x) => s + (x.minutes || 0), 0))} TOT HORAS · de la hoja PROD. MAESTRA</span></div>
      <div class="week week-sheet tpl-week">${days.map((name, d) => {
        const rows = tpl.tasks.filter((x) => x.day === d).sort((a, b) => a.order - b.order);
        return `<section class="wday"><header><strong>${name}</strong></header><div class="tot"><span>TOT HORAS</span><b>${hm(rows.reduce((s, x) => s + (x.minutes || 0), 0))}</b></div>
          <div class="wlist">${rows.map((x) => `<div class="tpl-row" style="--cc:${x.productId ? catColor((E.product(db, x.productId) || {}).category) : '#8a95a8'}">
            <strong>${esc(E.taskTitle(db, x))}</strong>
            <label><span class="sr-only">Cantidad</span><input type="text" value="${esc(E.qtyLabel(x))}" data-tplchange="qty" data-id="${x.id}" aria-label="Cantidad de ${esc(E.taskTitle(db, x))}"></label>
            <label><span class="sr-only">Personas</span><select data-tplchange="person" data-id="${x.id}" aria-label="Persona de ${esc(E.taskTitle(db, x))}">${opts(peopleOptions(), (x.people || [])[0] || '', '—')}</select></label>
            <label><span class="sr-only">Tiempo</span><input type="text" value="${hm(x.minutes)}" data-tplchange="minutes" data-id="${x.id}" aria-label="Tiempo de ${esc(E.taskTitle(db, x))}"></label>
            <button type="button" class="icon-button sm danger-icon" data-action="tpl-remove" data-id="${x.id}" aria-label="Quitar de la plantilla">✕</button></div>`).join('')}</div>
          <button type="button" class="add-btn" data-action="tpl-add" data-day="${d}">+ Añadir fila</button></section>`;
      }).join('')}</div><p class="hint">Los cambios en la plantilla se usan la próxima vez que se cree una semana con ella; no tocan las semanas ya creadas.</p>`;
  }
  function materialsView(q) {
    const used = (mid) => [...new Set(db.product_recipes.filter((r) => r.materialId === mid).map((r) => (E.product(db, r.productId) || {}).name).filter(Boolean))];
    return db.suppliers.map((s) => {
      const mats = db.materials.filter((m) => m.supplierId === s.id && (!q || E.normalizeText(m.name).includes(q)) && (!ui.mf.onlyAlerts || m.availability !== 'ok'));
      if (!mats.length) return '';
      return `<section class="card group-card" style="--sc:${s.color}"><div class="card-head">${supChip(s.id)}<span class="muted">${mats.length} materias primas</span></div>
        ${mats.map((m) => `<div class="mat-row ${m.availability}"><label><span>Nombre</span>${mIn('material', m, 'name')}</label><label><span>Unidad</span>${mSel('material', m, 'unit', ['kg', 'g', 'L', 'uds'])}</label><label><span>Proveedor</span>${mSel('material', m, 'supplierId', supplierOptions())}</label><label><span>Alternativo</span>${mSel('material', m, 'altSupplierId', supplierOptions().filter((o) => o.value !== m.supplierId), 'Ninguno')}</label>
          <div class="avail-toggle" role="group" aria-label="Disponibilidad de ${esc(m.name)}">${Object.entries(E.AVAILABILITY).map(([v, a]) => `<button type="button" class="${v} ${m.availability === v ? 'active' : ''}" aria-pressed="${m.availability === v}" data-action="set-availability" data-id="${m.id}" data-value="${v}">${AV_ICON[v]} ${a.label}</button>`).join('')}</div>
          <small class="used">Se usa en: ${esc(used(m.id).join(', ') || 'ningún elaborado')}</small></div>`).join('')}</section>`;
    }).join('') || '<div class="card empty">Nada coincide.</div>';
  }
  function suppliersView(q) {
    return `<div class="master-grid">${db.suppliers.filter((s) => !q || E.normalizeText(s.name + ' ' + s.group).includes(q)).map((s) => `<article class="card group-card" style="--sc:${s.color}"><div class="card-head">${supChip(s.id)}<span class="muted">${db.materials.filter((m) => m.supplierId === s.id).length} materias primas</span></div>
      <div class="form-grid"><label><span>Nombre</span>${mIn('supplier', s, 'name')}</label><label><span>Grupo</span>${mIn('supplier', s, 'group')}</label><label><span>Código</span>${mIn('supplier', s, 'code', 'text', 'maxlength="3"')}</label><label><span>Color</span>${mIn('supplier', s, 'color', 'color')}</label><label><span>Días de entrega</span>${mIn('supplier', s, 'deliveryDays')}</label><label class="wide"><span>Qué se pide / notas</span>${mIn('supplier', s, 'contact')}</label></div></article>`).join('')}</div>`;
  }
  function peopleView(q) {
    const days = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
    const monday = E.mondayOf(TODAY);
    return `<div class="alert info">Los turnos en el obrador son <b>de ejemplo</b>: en el Excel solo figuran algunos (ej. Taka 10:00–13:00 Rizal y 13:30–18:30 obrador). Ajustalos acá.</div><div class="master-grid">${db.people.filter((x) => !q || E.normalizeText(x.name + ' ' + x.role).includes(q)).map((x) => {
      let act = 0, par = 0;
      for (const d of E.weekDates(monday)) { const l = sched(d).load.get(x.id); if (l) { act += l.active; par += l.parallel; } }
      const weekCap = x.days.length * E.shiftMinutes(x);
      return `<article class="card person-card ${x.active === false ? 'inactive' : ''}"><div class="card-head"><div><h2>${esc(x.name)}</h2><p class="muted">${esc(x.role)}</p></div><span class="pill ${act > weekCap ? 'bad' : 'info'}">${hm(act)} + ${hm(par)} ∥ de ${hm(weekCap)} esta semana</span></div>
        <div class="form-grid"><label><span>Nombre</span>${mIn('person', x, 'name')}</label><label><span>Puesto</span>${mIn('person', x, 'role')}</label><label><span>Entra (obrador)</span>${mIn('person', x, 'shiftStart', 'time')}</label><label><span>Sale (obrador)</span>${mIn('person', x, 'shiftEnd', 'time')}</label><label class="wide"><span>También trabaja en</span>${mIn('person', x, 'also')}</label></div>
        <div class="field"><span>Días en el obrador</span><div class="toggle-chips">${days.map((d, i) => `<button type="button" class="${x.days.includes(i) ? 'on' : ''}" aria-pressed="${x.days.includes(i)}" data-action="person-day" data-id="${x.id}" data-day="${i}" aria-label="${['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][i]}">${d}</button>`).join('')}</div></div>
        <label class="check-field"><input type="checkbox" ${x.active !== false ? 'checked' : ''} data-change="person-active" data-id="${x.id}"> Activa</label>
        <div class="button-row"><button type="button" class="text-button" data-action="cal-by-person" data-id="${x.id}">Ver su semana</button></div></article>`;
    }).join('')}</div>`;
  }
  function masterAdd() {
    if (ui.mTab === 'elaborados' || ui.mTab === 'planilla') {
      openModal({ eyebrow: 'Maestro', title: 'Añadir elaborado', submitLabel: 'Añadir',
        body: field({ label: 'Nombre', name: 'name', value: '', wide: true }) + field({ label: 'Categoría', name: 'category', type: 'select', value: 'Salsas', options: db.settings.categories }) + field({ label: 'Unidad', name: 'unit', type: 'select', value: 'kg', options: db.settings.units }) + field({ label: 'Tanda estándar', name: 'batch', type: 'number', value: 10, attrs: 'min="0" step="any"' }) + field({ label: 'Tiempo por tanda (h:mm)', name: 'minutes', value: '1:00' }),
        onSubmit: (v) => {
          if (!v.name.trim()) return 'Escribí el nombre.';
          if (db.master_products.some((p) => E.normalizeText(p.name) === E.normalizeText(v.name))) return 'Ya existe un elaborado con ese nombre.';
          const minutes = parseHM(v.minutes);
          if (!(Number(v.batch) > 0) || !(minutes > 0)) return 'La tanda y el tiempo tienen que ser mayores que cero.';
          const p = { id: newId('p'), name: v.name.trim(), category: v.category, unit: v.unit, batch: Number(v.batch), frequency: 'semanal', coverageDays: 7, stockMin: 0, stockMax: 0, stock: 0, shelfFresh: '', shelfFrozen: '', container: '', parallel: false, aliases: [], phases: null, phasesBatch: '', baseMinutes: minutes, baseQty: Number(v.batch), owner: '', validation: 'Borrador', noForecast: true, notes: '' };
          mutate('Elaborado añadido: ' + p.name, () => { db.master_products.push(p); ui.mOpen.add(p.id); ui.mTab = 'elaborados'; ui.mf = { search: '', category: '', frequency: '', validation: '', onlyAlerts: false }; byId('masterSearch').value = ''; });
          const el = byId('product-' + p.id); if (el) el.scrollIntoView({ block: 'start' });
          return null;
        } });
    } else if (ui.mTab === 'materias') newMaterialModal();
    else if (ui.mTab === 'proveedores') openModal({ eyebrow: 'Maestro', title: 'Añadir proveedor', submitLabel: 'Añadir', body: field({ label: 'Nombre', name: 'name', value: '', wide: true }) + field({ label: 'Grupo', name: 'group', value: '' }) + field({ label: 'Color', name: 'color', type: 'color', value: '#5b6b84' }),
      onSubmit: (v) => { if (!v.name.trim()) return 'Escribí el nombre.'; mutate('Proveedor añadido', () => { db.suppliers.push({ id: newId('sup'), name: v.name.trim(), group: v.group.trim() || 'General', code: v.name.trim().slice(0, 2).toUpperCase(), color: v.color, deliveryDays: '', contact: '' }); }); return null; } });
    else if (ui.mTab === 'personas') openModal({ eyebrow: 'Maestro', title: 'Añadir persona', submitLabel: 'Añadir', body: field({ label: 'Nombre', name: 'name', value: '' }) + field({ label: 'Puesto', name: 'role', value: '' }) + field({ label: 'Entra', name: 'shiftStart', type: 'time', value: '08:00' }) + field({ label: 'Sale', name: 'shiftEnd', type: 'time', value: '16:00' }),
      onSubmit: (v) => { if (!v.name.trim()) return 'Escribí el nombre.'; if (v.shiftEnd <= v.shiftStart) return 'La salida tiene que ser posterior a la entrada.'; mutate('Persona añadida', () => { db.people.push({ id: newId('per'), name: v.name.trim(), role: v.role.trim(), shiftStart: v.shiftStart, shiftEnd: v.shiftEnd, days: [0, 1, 2, 3, 4], also: '', active: true }); }); return null; } });
  }
  function newMaterialModal(productId) {
    openModal({ eyebrow: 'Maestro', title: 'Nueva materia prima', submitLabel: 'Crear',
      body: field({ label: 'Nombre', name: 'name', value: '', wide: true }) + field({ label: 'Unidad', name: 'unit', type: 'select', value: 'kg', options: ['kg', 'g', 'L', 'uds'] }) + field({ label: 'Proveedor', name: 'supplierId', type: 'select', value: db.suppliers[0].id, options: supplierOptions() }) + field({ label: 'Disponibilidad', name: 'availability', type: 'select', value: 'ok', options: availOptions() }) + (productId ? field({ label: 'Cantidad por tanda', name: 'qty', type: 'number', value: '', attrs: 'min="0" step="any"' }) : ''),
      onSubmit: (v) => {
        if (!v.name.trim()) return 'Escribí el nombre.';
        if (db.materials.some((m) => E.normalizeText(m.name) === E.normalizeText(v.name))) return 'Ya existe una materia prima con ese nombre.';
        if (productId && !(Number(v.qty) > 0)) return 'Indicá la cantidad por tanda.';
        mutate('Materia prima creada', () => { const m = { id: newId('m'), name: v.name.trim(), unit: v.unit, supplierId: v.supplierId, altSupplierId: '', availability: v.availability }; db.materials.push(m); if (productId) db.product_recipes.push({ id: newId('r'), productId, materialId: m.id, qtyPerBatch: Number(v.qty) }); });
        return null;
      } });
  }

  // ======================================================================
  // INCIDENCIAS
  // ======================================================================
  function incidentCard(i, compact) {
    const t = E.task(db, i.taskId);
    const fu = db.incident_followups.filter((f) => f.incidentId === i.id).sort((a, b) => a.at.localeCompare(b.at));
    return `<article class="card inc-card sev-border-${E.normalizeText(i.severity)} ${i.status === 'Resuelta' ? 'resolved' : ''}" id="inc-${i.id}">
      <div class="inc-top">${sevBadge(i.severity)}<span class="tag">${esc(i.type)}</span><time>${esc(cap(fd(i.date)))} · ${esc(i.time)}</time>
        <label class="inc-status"><span class="sr-only">Estado</span><select class="st-${sclass(i.status)}" data-change="inc-status" data-id="${i.id}">${opts(db.settings.incidentStatuses, i.status)}</select></label></div>
      <h3>${esc(i.title)}</h3>
      ${!compact && t ? `<button type="button" class="task-link" data-action="open-task-from-inc" data-id="${t.id}">${E.KINDS[t.kind].icon} ${esc(title(t))} · ${esc(fd(t.date))} →</button>` : ''}
      <p>${esc(i.detail)}</p><p class="muted small">Responsable: ${esc(personName(i.owner))} · Acción: ${esc(i.action || '—')}</p>
      <div class="followups">${fu.map((f) => `<div class="fu"><time>${esc(f.at)}</time> <b>${esc(personName(f.author))}</b><p>${esc(f.text)}</p></div>`).join('')}</div>
      <div class="fu-add"><label class="sr-only" for="fu-${i.id}">Nuevo seguimiento</label><input type="text" id="fu-${i.id}" placeholder="Añadir seguimiento…"><button type="button" class="secondary" data-action="add-followup" data-id="${i.id}">Añadir</button></div>
      <div class="attach"><button type="button" class="secondary" disabled>Adjuntar foto</button><small>Disponible cuando exista almacenamiento real.</small></div>
    </article>`;
  }
  function renderIncidents() {
    const f = ui.incF, s = db.settings;
    byId('incStatus').innerHTML = opts(s.incidentStatuses, f.status, 'Todos');
    byId('incSeverity').innerHTML = opts(s.severities, f.severity, 'Todas');
    byId('incType').innerHTML = opts(s.incidentTypes, f.type, 'Todos');
    byId('incFrom').value = f.from; byId('incTo').value = f.to;
    const open = db.incidents.filter((i) => i.status !== 'Resuelta');
    byId('incSummary').innerHTML = s.severities.map((sev) => `<article><span>${sevBadge(sev)}</span><strong>${open.filter((i) => i.severity === sev).length}</strong><small>abiertas</small></article>`).join('') + `<article><span class="pill ok">Resueltas</span><strong>${db.incidents.length - open.length}</strong><small>en el histórico</small></article>`;
    const q = E.normalizeText(f.search);
    const list = db.incidents.filter((i) => (!q || E.normalizeText([i.title, i.detail, i.action, title(E.task(db, i.taskId) || {})].join(' ')).includes(q)) && (!f.status || i.status === f.status) && (!f.severity || i.severity === f.severity) && (!f.type || i.type === f.type) && (!f.from || i.date >= f.from) && (!f.to || i.date <= f.to))
      .sort((a, b) => (a.status === 'Resuelta') - (b.status === 'Resuelta') || (b.date + b.time).localeCompare(a.date + a.time));
    byId('incList').innerHTML = list.map((i) => incidentCard(i, false)).join('') || '<div class="card empty">No hay incidencias con estos filtros.</div>';
  }
  VIEWS.incidencias = renderIncidents;
  function newIncidentModal(taskId) {
    const t0 = taskId && E.task(db, taskId);
    const date0 = t0 ? t0.date : (ui.view === 'dia' ? ui.day : TODAY);
    const taskOpts = (date) => E.tasksOn(db, date).map((t) => ({ value: t.id, label: title(t) + (E.qtyLabel(t) ? ' · ' + E.qtyLabel(t) : '') }));
    openModal({ eyebrow: 'Incidencia', title: t0 ? 'Incidencia en ' + title(t0) : 'Registrar incidencia', wide: true, submitLabel: 'Registrar',
      body: field({ label: 'Día', name: 'date', type: 'date', value: date0 }) + field({ label: 'Tarea', name: 'taskId', type: 'select', value: taskId || '', options: taskOpts(date0), empty: 'Elegí la tarea' }) +
        field({ label: 'Qué pasó (breve)', name: 'title', value: '', wide: true }) + field({ label: 'Tipo', name: 'type', type: 'select', value: 'Producción', options: db.settings.incidentTypes }) + field({ label: 'Severidad', name: 'severity', type: 'select', value: 'Media', options: db.settings.severities }) +
        field({ label: 'Responsable', name: 'owner', type: 'select', value: t0 ? (t0.people || [])[0] || '' : '', options: peopleOptions(), empty: 'Sin asignar' }) + field({ label: 'Acción tomada', name: 'action', value: '' }) + field({ label: 'Detalle', name: 'detail', type: 'textarea', value: '', wide: true }),
      onChange: (form, name) => { if (name === 'date') form.elements.taskId.innerHTML = opts(taskOpts(form.elements.date.value), '', 'Elegí la tarea'); },
      onSubmit: (v) => {
        if (!v.taskId) return 'Elegí la tarea donde ocurrió.';
        if (!v.title.trim()) return 'Escribí qué pasó.';
        mutate('Incidencia registrada', () => {
          const inc = { id: newId('inc'), taskId: v.taskId, date: v.date, time: new Date().toTimeString().slice(0, 5), type: v.type, severity: v.severity, title: v.title.trim(), detail: v.detail.trim(), owner: v.owner, action: v.action.trim(), status: 'Abierta' };
          db.incidents.push(inc);
          db.incident_followups.push({ id: newId('f'), incidentId: inc.id, at: nowStamp(), author: v.owner || 'stef', text: 'Incidencia registrada.' });
        });
        return null;
      } });
  }

  // ======================================================================
  // Acciones
  // ======================================================================
    const findTpl = (id) => { for (const tpl of db.templates) { const x = tpl.tasks.find((r) => r.id === id); if (x) return { tpl, x }; } return {}; };
  const actions = {
    'go-back': goBack,
    'step-go': (el) => stepTo(Number(el.dataset.step)),
    'step-prev': () => stepTo(ui.step[ui.view] - 1),
    'step-next': () => stepTo(ui.step[ui.view] + 1),
    'module-next': () => navigate(MODULES[ui.view].next.loc()),
    'week-prev': () => { ui.week = E.addDays(ui.week, -7); render(); },
    'week-next': () => { ui.week = E.addDays(ui.week, 7); render(); },
    'week-today': () => { ui.week = E.mondayOf(TODAY); render(); },
    'month-prev': () => { ui.week = E.mondayOf(E.addMonths(E.addDays(ui.week, 3), -1)); render(); },
    'month-next': () => { ui.week = E.mondayOf(E.addMonths(E.addDays(ui.week, 3), 1)); render(); },
    'pick-week': (el) => { ui.week = E.mondayOf(el.dataset.date); render(); },
    'day-prev': () => confirmLeaveNotes().then((ok) => { if (ok) { ui.day = E.addDays(ui.day, -1); ui.drawerTask = null; render(); } }),
    'day-next': () => confirmLeaveNotes().then((ok) => { if (ok) { ui.day = E.addDays(ui.day, 1); ui.drawerTask = null; render(); } }),
    'day-today': () => confirmLeaveNotes().then((ok) => { if (ok) { ui.day = TODAY; ui.drawerTask = null; render(); } }),
    'open-day': (el) => navigate({ view: 'dia', step: 1, day: el.dataset.date }),
    'go-plan-create': (el) => navigate({ view: 'plan', step: 1, week: el.dataset.date }),
    'go-plan-week': (el) => navigate({ view: 'plan', step: 3, week: el.dataset.date }),
    'go-templates': () => navigate({ view: 'maestro', mTab: 'plantillas' }),
    'cal-by-person': (el) => navigate({ view: 'plan', step: 3, week: TODAY, filters: { person: el.dataset.id, product: '', category: '', supplier: '' } }),
    'open-task-from-inc': (el) => { const t = E.task(db, el.dataset.id); navigate({ view: 'dia', step: 2, day: t.date, drawerTask: t.id }); },
    'import-compare': () => { ui.cmp.mode = 'sameDay'; ui.cmp.date = ui.importState.done.date; stepTo(2); },
    'new-task': (el) => newTaskModal(el.dataset.date || (ui.view === 'dia' ? ui.day : firstDayOfWeek(ui.week)), el.dataset.kind || 'produccion', { productId: el.dataset.product, qty: Number(el.dataset.qty) || 0 }),
    'confirm-plan': () => mutate('Plan de la semana confirmado', () => { let p = weekPlan(ui.week); if (!p) { p = { weekStart: ui.week, template: 'Manual', status: 'Borrador' }; db.weekly_plans.push(p); } p.status = 'Confirmado'; p.confirmedAt = nowStamp(); }),
    'unconfirm-plan': () => mutate('Plan vuelto a borrador', () => { const p = weekPlan(ui.week); p.status = 'Borrador'; delete p.confirmedAt; }),
    'modal-close': () => { if (modal && modal.onCancel) modal.onCancel(); closeModal(); },
    undo: () => { const u = undoStack.pop(); if (!u) return; db = u.snapshot; if (ui.drawerTask && !E.task(db, ui.drawerTask)) ui.drawerTask = null; toast('Deshecho: ' + u.label); render(); if (persistence) persistence.scheduleSave(db); },
    'reload-data': async () => {
      if (!persistence) return;
      try {
        const state = await persistence.reload();
        useDatabase(state);
        backStack.length = 0;
        toast('Datos recargados desde Shoronpo.');
        render();
      } catch (error) {
        toast('No se pudieron recargar los datos.');
        console.error('Planning reload failed', { message: error?.message });
      }
    },
    'apply-template': (el) => applyTemplate(el.dataset.week, el.dataset.template),
    'retry-save': async () => {
      if (!persistence || !persistence.canWrite) return;
      try {
        await persistence.retry();
        toast('Guardado reintentado.');
      } catch (error) {
        toast('No se pudo reintentar el guardado.');
        console.error('Planning retry failed', { message: error?.message });
      }
    },
    'filter-category': (el) => { ui.filters.category = ui.filters.category === el.dataset.id ? '' : el.dataset.id; render(); },
    'filters-clear': () => { ui.filters = { person: '', product: '', category: '', supplier: '' }; render(); },
    'open-task': (el) => openTask(el.dataset.id),
    'drawer-close': () => { const id = ui.drawerTask; ui.drawerTask = null; render(); const back = document.querySelector(`[data-action="open-task"][data-id="${id}"]`); if (back) back.focus(); },
    'lot-minus': (el) => changeLots(el.dataset.id, -1),
    'lot-plus': (el) => changeLots(el.dataset.id, 1),
    'task-up': (el) => reorder(el.dataset.id, -1),
    'task-down': (el) => reorder(el.dataset.id, 1),
    'move-day': (el) => moveDays(el.dataset.id, Number(el.dataset.dir)),
    'reschedule-task': (el) => rescheduleModal(el.dataset.id),
    'task-person': (el) => { const t = E.task(db, el.dataset.id); const pid = el.dataset.person; mutate(title(t) + ': equipo actualizado', () => { const cur = E.taskPeople(db, t); t.people = cur.includes(pid) ? cur.filter((x) => x !== pid) : cur.concat(pid); }, { silent: true }); },
    'duplicate-task': (el) => { const t = E.task(db, el.dataset.id); mutate('Duplicada: ' + title(t), () => { const c = { ...t, id: newId('t'), status: 'Pendiente', actualQty: null, order: 999, source: 'manual', people: t.people.slice() }; db.daily_tasks.push(c); renumber(t.date); ui.drawerTask = c.id; }); },
    'delete-task': async (el) => { const t = E.task(db, el.dataset.id); if (!(await confirmBox({ title: 'Eliminar tarea', message: `<p>¿Eliminar <b>${esc(title(t))}</b> del ${esc(fd(t.date))}? Si no se va a hacer, mejor marcala como <b>No producida</b> para que quede registro.</p>`, confirmLabel: 'Eliminar', danger: true }))) return; mutate('Eliminada: ' + title(t), () => { db.daily_tasks = db.daily_tasks.filter((x) => x.id !== t.id); db.incidents = db.incidents.filter((i) => i.taskId !== t.id); ui.drawerTask = null; renumber(t.date); }); },
    'notes-save': () => { const date = ui.day, text = byId('dayNotes').value; mutate('Notas guardadas', () => { const n = db.daily_notes.find((x) => x.date === date); if (n) { n.text = text; n.updatedAt = nowStamp(); } else db.daily_notes.push({ date, text, updatedAt: nowStamp() }); delete ui.notesDraft[date]; }); },
    'notes-discard': () => { delete ui.notesDraft[ui.day]; render(); },
    'cmp-mode': (el) => { ui.cmp.mode = el.dataset.mode; render(); },
    'cmp-date': (el) => { ui.cmp.date = el.dataset.date; render(); },
    'sample-import': () => { const s = sampleCsv(ui.importState.date); loadMatrix(E.parseCsv(s.text), s.name); },
    'import-tab': (el) => { ui.importState.tab = el.dataset.tab; renderImport(); },
    'import-reset': () => { Object.assign(ui.importState, { review: null, matrix: null, fileName: '', done: null, error: '', replace: false }); byId('salesFile').value = ''; renderImport(); },
    'import-confirm': confirmImport,
    'warehouse-import-open': () => {
      ui.warehouseImport = ui.warehouseImport ? null : {};
      byId('warehouseFile').value = '';
      renderWarehouseImport();
      if (ui.warehouseImport) byId('warehouseFile').focus();
    },
    'warehouse-import-apply': applyWarehouseImport,
    'dispatch-order': (el) => dispatchOrder(el.dataset.id),
    'order-text': (el) => {
      const g = weekOrders(ui.week).find((x) => x.supplier.id === el.dataset.id);
      openModal({ eyebrow: 'Borrador de pedido', title: g.supplier.name, submitLabel: 'Listo', cancelLabel: 'Cerrar', body: `<p class="wide hint">Texto sugerido, con el formato de la hoja PEDIDOS. En el preview no se envía nada.</p><textarea class="wide order-text" rows="10" readonly aria-label="Texto del pedido">${esc(orderText(g))}</textarea>`, onSubmit: () => null });
    },
    'master-add': masterAdd,
    'master-alert': (el) => { ui.mTab = el.dataset.tab; ui.mf.onlyAlerts = el.dataset.tab !== 'plantillas'; render(); },
    'toggle-product': (el) => { const id = el.dataset.id; if (ui.mOpen.has(id)) ui.mOpen.delete(id); else ui.mOpen.add(id); render(); const b = document.querySelector(`[data-action="toggle-product"][data-id="${id}"]`); if (b) b.focus(); },
    'person-day': (el) => { const x = E.person(db, el.dataset.id), d = Number(el.dataset.day); mutate(x.name + ': días actualizados', () => { x.days = x.days.includes(d) ? x.days.filter((v) => v !== d) : x.days.concat(d).sort(); }); },
    'set-availability': (el) => { const m = E.material(db, el.dataset.id); mutate(m.name + ': ' + E.AVAILABILITY[el.dataset.value].label.toLowerCase(), () => { m.availability = el.dataset.value; }); },
    'recipe-add': (el) => {
      const p = E.product(db, el.dataset.id);
      const used = E.recipeOf(db, p.id).map((r) => r.materialId);
      openModal({ eyebrow: 'Receta', title: 'Añadir a ' + p.name, submitLabel: 'Añadir',
        body: field({ label: 'Materia prima', name: 'materialId', type: 'select', value: '', options: db.materials.filter((m) => !used.includes(m.id)).map((m) => ({ value: m.id, label: m.name + ' (' + m.unit + ')' })), empty: 'Elegí una' }) + field({ label: 'Cantidad por tanda', name: 'qty', type: 'number', value: '', attrs: 'min="0" step="any"' }) + `<div class="wide"><button type="button" class="text-button" data-action="new-material-for" data-id="${p.id}">¿No está? Crear materia prima nueva</button></div>`,
        onSubmit: (v) => { if (!v.materialId) return 'Elegí la materia prima.'; if (!(Number(v.qty) > 0)) return 'Indicá una cantidad mayor que cero.'; mutate('Materia prima añadida a ' + p.name, () => { db.product_recipes.push({ id: newId('r'), productId: p.id, materialId: v.materialId, qtyPerBatch: Number(v.qty) }); }); return null; } });
    },
    'new-material-for': (el) => { closeModal(); newMaterialModal(el.dataset.id); },
    'recipe-remove': async (el) => { const r = db.product_recipes.find((x) => x.id === el.dataset.id); const m = E.material(db, r.materialId); if (!(await confirmBox({ title: 'Quitar de la receta', message: `<p>¿Quitar <b>${esc(m.name)}</b>?</p>`, confirmLabel: 'Quitar', danger: true }))) return; mutate('Quitada ' + m.name, () => { db.product_recipes = db.product_recipes.filter((x) => x.id !== r.id); }); },
    'product-delete': async (el) => { const p = E.product(db, el.dataset.id); if (!(await confirmBox({ title: 'Eliminar elaborado', message: `<p>¿Eliminar <b>${esc(p.name)}</b> del maestro? Sus tareas pendientes también se quitan.</p>`, confirmLabel: 'Eliminar', danger: true }))) return; mutate('Eliminado ' + p.name, () => { db.master_products = db.master_products.filter((x) => x.id !== p.id); db.product_recipes = db.product_recipes.filter((r) => r.productId !== p.id); db.daily_tasks = db.daily_tasks.filter((t) => !(t.productId === p.id && t.date >= TODAY && E.isOpenWork(t))); }); },
    'tpl-remove': (el) => { const { tpl, x } = findTpl(el.dataset.id); mutate('Fila quitada de ' + tpl.name, () => { tpl.tasks = tpl.tasks.filter((r) => r !== x); }); },
    'tpl-add': (el) => {
      const tpl = db.templates.find((x) => x.id === ui.tplSel);
      openModal({ eyebrow: 'Plantilla ' + tpl.name, title: 'Añadir fila', submitLabel: 'Añadir', body: field({ label: 'Elaborado', name: 'productId', type: 'select', value: '', options: productOptions(), empty: 'Ninguno (otra tarea)' }) + field({ label: 'Paso o tarea', name: 'title', value: '', hint: 'Vacío = producción del elaborado' }) + field({ label: 'Cantidad', name: 'qty', value: '' }) + field({ label: 'Tiempo (h:mm)', name: 'minutes', value: '1:00' }) + field({ label: 'Persona', name: 'person', type: 'select', value: '', options: peopleOptions(), empty: '—' }),
        onSubmit: (v) => {
          const minutes = parseHM(v.minutes);
          if (!v.productId && !v.title.trim()) return 'Elegí un elaborado o escribí la tarea.';
          if (!(minutes > 0)) return 'Escribí el tiempo, por ejemplo 1:30.';
          const q = E.parseQtyText(v.qty), p = E.product(db, v.productId);
          mutate('Fila añadida a ' + tpl.name, () => { tpl.tasks.push({ id: newId('tt'), day: Number(el.dataset.day), order: 999, kind: v.productId ? (v.title.trim() ? 'paso' : 'produccion') : 'otra', productId: v.productId || null, step: v.productId ? v.title.trim() : '', title: v.productId ? '' : v.title.trim(), qty: q.qty, unit: q.unit || (p ? p.unit : ''), qtyText: q.text, people: v.person ? [v.person] : [], minutes, minutesManual: true }); });
          return null;
        } });
    },
    'new-incident': (el) => newIncidentModal(el.dataset.task || null),
    'add-followup': (el) => { const input = byId('fu-' + el.dataset.id); const text = input ? input.value.trim() : ''; if (!text) { toast('Escribí el seguimiento antes de añadirlo.'); if (input) input.focus(); return; } const inc = db.incidents.find((i) => i.id === el.dataset.id); mutate('Seguimiento añadido', () => { db.incident_followups.push({ id: newId('f'), incidentId: inc.id, at: nowStamp(), author: inc.owner || 'stef', text }); if (inc.status === 'Abierta') inc.status = 'En seguimiento'; }); },
    'inc-clear': () => { ui.incF = { search: '', status: '', severity: '', type: '', from: '', to: '' }; byId('incSearch').value = ''; render(); },
    'close-day': closeDay,
    'carry-over': carryOver,
    'reopen-day': async (el) => { if (!(await confirmBox({ title: 'Reabrir el día', message: '<p>El cierre se anula y las tareas vuelven a poder editarse.</p>', confirmLabel: 'Reabrir', danger: true }))) return; mutate('Día reabierto', () => { const rec = db.daily_closures.find((c) => c.date === el.dataset.date); ui.closingNotes[el.dataset.date] = rec ? rec.notes : ''; db.daily_closures = db.daily_closures.filter((c) => c.date !== el.dataset.date); }); }
  };

  function setTaskField(t, f, raw) {
    if (f === 'qty') { const v = raw === '' ? null : Math.max(0, Number(raw)); if (v === null) t.qty = null; else setQty(t, v); }
    else if (f === 'minutes') { const v = parseHM(raw); if (!(v > 0)) return 'Escribí el tiempo como en la planilla, por ejemplo 2:30.'; t.minutes = v; t.minutesManual = true; t.minutesEstimated = false; t.baseQty = Number(t.qty) || null; t.baseMinutes = v; }
    else if (f === 'productId') { const p = E.product(db, raw); if (!p) return 'Elegí un elaborado.'; t.productId = p.id; t.unit = p.unit; }
    else if (f === 'kind') { t.kind = raw; if ((raw === 'produccion' || raw === 'paso') && !t.productId) t.productId = db.master_products[0].id; if (raw === 'otra' || raw === 'limpieza') { t.title = t.title || title({ ...t, kind: 'paso' }); t.productId = null; } }
    else if (f === 'parallel') t.parallel = raw === '' ? null : raw === 'si';
    else if (f === 'actualQty') t.actualQty = raw === '' ? null : Math.max(0, Number(raw));
    else if (f === 'status') { t.status = raw; if (raw !== 'Hecha') t.actualQty = null; }
    else t[f] = raw;
    return null;
  }

  const changes = {
    'task-status': (el) => {
      const t = E.task(db, el.dataset.id);
      if (el.value === 'Movida') { el.value = t.status; rescheduleModal(t.id); return; }
      mutate(title(t) + ': ' + el.value.toLowerCase(), () => { setTaskField(t, 'status', el.value); });
      if (el.value === 'Hecha') { const inp = document.querySelector(`[data-change="task-actual"][data-id="${t.id}"]`); if (inp) inp.focus(); }
    },
    'task-actual': (el) => { const t = E.task(db, el.dataset.id); mutate(title(t) + ': realizado ' + (el.value || '—'), () => { setTaskField(t, 'actualQty', el.value); }, { silent: true }); },
    'material-availability': (el) => { const m = E.material(db, el.dataset.id); mutate(m.name + ': ' + E.AVAILABILITY[el.value].label.toLowerCase(), () => { m.availability = el.value; }); },
    'recipe-material': (el) => { const r = db.product_recipes.find((x) => x.id === el.dataset.id); mutate('Receta actualizada', () => { r.materialId = el.value; }); },
    'recipe-qty': (el) => { const r = db.product_recipes.find((x) => x.id === el.dataset.id); const v = Number(el.value); if (!(v > 0)) { toast('La cantidad tiene que ser mayor que cero.'); el.value = r.qtyPerBatch; return; } mutate('Receta actualizada', () => { r.qtyPerBatch = v; }); },
    'person-active': (el) => { const x = E.person(db, el.dataset.id); mutate(x.name + (el.checked ? ' activa' : ' inactiva'), () => { x.active = el.checked; }); },
    'cmp-set': (el) => { ui.cmp[el.dataset.key] = el.value; render(); },
    'cmp-filter': (el) => { ui.cmp.filters[el.dataset.key] = el.value; render(); },
    'monthly-set': (el) => { ui.monthly[el.dataset.key] = el.value; render(); },
    'import-replace': (el) => { ui.importState.replace = el.checked; renderImport(); },
    'inc-status': (el) => { const i = db.incidents.find((x) => x.id === el.dataset.id); mutate('Incidencia: ' + el.value.toLowerCase(), () => { db.incident_followups.push({ id: newId('f'), incidentId: i.id, at: nowStamp(), author: i.owner || 'stef', text: 'Estado: ' + el.value }); i.status = el.value; }); },
    'incidents-reviewed': (el) => { ui.incidentsReviewed[ui.day] = el.checked; renderChecklist(); },
    'tpl-select': (el) => { ui.tplSel = el.value; render(); }
  };
  function masterChange(el) {
    const [entity, f] = el.dataset.mchange.split(':');
    const row = db[ENTITIES[entity]].find((x) => x.id === el.dataset.id);
    if (!row) return;
    let value = el.value;
    if (NUMERIC.includes(f)) { value = Number(value); if (!Number.isFinite(value) || value < (f === 'batch' || f === 'coverageDays' ? 0.01 : 0)) { toast('Ese valor no es válido: tiene que ser un número ' + (f === 'batch' || f === 'coverageDays' ? 'mayor que cero.' : 'igual o mayor que cero.')); el.value = row[f]; return; } }
    if (f === 'baseMinutes') { value = parseHM(value); if (!(value > 0)) { toast('Escribí el tiempo como 2:30.'); el.value = hm(row.baseMinutes); return; } }
    if (f === 'parallel') value = value === 'si';
    if (f === 'name' && !String(value).trim()) { toast('El nombre no puede quedar vacío.'); el.value = row.name; return; }
    if ((f === 'shiftEnd' && value <= row.shiftStart) || (f === 'shiftStart' && value >= row.shiftEnd)) { toast('La salida tiene que ser posterior a la entrada.'); el.value = row[f]; return; }
    mutate((row.name || '') + ': dato actualizado', () => { row[f] = value; if (entity === 'product' && f === 'unit') db.daily_tasks.forEach((t) => { if (t.productId === row.id) t.unit = value; }); if (entity === 'material' && f === 'supplierId' && row.altSupplierId === value) row.altSupplierId = ''; });
  }

  const filterInputs = {
    fPerson: (v) => { ui.filters.person = v; }, fProduct: (v) => { ui.filters.product = v; }, fCategory: (v) => { ui.filters.category = v; }, fSupplier: (v) => { ui.filters.supplier = v; },
    masterSearch: (v) => { ui.mf.search = v; }, masterCategory: (v) => { ui.mf.category = v; }, masterFrequency: (v) => { ui.mf.frequency = v; }, masterValidation: (v) => { ui.mf.validation = v; }, masterOnlyAlerts: (v, el) => { ui.mf.onlyAlerts = el.checked; },
    ordersSupplier: (v) => { ui.ordersSupplier = v; }, ordersOnlyIssues: (v, el) => { ui.ordersOnlyIssues = el.checked; },
    incSearch: (v) => { ui.incF.search = v; }, incStatus: (v) => { ui.incF.status = v; }, incSeverity: (v) => { ui.incF.severity = v; }, incType: (v) => { ui.incF.type = v; }, incFrom: (v) => { ui.incF.from = v; }, incTo: (v) => { ui.incF.to = v; }
  };
  const searchIds = ['masterSearch', 'incSearch'];

  function bind() {
    document.addEventListener('click', (e) => {
      const goBtn = e.target.closest('[data-go]'); if (goBtn) { if (goBtn.dataset.go !== ui.view) navigate({ view: goBtn.dataset.go }); return; }
      const mt = e.target.closest('[data-master-tab]'); if (mt) { ui.mTab = mt.dataset.masterTab; render(); return; }
      const el = e.target.closest('[data-action]');
      if (el && actions[el.dataset.action] && !el.disabled) { e.preventDefault(); actions[el.dataset.action](el); }
    });
    document.addEventListener('toggle', (e) => { if (e.target.matches && e.target.matches('[data-action-toggle="coverage"]')) ui.coverageOpen = e.target.open; }, true);
    document.addEventListener('change', (e) => {
      const el = e.target;
      if (el.closest('#modalForm')) { if (modal && modal.onChange) modal.onChange(byId('modalForm'), el.name); return; }
      if (el.dataset.tchange) {
        const t = E.task(db, el.dataset.id); if (!t) return;
        const f = el.dataset.tchange;
        if (f === 'date' && el.value !== t.date) { moveTo(t.id, el.value); return; }
        if (f === 'minutes' && !(parseHM(el.value) > 0)) { toast('Escribí el tiempo como en la planilla, por ejemplo 2:30.'); el.value = hm(t.minutes); return; }
        mutate(title(t) + ': cambio guardado', () => { setTaskField(t, f, el.value); }, { silent: f === 'notes' });
        return;
      }
      if (el.dataset.tplchange) {
        const { tpl, x } = findTpl(el.dataset.id); if (!x) return;
        const f = el.dataset.tplchange;
        if (f === 'minutes') { const v = parseHM(el.value); if (!(v > 0)) { toast('Escribí el tiempo como 2:30.'); el.value = hm(x.minutes); return; } mutate(tpl.name + ': tiempo actualizado', () => { x.minutes = v; x.minutesManual = true; }, { silent: true }); }
        else if (f === 'qty') { const q = E.parseQtyText(el.value); mutate(tpl.name + ': cantidad actualizada', () => { x.qty = q.qty; x.unit = q.unit || x.unit; x.qtyText = q.text; }, { silent: true }); }
        else mutate(tpl.name + ': persona actualizada', () => { x.people = el.value ? [el.value] : []; }, { silent: true });
        return;
      }
      if (el.dataset.pchange) { const p = E.product(db, el.dataset.id); const v = el.value.trim() ? parseHM(el.value) : null; if (el.value.trim() && !(v >= 0)) { toast('Escribí el tiempo como 0:30.'); return; } mutate(p.name + ': tiempos por fase', () => { p.phases[el.dataset.pchange] = v; }, { silent: true }); return; }
      if (el.dataset.mchange) { masterChange(el); return; }
      if (el.dataset.change && changes[el.dataset.change]) { changes[el.dataset.change](el); return; }
      if (filterInputs[el.id] && !searchIds.includes(el.id)) { filterInputs[el.id](el.value, el); render(); }
    });
    document.addEventListener('input', (e) => {
      const el = e.target;
      if (el.closest('#modalForm')) { if (modal && modal.onChange && el.name === 'qty') modal.onChange(byId('modalForm'), 'qty'); return; }
      if (searchIds.includes(el.id)) { filterInputs[el.id](el.value, el); VIEWS[ui.view](); return; }
      if (el.id === 'drawerQty') { const t = E.task(db, el.dataset.id); const q = Number(el.value); if (q > 0) byId('qtyPreview').innerHTML = `Con ${fmt(q)} ${esc(t.unit)} el tiempo pasa a <b>${hm(E.scaledMinutes(db, t, q))}</b> (ahora ${hm(t.minutes)}). Pulsá Enter o salí del campo para aplicar.`; return; }
      if (el.id === 'dayNotes') { const saved = (db.daily_notes.find((n) => n.date === ui.day) || {}).text || ''; if (el.value === saved) delete ui.notesDraft[ui.day]; else ui.notesDraft[ui.day] = el.value; updateNotesStatus(); return; }
      if (el.id === 'closingNotes') { ui.closingNotes[ui.day] = el.value; renderChecklist(); }
    });
    byId('importDate').addEventListener('change', (e) => { ui.importState.date = e.target.value || TODAY; ui.importState.done = null; ui.importState.replace = false; if (ui.importState.matrix) ui.importState.review = E.reviewImport(db, ui.importState.matrix, ui.importState.date); renderImport(); });
    byId('salesFile').addEventListener('change', (e) => readFile(e.target.files[0]));
    byId('warehouseFile').addEventListener('change', (e) => readWarehouseFile(e.target.files[0]));
    const zone = byId('dropZone');
    ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove('drag'); }));
    zone.addEventListener('drop', (e) => readFile(e.dataTransfer.files[0]));
    for (const main of [byId('calBody'), byId('dayBody')]) {
    main.addEventListener('dragstart', (e) => { const c = e.target.closest('[data-task][draggable="true"]'); if (!c) return; ui.drag = c.dataset.task; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.dataset.task); });
    main.addEventListener('dragend', () => { ui.drag = null; main.querySelectorAll('.dragging,.drop-target').forEach((x) => x.classList.remove('dragging', 'drop-target')); });
    main.addEventListener('dragover', (e) => { if (!ui.drag) return; const target = e.target.closest('[data-drop-date],.exec[data-task]'); if (!target) return; e.preventDefault(); main.querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target')); target.classList.add('drop-target'); });
    main.addEventListener('drop', (e) => {
      if (!ui.drag) return;
      e.preventDefault();
      const id = ui.drag; ui.drag = null;
      const row = e.target.closest('.exec[data-task]');
      if (row) { if (row.dataset.task !== id) moveTo(id, E.task(db, row.dataset.task).date, row.dataset.task); else render(); return; }
      const cell = e.target.closest('[data-drop-date]');
      if (!cell) return;
      const over = e.target.closest('.wcard[data-task]');
      moveTo(id, cell.dataset.dropDate, over && over.dataset.task !== id ? over.dataset.task : null);
    });
    }
    byId('modalForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!modal) return;
      const r = modal.onSubmit ? modal.onSubmit(modalValues()) : null;
      if (typeof r === 'string') { byId('modalError').textContent = r; return; }
      closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (modal) { if (modal.onCancel) modal.onCancel(); closeModal(); } else if (ui.drawerTask) actions['drawer-close'](); return; }
      if (e.key === 'Tab' && modal) {
        const f = [...byId('modalForm').querySelectorAll('button:not([disabled]),input:not([disabled]),select,textarea')].filter((x) => x.offsetParent !== null);
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !modal && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); actions.undo(); }
    });
    byId('modalBackdrop').addEventListener('mousedown', (e) => { if (e.target === byId('modalBackdrop')) { if (modal && modal.onCancel) modal.onCancel(); closeModal(); } });
    window.addEventListener('beforeunload', (e) => { if (Object.keys(ui.notesDraft).length) { e.preventDefault(); e.returnValue = ''; } });
  }

  function gateMessage(error) {
    const code = String(error?.message || '');
    if (code.includes('PLANNING_AUTH_REQUIRED')) return 'Iniciá sesión en Shoronpo y volvé a abrir Producción.';
    if (code.includes('PLANNING_MFA_REQUIRED')) return 'Completá la verificación en dos pasos desde Shoronpo y volvé a abrir Producción.';
    if (code.includes('PLANNING_FORBIDDEN')) return 'Tu cuenta no tiene acceso a Producción.';
    if (code.includes('PLANNING_LOCATION_REQUIRED')) return 'Tu usuario no tiene un obrador activo asignado.';
    if (code.includes('PLANNING_NOT_INITIALIZED')) return 'El módulo todavía no fue inicializado por un usuario con permiso de edición.';
    if (code.includes('PLANNING_CONFIG_MISSING')) return 'Falta la configuración pública de Supabase para este entorno.';
    return 'No pudimos cargar el módulo. Reintentá desde Shoronpo.';
  }

  async function boot() {
    try {
      if (!persistence) throw new Error('PLANNING_CONFIG_MISSING');
      const loaded = await persistence.initialize(db);
      useDatabase(loaded.state);
      document.body.classList.toggle('planning-readonly', !loaded.canWrite);
      bind();
      render();
      window.addEventListener('shoronpo-planning-save-error', (event) => {
        toast(event.detail?.conflict
          ? 'Otra persona guardó cambios. Recargá antes de continuar.'
          : 'No se pudieron guardar los cambios. Revisá la conexión y reintentá.');
      });
      window.ShoronpoPreview = { get db() { return db; }, ui, persistence };
    } catch (error) {
      const gate = byId('planningGate');
      byId('planningGateMessage').textContent = gateMessage(error);
      gate.hidden = false;
      console.error('Planning boot failed', { message: error?.message });
    }
  }

  void boot();
})();
