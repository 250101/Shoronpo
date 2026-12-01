/*
 * Shoronpo · Preview del obrador — estado inicial en memoria.
 *
 * REAL (del Excel "Producciones Definitivo A"): elaborados, tandas, tiempos por fase, consumo
 * mensual, plantillas de temporada (Verano, Invierno A, Invierno B), semanas de noviembre,
 * personas, proveedores y lo que se les pide.
 * EJEMPLO (no está en el Excel, hay que confirmarlo): turnos en el obrador, stock actual,
 * cantidades de receta por tanda, disponibilidad de materias primas y pedidos diarios de
 * cada restaurante. Todo vive en memoria; al recargar vuelve este estado.
 */
(function (root) {
  'use strict';
  const E = root.PlanEngine;
  const X = root.ShoronpoExcel;

  function createSeed() {
    let lastId = 0;
    const id = (prefix) => prefix + '-' + (++lastId);
    const TODAY = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    let seed = 20261123;
    const random = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

    const db = {
      meta: { kind: 'preview', source: 'Planificación Obrador Shoronpo — Producciones Definitivo A.xlsx' },
      settings: {
        today: TODAY, dayStart: '07:00', dayEnd: '17:00',
        orderDays: [0, 2, 4, 5], // lunes, miércoles, viernes y sábado
        categories: ['Caldos', 'Proteínas', 'Verduras', 'Fideos', 'Rellenos', 'Salsas', 'Postres', 'Aceites', 'Bebidas'],
        units: ['kg', 'L', 'uds', 'masas'],
        frequencies: ['semanal', 'cada 2 semanas', 'mensual'],
        incidentTypes: ['Producción', 'Calidad', 'Cantidades', 'Pedido / proveedor', 'Equipo', 'Personal', 'Receta'],
        severities: ['Crítica', 'Alta', 'Media', 'Baja'],
        incidentStatuses: ['Abierta', 'En seguimiento', 'Resuelta']
      },
      restaurants: ['Rizal', 'Sants'],

      // ------------------------------------------------ Maestro
      people: [
        { id: 'stef', name: 'Stef', role: 'Producción y salsas', shiftStart: '08:00', shiftEnd: '16:30', days: [0, 1, 2, 3, 4], also: '', active: true },
        { id: 'moore', name: 'Moore', role: 'Proteínas y caldo', shiftStart: '07:00', shiftEnd: '15:00', days: [0, 1, 2, 3, 4], also: 'Rizal por la noche algunos días', active: true },
        { id: 'taka', name: 'Taka', role: 'Fideos y colado de caldo', shiftStart: '07:00', shiftEnd: '17:00', days: [0, 1, 2, 3, 4], also: 'Rizal o Sants por la mañana algunas semanas', active: true },
        { id: 'steven', name: 'Steven', role: 'Mise en place y envasado', shiftStart: '09:00', shiftEnd: '17:00', days: [0, 1, 2, 3, 4], also: '', active: true },
        { id: 'yoshie', name: 'Yoshie', role: 'Rellenos', shiftStart: '09:30', shiftEnd: '15:00', days: [3, 4], also: '', active: true },
        { id: 'david', name: 'David', role: 'Salsas y rellenos', shiftStart: '10:00', shiftEnd: '16:00', days: [2, 3], also: '', active: true },
        { id: 'tincho', name: 'Tincho', role: 'Ayudante (aparece en plantillas antiguas)', shiftStart: '08:00', shiftEnd: '14:00', days: [], also: '', active: false }
      ],
      suppliers: [
        { id: 'avicola', name: 'Avícola', group: 'Pollo', code: 'AV', color: '#d1394a', deliveryDays: 'Mar · Jue · Vie', contact: 'Carcasas, alitas, pollo entero, contramuslo' },
        { id: 'carnovic', name: 'Carnovic', group: 'Cerdo', code: 'CV', color: '#a2452c', deliveryDays: 'Lun · Mar · Mié', contact: 'Panceta, cabeza de lomo; pedir huesos para caldo de cerdo' },
        { id: 'cano', name: 'Cano', group: 'Huevos', code: 'CN', color: '#b7830b', deliveryDays: 'Lun', contact: 'Se pide los lunes' },
        { id: 'verduras', name: 'Verduras (proveedor a definir)', group: 'Verduras', code: 'VE', color: '#1f9157', deliveryDays: 'Mié', contact: '"Pedir verduras" los miércoles' },
        { id: 'ylla', name: 'Ylla', group: 'Harinas', code: 'YL', color: '#c9a227', deliveryDays: 'A demanda', contact: 'Harina Huracán, Espuma, Royal: revisar stock' },
        { id: 'tokyoya', name: 'Tokyo Ya', group: 'Productos japoneses', code: 'TY', color: '#7a4fd0', deliveryDays: 'A demanda', contact: 'Sésamo tostado: revisar stock' },
        { id: 'xin', name: 'Xin Yangkuang', group: 'Productos chinos', code: 'XY', color: '#c2187a', deliveryDays: 'A demanda', contact: 'Tianmianjiang, vinagre chino' },
        { id: 'cominport', name: 'Cominport', group: 'Alimentación asiática', code: 'CO', color: '#1f7fc4', deliveryDays: 'A demanda', contact: 'Mirar plantilla de pedido' },
        { id: 'makro', name: 'Makro', group: 'Varios', code: 'MK', color: '#5b6b84', deliveryDays: 'Lun · Mié · Jue', contact: 'Cajas (6 lun, 5 mié, 5 jue)' }
      ],
      materials: [
        { id: 'm-carcasas', name: 'Carcasas de pollo', unit: 'kg', supplierId: 'avicola', altSupplierId: '', availability: 'ok' },
        { id: 'm-alitas', name: 'Alitas de pollo', unit: 'kg', supplierId: 'avicola', altSupplierId: '', availability: 'ok' },
        { id: 'm-pollo-entero', name: 'Pollo entero', unit: 'kg', supplierId: 'avicola', altSupplierId: '', availability: 'ok' },
        { id: 'm-contramuslo', name: 'Contramuslo', unit: 'kg', supplierId: 'avicola', altSupplierId: '', availability: 'low' },
        { id: 'm-panceta', name: 'Panceta', unit: 'kg', supplierId: 'carnovic', altSupplierId: '', availability: 'ok' },
        { id: 'm-lomo', name: 'Cabeza de lomo', unit: 'kg', supplierId: 'carnovic', altSupplierId: '', availability: 'ok' },
        { id: 'm-huesos-cerdo', name: 'Huesos de cerdo', unit: 'kg', supplierId: 'carnovic', altSupplierId: '', availability: 'missing' },
        { id: 'm-huevos', name: 'Huevos frescos', unit: 'uds', supplierId: 'cano', altSupplierId: '', availability: 'ok' },
        { id: 'm-harina-huracan', name: 'Harina Huracán', unit: 'kg', supplierId: 'ylla', altSupplierId: '', availability: 'ok' },
        { id: 'm-sesamo', name: 'Sésamo tostado', unit: 'kg', supplierId: 'tokyoya', altSupplierId: '', availability: 'low' },
        { id: 'm-tianmianjiang', name: 'Tianmianjiang', unit: 'kg', supplierId: 'xin', altSupplierId: 'cominport', availability: 'ok' },
        { id: 'm-vinagre', name: 'Vinagre chino', unit: 'L', supplierId: 'xin', altSupplierId: '', availability: 'ok' },
        { id: 'm-shiitake', name: 'Shiitake seco', unit: 'kg', supplierId: 'cominport', altSupplierId: '', availability: 'ok' },
        { id: 'm-chalota', name: 'Chalota', unit: 'kg', supplierId: 'verduras', altSupplierId: '', availability: 'ok' },
        { id: 'm-ajo', name: 'Ajo', unit: 'kg', supplierId: 'verduras', altSupplierId: '', availability: 'ok' },
        { id: 'm-col', name: 'Col china', unit: 'kg', supplierId: 'verduras', altSupplierId: '', availability: 'ok' },
        { id: 'm-langostino', name: 'Langostino', unit: 'kg', supplierId: 'makro', altSupplierId: '', availability: 'ok' }
      ],
      master_products: [],
      product_recipes: [],
      templates: [],

      // ------------------------------------------------ Operación
      weekly_plans: [],
      daily_tasks: [],
      daily_notes: [],
      incidents: [],
      incident_followups: [],

      // ------------------------------------------------ Histórico
      monthly_consumption: [],
      daily_sales_imports: [],
      daily_sales_rows: [],
      daily_closures: [],
      warehouse_movements: []
    };

    // ---------- Elaborados (Excel: TIEMPOS, CANTIDADES y plantillas) ----------
    const allExcelTasks = Object.values(X.weeks).flat().concat(Object.values(X.templates).flat());
    const habitual = (pid) => {
      const count = {};
      for (const t of allExcelTasks) if (t.p === pid && t.k === 'produccion') for (const p of t.pp) if (p !== 'ALL') count[p] = (count[p] || 0) + 1;
      return Object.entries(count).sort((a, b) => b[1] - a[1]).map(([p]) => p).find((p) => p !== 'tincho') || '';
    };
    // Tiempo y cantidad de referencia: la mediana de lo que se carga en la planilla para ese elaborado.
    const median = (list) => { const v = list.slice().sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
    const reference = (pid, kind = 'produccion', step = '') => {
      const rows = allExcelTasks.filter((t) => t.p === pid && t.k === kind && (kind !== 'paso' || t.s === step) && t.m);
      return { minutes: median(rows.map((t) => t.m)), qty: median(rows.filter((t) => t.q > 0).map((t) => t.q)) };
    };
    for (const p of X.products) {
      const phases = X.tiempos[p.id] || null;
      const monthly = X.monthly[p.id];
      const winter = monthly ? (monthly.months['Media invierno'] || monthly.months.noviembre || 0) : 0;
      const daily = winter / 21.7;
      db.master_products.push({
        ...p, aliases: [], phases: phases ? { mep: phases.mep, coccion: phases.coccion, embolsar: phases.embolsar, abatidorEnfriar: phases.abatidorEnfriar, envasar: phases.envasar, abatidorCongelar: phases.abatidorCongelar, limpieza: phases.limpieza } : null,
        phasesBatch: phases ? phases.batchText : '',
        baseMinutes: reference(p.id).minutes || (phases ? Object.values(phases).filter((v) => typeof v === 'number').reduce((s, v) => s + v, 0) : 0),
        baseQty: reference(p.id).qty || p.batch,
        owner: habitual(p.id), validation: phases && monthly ? 'Validado' : 'Revisar',
        noForecast: ['fideos', 'te', 'fresa'].includes(p.id),
        // EJEMPLO: stock actual entre el 40% y el 110% de lo que debería cubrir, sin pasar el stock máximo.
        stock: daily ? Math.round(Math.min(p.stockMax > 0 ? p.stockMax : Infinity, (daily * (p.coverageDays || 7) * 5 / 7 + (p.stockMin || 0)) * (0.4 + random() * 0.7))) : 0,
        notes: monthly ? monthly.notes.join(' · ') : ''
      });
      if (monthly) db.monthly_consumption.push({ productId: p.id, months: monthly.months, notes: monthly.notes, unitNote: monthly.unitNote || '' });
    }
    // Unidad operativa confirmada por el obrador. El Excel histórico puede conservar litros.
    const kgProducts = new Set(['rayu', 'abura', 'abura-veggie']);
    for (const p of db.master_products) if (kgProducts.has(p.id)) p.unit = 'kg';
    const operationalProducts = [
      { id: 'fideo-fino', name: 'Fideo fino', category: 'Fideos', unit: 'raciones' },
      { id: 'fideo-grueso', name: 'Fideo grueso', category: 'Fideos', unit: 'raciones' },
      { id: 'pollo-banbanji', name: 'Pollo Banbanji', category: 'Proteínas', unit: 'kg' },
      { id: 'soboro', name: 'Soboro', category: 'Proteínas', unit: 'kg' },
      { id: 'comida-personal', name: 'Comida personal', category: 'Otros', unit: 'kg' },
      { id: 'paitan', name: 'Paitan', category: 'Caldos', unit: 'L' }
    ];
    for (const p of operationalProducts) db.master_products.push({ ...p, aliases: [], phases: null, phasesBatch: '', baseMinutes: 0, baseQty: 0, owner: '', validation: 'Revisar', noForecast: false, stock: 0, stockMin: 0, stockMax: 0, coverageDays: 7, batch: 0, notes: 'Añadido desde los archivos operativos reales.' });
    if (!db.settings.units.includes('raciones')) db.settings.units.push('raciones');
    if (!db.settings.categories.includes('Otros')) db.settings.categories.push('Otros');
    const aliases = {
      'shoyu': ['shoyu'], 'salsa-sesamo': ['sesamo', 'salsa sesamo', 'salsa sesame sauce'],
      'huevos': ['huevos', 'huevo ramen'], 'karaage': ['karaage'],
      'carne-shoronpo': ['carne shoronpo', 'c shoronpo'],
      'chashu-pollo': ['chahsu de pollo', 'chashu pollo'],
      'tantanmen': ['t frio', 'tantanmen frio'], 'caldo-pollo': ['caldo pollo', 'caldo'],
      'abura-veggie': ['salsa abura dare veggi'], 'salsa-chashu': ['salsa de chashu'],
      'especias-rayu': ['especies rayu'], 'te': ['tea']
    };
    for (const [pid, list] of Object.entries(aliases)) { const p = E.product(db, pid); if (p) p.aliases = list; }

    // EJEMPLO: recetas por tanda (deducidas de la hoja PEDIDOS; validar con el escandallo de tSpoonLab).
    const recipes = {
      'caldo-pollo': [['m-carcasas', 70], ['m-alitas', 25], ['m-pollo-entero', 12]],
      'karaage': [['m-contramuslo', 42]],
      'chashu-pollo': [['m-contramuslo', 15]],
      'chashu-cerdo': [['m-lomo', 40]],
      'carne-shoronpo': [['m-panceta', 30]],
      'relleno-buta': [['m-panceta', 20], ['m-col', 6]],
      'caldo-cerdo': [['m-huesos-cerdo', 30]],
      'huevos': [['m-huevos', 650]],
      'salsa-sesamo': [['m-sesamo', 25]],
      'nikumiso': [['m-panceta', 25], ['m-tianmianjiang', 4]],
      'shiitake': [['m-shiitake', 5]],
      'chalota': [['m-chalota', 8]],
      'ajo': [['m-ajo', 2.2]],
      'relleno-wantan': [['m-langostino', 12]],
      'fideos': [['m-harina-huracan', 25]]
    };
    for (const [productId, rows] of Object.entries(recipes)) for (const [materialId, qtyPerBatch] of rows) db.product_recipes.push({ id: id('r'), productId, materialId, qtyPerBatch, example: true });

    // ---------- Tareas: conversión de una fila de la planilla ----------
    const fromExcel = (x, date) => {
      const p = x.p ? E.product(db, x.p) : null;
      const ref = x.p ? reference(x.p, x.k, x.s) : { minutes: 0, qty: 0 };
      const minutes = x.m || (p && x.k === 'produccion' && x.q ? E.scaledMinutes(db, { productId: p.id, kind: 'produccion', minutes: p.baseMinutes }, x.q) : ref.minutes || 30);
      return {
        id: id('t'), date, order: x.o, kind: x.k, productId: x.p || null, step: x.s || '', title: x.n || '', qty: x.q, unit: kgProducts.has(x.p) ? 'kg' : (x.u || (p ? p.unit : '')), qtyText: x.qt || '',
        people: x.pp.slice(), minutes, minutesManual: Boolean(x.m), minutesEstimated: !x.m, baseQty: x.q, baseMinutes: minutes, parallel: null, fixedStart: '',
        status: x.np ? 'No producida' : 'Pendiente', notes: x.m ? '' : 'Tiempo estimado: en la planilla estaba vacío.', actualQty: null, source: 'excel'
      };
    };

    // Plantillas de temporada (PROD. MAESTRA)
    const tplNames = { INVIERNO_A: 'Invierno A', INVIERNO_B: 'Invierno B', VERANO: 'Verano' };
    for (const [key, rows] of Object.entries(X.templates)) {
      db.templates.push({
        id: key, name: tplNames[key], season: key.startsWith('VERANO') ? 'Verano' : 'Invierno',
        tasks: rows.map((x) => ({ id: id('tt'), day: x.d, order: x.o, kind: x.k, productId: x.p || null, step: x.s || '', title: x.n || '', qty: x.q, unit: kgProducts.has(x.p) ? 'kg' : (x.u || ''), qtyText: x.qt || '', people: x.pp.slice(), minutes: x.m || (x.p ? reference(x.p, x.k, x.s).minutes : 0) || 30, minutesManual: Boolean(x.m) }))
      });
    }

    // Semanas de noviembre (PROD. NOVIEMBRE)
    for (const [monday, rows] of Object.entries(X.weeks)) {
      for (const x of rows) db.daily_tasks.push(fromExcel(x, E.addDays(monday, x.d)));
      db.weekly_plans.push({ weekStart: monday, template: 'Planilla de noviembre', status: monday < E.mondayOf(TODAY) ? 'Cerrada' : 'En curso' });
    }
    // Semanas pasadas: hechas, con la cantidad planificada como realizada (EJEMPLO).
    for (const t of db.daily_tasks.filter((x) => x.date < TODAY)) {
      if (t.status === 'No producida') continue;
      t.status = 'Hecha';
      if (t.kind === 'produccion' && Number(t.qty) > 0) t.actualQty = t.qty;
    }
    // Hoy: la jornada ya empezó.
    for (const t of E.tasksOn(db, TODAY)) {
      if (['shoyu', 'huevos'].includes(t.productId) && t.kind === 'produccion') { t.status = 'Hecha'; t.actualQty = t.qty; }
      else if (t.productId === 'fideos' || t.productId === 'salsa-sesamo') t.status = 'En curso';
    }

    // ---------- Pedidos diarios de los restaurantes (EJEMPLO, coherente con el consumo mensual) ----------
    const split = { Rizal: 0.56, Sants: 0.44 };
    const dayFactor = [0.9, 0.95, 1, 1.05, 1.1];
    const first = E.addDays(E.mondayOf(TODAY), -56);
    for (const date of E.dateRange(first, E.addDays(TODAY, -1))) {
      const wd = E.weekday(date);
      if (wd > 4) continue;
      const importId = id('imp');
      let count = 0;
      for (const p of db.master_products) {
        if (p.noForecast) continue;
        const m = db.monthly_consumption.find((x) => x.productId === p.id);
        const monthly = m ? (m.months['Media invierno'] || m.months.noviembre || 0) : 0;
        if (!monthly) continue;
        for (const [rest, share] of Object.entries(split)) {
          let qty = (monthly / 21.7) * share * dayFactor[wd] * (0.8 + random() * 0.4);
          if (date === '2026-11-19' && rest === 'Rizal' && p.id === 'karaage') qty *= 2.2; // pedido grande de ejemplo
          qty = p.unit === 'uds' ? Math.round(qty) : Math.round(qty * 10) / 10;
          if (qty <= 0) continue;
          db.daily_sales_rows.push({ id: id('s'), importId, date, client: rest, productId: p.id, unit: p.unit, qty });
          count++;
        }
      }
      db.daily_sales_imports.push({ id: importId, date, fileName: 'pedidos-restaurantes-' + date + '.xlsx', rows: count, invalid: 0, importedAt: date + ' 18:00', importedBy: 'Stef' });
    }

    // ---------- Notas (frases reales de la planilla) ----------
    db.daily_notes.push({ date: '2026-11-20', text: 'Quedaron: 93 uds de huevos y 20 L de caldo.', updatedAt: '2026-11-20 16:40' });
    db.daily_notes.push({ date: TODAY, text: 'PEDIR 10 KG CONTRAMUSLO PARA EL VIERNES.\nLunes: pedir chashu para el martes, huevos y Cano.', updatedAt: TODAY + ' 07:10' });

    // ---------- Incidencias por tarea (inspiradas en los comentarios de la planilla) ----------
    const findTask = (date, pred) => E.tasksOn(db, date).find(pred);
    const addIncident = (t, data, follows) => {
      if (!t) return;
      const inc = { id: id('inc'), taskId: t.id, date: t.date, ...data };
      db.incidents.push(inc);
      for (const [at, author, text] of follows) db.incident_followups.push({ id: id('f'), incidentId: inc.id, at, author, text });
    };
    addIncident(findTask(TODAY, (t) => t.productId === 'huevos' && t.kind === 'produccion'), { time: '09:10', type: 'Cantidades', severity: 'Media', title: 'Revisar cantidades de huevos', detail: 'Quedaron 93 uds del lote anterior: ajustar la cantidad de esta semana.', owner: 'moore', action: 'Se cuenta stock antes de cocer.', status: 'Abierta' }, [['2026-11-23 09:15', 'moore', 'Incidencia registrada.']]);
    addIncident(findTask('2026-11-17', (t) => t.productId === 'caldo-pollo' && t.kind === 'produccion'), { time: '12:00', type: 'Receta', severity: 'Baja', title: 'Probar caldo reducido con refractómetro', detail: 'Hacer prueba de caldo reducido y medir con refractómetro.', owner: 'stef', action: 'Prueba programada.', status: 'En seguimiento' }, [['2026-11-17 12:05', 'stef', 'Pendiente de comprar el refractómetro.']]);
    addIncident(findTask('2026-11-18', (t) => t.productId === 'carne-shoronpo') || findTask('2026-11-17', (t) => t.productId === 'carne-shoronpo'), { time: '08:30', type: 'Producción', severity: 'Baja', title: 'Se movió la producción del martes al miércoles', detail: 'No llegó la panceta a tiempo.', owner: 'steven', action: 'Producción movida.', status: 'Resuelta' }, [['2026-11-18 10:00', 'steven', 'Hecha el miércoles. Se cierra.']]);
    addIncident(findTask('2026-11-20', (t) => t.productId === 'chashu-pollo') || findTask('2026-11-19', (t) => t.productId === 'chashu-pollo'), { time: '11:00', type: 'Receta', severity: 'Media', title: 'Chashu de pollo: definir receta', detail: 'Reducir a la mitad la sal y pimienta. Pechuga: 0,5 kg en salmuera y 0,5 kg sin salmuera.', owner: 'stef', action: 'Probar las dos versiones.', status: 'En seguimiento' }, [['2026-11-20 11:10', 'stef', 'Pendiente de cata con Ines.']]);

    // ---------- Cierres de los días ya trabajados ----------
    for (const date of E.dateRange('2026-11-02', E.addDays(TODAY, -1))) {
      if (!E.isWorkday(db, date) || !E.tasksOn(db, date).length) continue;
      const s = E.closureSummary(db, date);
      db.daily_closures.push({ id: id('c'), date, plannedMinutes: s.plannedMinutes, doneMinutes: s.doneMinutes, pct: s.pct, notes: date === '2026-11-20' ? 'Quedaron: 93 uds de huevos y 20 L de caldo.' : 'Jornada completa.', closedAt: date + ' 16:45', closedBy: 'Stef', checks: [], products: [] });
    }

    db.meta.lastId = lastId;
    return E.applyMasterUnits(db);
  }

  root.ShoronpoSeed = { createSeed };
})(typeof window !== 'undefined' ? window : globalThis);
