const { createApp } = require('../app');
const { createPropertyService } = require('../services/properties');
const { createInspectionService } = require('../services/inspections');
const { createDataClientFactory } = require('../lib/data-client');
const { unauthorized } = require('../lib/errors');

function createPropertyFixture({ deletionEnabled = true, resolveToken = token => token } = {}) {
  const rows = new Map();
  const history = { inspections: [], repairs: [], rents: [] };
  const inspectorNames = new Map();
  const requests = [];
  const control = { error: null, beforeMutation: null };

  function project(row) {
    return {
      surface_area: null, construction_year: null, purchase_date: null, purchase_price: null, description: null,
      ...row,
    };
  }

  const createDataClient = createDataClientFactory({
    url: 'https://property-data-fixture.supabase.co',
    publicKey: 'sb_publishable_fixture',
    fetchImpl: async (input, options) => {
      const url = new URL(input);
      const table = url.pathname.split('/').pop();
      const headers = new Headers(options.headers);
      const method = options.method;
      requests.push({ method, table, token: headers.get('Authorization'), select: url.searchParams.get('select') });
      if (control.error) {
        const error = control.error;
        control.error = null;
        return Response.json(error, { status: error.status || 400 });
      }
      if (table === 'property_portfolio') {
        return Response.json({ code: 'PGRST202', message: 'Dashboard is not installed in the legacy property fixture.' }, { status: 404 });
      }
      if (['property_map_locations', 'property_map_filter_locations'].includes(table)) {
        return Response.json({ code: 'PGRST202', message: 'Repair markers are not installed in the legacy property fixture.' }, { status: 404 });
      }
      if (table === 'delete_property_with_history') {
        const { p_property_id: id, p_version: version } = JSON.parse(options.body);
        const property = rows.get(id);
        if (!property) return Response.json({ code: 'P0002' }, { status: 404 });
        if (property.updated_at !== version) return Response.json({ code: '40001' }, { status: 409 });
        for (const [table, records] of Object.entries(history)) {
          history[table] = records.filter(record => record.property_id !== id);
        }
        rows.delete(id);
        return Response.json(id);
      }
      if (table === 'property_inspection_history') {
        const { p_property_id: propertyId, p_offset: offset } = JSON.parse(options.body);
        if (!rows.has(propertyId)) return Response.json(null);
        const inspections = history.inspections.filter(inspection => inspection.property_id === propertyId)
          .sort((left, right) => String(right.inspection_date).localeCompare(String(left.inspection_date))
            || String(right.created_at).localeCompare(String(left.created_at)) || right.id.localeCompare(left.id))
          .slice(offset, offset + 21)
          .map(({ property_id: _propertyId, ...inspection }) => ({
            ...inspection, inspector_name: inspectorNames.get(inspection.inspector_id) ?? null,
          }));
        return Response.json(inspections);
      }
      const id = url.searchParams.get('id')?.slice(3);
      if (method === 'PATCH' && control.beforeMutation) {
        const hook = control.beforeMutation;
        control.beforeMutation = null;
        hook({ id, method });
      }
      let selected = table === 'properties' ? [...rows.values()] : history[table];
      for (const [field, filter] of url.searchParams) {
        if (filter.startsWith('eq.')) selected = selected.filter(row => String(row[field]) === filter.slice(3));
        if (filter.startsWith('gt.')) selected = selected.filter(row => String(row[field]) > filter.slice(3));
        if (filter === 'is.null') selected = selected.filter(row => row[field] === null);
      }
      if (method === 'HEAD') {
        return new Response(null, { status: 200, headers: { 'content-range': `*/${selected.length}` } });
      }
      if (method === 'POST') {
        const payload = JSON.parse(options.body);
        if (table === 'inspections') {
          if (!rows.has(payload.property_id)) {
            return Response.json({ code: '23503', message: 'foreign key constraint' }, { status: 409 });
          }
          if (history.inspections.some(inspection => inspection.id === payload.id)) {
            return Response.json({ code: '23505', message: 'unique constraint' }, { status: 409 });
          }
          history.inspections.push(payload);
        } else {
          rows.set(payload.id, project(payload));
        }
        selected = [payload];
      } else if (method === 'PATCH') {
        const payload = JSON.parse(options.body);
        selected = selected.map(row => ({ ...row, ...payload }));
        for (const row of selected) {
          if (table === 'inspections') history.inspections[history.inspections.findIndex(inspection => inspection.id === row.id)] = row;
          else rows.set(row.id, row);
        }
      }
      if (method === 'GET') {
        const order = url.searchParams.get('order');
        if (order) {
          const columns = order.split(',').map(value => value.split('.'));
          selected.sort((left, right) => {
            for (const [column, direction] of columns) {
              const difference = String(left[column]).localeCompare(String(right[column]));
              if (difference) return direction === 'desc' ? -difference : difference;
            }
            return 0;
          });
        }
        const offset = Number(url.searchParams.get('offset') || 0);
        const limit = Number(url.searchParams.get('limit') || selected.length);
        selected = selected.slice(offset, offset + limit);
      }
      const columns = url.searchParams.get('select')?.split(',').map(column => column.split('::')[0]);
      selected = selected.map(project);
      if (columns) selected = selected.map(row => Object.fromEntries(columns.map(column => [column, row[column]])));
      if (headers.get('Accept')?.includes('vnd.pgrst.object+json')) {
        if (selected.length !== 1) return Response.json({ code: 'PGRST116', details: `The result contains ${selected.length} rows`, message: 'Expected one row' }, { status: 406 });
        return Response.json(selected[0]);
      }
      return Response.json(selected);
    },
  });
  const propertyService = createPropertyService({ createDataClient, deletionEnabled });
  const app = createApp({
    propertyService,
    inspectionService: createInspectionService({ createDataClient }),
    verifyToken: async token => {
      const role = resolveToken(token);
      if (!['admin', 'inspector', 'temporary'].includes(role)) throw unauthorized();
      return {
        userId: '11111111-1111-4111-8111-111111111111',
        email: `${role}@example.test`,
        role: role === 'admin' ? 'admin' : 'inspector',
        mustChangePassword: role === 'temporary',
        accessToken: `${role}-token`,
      };
    },
  });
  return { app, propertyService, rows, history, inspectorNames, requests, control };
}

module.exports = { createPropertyFixture };
