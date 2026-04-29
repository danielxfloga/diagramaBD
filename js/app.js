(() => {
  const DEFAULT_SCHEMA_PATH = 'data/schema.json';
  const API_SCHEMA_PATH = 'api/schema';

  const state = {
    schema: null,
    tables: [],
    relationships: [],
    tableMap: new Map(),
    degreeMap: new Map(),
    selectedKey: null,
    cy: null,
    filteredKeys: new Set(),
    lastSql: ''
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    schemaSubtitle: $('schemaSubtitle'),
    totalTables: $('totalTables'),
    totalRelations: $('totalRelations'),
    totalColumns: $('totalColumns'),
    tableList: $('tableList'),
    resultCount: $('resultCount'),
    searchInput: $('searchInput'),
    filterSelect: $('filterSelect'),
    layoutSelect: $('layoutSelect'),
    statusPill: $('statusPill'),
    emptyDetail: $('emptyDetail'),
    detailPanel: $('detailPanel'),
    detailSchema: $('detailSchema'),
    detailTable: $('detailTable'),
    detailColumnsCount: $('detailColumnsCount'),
    detailPkCount: $('detailPkCount'),
    detailFkCount: $('detailFkCount'),
    detailRefCount: $('detailRefCount'),
    columnsList: $('columnsList'),
    relationsList: $('relationsList'),
    sqlOutput: $('sqlOutput'),
    toast: $('toast')
  };

  document.addEventListener('DOMContentLoaded', boot);

  async function boot() {
    bindEvents();
    try {
      const schema = await loadDefaultSchema();
      loadSchema(schema);
    } catch (error) {
      showToast(`Error cargando JSON: ${error.message}`);
      els.schemaSubtitle.textContent = `No se pudo cargar ${DEFAULT_SCHEMA_PATH}`;
    }
  }

  function bindEvents() {
    $('btnFit').addEventListener('click', () => fitGraph());
    $('btnExport').addEventListener('click', exportPng);
    $('btnNeighborhood').addEventListener('click', showNeighborhood);
    $('btnShowAll').addEventListener('click', showAllGraph);
    $('btnZoomIn').addEventListener('click', () => zoomBy(1.18));
    $('btnZoomOut').addEventListener('click', () => zoomBy(0.84));
    $('btnCenterSelected').addEventListener('click', () => centerSelected());
    $('btnCopySql').addEventListener('click', copySql);
    els.searchInput.addEventListener('input', applyFilters);
    els.filterSelect.addEventListener('change', applyFilters);
    els.layoutSelect.addEventListener('change', () => runLayout(els.layoutSelect.value));

    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => setTab(tab.dataset.tab));
    });
  }

  async function loadDefaultSchema() {
    const schemaUrl = appUrl(DEFAULT_SCHEMA_PATH);

    try {
      return await fetchJson(schemaUrl);
    } catch (schemaError) {
      const apiUrl = appUrl(API_SCHEMA_PATH);
      try {
        return await fetchJson(apiUrl);
      } catch (apiError) {
        throw new Error(`${formatPath(schemaUrl)} (${schemaError.message}); ${formatPath(apiUrl)} (${apiError.message})`);
      }
    }
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  function appUrl(path) {
    const cleanedPath = String(path || '').replace(/^\/+/, '');
    const configuredBase = document.querySelector('meta[name="app-base-path"]')?.content?.trim();

    if (configuredBase) {
      return new URL(cleanedPath, new URL(normalizeBasePath(configuredBase), window.location.origin)).href;
    }

    return new URL(cleanedPath, document.baseURI).href;
  }

  function normalizeBasePath(value) {
    const normalized = `/${String(value).replace(/^\/+|\/+$/g, '')}/`;
    return normalized === '//' ? '/' : normalized;
  }

  function formatPath(url) {
    try {
      return new URL(url).pathname;
    } catch {
      return String(url);
    }
  }

  function readLocalJson(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        loadSchema(parsed);
        showToast('JSON cargado desde archivo local.');
      } catch (error) {
        showToast(`JSON inválido: ${error.message}`);
      }
    };
    reader.readAsText(file, 'utf-8');
    event.target.value = '';
  }

  function loadSchema(schema) {
    state.schema = schema;
    state.tables = Array.isArray(schema.tables) ? schema.tables : [];
    state.relationships = Array.isArray(schema.relationships) ? schema.relationships : [];
    state.tableMap = new Map();
    state.degreeMap = new Map();
    state.selectedKey = null;

    for (const table of state.tables) {
      const key = tableKey(table.schema || schema.schema, table.table);
      table.__key = key;
      state.tableMap.set(key, table);
      state.degreeMap.set(key, { in: 0, out: 0, total: 0 });
    }

    for (const rel of state.relationships) {
      const from = endpointKey(rel.from);
      const to = endpointKey(rel.to);
      bumpDegree(from, 'out');
      bumpDegree(to, 'in');
    }

    const totalColumns = state.tables.reduce((sum, table) => sum + (table.columns?.length || 0), 0);
    els.schemaSubtitle.textContent = `${schema.schema || 'Sin schema'} · Generado: ${schema.generated_on || 'sin fecha'} · ${schema.scope || 'estructura relacional'}`;
    els.totalTables.textContent = formatNumber(state.tables.length);
    els.totalRelations.textContent = formatNumber(state.relationships.length || schema.relationship_count || 0);
    els.totalColumns.textContent = formatNumber(totalColumns);

    createGraph();
    applyFilters();
    showEmptyDetail();
  }

  function bumpDegree(key, direction) {
    if (!state.degreeMap.has(key)) state.degreeMap.set(key, { in: 0, out: 0, total: 0 });
    const current = state.degreeMap.get(key);
    current[direction] += 1;
    current.total += 1;
  }

  function tableKey(schema, table) {
    return `${schema || state.schema?.schema || 'dbo'}.${table}`;
  }

  function endpointKey(endpoint) {
    return tableKey(endpoint?.schema, endpoint?.table);
  }

  function tableNameFromKey(key) {
    return key.includes('.') ? key.split('.').slice(1).join('.') : key;
  }

  function createGraph() {
    const elements = [];

    for (const table of state.tables) {
      const degree = state.degreeMap.get(table.__key) || { total: 0 };
      elements.push({
        group: 'nodes',
        data: {
          id: table.__key,
          label: `${table.table}\n${table.columns?.length || 0} columnas`,
          table: table.table,
          schema: table.schema || state.schema?.schema,
          columns: table.columns?.length || 0,
          degree: degree.total
        },
        classes: degree.total >= 6 ? 'hub' : degree.total === 0 ? 'isolated' : 'regular'
      });
    }

    state.relationships.forEach((rel, index) => {
      const source = endpointKey(rel.from);
      const target = endpointKey(rel.to);
      if (!state.tableMap.has(source) || !state.tableMap.has(target)) return;
      const fromCols = rel.from?.columns || [];
      const toCols = rel.to?.columns || [];
      elements.push({
        group: 'edges',
        data: {
          id: rel.constraint || `rel_${index}`,
          source,
          target,
          label: `${fromCols.join(', ')} → ${toCols.join(', ')}`,
          constraint: rel.constraint || `REL_${index + 1}`,
          actions: rel.actions || '',
          fromColumns: fromCols,
          toColumns: toCols
        }
      });
    });

    if (state.cy) state.cy.destroy();

    state.cy = cytoscape({
      container: $('cy'),
      elements,
      minZoom: 0.06,
      maxZoom: 2.4,
      wheelSensitivity: 0.15,
      style: [
        {
          selector: 'node',
          style: {
            'shape': 'round-rectangle',
            'width': 'label',
            'height': 'label',
            'padding': '12px',
            'background-color': '#ffffff',
            'border-width': 2,
            'border-color': '#b8c7dd',
            'label': 'data(label)',
            'text-wrap': 'wrap',
            'text-max-width': 150,
            'font-size': 12,
            'font-weight': 800,
            'color': '#182235',
            'text-valign': 'center',
            'text-halign': 'center',
            'overlay-opacity': 0,
            'shadow-blur': 12,
            'shadow-opacity': 0.08,
            'shadow-color': '#23385b',
            'shadow-offset-x': 0,
            'shadow-offset-y': 7
          }
        },
        {
          selector: 'node.hub',
          style: {
            'background-color': '#f4f0ff',
            'border-color': '#7c3aed',
            'border-width': 3
          }
        },
        {
          selector: 'node.isolated',
          style: {
            'background-color': '#f8fafc',
            'border-color': '#cbd5e1',
            'color': '#64748b'
          }
        },
        {
          selector: 'edge',
          style: {
            'curve-style': 'bezier',
            'target-arrow-shape': 'triangle',
            'target-arrow-color': '#64748b',
            'line-color': '#94a3b8',
            'width': 1.4,
            'opacity': 0.62,
            'label': '',
            'font-size': 9,
            'text-background-color': '#ffffff',
            'text-background-opacity': 0.92,
            'text-background-padding': 3,
            'color': '#334155'
          }
        },
        {
          selector: '.highlighted',
          style: {
            'background-color': '#eaf1ff',
            'border-color': '#2563eb',
            'border-width': 4,
            'color': '#0f172a'
          }
        },
        {
          selector: 'edge.highlighted',
          style: {
            'line-color': '#2563eb',
            'target-arrow-color': '#2563eb',
            'width': 3,
            'opacity': 1,
            'label': 'data(label)',
            'z-index': 20
          }
        },
        {
          selector: '.faded',
          style: {
            'opacity': 0.12
          }
        },
        {
          selector: '.hidden-element',
          style: {
            'display': 'none'
          }
        }
      ],
      layout: getLayoutOptions('dagre')
    });

    state.cy.on('tap', 'node', (event) => selectTable(event.target.id()));
    state.cy.on('tap', (event) => {
      if (event.target === state.cy) clearHighlight(false);
    });

    state.cy.ready(() => setTimeout(() => fitGraph(), 50));
  }

  function getLayoutOptions(type) {
    const common = { animate: true, animationDuration: 450, fit: true, padding: 42 };
    if (type === 'dagre') {
      return { name: 'dagre', rankDir: 'LR', nodeSep: 58, edgeSep: 18, rankSep: 95, ...common };
    }
    if (type === 'cose') {
      return { name: 'cose', idealEdgeLength: 120, nodeOverlap: 22, refresh: 20, randomize: false, ...common };
    }
    if (type === 'concentric') {
      return { name: 'concentric', concentric: (node) => node.degree(), levelWidth: () => 2, minNodeSpacing: 28, ...common };
    }
    return { name: 'grid', avoidOverlap: true, avoidOverlapPadding: 22, ...common };
  }

  function runLayout(type) {
    if (!state.cy) return;
    state.cy.elements(':visible').layout(getLayoutOptions(type)).run();
  }

  function applyFilters() {
    const term = normalize(els.searchInput.value);
    const filter = els.filterSelect.value;
    const list = [];
    state.filteredKeys = new Set();

    for (const table of state.tables) {
      const degree = state.degreeMap.get(table.__key) || { total: 0 };
      const haystack = normalize(`${table.schema || ''} ${table.table} ${(table.columns || []).map(c => `${c.name} ${c.type}`).join(' ')}`);
      const matchesSearch = !term || haystack.includes(term);
      const matchesFilter =
        filter === 'all' ||
        (filter === 'related' && degree.total > 0) ||
        (filter === 'isolated' && degree.total === 0) ||
        (filter === 'hubs' && degree.total >= 6);

      if (matchesSearch && matchesFilter) {
        list.push(table);
        state.filteredKeys.add(table.__key);
      }
    }

    renderTableList(list);
    applyGraphVisibility();
  }

  function renderTableList(list) {
    els.resultCount.textContent = formatNumber(list.length);
    els.tableList.innerHTML = '';

    const ordered = [...list].sort((a, b) => {
      const da = state.degreeMap.get(a.__key)?.total || 0;
      const db = state.degreeMap.get(b.__key)?.total || 0;
      if (db !== da) return db - da;
      return a.table.localeCompare(b.table, 'es');
    });

    for (const table of ordered) {
      const degree = state.degreeMap.get(table.__key) || { in: 0, out: 0, total: 0 };
      const item = document.createElement('button');
      item.className = `table-item ${state.selectedKey === table.__key ? 'active' : ''}`;
      item.innerHTML = `
        <i class="fa-solid fa-table"></i>
        <span>
          <strong>${escapeHtml(table.table)}</strong>
          <small>${escapeHtml(table.schema || state.schema?.schema || '')} · ${table.columns?.length || 0} cols · ${degree.total} rel</small>
        </span>
      `;
      item.addEventListener('click', () => selectTable(table.__key));
      els.tableList.appendChild(item);
    }
  }

  function applyGraphVisibility() {
    if (!state.cy) return;
    const isFiltering = els.searchInput.value.trim() || els.filterSelect.value !== 'all';
    state.cy.elements().removeClass('hidden-element');
    if (!isFiltering) {
      els.statusPill.innerHTML = '<i class="fa-solid fa-circle-nodes"></i> Diagrama completo';
      return;
    }

    state.cy.nodes().forEach((node) => {
      if (!state.filteredKeys.has(node.id())) node.addClass('hidden-element');
    });
    state.cy.edges().forEach((edge) => {
      if (!state.filteredKeys.has(edge.source().id()) || !state.filteredKeys.has(edge.target().id())) {
        edge.addClass('hidden-element');
      }
    });
    els.statusPill.innerHTML = `<i class="fa-solid fa-filter"></i> ${state.filteredKeys.size} tablas visibles`;
  }

  function selectTable(key) {
    if (!state.tableMap.has(key)) return;
    state.selectedKey = key;
    clearHighlight(false);

    const node = state.cy.getElementById(key);
    const neighborhood = node.closedNeighborhood();
    state.cy.elements().addClass('faded');
    neighborhood.removeClass('faded').addClass('highlighted');
    node.removeClass('faded').addClass('highlighted');
    state.cy.animate({ center: { eles: node }, zoom: Math.max(state.cy.zoom(), 0.72) }, { duration: 260 });

    renderDetail(key);
    renderTableList([...state.filteredKeys].map(k => state.tableMap.get(k)).filter(Boolean));
    els.statusPill.innerHTML = `<i class="fa-solid fa-crosshairs"></i> ${escapeHtml(tableNameFromKey(key))}`;
  }

  function clearHighlight(resetStatus = true) {
    if (!state.cy) return;
    state.cy.elements().removeClass('highlighted faded');
    if (resetStatus) els.statusPill.innerHTML = '<i class="fa-solid fa-circle-nodes"></i> Diagrama completo';
  }

  function showNeighborhood() {
    if (!state.selectedKey || !state.cy) {
      showToast('Selecciona una tabla primero.');
      return;
    }
    const node = state.cy.getElementById(state.selectedKey);
    const neighborhood = node.closedNeighborhood();
    state.cy.elements().addClass('hidden-element').removeClass('faded highlighted');
    neighborhood.removeClass('hidden-element').addClass('highlighted');
    node.addClass('highlighted');
    state.cy.elements(':visible').layout(getLayoutOptions('dagre')).run();
    els.statusPill.innerHTML = `<i class="fa-solid fa-project-diagram"></i> Relaciones directas de ${escapeHtml(tableNameFromKey(state.selectedKey))}`;
  }

  function showAllGraph() {
    if (!state.cy) return;
    els.searchInput.value = '';
    els.filterSelect.value = 'all';
    state.cy.elements().removeClass('hidden-element faded highlighted');
    applyFilters();
    runLayout(els.layoutSelect.value);
    els.statusPill.innerHTML = '<i class="fa-solid fa-circle-nodes"></i> Diagrama completo';
  }

  function renderDetail(key) {
    const table = state.tableMap.get(key);
    if (!table) return;
    const columns = table.columns || [];
    const directRelations = getDirectRelations(key);
    const pkCount = columns.filter(c => Number(c.primary_key_order || 0) > 0).length;
    const fkCount = columns.filter(c => (c.foreign_keys || []).length > 0).length;
    const refCount = columns.reduce((sum, c) => sum + ((c.referenced_by || []).length), 0);

    els.emptyDetail.classList.add('hidden');
    els.detailPanel.classList.remove('hidden');
    els.detailSchema.textContent = table.schema || state.schema?.schema || '';
    els.detailTable.textContent = table.table;
    els.detailColumnsCount.textContent = formatNumber(columns.length);
    els.detailPkCount.textContent = formatNumber(pkCount);
    els.detailFkCount.textContent = formatNumber(fkCount);
    els.detailRefCount.textContent = formatNumber(refCount || directRelations.incoming.length);

    renderColumns(columns);
    renderRelations(directRelations);
    state.lastSql = generateSql(table, directRelations);
    els.sqlOutput.textContent = state.lastSql;
  }

  function renderColumns(columns) {
    els.columnsList.innerHTML = '';
    const ordered = [...columns].sort((a, b) => {
      const ap = Number(a.primary_key_order || 0);
      const bp = Number(b.primary_key_order || 0);
      if (ap && bp) return ap - bp;
      if (ap) return -1;
      if (bp) return 1;
      return String(a.name).localeCompare(String(b.name), 'es');
    });

    for (const col of ordered) {
      const row = document.createElement('div');
      row.className = 'column-row';
      const badges = [];
      if (Number(col.primary_key_order || 0) > 0) badges.push(`<span class="badge pk">PK ${col.primary_key_order}</span>`);
      if ((col.foreign_keys || []).length > 0) badges.push('<span class="badge fk">FK</span>');
      if (col.identity) badges.push('<span class="badge identity">IDENTITY</span>');
      if (col.nullable) badges.push('<span class="badge null">NULL</span>');
      row.innerHTML = `
        <div class="column-main">
          <strong>${escapeHtml(col.name)}</strong>
          <span class="badges">${badges.join('')}</span>
        </div>
        <div class="column-type">${escapeHtml(col.type || '')}</div>
      `;
      els.columnsList.appendChild(row);
    }
  }

  function renderRelations(direct) {
    els.relationsList.innerHTML = '';
    const all = [
      ...direct.outgoing.map(rel => ({ direction: 'Sale hacia', rel, other: endpointKey(rel.to), colsA: rel.from?.columns, colsB: rel.to?.columns })),
      ...direct.incoming.map(rel => ({ direction: 'Recibe desde', rel, other: endpointKey(rel.from), colsA: rel.to?.columns, colsB: rel.from?.columns }))
    ];

    if (all.length === 0) {
      els.relationsList.innerHTML = '<div class="empty-state" style="min-height:220px"><i class="fa-solid fa-link-slash"></i><h2>Sin relaciones directas</h2><p>La tabla no tiene foreign keys detectadas en el JSON.</p></div>';
      return;
    }

    all.sort((a, b) => tableNameFromKey(a.other).localeCompare(tableNameFromKey(b.other), 'es'));
    for (const item of all) {
      const div = document.createElement('div');
      div.className = 'relation-row';
      div.innerHTML = `
        <strong>${escapeHtml(item.direction)} ${escapeHtml(tableNameFromKey(item.other))}</strong>
        <small>${escapeHtml(item.rel.constraint || 'Sin nombre de constraint')}</small>
        <small>${escapeHtml((item.colsA || []).join(', ') || '?')} → ${escapeHtml((item.colsB || []).join(', ') || '?')}</small>
        ${item.rel.actions ? `<small>${escapeHtml(item.rel.actions)}</small>` : ''}
      `;
      div.addEventListener('click', () => selectTable(item.other));
      els.relationsList.appendChild(div);
    }
  }

  function getDirectRelations(key) {
    const outgoing = [];
    const incoming = [];
    for (const rel of state.relationships) {
      const from = endpointKey(rel.from);
      const to = endpointKey(rel.to);
      if (from === key) outgoing.push(rel);
      if (to === key) incoming.push(rel);
    }
    return { outgoing, incoming };
  }

  function generateSql(table, direct) {
    const schema = table.schema || state.schema?.schema || 'dbo';
    const lines = [];
    lines.push('SELECT TOP 100');
    lines.push('    t0.*');
    lines.push(`FROM ${sqlName(schema, table.table)} AS t0`);

    let alias = 1;
    const used = new Set();
    const relations = [...direct.outgoing, ...direct.incoming];

    for (const rel of relations) {
      const selectedIsFrom = endpointKey(rel.from) === table.__key;
      const other = selectedIsFrom ? rel.to : rel.from;
      const otherKey = endpointKey(other);
      const joinKey = `${rel.constraint || alias}_${otherKey}`;
      if (used.has(joinKey)) continue;
      used.add(joinKey);

      const leftCols = selectedIsFrom ? rel.from?.columns || [] : rel.to?.columns || [];
      const rightCols = selectedIsFrom ? rel.to?.columns || [] : rel.from?.columns || [];
      const otherAlias = `t${alias++}`;
      const joinType = selectedIsFrom ? 'LEFT JOIN' : 'LEFT JOIN';
      const onParts = [];
      const max = Math.max(leftCols.length, rightCols.length);
      for (let i = 0; i < max; i += 1) {
        if (!leftCols[i] || !rightCols[i]) continue;
        onParts.push(`t0.${sqlCol(leftCols[i])} = ${otherAlias}.${sqlCol(rightCols[i])}`);
      }
      const on = onParts.length ? onParts.join(' AND ') : '1 = 1 /* revisar columnas de relación */';
      lines.push(`${joinType} ${sqlName(other.schema || schema, other.table)} AS ${otherAlias}`);
      lines.push(`    ON ${on}`);
    }

    if (relations.length === 0) {
      lines.push('-- Esta tabla no tiene relaciones directas detectadas en el JSON.');
    }

    lines.push(';');
    return lines.join('\n');
  }

  function sqlName(schema, table) {
    return `${sqlCol(schema)}.${sqlCol(table)}`;
  }

  function sqlCol(name) {
    return `[${String(name).replace(/]/g, ']]')}]`;
  }

  function setTab(tabName) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
    $('tabColumns').classList.toggle('hidden', tabName !== 'columns');
    $('tabRelations').classList.toggle('hidden', tabName !== 'relations');
    $('tabSql').classList.toggle('hidden', tabName !== 'sql');
  }

  function showEmptyDetail() {
    els.emptyDetail.classList.remove('hidden');
    els.detailPanel.classList.add('hidden');
  }

  function fitGraph() {
    if (!state.cy) return;
    state.cy.fit(state.cy.elements(':visible'), 42);
  }

  function centerSelected() {
    if (!state.selectedKey || !state.cy) return;
    const node = state.cy.getElementById(state.selectedKey);
    state.cy.animate({ center: { eles: node }, zoom: Math.max(state.cy.zoom(), 0.85) }, { duration: 250 });
  }

  function zoomBy(factor) {
    if (!state.cy) return;
    const current = state.cy.zoom();
    state.cy.zoom({ level: current * factor, renderedPosition: { x: state.cy.width() / 2, y: state.cy.height() / 2 } });
  }

  function exportPng() {
    if (!state.cy) return;
    const png = state.cy.png({ full: true, scale: 2, bg: '#ffffff' });
    const link = document.createElement('a');
    link.href = png;
    link.download = `diagrama_${state.schema?.schema || 'database'}.png`;
    link.click();
  }

  async function copySql() {
    if (!state.lastSql) return;
    try {
      await navigator.clipboard.writeText(state.lastSql);
      showToast('SQL copiado al portapapeles.');
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = state.lastSql;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
      showToast('SQL copiado al portapapeles.');
    }
  }

  function normalize(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('es-MX').format(Number(value || 0));
  }

  let toastTimer = null;
  function showToast(message) {
    clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add('show');
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
  }
})();
