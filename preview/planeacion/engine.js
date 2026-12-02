/*
 * Shoronpo · Preview del obrador — motor de cálculo.
 * Funciones puras sobre el estado en memoria (db). Sin DOM, sin red, sin almacenamiento.
 *
 * Reglas tomadas de cómo trabaja hoy el obrador (planilla "Producciones"):
 *  - Cada fila del plan es una tarea con cantidad, personas y un tiempo de reloj (h:mm).
 *  - TOT HORAS del día = suma de los tiempos de las tareas, igual que en la planilla.
 *  - Algunas tareas corren en paralelo (caldo al fuego, máquina de fideos): ocupan su tiempo
 *    pero no impiden que la misma persona haga otras cosas.
 *  - La semana se arma desde una plantilla de temporada y el sistema avisa si la producción
 *    planificada no cubre el consumo previsto (o si sobra).
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- fechas
  const DAY = 86400000;
  const toDate = (iso) => new Date(iso + 'T12:00:00Z');
  const toIso = (d) => d.toISOString().slice(0, 10);
  const addDays = (iso, n) => toIso(new Date(toDate(iso).getTime() + n * DAY));
  const weekday = (iso) => (toDate(iso).getUTCDay() + 6) % 7; // 0 = lunes
  const mondayOf = (iso) => addDays(iso, -weekday(iso));
  const weekDates = (monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);
  const dateRange = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
  const monthStart = (iso) => iso.slice(0, 8) + '01';
  const monthEnd = (iso) => { const d = toDate(monthStart(iso)); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return toIso(d); };
  const addMonths = (iso, n) => { const d = toDate(monthStart(iso)); d.setUTCMonth(d.getUTCMonth() + n); return toIso(d); };
  const monthGrid = (iso) => dateRange(mondayOf(monthStart(iso)), addDays(mondayOf(monthEnd(iso)), 6));
  const minutesToTime = (m) => { const v = Math.max(0, Math.round(m)); return String(Math.floor(v / 60) % 24).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0'); };
  const timeToMinutes = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const hm = (m) => { const v = Math.max(0, Math.round(m || 0)); return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0'); };
  const round = (v, d = 1) => { const f = 10 ** d; return Math.round((Number(v) || 0) * f) / f; };
  const round15 = (m) => Math.max(5, Math.round(m / 15) * 15);
  const normalizeText = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  // ---------------------------------------------------------------- catálogos
  const KINDS = {
    produccion: { label: 'Producción', icon: '▣' },
    paso: { label: 'Paso', icon: '↳' },
    limpieza: { label: 'Limpieza', icon: '✧' },
    otra: { label: 'Otra tarea', icon: '•' }
  };
  const STATUSES = ['Pendiente', 'En curso', 'Hecha', 'No producida', 'Movida'];
  const AVAILABILITY = { ok: { label: 'Disponible', rank: 0 }, low: { label: 'Stock justo', rank: 1 }, missing: { label: 'Falta pedir', rank: 2 } };
  const VALIDATION = ['Borrador', 'Revisar', 'Validado'];
  const PRIORITIES = ['Alta', 'Media', 'Baja'];
  const PHASES = [['mep', 'Mise en place', false], ['coccion', 'Cocción / preparación', false], ['embolsar', 'Embolsar', false], ['abatidorEnfriar', 'Abatidor (enfriar)', true], ['envasar', 'Envasar / guardar', false], ['abatidorCongelar', 'Abatidor (congelar)', true], ['limpieza', 'Almacenar / limpieza', false]];
  const isActive = (t) => t.status !== 'No producida' && t.status !== 'Movida';
  const isOpenWork = (t) => t.status === 'Pendiente' || t.status === 'En curso';
  const isDone = (t) => t.status === 'Hecha';

  // ---------------------------------------------------------------- accesos
  const byIdIn = (list, id) => list.find((x) => x.id === id);
  const product = (db, id) => byIdIn(db.master_products, id);
  const usesMasterUnit = (db, row) => {
    const p = product(db, row.productId);
    return !p || (row.unit ? normalizeUnit(row.unit) === p.unit : !p.previousVolume);
  };
  function applyMasterUnits(db) {
    for (const p of db.master_products) {
      if (p.id === 'caldo-pollo' || normalizeUnit(p.unit) !== 'L') continue;
      p.previousVolume = { unit: p.unit, stock: p.stock, stockMin: p.stockMin, stockMax: p.stockMax, batch: p.batch, baseQty: p.baseQty };
      p.unit = 'kg';
      for (const key of ['stock', 'stockMin', 'stockMax', 'batch', 'baseQty']) p[key] = 0;
    }
    return db;
  }
  const material = (db, id) => byIdIn(db.materials, id);
  const supplier = (db, id) => byIdIn(db.suppliers, id);
  const person = (db, id) => byIdIn(db.people, id);
  const task = (db, id) => byIdIn(db.daily_tasks, id);
  const recipeOf = (db, productId) => db.product_recipes.filter((r) => r.productId === productId);

  function taskTitle(db, t) {
    if (t.kind === 'produccion' || t.kind === 'paso') {
      const p = product(db, t.productId);
      const name = p ? p.name : (t.title || 'Elaborado');
      return t.kind === 'paso' ? (t.step || 'Paso') + ' · ' + name : name;
    }
    return t.title || 'Tarea';
  }
  const qtyLabel = (t) => (t.qty !== null && t.qty !== undefined && t.qty !== '' ? (Math.round(t.qty * 100) / 100).toLocaleString('es-ES') + ' ' + (t.unit || '') : '') + (t.qtyText ? (t.qty !== null && t.qty !== undefined && t.qty !== '' ? ' · ' : '') + t.qtyText : '');

  function productSupplierIds(db, productId) {
    const ids = [];
    for (const r of recipeOf(db, productId)) { const m = material(db, r.materialId); if (m && m.supplierId && !ids.includes(m.supplierId)) ids.push(m.supplierId); }
    return ids;
  }
  function productAvailability(db, productId) {
    let worst = 'ok';
    const problems = [];
    for (const r of recipeOf(db, productId)) {
      const m = material(db, r.materialId);
      if (!m) continue;
      if (m.availability !== 'ok') problems.push(m);
      if (AVAILABILITY[m.availability].rank > AVAILABILITY[worst].rank) worst = m.availability;
    }
    return { worst, problems, missing: problems.filter((m) => m.availability === 'missing'), low: problems.filter((m) => m.availability === 'low') };
  }
  function productIssues(db, p) {
    const issues = [];
    if (!recipeOf(db, p.id).length) issues.push('Sin receta (materias primas)');
    if (!(p.batch > 0)) issues.push('Sin tanda estándar');
    if (!(p.baseMinutes > 0)) issues.push('Sin tiempo por tanda');
    if (!p.owner) issues.push('Sin responsable habitual');
    if (p.validation !== 'Validado') issues.push(p.validation === 'Revisar' ? 'Pendiente de revisar' : 'Borrador sin validar');
    return issues;
  }
  /** Tiempo total por fases (hoja TIEMPOS): activo = lo que ocupa a una persona; pasivo = abatidor. */
  function phaseTotals(p) {
    let active = 0, passive = 0;
    for (const [k, , isPassive] of PHASES) { const v = p.phases && p.phases[k]; if (v) { if (isPassive) passive += v; else active += v; } }
    return { active, passive, total: active + passive };
  }

  function taskMaterials(db, t) {
    if (t.kind !== 'produccion' || !t.productId || !(Number(t.qty) > 0)) return [];
    const p = product(db, t.productId);
    if (!p || !(p.batch > 0)) return [];
    const factor = Number(t.qty) / p.batch;
    return recipeOf(db, p.id).map((r) => { const m = material(db, r.materialId); return m ? { material: m, supplier: supplier(db, m.supplierId), qty: round(r.qtyPerBatch * factor, 1) } : null; }).filter(Boolean);
  }
  const taskSupplierIds = (db, t) => (t.kind === 'produccion' && t.productId ? productSupplierIds(db, t.productId) : []);
  function taskBlocks(db, t) {
    if (t.kind !== 'produccion' || !t.productId) return { missing: [], low: [], worst: 'ok' };
    const a = productAvailability(db, t.productId);
    return { missing: a.missing, low: a.low, worst: a.worst };
  }
  /** Al cambiar la cantidad, el tiempo se estima en proporción a la tanda de referencia (salvo que se haya fijado a mano). */
  function scaledMinutes(db, t, qty) {
    if (t.minutesManual && t.baseQty > 0) return round15(t.minutes * (qty / (t.qty || t.baseQty)));
    const p = product(db, t.productId);
    const refQty = t.baseQty > 0 ? t.baseQty : (p && (p.baseQty || p.batch)) || 0;
    const refMin = t.baseMinutes > 0 ? t.baseMinutes : (p && p.baseMinutes) || t.minutes || 60;
    return refQty > 0 && qty > 0 ? round15(refMin * (qty / refQty)) : t.minutes;
  }
  /** Cantidad muy por encima de lo habitual: probable error de tipeo (ej. "7600 uds" en lugar de 760). */
  function qtyWarning(db, t) {
    const p = product(db, t.productId);
    if (!p || t.kind !== 'produccion' || !(Number(t.qty) > 0)) return '';
    const ref = Math.max(p.batch || 0, p.baseQty || 0);
    return ref && Number(t.qty) > ref * 4 ? 'Cantidad inusual: ' + Math.round(Number(t.qty) / ref) + ' veces lo habitual (' + ref + ' ' + p.unit + '). ¿Error de tipeo?' : '';
  }
  const isParallel = (db, t) => (t.parallel !== undefined && t.parallel !== null ? Boolean(t.parallel) : Boolean(t.kind === 'produccion' && (product(db, t.productId) || {}).parallel));

  // ---------------------------------------------------------------- personas y capacidad
  const worksOn = (x, date) => x.active !== false && (x.days || []).includes(weekday(date));
  const peopleOn = (db, date) => db.people.filter((x) => worksOn(x, date));
  const shiftMinutes = (x) => timeToMinutes(x.shiftEnd) - timeToMinutes(x.shiftStart);
  const capacityOf = (db, date) => peopleOn(db, date).reduce((s, x) => s + shiftMinutes(x), 0);
  const isWorkday = (db, date) => capacityOf(db, date) > 0;
  const sortTasks = (list) => list.slice().sort((a, b) => a.order - b.order);
  const tasksOn = (db, date) => sortTasks(db.daily_tasks.filter((t) => t.date === date));
  const tasksInRange = (db, from, to) => db.daily_tasks.filter((t) => t.date >= from && t.date <= to);
  const weekTasks = (db, monday) => tasksInRange(db, monday, addDays(monday, 6));
  const taskPeople = (db, t) => (t.people || []).includes('ALL') ? peopleOn(db, t.date).map((x) => x.id) : (t.people || []);

  // ---------------------------------------------------------------- horario del día
  /**
   * Horario sugerido: las tareas con hora fija van a esa hora; el resto, en el orden del día,
   * empieza cuando todas sus personas están libres y dentro de su turno. Las tareas en paralelo
   * (caldo al fuego, máquina de fideos) no bloquean a la persona para lo siguiente.
   * TOT HORAS = suma de tiempos de reloj, como en la planilla.
   */
  function scheduleDay(db, date) {
    const staff = peopleOn(db, date);
    const free = new Map(staff.map((x) => [x.id, timeToMinutes(x.shiftStart)]));
    const load = new Map(staff.map((x) => [x.id, { active: 0, parallel: 0, shift: shiftMinutes(x) }]));
    const dayStart = staff.length ? Math.min(...staff.map((x) => timeToMinutes(x.shiftStart))) : timeToMinutes(db.settings.dayStart);
    const dayEnd = staff.length ? Math.max(...staff.map((x) => timeToMinutes(x.shiftEnd))) : timeToMinutes(db.settings.dayEnd);
    const tasks = tasksOn(db, date).filter(isActive);
    const ordered = tasks.filter((t) => t.fixedStart).sort((a, b) => timeToMinutes(a.fixedStart) - timeToMinutes(b.fixedStart)).concat(tasks.filter((t) => !t.fixedStart));
    const byTask = new Map();
    let totalMinutes = 0;
    for (const t of ordered) {
      const minutes = Math.max(5, Number(t.minutes) || 30);
      totalMinutes += minutes;
      const ids = taskPeople(db, t);
      const parallel = isParallel(db, t);
      const warnings = [];
      const offShift = ids.filter((id) => !free.has(id));
      if (!ids.length) warnings.push('Sin persona asignada');
      if (offShift.length) warnings.push(offShift.map((id) => (person(db, id) || { name: id }).name).join(', ') + ' no tiene turno en el obrador este día');
      const onShift = ids.filter((id) => free.has(id));
      let start = t.fixedStart ? timeToMinutes(t.fixedStart) : Math.max(dayStart, ...onShift.map((id) => free.get(id)));
      if (t.fixedStart && onShift.some((id) => free.get(id) > start)) warnings.push('A esa hora la persona sigue con otra tarea');
      const end = start + minutes;
      for (const id of onShift) {
        const x = person(db, id);
        if (end > timeToMinutes(x.shiftEnd) && !parallel) warnings.push('Termina después del turno de ' + x.name + ' (' + x.shiftEnd + ')');
        const l = load.get(id);
        if (parallel) { l.parallel += minutes; free.set(id, Math.max(free.get(id), start + 15)); }
        else { l.active += minutes; free.set(id, end); }
      }
      const qw = qtyWarning(db, t);
      if (qw && isOpenWork(t)) warnings.push(qw);
      const blocks = taskBlocks(db, t);
      if (blocks.missing.length && isOpenWork(t)) warnings.push('Falta pedir: ' + blocks.missing.map((m) => m.name).join(', '));
      byTask.set(t.id, { start, end, startTime: minutesToTime(start), endTime: minutesToTime(end), minutes, people: ids, parallel, warnings: [...new Set(warnings)] });
    }
    const capacity = staff.reduce((s, x) => s + shiftMinutes(x), 0);
    const activeMinutes = [...load.values()].reduce((s, l) => s + l.active, 0);
    const over = [...load.entries()].filter(([, l]) => l.active > l.shift).map(([id]) => id);
    const conflicts = [...byTask.entries()].filter(([, r]) => r.warnings.some((w) => !w.startsWith('Falta pedir'))).map(([id]) => id);
    const ends = [...byTask.values()].map((r) => r.end);
    return {
      date, byTask, staff, load, dayStart, dayEnd, capacity, totalMinutes, activeMinutes,
      pct: capacity ? Math.round((activeMinutes / capacity) * 100) : (activeMinutes ? 999 : 0),
      lastEnd: ends.length ? Math.max(...ends) : dayStart, overPeople: over, conflicts,
      overloaded: over.length > 0 || conflicts.length > 0, closedDay: capacity === 0
    };
  }
  function dayProgress(db, date) {
    const ts = db.daily_tasks.filter((t) => t.date === date && isActive(t));
    const done = ts.filter(isDone).length;
    return { done, total: ts.length, pct: ts.length ? Math.round((done / ts.length) * 100) : 0 };
  }

  // ---------------------------------------------------------------- plantillas
  /** Crea las tareas de una semana a partir de una plantilla de temporada (lunes a viernes). */
  function applyTemplate(db, monday, templateId, nextId) {
    const tpl = db.templates.find((x) => x.id === templateId);
    if (!tpl) return [];
    return tpl.tasks.map((x) => {
      const p = product(db, x.productId);
      const needsWeight = x.kind === 'produccion' && p?.previousVolume && !usesMasterUnit(db, x);
      return {
        id: nextId(), date: addDays(monday, x.day), order: x.order, kind: x.kind, productId: x.productId || null, step: x.step || '', title: x.title || '',
        qty: needsWeight ? null : x.qty, unit: needsWeight ? p.unit : x.unit || (p ? p.unit : ''), qtyText: needsWeight ? '' : x.qtyText || '', people: x.people.slice(), minutes: x.minutes, minutesManual: x.minutesManual,
        baseQty: needsWeight ? null : x.qty, baseMinutes: x.minutes, parallel: null, fixedStart: '', status: 'Pendiente', notes: needsWeight ? 'Ingresá la cantidad en kg.' : '', actualQty: null, source: 'plantilla:' + templateId
      };
    });
  }

  // ---------------------------------------------------------------- consumo, pedidos de restaurantes y previsión
  function salesRows(db, f = {}) {
    return db.daily_sales_rows.filter((r) => {
      if (!usesMasterUnit(db, r)) return false;
      if (f.from && r.date < f.from) return false;
      if (f.to && r.date > f.to) return false;
      if (f.dates && !f.dates.includes(r.date)) return false;
      if (f.client && r.client !== f.client) return false;
      if (f.productId && r.productId !== f.productId) return false;
      if (f.category) { const p = product(db, r.productId); if (!p || p.category !== f.category) return false; }
      return true;
    });
  }
  function warehouseMovements(db, productId) {
    return (db.warehouse_movements || []).filter((m) => !productId || m.productId === productId);
  }
  function warehouseStock(db, productId) {
    const p = product(db, productId);
    return round((Number(p && p.stock) || 0) + warehouseMovements(db, productId).filter((m) => usesMasterUnit(db, m)).reduce((sum, m) => sum + Number(m.qty || 0), 0), 4);
  }
  function reservedQty(db, productId, from, to) {
    const active = new Set((db.daily_sales_imports || []).filter((i) => (i.status || 'loaded') === 'loaded' && (!from || i.date >= from) && (!to || i.date <= to)).map((i) => i.id));
    return round((db.daily_sales_rows || []).filter((r) => active.has(r.importId) && (!productId || r.productId === productId) && usesMasterUnit(db, r)).reduce((sum, r) => sum + Number(r.qty || 0), 0), 4);
  }
  const sumQty = (rows) => rows.reduce((s, r) => s + r.qty, 0);
  /** Consumo diario esperado: media de los pedidos de los restaurantes de las últimas 4 semanas; si no hay, consumo mensual de invierno / 21,7 días. */
  function dailyConsumption(db, productId, monday) {
    const from = addDays(monday, -28), to = addDays(monday, -1);
    const days = new Set(db.daily_sales_imports.filter((x) => x.date >= from && x.date <= to).map((x) => x.date));
    if (days.size) return sumQty(salesRows(db, { productId, from, to })) / 20;
    if (product(db, productId)?.previousVolume) return 0;
    const m = db.monthly_consumption.find((x) => x.productId === productId);
    const winter = m && (m.months['Media invierno'] || m.months.noviembre);
    return winter ? winter / 21.7 : 0;
  }
  const plannedQty = (db, productId, from, to) => tasksInRange(db, from, to).filter((t) => t.kind === 'produccion' && t.productId === productId && isActive(t) && Number(t.qty) > 0 && usesMasterUnit(db, t)).reduce((s, t) => s + Number(t.qty), 0);

  /**
   * Cobertura de la semana por elaborado:
   * objetivo = consumo diario × días de cobertura (5 laborables por semana) + stock mínimo
   * disponible = stock actual + producción planificada en la semana
   * Falta si disponible < objetivo; Sobra si supera el objetivo más una tanda.
   */
  function coverage(db, monday) {
    const to = addDays(monday, 6);
    return db.master_products.map((p) => {
      const daily = dailyConsumption(db, p.id, monday);
      const workdaysCovered = Math.round((p.coverageDays || 7) * 5 / 7);
      const target = Math.round(daily * workdaysCovered + (p.stockMin || 0));
      const planned = plannedQty(db, p.id, monday, to);
      const stock = warehouseStock(db, p.id);
      const reserved = reservedQty(db, p.id, monday, to);
      const available = Math.round(stock - reserved + planned);
      const diff = available - target;
      const measurable = daily > 0 && !['masas'].includes(p.unit) && !p.noForecast;
      let state = 'ok';
      if (!measurable) state = 'na';
      else if (diff < -Math.max(1, target * 0.05)) state = 'falta';
      else if (diff > (p.batch || 0) + target * 0.25) state = 'sobra';
      const suggestion = state === 'falta' && p.batch > 0 ? Math.ceil(-diff / p.batch) * p.batch : 0;
      return { product: p, daily: round(daily, 1), workdaysCovered, target, planned, stock, reserved, available, diff, state, suggestion };
    }).sort((a, b) => ({ falta: 0, sobra: 1, ok: 2, na: 3 }[a.state] - { falta: 0, sobra: 1, ok: 2, na: 3 }[b.state]) || a.diff - b.diff);
  }

  // ---------------------------------------------------------------- pedidos a proveedores
  /** Materias primas que necesita la producción pendiente, por proveedor y por día de entrega (el día que se produce). */
  function supplierOrders(db, from, to) {
    const out = new Map(db.suppliers.map((s) => [s.id, { supplier: s, days: new Map(), needsOrder: false }]));
    for (const t of tasksInRange(db, from, to)) {
      if (t.kind !== 'produccion' || !isOpenWork(t)) continue;
      for (const row of taskMaterials(db, t)) {
        const g = out.get(row.material.supplierId);
        if (!g) continue;
        if (!g.days.has(t.date)) g.days.set(t.date, new Map());
        const day = g.days.get(t.date);
        const e = day.get(row.material.id) || { material: row.material, qty: 0, products: new Set() };
        e.qty += row.qty; e.products.add(taskTitle(db, t));
        day.set(row.material.id, e);
        if (row.material.availability !== 'ok') g.needsOrder = true;
      }
    }
    return [...out.values()].map((g) => ({
      supplier: g.supplier, needsOrder: g.needsOrder,
      days: [...g.days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, items]) => ({ date, items: [...items.values()].map((i) => ({ ...i, qty: round(i.qty, 1), products: [...i.products] })) }))
    }));
  }

  // ---------------------------------------------------------------- comparaciones
  const COMPARE_MODES = {
    sameDay: 'Este día vs. el mismo día de la semana anterior',
    week: 'Semana vs. semana anterior',
    avgDay: 'Día vs. media de los 4 mismos días anteriores',
    custom: 'Dos días o semanas a elección'
  };
  function compare(db, o) {
    const f = o.filters || {};
    const name = (id) => (product(db, id) || { name: id }).name;
    const group = (rows) => { const m = new Map(); for (const r of rows) m.set(r.productId, (m.get(r.productId) || 0) + r.qty); return m; };
    let A, B, labelA, labelB, divA = 1;
    if (o.mode === 'sameDay') { B = { dates: [o.date] }; A = { dates: [addDays(o.date, -7)] }; labelA = addDays(o.date, -7); labelB = o.date; }
    else if (o.mode === 'week') { const w = mondayOf(o.date); B = { from: w, to: addDays(w, 6) }; A = { from: addDays(w, -7), to: addDays(w, -1) }; labelA = 'week:' + addDays(w, -7); labelB = 'week:' + w; }
    else if (o.mode === 'avgDay') { const ds = [1, 2, 3, 4].map((i) => addDays(o.date, -7 * i)); B = { dates: [o.date] }; A = { dates: ds }; divA = ds.length; labelA = 'avg:' + ds.join(','); labelB = o.date; }
    else {
      const isWeek = o.customUnit === 'week';
      A = isWeek ? { from: mondayOf(o.customA), to: addDays(mondayOf(o.customA), 6) } : { dates: [o.customA] };
      B = isWeek ? { from: mondayOf(o.customB), to: addDays(mondayOf(o.customB), 6) } : { dates: [o.customB] };
      labelA = isWeek ? 'week:' + mondayOf(o.customA) : o.customA; labelB = isWeek ? 'week:' + mondayOf(o.customB) : o.customB;
    }
    const mA = group(salesRows(db, { ...f, ...A })), mB = group(salesRows(db, { ...f, ...B }));
    const rows = [...new Set([...mA.keys(), ...mB.keys()])].map((k) => {
      const a = round((mA.get(k) || 0) / divA, 1), b = round(mB.get(k) || 0, 1), diff = round(b - a, 1);
      const pct = a ? round((diff / a) * 100, 1) : (b ? null : 0);
      return { key: k, label: name(k), unit: (product(db, k) || {}).unit || '', a, b, diff, pct, anomaly: (a === 0 && b > 0) || (pct !== null && Math.abs(pct) >= 40 && Math.max(a, b) >= 5) };
    }).sort((x, y) => Math.abs(y.pct || 0) - Math.abs(x.pct || 0));
    const movers = rows.filter((r) => r.diff !== 0 && r.pct !== null);
    return {
      labelA, labelB, rows, anomalies: rows.filter((r) => r.anomaly),
      increases: movers.filter((r) => r.diff > 0).sort((a, b) => b.pct - a.pct).slice(0, 3),
      decreases: movers.filter((r) => r.diff < 0).sort((a, b) => a.pct - b.pct).slice(0, 3)
    };
  }
  /** Consumo mensual (hoja CANTIDADES): compara dos columnas por elaborado. */
  function monthlyCompare(db, colA, colB, category) {
    return db.monthly_consumption.map((m) => {
      const p = product(db, m.productId);
      if (!p || (category && p.category !== category)) return null;
      const a = m.months[colA], b = m.months[colB];
      if (a === null || a === undefined || b === null || b === undefined) return { product: p, a, b, diff: null, pct: null, notes: m.notes || [] };
      const diff = round(b - a, 1);
      return { product: p, a, b, diff, pct: a ? round((diff / a) * 100, 1) : null, notes: m.notes || [] };
    }).filter(Boolean);
  }

  // ---------------------------------------------------------------- importación de pedidos diarios
  const HEADER_SYNONYMS = {
    client: ['restaurante', 'local', 'cliente', 'tienda', 'client', 'customer', 'destino'],
    product: ['producto', 'productos', 'articulo', 'elaborado', 'product', 'item', 'descripcion', 'referencia'],
    unit: ['unidad', 'ud', 'unit', 'medida', 'formato'],
    qty: ['cantidad', 'cant', 'qty', 'quantity', 'unidades', 'total', 'uds'],
    sent: ['enviado', 'despachado', 'servido', 'sent'],
    sourceDate: ['fecha', 'fecha envio', 'fecha de envio', 'sent date']
  };
  const FIELD_LABELS = { client: 'Restaurante', product: 'Producto', unit: 'Unidad', qty: 'Cantidad' };
  function detectColumns(header) {
    const map = {}, recognized = [];
    header.forEach((cell, i) => {
      const n = normalizeText(cell);
      for (const [field, words] of Object.entries(HEADER_SYNONYMS)) if (map[field] === undefined && words.includes(n)) { map[field] = i; recognized.push({ field, label: FIELD_LABELS[field], column: String(cell).trim() }); break; }
    });
    return { map, recognized, missing: ['client', 'product', 'qty'].filter((f) => map[f] === undefined).map((f) => FIELD_LABELS[f]) };
  }
  function parseQuantity(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    let s = String(value ?? '').trim().replace(/\s/g, '');
    if (!s) return NaN;
    const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c > -1 && d > -1) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (c > -1) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  /** Lee una cantidad escrita como en la planilla: "35kg", "100Lt", "650uds". Texto libre ("4F 1G", "según pedido") queda como texto. */
  function parseQtyText(text) {
    const m = String(text || '').trim().match(/^(\d+(?:[.,]\d+)?)\s*(l|lt|lts|litros|kg|kgs|g|uds|ud|unidades)?\.?$/i);
    if (!m) return { qty: null, unit: '', text: String(text || '').trim() };
    const u = (m[2] || '').toLowerCase();
    return { qty: Number(m[1].replace(',', '.')), unit: { l: 'L', lt: 'L', lts: 'L', litros: 'L', kg: 'kg', kgs: 'kg', g: 'g', uds: 'uds', ud: 'uds', unidades: 'uds' }[u] || '', text: '' };
  }
  function normalizeUnit(v) {
    const n = normalizeText(v).replace(/\s/g, '');
    if (!n) return '';
    if (['u', 'ud', 'uds', 'unidad', 'unidades', 'un', 'uni'].includes(n)) return 'uds';
    if (['l', 'lt', 'lts', 'litro', 'litros'].includes(n)) return 'L';
    if (['kg', 'kilo', 'kilos', 'kgs'].includes(n)) return 'kg';
    if (['rac', 'racion', 'raciones'].includes(n)) return 'raciones';
    return String(v).trim();
  }
  function parseCsv(text) {
    const clean = String(text || '').replace(/^﻿/, '');
    const first = clean.split(/\r?\n/)[0] || '';
    const delimiter = [';', '\t', ','].map((x) => [x, first.split(x).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (q) { if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === delimiter) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && clean[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }
  function matchProduct(db, name) {
    const n = normalizeText(name);
    return n ? db.master_products.find((p) => normalizeText(p.name) === n || (p.aliases || []).some((a) => normalizeText(a) === n)) || null : null;
  }
  function reviewWarehouseImport(db, matrix) {
    const required = ['producto', 'total', 'unidad'];
    const headers = matrix.map((row) => row.map(normalizeText));
    const headerIndex = headers.findIndex((row) => required.every((name) => row.includes(name)));
    if (headerIndex < 0) return { error: 'El Excel debe incluir las columnas Producto, Total y Unidad.' };
    const [nameCol, totalCol, unitCol] = required.map((name) => headers[headerIndex].indexOf(name));
    const rows = [];
    const byProduct = new Map();
    for (let i = headerIndex + 1; i < matrix.length; i++) {
      const cells = matrix[i];
      const name = String(cells[nameCol] ?? '').trim();
      if (!name && [cells[totalCol], cells[unitCol]].every((cell) => String(cell ?? '').trim() === '')) continue;
      const p = matchProduct(db, name);
      const unit = normalizeUnit(cells[unitCol]);
      const qty = parseQuantity(cells[totalCol]);
      const row = { line: i + 1, name: p?.name || name, productId: p?.id, qty, unit, problem: '' };
      if (!p) row.problem = name ? 'Producto desconocido.' : 'Falta el nombre del producto.';
      else if (!unit || unit !== p.unit) row.problem = 'La unidad del Maestro es ' + p.unit + '.';
      else if (!Number.isFinite(qty) || qty < 0) row.problem = 'El total debe ser un número mayor o igual a cero.';
      if (p) {
        const previous = byProduct.get(p.id);
        if (previous) row.problem = previous.problem = 'El producto aparece más de una vez. Dejá un único total.';
        else byProduct.set(p.id, row);
        row.current = warehouseStock(db, p.id);
        row.delta = round(qty - row.current, 4);
      }
      rows.push(row);
    }
    if (!rows.length) return { error: 'La hoja tiene encabezados, pero no contiene saldos de almacén.' };
    return { rows, valid: rows.filter((row) => !row.problem) };
  }
  function matchClient(db, name) {
    const raw = String(name || '').trim(), n = normalizeText(raw);
    if (!n) return '';
    if (n.includes('sants')) return db.restaurants.find((x) => normalizeText(x) === 'sants') || 'Sants';
    if (n === 'shoronpo' || n.includes('gracia') || n.includes('rizal')) return db.restaurants.find((x) => normalizeText(x) === 'rizal') || 'Rizal';
    return db.restaurants.find((x) => normalizeText(x) === n) || raw;
  }
  function reviewImport(db, matrix, date) {
    const out = { columns: null, rows: [], valid: [], invalid: [], duplicates: [], ignored: [], previousImport: null, dayAlreadyLoaded: false };
    if (!matrix.length) return { ...out, error: 'El archivo está vacío.' };
    const headerIndex = matrix.findIndex((row) => detectColumns(row).missing.length === 0);
    if (headerIndex < 0) return { ...out, error: 'No encontramos una fila con las columnas Restaurante/Cliente, Producto/Descripción y Cantidad.' };
    out.columns = detectColumns(matrix[headerIndex]);
    out.columns.headerRow = headerIndex + 1;
    if (out.columns.missing.length) return { ...out, error: 'No encontramos la columna ' + out.columns.missing.join(' ni la columna ') + '. La primera fila debe tener los títulos (Restaurante, Producto, Unidad, Cantidad).' };
    const { map } = out.columns, seen = new Map();
    matrix.slice(headerIndex + 1).forEach((cells, i) => {
      const line = headerIndex + i + 2, p = matchProduct(db, cells[map.product]), qty = parseQuantity(cells[map.qty]);
      const clientRaw = String(cells[map.client] ?? '').trim();
      const client = matchClient(db, clientRaw);
      const rawUnit = map.unit === undefined ? '' : cells[map.unit];
      const unit = p?.id === 'shoyu' && normalizeText(rawUnit) === 'lt 1 kg' ? 'kg' : normalizeUnit(rawUnit) || (p ? p.unit : '');
      const row = { line, client, sourceDate: map.sourceDate === undefined ? '' : String(cells[map.sourceDate] ?? '').trim(), productRaw: String(cells[map.product] ?? '').trim(), productId: p ? p.id : null, productName: p ? p.name : String(cells[map.product] ?? '').trim(), unit, qtyRaw: String(cells[map.qty] ?? ''), qty, state: 'ok', problem: '' };
      const sent = map.sent === undefined ? '' : normalizeText(cells[map.sent]);
      if (map.sent !== undefined && !['si', 'yes', 'true', '1'].includes(sent)) { row.state = 'ignored'; row.problem = 'La línea figura como no enviada.'; }
      else if (!clientRaw) { row.state = 'invalid'; row.problem = 'Falta el restaurante.'; }
      else if (!row.productRaw) { row.state = 'invalid'; row.problem = 'Falta el producto.'; }
      else if (!p) { row.state = 'invalid'; row.problem = 'El producto no existe en el Maestro. Revisá el nombre o añadilo primero.'; }
      else if (Number.isNaN(qty)) { row.state = 'invalid'; row.problem = 'La cantidad no es un número (' + (row.qtyRaw || 'vacía') + ').'; }
      else if (qty <= 0) { row.state = 'invalid'; row.problem = 'La cantidad debe ser mayor que cero.'; }
      else if (unit !== p.unit) { row.state = 'invalid'; row.problem = 'La unidad "' + unit + '" no coincide con la del elaborado (' + p.unit + ').'; }
      if (row.state === 'ok') {
        const k = normalizeText(client) + '|' + p.id + '|' + unit;
        if (seen.has(k)) {
          const first = seen.get(k);
          first.qty = round(first.qty + qty, 4);
          row.state = 'duplicate'; row.problem = 'Lote sumado a la fila ' + first.line + '.';
        } else seen.set(k, row);
      }
      out.rows.push(row);
    });
    out.valid = out.rows.filter((r) => r.state === 'ok');
    out.invalid = out.rows.filter((r) => r.state === 'invalid');
    out.duplicates = out.rows.filter((r) => r.state === 'duplicate');
    out.ignored = out.rows.filter((r) => r.state === 'ignored');
    out.previousImport = db.daily_sales_imports.find((x) => x.date === date) || null;
    out.dayAlreadyLoaded = Boolean(out.previousImport);
    return out;
  }

  // ---------------------------------------------------------------- incidencias y cierre
  const taskIncidents = (db, taskId) => db.incidents.filter((i) => i.taskId === taskId);
  function dayIncidents(db, date) { const ids = new Set(db.daily_tasks.filter((t) => t.date === date).map((t) => t.id)); return db.incidents.filter((i) => ids.has(i.taskId)); }
  function closureSummary(db, date) {
    const tasks = tasksOn(db, date);
    const production = tasks.filter((t) => t.kind === 'produccion');
    const measurable = production.filter((t) => Number(t.qty) > 0 && t.status !== 'No producida' && t.status !== 'Movida');
    const finished = production.filter(isDone);
    const plannedMinutes = tasks.filter(isActive).reduce((s, t) => s + (Number(t.minutes) || 0), 0);
    const doneMinutes = tasks.filter(isDone).reduce((s, t) => s + (Number(t.minutes) || 0), 0);
    return {
      tasks, production, plannedMinutes, doneMinutes, pct: plannedMinutes ? Math.round((doneMinutes / plannedMinutes) * 100) : 0,
      pending: tasks.filter(isOpenWork), pendingOnly: tasks.filter((t) => t.status === 'Pendiente'), inProgress: tasks.filter((t) => t.status === 'En curso'),
      notProduced: tasks.filter((t) => t.status === 'No producida'), moved: tasks.filter((t) => t.status === 'Movida'),
      missingActual: finished.filter((t) => Number(t.qty) > 0 && (t.actualQty === null || t.actualQty === undefined)),
      deviations: finished.filter((t) => Number(t.qty) > 0 && t.actualQty !== null && t.actualQty !== undefined && t.actualQty !== Number(t.qty)).map((t) => ({ task: t, diff: round(t.actualQty - t.qty, 1), pct: round(((t.actualQty - t.qty) / t.qty) * 100, 1) })),
      measurable, incidents: dayIncidents(db, date), openIncidents: dayIncidents(db, date).filter((i) => i.status !== 'Resuelta')
    };
  }
  function closureChecks(db, date, ctx) {
    const s = closureSummary(db, date);
    const unreviewed = s.openIncidents.filter((i) => !db.incident_followups.some((f) => f.incidentId === i.id && f.at.slice(0, 10) === date));
    return [
      { id: 'states', label: 'Todas las tareas tienen estado final', ok: s.pending.length === 0, detail: s.pending.length ? s.pending.length + ' tarea(s) siguen pendientes o en curso. Marcalas como Hecha, No producida o pasalas a otro día.' : 'Nada quedó pendiente ni en curso.' },
      { id: 'actual', label: 'Cantidades realizadas anotadas', ok: s.missingActual.length === 0, detail: s.missingActual.length ? 'Falta anotar lo realizado en ' + s.missingActual.map((t) => taskTitle(db, t)).join(', ') + '.' : 'Las producciones hechas tienen cantidad real.' },
      { id: 'incidents', label: 'Incidencias revisadas', ok: unreviewed.length === 0 || Boolean(ctx.incidentsReviewed), detail: unreviewed.length ? unreviewed.length + ' incidencia(s) abiertas sin seguimiento hoy.' : 'Las incidencias abiertas tienen seguimiento.' },
      { id: 'notes', label: 'Notas de cierre (sobrantes y avisos)', ok: !ctx.notesDirty && String(ctx.closingNotes || '').trim().length > 0, detail: ctx.notesDirty ? 'Hay notas del día sin guardar.' : String(ctx.closingNotes || '').trim() ? 'Notas escritas.' : 'Anotá qué sobró (ej. "Quedaron 93 uds de huevos y 20 L de caldo") y qué pedir.' }
    ];
  }
  const nextWorkday = (db, date) => { let d = addDays(date, 1); for (let i = 0; i < 7 && !isWorkday(db, d); i++) d = addDays(d, 1); return d; };

  root.PlanEngine = {
    addDays, weekday, mondayOf, weekDates, daysBetween, dateRange, monthStart, monthEnd, addMonths, monthGrid, minutesToTime, timeToMinutes, hm, round, round15, normalizeText,
    KINDS, STATUSES, AVAILABILITY, VALIDATION, PRIORITIES, PHASES, COMPARE_MODES, FIELD_LABELS, isActive, isOpenWork, isDone,
    product, material, supplier, person, task, recipeOf, taskTitle, qtyLabel, productSupplierIds, productAvailability, productIssues, phaseTotals,
    taskMaterials, taskSupplierIds, taskBlocks, scaledMinutes, qtyWarning, isParallel, worksOn, peopleOn, shiftMinutes, capacityOf, isWorkday, sortTasks, tasksOn, tasksInRange, weekTasks, taskPeople,
    scheduleDay, dayProgress, applyTemplate, salesRows, warehouseMovements, warehouseStock, reservedQty, dailyConsumption, plannedQty, coverage, supplierOrders, compare, monthlyCompare,
    detectColumns, parseQuantity, parseQtyText, normalizeUnit, parseCsv, matchProduct, matchClient, reviewImport, reviewWarehouseImport, applyMasterUnits, usesMasterUnit,
    taskIncidents, dayIncidents, closureSummary, closureChecks, nextWorkday
  };
})(typeof window !== 'undefined' ? window : globalThis);
