/*
 * Persistencia del MVP operativo de Produccion/Planeacion.
 *
 * La interfaz conserva su motor en memoria, pero cada mutacion se guarda en
 * Supabase como un documento versionado por obrador. No usa almacenamiento
 * persistente del navegador y nunca incluye secretos administrativos.
 */
(function (root) {
  'use strict';

  const config = root.SHORONPO_CONFIG;
  if (!config?.supabaseUrl || !config?.supabasePublishableKey || !root.supabase) {
    root.ShoronpoPlanningPersistence = {
      initialize: async () => { throw new Error('PLANNING_CONFIG_MISSING'); }
    };
    return;
  }

  const client = root.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  let location = null;
  let roles = [];
  let profile = null;
  let version = 0;
  let canWrite = false;
  let pending = null;
  let lastFailed = null;
  let timer = null;
  let saving = false;
  let dirty = false;

  const todayMadrid = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());

  function setStatus(kind, text) {
    const el = document.getElementById('persistStatus');
    if (!el) return;
    el.className = 'persist-status persist-' + kind;
    el.textContent = text;
  }

  function cleanInitialState(seed) {
    const state = structuredClone(seed);
    state.meta = {
      kind: 'production-mvp',
      source: state.meta?.source || 'Planificacion Obrador Shoronpo',
      initializedAt: new Date().toISOString()
    };
    state.settings.today = todayMadrid();

    // El ZIP mezcla estructura real del Excel con actividad demostrativa. El
    // espacio productivo arranca limpio y conserva solamente maestros y
    // plantillas reales para que diciembre no herede resultados inventados.
    state.weekly_plans = [];
    state.daily_tasks = [];
    state.daily_notes = [];
    state.incidents = [];
    state.incident_followups = [];
    state.daily_sales_imports = [];
    state.daily_sales_rows = [];
    state.daily_closures = [];
    state.warehouse_movements = [];
    state.product_recipes = [];
    state.master_products.forEach((product) => { product.stock = 0; });
    state.materials.forEach((material) => { material.availability = 'ok'; });
    return state;
  }

  function upgradeState(state) {
    state.settings = state.settings || {};
    state.warehouse_movements = Array.isArray(state.warehouse_movements) ? state.warehouse_movements : [];
    state.daily_sales_imports = Array.isArray(state.daily_sales_imports) ? state.daily_sales_imports : [];
    state.daily_sales_rows = Array.isArray(state.daily_sales_rows) ? state.daily_sales_rows : [];
    state.daily_sales_imports.forEach((order) => {
      order.status = order.status || 'loaded';
      order.dispatchedAt = order.dispatchedAt || null;
    });
    return root.PlanEngine.applyMasterUnits(state);
  }

  async function loadAccess() {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    const user = sessionData.session?.user;
    if (!user) throw new Error('PLANNING_AUTH_REQUIRED');

    const [profileResult, roleResult, locationResult] = await Promise.all([
      client.from('profiles').select('display_name,is_active').eq('user_id', user.id).single(),
      client.from('user_roles').select('roles!inner(code)').eq('user_id', user.id),
      client.from('locations').select('id,code,name,type,is_active').eq('is_active', true).order('code')
    ]);
    if (profileResult.error) throw profileResult.error;
    if (roleResult.error) throw roleResult.error;
    if (locationResult.error) throw locationResult.error;
    if (!profileResult.data?.is_active) throw new Error('PLANNING_USER_INACTIVE');

    profile = profileResult.data;
    roles = (roleResult.data || []).map((row) => row.roles?.code).filter(Boolean);
    if (roles.includes('ADMINISTRADOR')) {
      const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error) throw error;
      if (data?.currentLevel !== 'aal2') throw new Error('PLANNING_MFA_REQUIRED');
    }
    if (!roles.some((role) => ['ADMINISTRADOR', 'DIRECCION', 'OBRADOR'].includes(role))) throw new Error('PLANNING_FORBIDDEN');
    location = (locationResult.data || []).find((row) => row.type === 'OBRADOR');
    if (!location) throw new Error('PLANNING_LOCATION_REQUIRED');
    canWrite = roles.includes('ADMINISTRADOR') || roles.includes('OBRADOR');

    const identity = document.getElementById('planningIdentity');
    if (identity) {
      const mode = canWrite ? 'edicion' : 'solo lectura';
      identity.textContent = `${profile.display_name || user.email} · ${location.name} · ${mode}`;
    }
  }

  async function saveNow(state, expectedVersion = version) {
    const { data, error } = await client.rpc('save_planning_workspace', {
      p_location_id: location.id,
      p_state: state,
      p_expected_version: expectedVersion
    });
    if (error) throw error;
    const saved = Array.isArray(data) ? data[0] : data;
    version = Number(saved?.version || expectedVersion + 1);
    return saved;
  }

  async function initialize(seed) {
    setStatus('loading', 'Conectando…');
    await loadAccess();

    const { data, error } = await client.from('planning_workspaces')
      .select('state,version,updated_at')
      .eq('location_id', location.id)
      .maybeSingle();
    if (error) throw error;

    let state;
    if (data) {
      state = upgradeState(data.state);
      version = Number(data.version);
    } else {
      state = upgradeState(cleanInitialState(seed));
      if (!canWrite) throw new Error('PLANNING_NOT_INITIALIZED');
      await saveNow(state, 0);
    }
    state.settings.today = todayMadrid();
    setStatus(canWrite ? 'saved' : 'readonly', canWrite ? 'Guardado' : 'Solo lectura');
    return { state, version, location, roles, profile, canWrite };
  }

  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (!canWrite || saving || !pending) return;
    saving = true;
    const snapshot = pending;
    pending = null;
    setStatus('saving', 'Guardando…');
    try {
      await saveNow(snapshot);
      lastFailed = null;
      dirty = Boolean(pending);
      setStatus(pending ? 'saving' : 'saved', pending ? 'Guardando…' : 'Guardado');
    } catch (error) {
      lastFailed = snapshot;
      if (!pending) pending = snapshot;
      dirty = true;
      const conflict = String(error?.message || '').includes('PLANNING_VERSION_CONFLICT');
      setStatus('error', conflict ? 'Cambios en conflicto · recargá' : 'No se pudo guardar · reintentá');
      root.dispatchEvent(new CustomEvent('shoronpo-planning-save-error', {
        detail: { conflict, message: error?.message || 'No se pudo guardar.' }
      }));
    } finally {
      saving = false;
      if (pending && !lastFailed) void flush();
    }
  }

  function scheduleSave(state) {
    if (!canWrite) return;
    pending = structuredClone(state);
    dirty = true;
    setStatus('dirty', 'Cambios pendientes');
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), 650);
  }

  async function retry() {
    if (lastFailed && !pending) pending = lastFailed;
    lastFailed = null;
    await flush();
  }

  async function reload() {
    const { data, error } = await client.from('planning_workspaces')
      .select('state,version,updated_at')
      .eq('location_id', location.id)
      .single();
    if (error) throw error;
    version = Number(data.version);
    pending = null;
    lastFailed = null;
    dirty = false;
    setStatus(canWrite ? 'saved' : 'readonly', canWrite ? 'Guardado' : 'Solo lectura');
    return data.state;
  }

  root.addEventListener('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  root.ShoronpoPlanningPersistence = {
    initialize, scheduleSave, flush, retry, reload,
    get canWrite() { return canWrite; },
    get version() { return version; },
    get location() { return location; },
    get roles() { return roles.slice(); }
  };
})(typeof window !== 'undefined' ? window : globalThis);

