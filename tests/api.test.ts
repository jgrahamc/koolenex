import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import {
  createTestServer,
  req as httpReq,
  KNXPROD_LSTOUCH,
  type TestServer,
} from './helpers.ts';

let harness: TestServer;
let baseUrl: string;
let db: TestServer['db'];

// baseUrl-bound shorthand for the shared helper, so the call sites below
// stay `req('POST', '/projects', body)`.
function req(method: string, urlPath: string, body?: unknown) {
  return httpReq(baseUrl, method, urlPath, body);
}

before(async () => {
  harness = await createTestServer();
  baseUrl = harness.baseUrl;
  db = harness.db;
});

after(() => {
  harness?.close();
});

// ── Projects ─────────────────────────────────────────────────────────────────

describe('Projects', () => {
  let projectId;

  it('GET /projects returns an array of projects', async () => {
    const { data: p1 } = await req('POST', '/projects', {
      name: 'List Test A',
    });
    const { data: p2 } = await req('POST', '/projects', {
      name: 'List Test B',
    });
    const { status, data } = await req('GET', '/projects');
    assert.equal(status, 200);
    assert(Array.isArray(data));
    assert(data.some((p) => p.id === p1.id));
    assert(data.some((p) => p.id === p2.id));
    // Cleanup
    await req('DELETE', `/projects/${p1.id}`);
    await req('DELETE', `/projects/${p2.id}`);
  });

  it('POST /projects creates a project and inserts a row', async () => {
    const { status, data } = await req('POST', '/projects', {
      name: 'Test Project',
    });
    assert.equal(status, 200);
    projectId = data.id;

    const row = db.get('SELECT * FROM projects WHERE id=?', [projectId]);
    assert(row, 'project row should exist in database');
    assert.equal(row.name, 'Test Project');
    assert(row.created_at, 'should have created_at timestamp');
  });

  it('POST /projects rejects empty name without inserting', async () => {
    const countBefore = db.get('SELECT count(*) as c FROM projects').c;
    const { status } = await req('POST', '/projects', { name: '' });
    assert.equal(status, 400);
    const countAfter = db.get('SELECT count(*) as c FROM projects').c;
    assert.equal(
      countAfter,
      countBefore,
      'no row should be inserted on validation failure',
    );
  });

  it('POST /projects rejects whitespace-only name', async () => {
    const countBefore = db.get('SELECT count(*) as c FROM projects').c;
    const { status } = await req('POST', '/projects', { name: '   ' });
    assert.equal(status, 400);
    const countAfter = db.get('SELECT count(*) as c FROM projects').c;
    assert.equal(countAfter, countBefore);
  });

  it('GET /projects/:id returns 404 for nonexistent ID', async () => {
    const { status } = await req('GET', '/projects/99999');
    assert.equal(status, 404);
  });

  it('PUT /projects/:id updates the name in the database', async () => {
    await req('PUT', `/projects/${projectId}`, { name: 'Renamed' });
    const row = db.get('SELECT * FROM projects WHERE id=?', [projectId]);
    assert.equal(row.name, 'Renamed');
  });

  // Was "silently succeeds for nonexistent ID (no 404 check)" - a
  // characterisation of a known gap rather than a contract. It ran the
  // UPDATE against nothing, wrote an audit row against a project that does
  // not exist, and answered 200 with a null body. Every sibling PUT 404s.
  it('PUT /projects/:id is 404 for a nonexistent ID', async () => {
    const { status, data } = await req('PUT', '/projects/99999', { name: 'x' });
    assert.equal(status, 404);
    assert.equal((data as { error: string }).error, 'Not found');
  });

  it('DELETE /projects/:id removes the row from the database', async () => {
    await req('DELETE', `/projects/${projectId}`);
    const row = db.get('SELECT * FROM projects WHERE id=?', [projectId]);
    assert.equal(row, null, 'project row should be gone');
  });
});

// ── Devices ──────────────────────────────────────────────────────────────────

describe('Devices', () => {
  let pid, did;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Device Tests' });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST creates a device row with correct columns', async () => {
    const { data } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Switch Actuator',
      manufacturer: 'ABB',
      model: 'SA/S4.16.6.2',
      area: 1,
      line: 1,
      device_type: 'actuator',
    });
    did = data.id;

    const row = db.get('SELECT * FROM devices WHERE id=?', [did]);
    assert(row, 'device row should exist');
    assert.equal(row.project_id, pid);
    assert.equal(row.individual_address, '1.1.1');
    assert.equal(row.name, 'Switch Actuator');
    assert.equal(row.manufacturer, 'ABB');
    assert.equal(row.model, 'SA/S4.16.6.2');
    assert.equal(row.area, 1);
    assert.equal(row.line, 1);
    assert.equal(row.device_type, 'actuator');
    assert.equal(row.status, 'unassigned');
  });

  it('PUT updates only the specified columns', async () => {
    await req('PUT', `/projects/${pid}/devices/${did}`, {
      comment: 'test comment',
    });
    const row = db.get('SELECT * FROM devices WHERE id=?', [did]);
    assert.equal(row.comment, 'test comment');
    assert.equal(row.name, 'Switch Actuator', 'name should be unchanged');
    assert.equal(row.manufacturer, 'ABB', 'manufacturer should be unchanged');
  });

  it('PUT updates device_type field', async () => {
    await req('PUT', `/projects/${pid}/devices/${did}`, {
      device_type: 'sensor',
    });
    const row = db.get('SELECT device_type FROM devices WHERE id=?', [did]);
    assert.equal(row.device_type, 'sensor');
  });

  it('PUT returns 400 for empty name', async () => {
    const { status } = await req('PUT', `/projects/${pid}/devices/${did}`, {
      name: '',
    });
    assert.equal(status, 400);
  });

  it('PUT returns 400 when no valid fields provided', async () => {
    const { status } = await req('PUT', `/projects/${pid}/devices/${did}`, {
      floor_x: undefined,
      floor_y: undefined,
    });
    assert.equal(status, 400);
  });

  it('PUT returns 404 for nonexistent device', async () => {
    const { status } = await req('PUT', `/projects/${pid}/devices/99999`, {
      comment: 'x',
    });
    assert.equal(status, 404);
  });

  it('PATCH status updates the status column', async () => {
    await req('PATCH', `/projects/${pid}/devices/${did}/status`, {
      status: 'programmed',
    });
    const row = db.get('SELECT * FROM devices WHERE id=?', [did]);
    assert.equal(row.status, 'programmed');
  });

  it('PATCH param-values stores JSON in param_values column', async () => {
    await req('PATCH', `/projects/${pid}/devices/${did}/param-values`, {
      'ref-1': 42,
      'ref-2': 'hello',
    });
    const row = db.get('SELECT param_values FROM devices WHERE id=?', [did]);
    const vals = JSON.parse(row.param_values);
    assert.equal(vals['ref-1'], 42);
    assert.equal(vals['ref-2'], 'hello');
  });

  it('PATCH param-values merges into previous values, not a full replace', async () => {
    // Real change 2026-08-31: replace-only semantics made any future
    // single-key caller (e.g. a compare-page inline edit) unsafe by
    // construction - it would silently wipe every other parameter's
    // value. DeviceParameters.tsx (the only caller so far) always sends
    // its complete current value set, so this is a no-op change for it.
    await req('PATCH', `/projects/${pid}/devices/${did}/param-values`, {
      'ref-1': 99,
    });
    const row = db.get('SELECT param_values FROM devices WHERE id=?', [did]);
    const vals = JSON.parse(row.param_values);
    assert.equal(vals['ref-1'], 99, 'the sent key is updated');
    assert.equal(
      vals['ref-2'],
      'hello',
      'a key not present in this PATCH is preserved (merge, not replace)',
    );
  });

  it('PATCH param-values with empty object generates audit entry', async () => {
    const rowsBefore = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=? ORDER BY id DESC',
      [pid, 'param_values'],
    );
    await req('PATCH', `/projects/${pid}/devices/${did}/param-values`, {});
    const rowsAfter = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=? ORDER BY id DESC',
      [pid, 'param_values'],
    );
    assert(
      rowsAfter.length > rowsBefore.length,
      'should generate audit entry even with empty body',
    );
  });

  it('PATCH param-values returns 404 for nonexistent device', async () => {
    const { status } = await req(
      'PATCH',
      `/projects/${pid}/devices/99999/param-values`,
      { 'ref-1': 1 },
    );
    assert.equal(status, 404);
  });

  it('GET /projects/:id/devices lists devices', async () => {
    const { status, data } = await req('GET', `/projects/${pid}/devices`);
    assert.equal(status, 200);
    assert(Array.isArray(data));
    assert(data.some((d) => d.individual_address === '1.1.1'));
  });

  it('DELETE removes the device row and its com_objects', async () => {
    // Insert a com_object for this device
    db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name) VALUES (?,?,?,?)',
      [pid, did, 0, 'Test CO'],
    );
    const coBefore = db.get(
      'SELECT count(*) as c FROM com_objects WHERE device_id=?',
      [did],
    );
    assert.equal(coBefore.c, 1);

    await req('DELETE', `/projects/${pid}/devices/${did}`);
    assert.equal(
      db.get('SELECT * FROM devices WHERE id=?', [did]),
      null,
      'device row should be gone',
    );
    const coAfter = db.get(
      'SELECT count(*) as c FROM com_objects WHERE device_id=?',
      [did],
    );
    assert.equal(coAfter.c, 0, 'com_objects should be cascade deleted');
  });
});

// ── Device validation & additional coverage ──────────────────────────────────

describe('Device validation', () => {
  let pid: number;
  let did: number;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Device Validation Tests',
    });
    pid = data.id;
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Device',
      area: 1,
      line: 1,
    });
    did = dev.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST rejects invalid address format', async () => {
    const { status } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: 'not-valid',
      name: 'Bad',
      area: 1,
      line: 1,
    });
    assert.equal(status, 400);
  });

  it('POST rejects missing address', async () => {
    const { status } = await req('POST', `/projects/${pid}/devices`, {
      name: 'No Address',
      area: 1,
      line: 1,
    });
    assert.equal(status, 400);
  });

  it('POST rejects area > 15', async () => {
    const { status } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.2',
      name: 'Bad Area',
      area: 16,
      line: 1,
    });
    assert.equal(status, 400);
  });

  it('PUT updates floor_x and floor_y', async () => {
    const { status, data } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      { floor_x: 0.5, floor_y: 0.75 },
    );
    assert.equal(status, 200);
    assert.equal(data.floor_x, 0.5);
    assert.equal(data.floor_y, 0.75);
  });

  it('PUT updates description and installation_hints', async () => {
    const { status, data } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      {
        description: 'A test device',
        installation_hints: 'Mount on DIN rail',
      },
    );
    assert.equal(status, 200);
    assert.equal(data.description, 'A test device');
    assert.equal(data.installation_hints, 'Mount on DIN rail');
  });

  it('PUT individual_address assigns a real address and sets has_address', async () => {
    // has_address defaults to 1 for a device created via the manual POST
    // route (always a real, human-entered address - see db.ts's column
    // DEFAULT) - force it to 0 first to exercise the real "assign a
    // project address to a previously-unaddressed device" path
    // (AssignProjectAddressModal, added 2026-08-30).
    db.run('UPDATE devices SET has_address=0 WHERE id=?', [did]);
    const { status, data } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      { individual_address: '1.1.5' },
    );
    assert.equal(status, 200);
    assert.equal(data.individual_address, '1.1.5');
    assert.equal(data.has_address, 1);
  });

  it('PUT individual_address rejects an address already used by another device', async () => {
    const { data: other } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.9',
      name: 'Other Device',
      area: 1,
      line: 1,
    });
    const { status, data } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      { individual_address: '1.1.9' },
    );
    assert.equal(status, 409);
    assert.equal(data.error, 'address_in_use');
    await req('DELETE', `/projects/${pid}/devices/${other.id}`);
  });

  it('PUT individual_address rejects a malformed address', async () => {
    const { status } = await req('PUT', `/projects/${pid}/devices/${did}`, {
      individual_address: 'not-an-address',
    });
    assert.equal(status, 400);
  });

  // Real bug found live, 2026-08-31: a stale serial_number left over from
  // an unrelated earlier address (e.g. carried through a project
  // reimport) survived a genuine address change and misleadingly counted
  // as "physically confirmed" for the NEW address - the address badge
  // went straight to its "confirmed" color the moment a project address
  // was assigned, even though nothing had been written to hardware yet.
  it('PUT individual_address clears a stale serial_number when the address genuinely changes', async () => {
    db.run('UPDATE devices SET serial_number=? WHERE id=?', [
      '00a625401d94',
      did,
    ]);
    const { status, data } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      { individual_address: '1.1.6' },
    );
    assert.equal(status, 200);
    assert.equal(data.individual_address, '1.1.6');
    assert.equal(data.serial_number, '');
  });

  it('PUT individual_address does NOT clear serial_number when the address is unchanged', async () => {
    const { data: before } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      { individual_address: '1.1.7' },
    );
    db.run('UPDATE devices SET serial_number=? WHERE id=?', [
      '00a625401d94',
      did,
    ]);
    // Real behavior, 2026-08-31: individual_address handling was gated to
    // only fire when the value genuinely changes (see the test above -
    // this is exactly what makes THAT test's clear-on-change guarantee
    // correct: a same-address resend must not count as "a change" either).
    // A request whose only field is an unchanged individual_address is now
    // a genuine no-op, so it correctly falls through to the route's
    // pre-existing "No fields to update" 400 guard instead of silently
    // succeeding - the real thing this test guards against (a same-address
    // resend wiping the recorded serial) is verified directly against the
    // DB below, independent of the response status.
    const { status } = await req('PUT', `/projects/${pid}/devices/${did}`, {
      individual_address: before.individual_address,
    });
    assert.equal(status, 400);
    const row = db.get('SELECT serial_number FROM devices WHERE id=?', [did]);
    assert.equal(row.serial_number, '00a625401d94');
  });

  it('PUT individual_address does not clobber a serial_number sent in the same request', async () => {
    const { status, data } = await req(
      'PUT',
      `/projects/${pid}/devices/${did}`,
      { individual_address: '1.1.8', serial_number: '00a625401d95' },
    );
    assert.equal(status, 200);
    assert.equal(data.individual_address, '1.1.8');
    assert.equal(data.serial_number, '00a625401d95');
  });

  // Real user request, 2026-08-31: "we need to be able to unassign to a
  // device whose address has not yet been written" - PUT could only ever
  // set has_address=1, never back to 0.
  describe('PATCH .../unassign', () => {
    it('reverts has_address to 0 with a synthetic placeholder address, when no serial is recorded', async () => {
      db.run(
        'UPDATE devices SET has_address=1, individual_address=?, serial_number=? WHERE id=?',
        ['1.1.30', '', did],
      );
      const { status, data } = await req(
        'PATCH',
        `/projects/${pid}/devices/${did}/unassign`,
      );
      assert.equal(status, 200);
      assert.equal(data.has_address, 0);
      assert.equal(data.status, 'unassigned');
      // did's area/line are 1/1 (set at creation, PUT never changes them) -
      // the synthetic placeholder reuses them, at the first free
      // 256+ device number.
      assert.match(data.individual_address, /^1\.1\.\d+$/);
      assert.ok(Number(data.individual_address.split('.')[2]) >= 256);
    });

    it('picks a placeholder number that does not collide with another device', async () => {
      db.run(
        'UPDATE devices SET has_address=1, individual_address=?, serial_number=? WHERE id=?',
        ['1.1.31', '', did],
      );
      const { data: other } = await req('POST', `/projects/${pid}/devices`, {
        individual_address: '1.1.256',
        name: 'Occupies the first synthetic slot',
        area: 1,
        line: 1,
      });
      const { status, data } = await req(
        'PATCH',
        `/projects/${pid}/devices/${did}/unassign`,
      );
      assert.equal(status, 200);
      assert.notEqual(data.individual_address, '1.1.256');
      await req('DELETE', `/projects/${pid}/devices/${other.id}`);
    });

    it('refuses (409) when the device has a physically-confirmed serial', async () => {
      db.run(
        'UPDATE devices SET has_address=1, individual_address=?, serial_number=? WHERE id=?',
        ['1.1.32', '00a625401d94', did],
      );
      const { status, data } = await req(
        'PATCH',
        `/projects/${pid}/devices/${did}/unassign`,
      );
      assert.equal(status, 409);
      assert.equal(data.error, 'already_written');
      const row = db.get('SELECT has_address FROM devices WHERE id=?', [did]);
      assert.equal(row.has_address, 1);
    });

    it('refuses (400) when the device has no address to unassign', async () => {
      db.run('UPDATE devices SET has_address=0 WHERE id=?', [did]);
      const { status, data } = await req(
        'PATCH',
        `/projects/${pid}/devices/${did}/unassign`,
      );
      assert.equal(status, 400);
      assert.equal(data.error, 'not_assigned');
    });

    it('returns 404 for a non-existent device', async () => {
      const { status } = await req(
        'PATCH',
        `/projects/${pid}/devices/999999/unassign`,
      );
      assert.equal(status, 404);
    });
  });

  it('PATCH status returns the updated device', async () => {
    const { status, data } = await req(
      'PATCH',
      `/projects/${pid}/devices/${did}/status`,
      { status: 'modified' },
    );
    assert.equal(status, 200);
    assert.equal(data.status, 'modified');
    assert.equal(data.id, did);
  });

  it('DELETE returns ok for nonexistent device (idempotent)', async () => {
    const { status, data } = await req(
      'DELETE',
      `/projects/${pid}/devices/99999`,
    );
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  it('GET param-model returns 404 for nonexistent device', async () => {
    const { status } = await req(
      'GET',
      `/projects/${pid}/devices/99999/param-model`,
    );
    assert.equal(status, 404);
  });

  it('GET param-model returns 404 for device with no app_ref', async () => {
    const { status, data } = await req(
      'GET',
      `/projects/${pid}/devices/${did}/param-model`,
    );
    assert.equal(status, 404);
    assert.equal(data.error, 'no_model');
  });
});

// ── Floor plan routes ────────────────────────────────────────────────────────

describe('Floor plans', () => {
  let pid: number;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Floor Plan Tests',
    });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST upload returns ok with fileName', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('fake png')]), 'plan.png');
    const res = await fetch(`${baseUrl}/projects/${pid}/floor-plan/1`, {
      method: 'POST',
      body: form,
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert(data.fileName);
    assert(data.fileName.includes(`${pid}_1`));
  });

  it('GET download returns the uploaded file', async () => {
    const res = await fetch(`${baseUrl}/projects/${pid}/floor-plan/1`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.equal(body, 'fake png');
  });

  it('GET returns 404 for nonexistent floor plan', async () => {
    const { status } = await req('GET', `/projects/${pid}/floor-plan/999`);
    assert.equal(status, 404);
  });

  it('POST upload with no file returns 400', async () => {
    const form = new FormData();
    const res = await fetch(`${baseUrl}/projects/${pid}/floor-plan/1`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
  });

  it('DELETE removes the floor plan', async () => {
    const { status } = await req('DELETE', `/projects/${pid}/floor-plan/1`);
    assert.equal(status, 200);
    const { status: getStatus } = await req(
      'GET',
      `/projects/${pid}/floor-plan/1`,
    );
    assert.equal(getStatus, 404);
  });

  it('DELETE is idempotent (no error if already deleted)', async () => {
    const { status } = await req('DELETE', `/projects/${pid}/floor-plan/1`);
    assert.equal(status, 200);
  });
});

// ── Group Addresses ──────────────────────────────────────────────────────────

describe('Group Addresses', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'GA Tests' });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST creates a GA row with parsed address parts', async () => {
    const { data } = await req('POST', `/projects/${pid}/gas`, {
      address: '1/2/3',
      name: 'Light Switch',
      dpt: '1.001',
    });
    const row = db.get('SELECT * FROM group_addresses WHERE id=?', [data.id]);
    assert(row);
    assert.equal(row.address, '1/2/3');
    assert.equal(row.name, 'Light Switch');
    assert.equal(row.dpt, '1.001');
    assert.equal(row.main_g, 1);
    assert.equal(row.middle_g, 2);
    assert.equal(row.sub_g, 3);
  });

  it('POST 2-level GA creates a ga_group_names entry', async () => {
    await req('POST', `/projects/${pid}/gas`, {
      address: '5/1',
      name: 'Heating',
    });
    const gn = db.get(
      'SELECT * FROM ga_group_names WHERE project_id=? AND main_g=5 AND middle_g=1',
      [pid],
    );
    assert(gn, 'should create ga_group_names entry for 2-level GA');
    assert.equal(gn.name, 'Heating');
  });

  it('PUT updates only the specified columns in the database', async () => {
    const gas = db.all(
      'SELECT * FROM group_addresses WHERE project_id=? AND address=?',
      [pid, '1/2/3'],
    );
    const gaId = gas[0].id;
    await req('PUT', `/projects/${pid}/gas/${gaId}`, {
      comment: 'new comment',
    });
    const row = db.get('SELECT * FROM group_addresses WHERE id=?', [gaId]);
    assert.equal(row.comment, 'new comment');
    assert.equal(row.name, 'Light Switch', 'name should be unchanged');
    assert.equal(row.dpt, '1.001', 'dpt should be unchanged');
  });

  it('PUT updates dpt field', async () => {
    const gas = db.all(
      'SELECT * FROM group_addresses WHERE project_id=? AND address=?',
      [pid, '1/2/3'],
    );
    const gaId = gas[0].id;
    await req('PUT', `/projects/${pid}/gas/${gaId}`, { dpt: '5.001' });
    const row = db.get('SELECT dpt FROM group_addresses WHERE id=?', [gaId]);
    assert.equal(row.dpt, '5.001');
  });

  it('PUT returns 400 for empty name', async () => {
    const gas = db.all(
      'SELECT * FROM group_addresses WHERE project_id=? AND address=?',
      [pid, '1/2/3'],
    );
    const gaId = gas[0].id;
    const { status } = await req('PUT', `/projects/${pid}/gas/${gaId}`, {
      name: '',
    });
    assert.equal(status, 400);
  });

  it('PUT returns 400 when no valid fields provided', async () => {
    const gas = db.all(
      'SELECT * FROM group_addresses WHERE project_id=? AND address=?',
      [pid, '1/2/3'],
    );
    const gaId = gas[0].id;
    const { status } = await req('PUT', `/projects/${pid}/gas/${gaId}`, {
      description: undefined,
    });
    assert.equal(status, 400);
  });

  it('PUT returns 404 for nonexistent GA', async () => {
    const { status } = await req('PUT', `/projects/${pid}/gas/99999`, {
      comment: 'x',
    });
    assert.equal(status, 404);
  });

  it('DELETE removes the GA row', async () => {
    const gas = db.all('SELECT * FROM group_addresses WHERE project_id=?', [
      pid,
    ]);
    const countBefore = gas.length;
    await req('DELETE', `/projects/${pid}/gas/${gas[0].id}`);
    const countAfter = db.get(
      'SELECT count(*) as c FROM group_addresses WHERE project_id=?',
      [pid],
    ).c;
    assert.equal(countAfter, countBefore - 1);
  });

  it('GET /gas returns ga_group_names and device mapping', async () => {
    // Create a device and com_object linked to a GA
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Dev',
      area: 1,
      line: 1,
    });
    await req('POST', `/projects/${pid}/gas`, {
      address: '3/0/1',
      name: 'Test GA',
      dpt: '1.001',
    });
    db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name, ga_address) VALUES (?,?,?,?,?)',
      [pid, dev.id, 0, 'CO1', '3/0/1'],
    );
    await req('PATCH', `/projects/${pid}/gas/group-name`, {
      main: 3,
      name: 'Test Group',
    });

    const { status, data } = await req('GET', `/projects/${pid}/gas`);
    assert.equal(status, 200);
    const ga = data.find((g) => g.address === '3/0/1');
    assert(ga, 'should include the created GA');
    assert.equal(ga.main_group_name, 'Test Group');
    assert(ga.devices.includes('1.1.1'), 'should include linked device');

    // The list routes and the whole-project load must agree. They used to
    // be separate hand-written queries and they drifted: getProjectFull's
    // device column list fell five columns behind the Device interface, so
    // a live verify result vanished on the next page refresh (see that
    // function's own comment). Both go through db.getEnrichedGAs /
    // getComObjects now, and this fails if either route re-inlines a query
    // of its own.
    const full = db.getProjectFull(pid);
    assert.deepEqual(data, full.gas);
    const { data: cos } = await req('GET', `/projects/${pid}/comobjects`);
    assert.deepEqual(cos, full.comObjects);
    const { data: devs } = await req('GET', `/projects/${pid}/devices`);
    // getProjectFull additionally attaches each device's area/line names
    // from the topology table, so compare the rows the query itself
    // returns rather than the enriched copies.
    assert.deepEqual(
      devs.map((d: { id: number }) => d.id),
      full.devices.map((d: { id: number }) => d.id),
    );
    assert.deepEqual(devs, db.getDevices(pid));

    // Cleanup
    await req('DELETE', `/projects/${pid}/devices/${dev.id}`);
  });

  it('PATCH group-name returns 400 when main is missing', async () => {
    const { status } = await req('PATCH', `/projects/${pid}/gas/group-name`, {
      name: 'x',
    });
    assert.equal(status, 400);
  });

  it('PATCH group-name returns 400 when name is missing', async () => {
    const { status } = await req('PATCH', `/projects/${pid}/gas/group-name`, {
      main: 1,
    });
    assert.equal(status, 400);
  });
});

// ── Group Name Renaming ─────────────────────────────────────────────────────

describe('Group Name Renaming', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Group Name Tests',
    });
    pid = data.id;
    await req('POST', `/projects/${pid}/gas`, {
      address: '1/0/1',
      name: 'GA A',
    });
    await req('POST', `/projects/${pid}/gas`, {
      address: '1/0/2',
      name: 'GA B',
    });
    await req('POST', `/projects/${pid}/gas`, {
      address: '1/1/1',
      name: 'GA C',
    });
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('PATCH group-name creates a main group name row in ga_group_names', async () => {
    await req('PATCH', `/projects/${pid}/gas/group-name`, {
      main: 1,
      name: 'Lighting',
    });
    const row = db.get(
      'SELECT * FROM ga_group_names WHERE project_id=? AND main_g=1 AND middle_g=-1',
      [pid],
    );
    assert(row, 'should create ga_group_names row for main group');
    assert.equal(row.name, 'Lighting');
  });

  it('PATCH group-name creates a middle group name row in ga_group_names', async () => {
    await req('PATCH', `/projects/${pid}/gas/group-name`, {
      main: 1,
      middle: 0,
      name: 'Living Room',
    });
    const row = db.get(
      'SELECT * FROM ga_group_names WHERE project_id=? AND main_g=1 AND middle_g=0',
      [pid],
    );
    assert(row, 'should create ga_group_names row for middle group');
    assert.equal(row.name, 'Living Room');
    // Other middle group should not be affected
    const other = db.get(
      'SELECT * FROM ga_group_names WHERE project_id=? AND main_g=1 AND middle_g=1',
      [pid],
    );
    assert(
      !other || other.name === '',
      'middle group 1/1 should not have a name',
    );
  });

  it('renaming overwrites the previous name', async () => {
    await req('PATCH', `/projects/${pid}/gas/group-name`, {
      main: 1,
      name: 'Updated',
    });
    const row = db.get(
      'SELECT * FROM ga_group_names WHERE project_id=? AND main_g=1 AND middle_g=-1',
      [pid],
    );
    assert.equal(row.name, 'Updated');
    const count = db.get(
      'SELECT count(*) as c FROM ga_group_names WHERE project_id=? AND main_g=1 AND middle_g=-1',
      [pid],
    );
    assert.equal(count.c, 1, 'should be exactly one row, not duplicated');
  });
});

// ── Audit Log ────────────────────────────────────────────────────────────────

describe('Audit Log', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Audit Tests' });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('creating a project inserts an audit_log row', async () => {
    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND action=? AND entity=?',
      [pid, 'create', 'project'],
    );
    assert(
      rows.length >= 1,
      'should have at least one create project audit row',
    );
    assert.equal(rows[0].entity_id, 'Audit Tests');
  });

  it('updating a device records before/after in audit detail', async () => {
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Device',
      area: 1,
      line: 1,
    });
    await req('PUT', `/projects/${pid}/devices/${dev.id}`, {
      comment: 'hello world',
    });

    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND action=? AND entity=? ORDER BY id DESC',
      [pid, 'update', 'device'],
    );
    assert(rows.length >= 1);
    const detail = rows[0].detail;
    assert(
      detail.includes('comment'),
      `detail should mention changed field, got: ${detail}`,
    );
    assert(
      detail.includes('hello world'),
      `detail should include new value, got: ${detail}`,
    );
    assert(
      detail.includes('""'),
      `detail should show empty old value, got: ${detail}`,
    );
  });

  it('updating param_values records the diff in audit detail', async () => {
    const devRow = db.get(
      'SELECT id FROM devices WHERE project_id=? AND individual_address=?',
      [pid, '1.1.1'],
    );
    await req('PATCH', `/projects/${pid}/devices/${devRow.id}/param-values`, {
      'ref-1': 42,
    });
    await req('PATCH', `/projects/${pid}/devices/${devRow.id}/param-values`, {
      'ref-1': 99,
    });

    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=? ORDER BY id DESC',
      [pid, 'param_values'],
    );
    assert(rows.length >= 2);
    const latest = rows[0].detail;
    assert(latest.includes('42'), `should show old value 42, got: ${latest}`);
    assert(latest.includes('99'), `should show new value 99, got: ${latest}`);
  });

  it('CSV endpoint returns all audit columns', async () => {
    const { status, headers, data } = await req(
      'GET',
      `/projects/${pid}/audit-log/csv`,
    );
    assert.equal(status, 200);
    assert(headers.get('content-type').includes('text/csv'));
    const lines = data.split('\n');
    assert.equal(lines[0], 'timestamp,action,entity,entity_id,detail');
    assert(lines.length > 1, 'should have data rows');
  });
});

// ── Topology ─────────────────────────────────────────────────────────────────

describe('Topology', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Topology Tests' });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST creates an area row (line=null)', async () => {
    const { status, data } = await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      name: 'Area 1',
    });
    assert.equal(status, 200);
    const row = db.get('SELECT * FROM topology WHERE id=?', [data.id]);
    assert(row);
    assert.equal(row.project_id, pid);
    assert.equal(row.area, 1);
    assert.equal(row.line, null);
    assert.equal(row.name, 'Area 1');
  });

  it('POST creates a line row', async () => {
    const { status, data } = await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      line: 0,
      name: 'Backbone',
      medium: 'IP',
    });
    assert.equal(status, 200);
    const row = db.get('SELECT * FROM topology WHERE id=?', [data.id]);
    assert.equal(row.area, 1);
    assert.equal(row.line, 0);
    assert.equal(row.name, 'Backbone');
    assert.equal(row.medium, 'IP');
  });

  it('POST creates multiple lines under an area', async () => {
    await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      line: 1,
      name: 'TP Line 1',
    });
    await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      line: 2,
      name: 'TP Line 2',
    });
    const lines = db.all(
      'SELECT * FROM topology WHERE project_id=? AND area=1 AND line IS NOT NULL',
      [pid],
    );
    assert.equal(lines.length, 3);
  });

  it('POST rejects missing area', async () => {
    const { status } = await req('POST', `/projects/${pid}/topology`, {
      name: 'No area',
    });
    assert.equal(status, 400);
  });

  it('GET returns all topology entries', async () => {
    const { status, data } = await req('GET', `/projects/${pid}/topology`);
    assert.equal(status, 200);
    assert(data.length >= 4); // 1 area + 3 lines
    const areas = data.filter((t) => t.line === null);
    const lines = data.filter((t) => t.line !== null);
    assert(areas.length >= 1);
    assert(lines.length >= 3);
  });

  it('PUT renames a topology entry in the database', async () => {
    const areaRow = db.get(
      'SELECT * FROM topology WHERE project_id=? AND area=1 AND line IS NULL',
      [pid],
    );
    await req('PUT', `/projects/${pid}/topology/${areaRow.id}`, {
      name: 'Renamed Area',
    });
    const updated = db.get('SELECT * FROM topology WHERE id=?', [areaRow.id]);
    assert.equal(updated.name, 'Renamed Area');
    assert.equal(updated.area, 1, 'area number should be unchanged');
  });

  it('PUT changes medium on a line', async () => {
    const lineRow = db.get(
      'SELECT * FROM topology WHERE project_id=? AND area=1 AND line=0',
      [pid],
    );
    await req('PUT', `/projects/${pid}/topology/${lineRow.id}`, {
      medium: 'RF',
    });
    const updated = db.get('SELECT * FROM topology WHERE id=?', [lineRow.id]);
    assert.equal(updated.medium, 'RF');
    assert.equal(updated.name, 'Backbone', 'name should be unchanged');
  });

  it('PUT returns 404 for nonexistent entry', async () => {
    const { status } = await req('PUT', `/projects/${pid}/topology/99999`, {
      name: 'x',
    });
    assert.equal(status, 404);
  });

  it('DELETE removes a topology entry', async () => {
    const lineRow = db.get(
      'SELECT * FROM topology WHERE project_id=? AND area=1 AND line=2',
      [pid],
    );
    await req('DELETE', `/projects/${pid}/topology/${lineRow.id}`);
    assert.equal(
      db.get('SELECT * FROM topology WHERE id=?', [lineRow.id]),
      null,
    );
  });

  it('DELETE returns 404 for nonexistent entry', async () => {
    const { status } = await req('DELETE', `/projects/${pid}/topology/99999`);
    assert.equal(status, 404);
  });

  it('topology names appear on devices via getProjectFull', async () => {
    await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Dev',
      area: 1,
      line: 1,
    });
    const { data: full } = await req('GET', `/projects/${pid}`);
    const dev = full.devices.find((d) => d.individual_address === '1.1.1');
    assert.equal(dev.area_name, 'Renamed Area');
    assert.equal(dev.line_name, 'TP Line 1');
  });

  it('topology operations generate audit log entries', async () => {
    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=?',
      [pid, 'topology'],
    );
    const creates = rows.filter((r) => r.action === 'create');
    const updates = rows.filter((r) => r.action === 'update');
    const deletes = rows.filter((r) => r.action === 'delete');
    assert(creates.length >= 1, 'should have create entries');
    assert(updates.length >= 1, 'should have update entries');
    assert(deletes.length >= 1, 'should have delete entries');
  });
});

// ── Cascade Delete ───────────────────────────────────────────────────────────

describe('Cascade Delete', () => {
  it('deleting a project removes rows from all child tables', async () => {
    const { data: p } = await req('POST', '/projects', {
      name: 'Cascade Test',
    });
    const pid = p.id;

    // Populate all child tables
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Dev A',
      area: 1,
      line: 1,
    });
    await req('POST', `/projects/${pid}/gas`, {
      address: '0/0/1',
      name: 'GA 1',
    });
    await req('POST', `/projects/${pid}/topology`, { area: 1, name: 'Area 1' });
    await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      line: 1,
      name: 'Line 1.1',
    });
    db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name) VALUES (?,?,?,?)',
      [pid, dev.id, 0, 'CO 1'],
    );
    db.run('INSERT INTO spaces (project_id, name, type) VALUES (?,?,?)', [
      pid,
      'Room 1',
      'Room',
    ]);
    await req('PATCH', `/projects/${pid}/gas/group-name`, {
      main: 0,
      name: 'Main Group',
    });

    // Verify rows exist in all tables
    assert(
      db.get('SELECT count(*) as c FROM devices WHERE project_id=?', [pid]).c >
        0,
    );
    assert(
      db.get('SELECT count(*) as c FROM group_addresses WHERE project_id=?', [
        pid,
      ]).c > 0,
    );
    assert(
      db.get('SELECT count(*) as c FROM com_objects WHERE project_id=?', [pid])
        .c > 0,
    );
    assert(
      db.get('SELECT count(*) as c FROM spaces WHERE project_id=?', [pid]).c >
        0,
    );
    assert(
      db.get('SELECT count(*) as c FROM topology WHERE project_id=?', [pid]).c >
        0,
    );
    assert(
      db.get('SELECT count(*) as c FROM ga_group_names WHERE project_id=?', [
        pid,
      ]).c > 0,
    );
    assert(
      db.get('SELECT count(*) as c FROM audit_log WHERE project_id=?', [pid])
        .c > 0,
    );

    // Delete project
    await req('DELETE', `/projects/${pid}`);

    // Verify ALL child tables are clean
    assert.equal(
      db.get('SELECT * FROM projects WHERE id=?', [pid]),
      null,
      'projects',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM devices WHERE project_id=?', [pid]).c,
      0,
      'devices',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM group_addresses WHERE project_id=?', [
        pid,
      ]).c,
      0,
      'group_addresses',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM com_objects WHERE project_id=?', [pid])
        .c,
      0,
      'com_objects',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM spaces WHERE project_id=?', [pid]).c,
      0,
      'spaces',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM topology WHERE project_id=?', [pid]).c,
      0,
      'topology',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM ga_group_names WHERE project_id=?', [
        pid,
      ]).c,
      0,
      'ga_group_names',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM audit_log WHERE project_id=?', [pid]).c,
      0,
      'audit_log',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM catalog_sections WHERE project_id=?', [
        pid,
      ]).c,
      0,
      'catalog_sections',
    );
    assert.equal(
      db.get('SELECT count(*) as c FROM catalog_items WHERE project_id=?', [
        pid,
      ]).c,
      0,
      'catalog_items',
    );
  });
});

// ── Transaction Rollback ─────────────────────────────────────────────────────

describe('Transaction Rollback', () => {
  it('db.transaction rolls back on error', () => {
    const countBefore = db.get('SELECT count(*) as c FROM projects').c;

    assert.throws(
      () => {
        db.transaction(({ run }) => {
          run('INSERT INTO projects (name) VALUES (?)', ['Should Not Persist']);
          throw new Error('simulated failure');
        });
      },
      { message: 'simulated failure' },
    );

    const countAfter = db.get('SELECT count(*) as c FROM projects').c;
    assert.equal(
      countAfter,
      countBefore,
      'no project should be inserted after rollback',
    );

    const row = db.get('SELECT * FROM projects WHERE name=?', [
      'Should Not Persist',
    ]);
    assert.equal(row, null, 'rolled-back row should not exist');
  });

  it('db.transaction commits on success', () => {
    const countBefore = db.get('SELECT count(*) as c FROM projects').c;

    const result = db.transaction(({ run }) => {
      const { lastInsertRowid } = run(
        'INSERT INTO projects (name) VALUES (?)',
        ['Transaction Success'],
      );
      return lastInsertRowid;
    });

    assert(result, 'should return the result from fn');
    const countAfter = db.get('SELECT count(*) as c FROM projects').c;
    assert.equal(countAfter, countBefore + 1);

    const row = db.get('SELECT * FROM projects WHERE name=?', [
      'Transaction Success',
    ]);
    assert(row, 'committed row should exist');

    // Cleanup
    db.run('DELETE FROM projects WHERE name=?', ['Transaction Success']);
  });
});

// ── Settings ─────────────────────────────────────────────────────────────────

describe('Settings', () => {
  it('GET /settings returns all settings as key-value object', async () => {
    const { status, data } = await req('GET', '/settings');
    assert.equal(status, 200);
    assert(typeof data === 'object');
    assert('knxip_host' in data);
    assert('knxip_port' in data);
  });

  it('PATCH /settings writes to the settings table', async () => {
    await req('PATCH', '/settings', {
      knxip_host: '10.0.0.1',
      knxip_port: '3672',
    });
    const host = db.get("SELECT value FROM settings WHERE key='knxip_host'");
    const port = db.get("SELECT value FROM settings WHERE key='knxip_port'");
    assert.equal(host.value, '10.0.0.1');
    assert.equal(port.value, '3672');
    // Restore
    await req('PATCH', '/settings', {
      knxip_host: '224.0.23.12',
      knxip_port: '3671',
    });
  });

  it('PATCH /settings coerces non-string values to string', async () => {
    await req('PATCH', '/settings', { active_project_id: 42 });
    const row = db.get(
      "SELECT value FROM settings WHERE key='active_project_id'",
    );
    assert.equal(row.value, '42');
    // Cleanup
    await req('PATCH', '/settings', { active_project_id: '' });
  });

  it('PATCH /settings does not write disallowed keys to the table', async () => {
    await req('PATCH', '/settings', { evil_key: 'hacked' });
    const row = db.get("SELECT value FROM settings WHERE key='evil_key'");
    assert.equal(row, null, 'disallowed key should not be in settings table');
  });
});

// ── Locations (Spaces) ───────────────────────────────────────────────────────

describe('Locations', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Location Tests' });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST /spaces creates a space row with correct columns', async () => {
    const { status, data } = await req('POST', `/projects/${pid}/spaces`, {
      name: 'Main Building',
      type: 'Building',
    });
    assert.equal(status, 200);
    const row = db.get('SELECT * FROM spaces WHERE id=?', [data.id]);
    assert(row);
    assert.equal(row.project_id, pid);
    assert.equal(row.name, 'Main Building');
    assert.equal(row.type, 'Building');
    assert.equal(row.parent_id, null);
  });

  it('POST /spaces creates a child space with parent_id', async () => {
    const building = db.get(
      'SELECT id FROM spaces WHERE project_id=? AND type=?',
      [pid, 'Building'],
    );
    const { status, data } = await req('POST', `/projects/${pid}/spaces`, {
      name: 'Ground Floor',
      type: 'Floor',
      parent_id: building.id,
    });
    assert.equal(status, 200);
    const row = db.get('SELECT * FROM spaces WHERE id=?', [data.id]);
    assert.equal(row.parent_id, building.id);
    assert.equal(row.type, 'Floor');
  });

  it('POST /spaces builds a multi-level hierarchy', async () => {
    const floor = db.get(
      'SELECT id FROM spaces WHERE project_id=? AND name=?',
      [pid, 'Ground Floor'],
    );
    const { data: room } = await req('POST', `/projects/${pid}/spaces`, {
      name: 'Living Room',
      type: 'Room',
      parent_id: floor.id,
    });
    const row = db.get('SELECT * FROM spaces WHERE id=?', [room.id]);
    assert.equal(row.parent_id, floor.id);

    // Verify the full tree: Building > Floor > Room
    const roomRow = db.get('SELECT * FROM spaces WHERE id=?', [room.id]);
    const floorRow = db.get('SELECT * FROM spaces WHERE id=?', [
      roomRow.parent_id,
    ]);
    const buildingRow = db.get('SELECT * FROM spaces WHERE id=?', [
      floorRow.parent_id,
    ]);
    assert.equal(buildingRow.name, 'Main Building');
    assert.equal(floorRow.name, 'Ground Floor');
    assert.equal(roomRow.name, 'Living Room');
  });

  it('POST /spaces rejects empty name', async () => {
    const { status } = await req('POST', `/projects/${pid}/spaces`, {
      name: '',
      type: 'Room',
    });
    assert.equal(status, 400);
    const { status: s2 } = await req('POST', `/projects/${pid}/spaces`, {});
    assert.equal(s2, 400);
  });

  it('POST /spaces defaults type to Room', async () => {
    const { data } = await req('POST', `/projects/${pid}/spaces`, {
      name: 'Unnamed Space',
    });
    const row = db.get('SELECT * FROM spaces WHERE id=?', [data.id]);
    assert.equal(row.type, 'Room');
  });

  it('PUT /spaces updates the name in the database', async () => {
    const space = db.get(
      'SELECT id FROM spaces WHERE project_id=? AND name=?',
      [pid, 'Living Room'],
    );
    await req('PUT', `/projects/${pid}/spaces/${space.id}`, {
      name: 'Kitchen',
    });
    const row = db.get('SELECT * FROM spaces WHERE id=?', [space.id]);
    assert.equal(row.name, 'Kitchen');
    assert.equal(row.type, 'Room', 'type should be unchanged');
  });

  it('PUT /spaces returns 404 for nonexistent space', async () => {
    const { status } = await req('PUT', `/projects/${pid}/spaces/99999`, {
      name: 'x',
    });
    assert.equal(status, 404);
  });

  it('device can be assigned to a space', async () => {
    const room = db.get('SELECT id FROM spaces WHERE project_id=? AND name=?', [
      pid,
      'Kitchen',
    ]);
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Light Switch',
      area: 1,
      line: 1,
      space_id: room.id,
    });
    const row = db.get('SELECT space_id FROM devices WHERE id=?', [dev.id]);
    assert.equal(row.space_id, room.id);
  });

  it('DELETE /spaces removes the space and unassigns devices', async () => {
    const room = db.get('SELECT id FROM spaces WHERE project_id=? AND name=?', [
      pid,
      'Kitchen',
    ]);
    const devBefore = db.get(
      'SELECT space_id FROM devices WHERE project_id=? AND individual_address=?',
      [pid, '1.1.1'],
    );
    assert.equal(devBefore.space_id, room.id);

    const { status } = await req(
      'DELETE',
      `/projects/${pid}/spaces/${room.id}`,
    );
    assert.equal(status, 200);

    assert.equal(
      db.get('SELECT * FROM spaces WHERE id=?', [room.id]),
      null,
      'space should be gone',
    );
    const devAfter = db.get(
      'SELECT space_id FROM devices WHERE project_id=? AND individual_address=?',
      [pid, '1.1.1'],
    );
    assert.equal(
      devAfter.space_id,
      null,
      'device should be unassigned from deleted space',
    );
  });

  it('DELETE /spaces reparents children to the deleted space parent', async () => {
    const floor = db.get(
      'SELECT id FROM spaces WHERE project_id=? AND name=?',
      [pid, 'Ground Floor'],
    );
    // Create a room under the floor
    const { data: room } = await req('POST', `/projects/${pid}/spaces`, {
      name: 'Bedroom',
      type: 'Room',
      parent_id: floor.id,
    });
    assert.equal(
      db.get('SELECT parent_id FROM spaces WHERE id=?', [room.id]).parent_id,
      floor.id,
    );

    // Delete the floor — bedroom should reparent to the building
    const building = db.get(
      'SELECT id FROM spaces WHERE project_id=? AND type=?',
      [pid, 'Building'],
    );
    await req('DELETE', `/projects/${pid}/spaces/${floor.id}`);

    const reparented = db.get('SELECT parent_id FROM spaces WHERE id=?', [
      room.id,
    ]);
    assert.equal(
      reparented.parent_id,
      building.id,
      'child should be reparented to deleted space parent',
    );
  });

  it('DELETE /spaces returns 404 for nonexistent space', async () => {
    const { status } = await req('DELETE', `/projects/${pid}/spaces/99999`);
    assert.equal(status, 404);
  });

  it('space operations generate audit log entries', async () => {
    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=? ORDER BY id',
      [pid, 'space'],
    );
    const creates = rows.filter((r) => r.action === 'create');
    const updates = rows.filter((r) => r.action === 'update');
    const deletes = rows.filter((r) => r.action === 'delete');
    assert(creates.length >= 1, 'should have create audit entries');
    assert(updates.length >= 1, 'should have update audit entries');
    assert(deletes.length >= 1, 'should have delete audit entries');
    // Check update detail has before/after
    const updateDetail = updates[0].detail;
    assert(
      updateDetail.includes('→'),
      `update detail should show before→after, got: ${updateDetail}`,
    );
  });
});

// ── Com Object GA Associations ──────────────────────────────────────────────

describe('Com Object GA Associations', () => {
  let pid, devId, coId;

  before(async () => {
    const { data: proj } = await req('POST', '/projects', {
      name: 'CO GA Tests',
    });
    pid = proj.id;
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Actuator',
      area: 1,
      line: 1,
    });
    devId = dev.id;
    for (const address of [
      '1/0/1',
      '1/0/2',
      '1/0/3',
      '1/0/4',
      '2/0/1',
      '3/0/1',
    ]) {
      const result = await req('POST', `/projects/${pid}/gas`, {
        address,
        name: address,
      });
      assert.equal(result.status, 200);
    }
    coId = db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name, ga_address, ga_send, ga_receive) VALUES (?,?,?,?,?,?,?)',
      [pid, devId, 0, 'Switch Output 1', '1/0/1', '1/0/1', '1/0/1'],
    ).lastInsertRowid;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('PATCH add appends a GA and rebuilds send/receive', async () => {
    const { status, data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        add: '1/0/2',
      },
    );
    assert.equal(status, 200);
    assert.equal(data.ga_address, '1/0/1 1/0/2');
    assert.equal(data.ga_send, '1/0/1', 'first GA should be send');
    assert.equal(data.ga_receive, '1/0/1 1/0/2', 'all GAs should be receive');

    const row = db.get(
      'SELECT ga_address, ga_send, ga_receive FROM com_objects WHERE id=?',
      [coId],
    );
    assert.equal(row.ga_address, '1/0/1 1/0/2');
    assert.equal(row.ga_send, '1/0/1');
    assert.equal(row.ga_receive, '1/0/1 1/0/2');
  });

  it('PATCH add does not duplicate an existing GA', async () => {
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        add: '1/0/1',
      },
    );
    assert.equal(
      data.ga_address,
      '1/0/1 1/0/2',
      'duplicate GA should not be added',
    );
  });

  it('PATCH remove deletes a GA and rebuilds send/receive', async () => {
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        remove: '1/0/1',
      },
    );
    assert.equal(data.ga_address, '1/0/2');
    assert.equal(data.ga_send, '1/0/2', 'remaining GA becomes send');
    assert.equal(data.ga_receive, '1/0/2');
  });

  it('PATCH remove of nonexistent GA is a no-op', async () => {
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        remove: '9/9/9',
      },
    );
    assert.equal(data.ga_address, '1/0/2', 'GA list should be unchanged');
  });

  it('PATCH reorder moves a GA to a new position and rebuilds send', async () => {
    // Start with two GAs: 1/0/2 1/0/3
    await req('PATCH', `/projects/${pid}/comobjects/${coId}/gas`, {
      add: '1/0/3',
    });
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        reorder: '1/0/3',
        position: 0,
      },
    );
    assert.equal(data.ga_address, '1/0/3 1/0/2');
    assert.equal(
      data.ga_send,
      '1/0/3',
      'reordered GA to position 0 becomes send',
    );
    assert.equal(data.ga_receive, '1/0/3 1/0/2');
  });

  it('PATCH reorder ignores request if GA not in list', async () => {
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        reorder: '9/9/9',
        position: 0,
      },
    );
    assert.equal(data.ga_address, '1/0/3 1/0/2', 'GA list should be unchanged');
  });

  it('PATCH add + remove in same request works', async () => {
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        add: '1/0/4',
        remove: '1/0/2',
      },
    );
    assert.equal(data.ga_address, '1/0/3 1/0/4');
    assert.equal(data.ga_send, '1/0/3');
    assert.equal(data.ga_receive, '1/0/3 1/0/4');
  });

  it('PATCH on empty com_object adds first GA', async () => {
    const emptyCoId = db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name, ga_address, ga_send, ga_receive) VALUES (?,?,?,?,?,?,?)',
      [pid, devId, 1, 'Empty CO', '', '', ''],
    ).lastInsertRowid;

    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${emptyCoId}/gas`,
      {
        add: '2/0/1',
      },
    );
    assert.equal(data.ga_address, '2/0/1');
    assert.equal(data.ga_send, '2/0/1');
    assert.equal(data.ga_receive, '2/0/1');
  });

  it('PATCH remove of last GA results in empty strings', async () => {
    const { data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        remove: '1/0/3',
      },
    );
    assert.equal(data.ga_address, '1/0/4');
    const { data: data2 } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      {
        remove: '1/0/4',
      },
    );
    assert.equal(data2.ga_address, '');
    assert.equal(data2.ga_send, '');
    assert.equal(data2.ga_receive, '');
  });

  it('PATCH returns 404 for nonexistent com_object', async () => {
    const { status } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/99999/gas`,
      {
        add: '1/0/1',
      },
    );
    assert.equal(status, 404);
  });

  it('rejects unknown GA binding, negative position, duplicate GA creation and deleting a linked GA', async () => {
    const { status: invalid } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      { add: '31/7/254' },
    );
    assert.equal(invalid, 400);
    const { status: invalidPos } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/gas`,
      { reorder: '1/0/1', position: -1 },
    );
    assert.equal(invalidPos, 400);
    const ga = db.get(
      'SELECT id FROM group_addresses WHERE project_id=? AND address=?',
      [pid, '1/0/1'],
    );
    const dup = await req('POST', `/projects/${pid}/gas`, {
      address: '1/0/1',
      name: 'Overwrite forbidden',
    });
    assert.equal(dup.status, 409);
    assert.equal(
      db.get('SELECT name FROM group_addresses WHERE id=?', [ga.id]).name,
      '1/0/1',
    );
    db.run(
      'UPDATE com_objects SET ga_address=?, ga_send=?, ga_receive=? WHERE id=?',
      ['1/0/1', '', '1/0/1', coId],
    );
    const noop = await req('PATCH', `/projects/${pid}/comobjects/${coId}/gas`, {
      add: '1/0/1',
    });
    assert.equal(noop.status, 200);
    assert.equal(noop.data.ga_send, '');
    assert.equal(noop.data.ga_receive, '1/0/1');
    const del = await req('DELETE', `/projects/${pid}/gas/${ga.id}`);
    assert.equal(del.status, 409);
    assert.ok(db.get('SELECT id FROM group_addresses WHERE id=?', [ga.id]));
    db.run(
      'UPDATE com_objects SET ga_address=?, ga_send=?, ga_receive=? WHERE id=?',
      ['', '', '', coId],
    );
  });

  it('PATCH generates an audit log entry', async () => {
    // Add a GA to trigger audit
    await req('PATCH', `/projects/${pid}/comobjects/${coId}/gas`, {
      add: '3/0/1',
    });
    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=? ORDER BY id DESC',
      [pid, 'com_object'],
    );
    assert(rows.length >= 1, 'should have audit entry for com_object');
    assert(
      rows[0].detail.includes('ga_address'),
      'audit detail should mention ga_address',
    );
  });
});

// ── Com Objects Listing ─────────────────────────────────────────────────────

describe('Com Objects Listing', () => {
  let pid, devId;

  before(async () => {
    const { data: proj } = await req('POST', '/projects', {
      name: 'CO List Tests',
    });
    pid = proj.id;
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Actuator',
      area: 1,
      line: 1,
    });
    devId = dev.id;
    db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name) VALUES (?,?,?,?)',
      [pid, devId, 0, 'Switch Output 1'],
    );
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('GET /comobjects returns com objects with device join', async () => {
    const { status, data } = await req('GET', `/projects/${pid}/comobjects`);
    assert.equal(status, 200);
    assert(Array.isArray(data));
    assert(data.length >= 1);
    const co = data.find((c) => c.object_number === 0);
    assert(co);
    assert.equal(co.device_address, '1.1.1');
    assert.equal(co.device_name, 'Test Actuator');
  });
});

// ── Com Object Flags/Priority (Object 3) ────────────────────────────────────

describe('Com Object Flags', () => {
  let pid, devId, coId;

  before(async () => {
    const { data: proj } = await req('POST', '/projects', {
      name: 'CO Flags Tests',
    });
    pid = proj.id;
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Actuator',
      area: 1,
      line: 1,
    });
    devId = dev.id;
    coId = db.run(
      'INSERT INTO com_objects (project_id, device_id, object_number, name, read, write, comm, tx, upd, read_on_init, priority, flags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [pid, devId, 0, 'Switch Output 1', 0, 1, 1, 1, 0, 0, 'low', 'CWT'],
    ).lastInsertRowid;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('PATCH flips a single flag and recomputes the composite flags string', async () => {
    const { status, data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/flags`,
      { read: true },
    );
    assert.equal(status, 200);
    assert.equal(data.read, true);
    assert.equal(data.flags, 'CRWT');

    const row = db.get(
      'SELECT read, write, comm, tx, upd, flags FROM com_objects WHERE id=?',
      [coId],
    );
    assert.equal(row.read, 1);
    assert.equal(row.flags, 'CRWT');
  });

  it('PATCH updates priority independently of the flag bits', async () => {
    const { status, data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/flags`,
      { priority: 'alarm' },
    );
    assert.equal(status, 200);
    assert.equal(data.priority, 'alarm');
    const row = db.get('SELECT priority FROM com_objects WHERE id=?', [coId]);
    assert.equal(row.priority, 'alarm');
  });

  it('PATCH toggles read_on_init', async () => {
    const { status, data } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/flags`,
      { read_on_init: true },
    );
    assert.equal(status, 200);
    assert.equal(data.read_on_init, true);
    const row = db.get('SELECT read_on_init FROM com_objects WHERE id=?', [
      coId,
    ]);
    assert.equal(row.read_on_init, 1);
  });

  it('rejects an unknown priority value', async () => {
    const { status } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/${coId}/flags`,
      { priority: 'urgent' },
    );
    assert.equal(status, 400);
  });

  it('404s for a com object that does not belong to the project', async () => {
    const { status } = await req(
      'PATCH',
      `/projects/${pid}/comobjects/99999/flags`,
      { read: true },
    );
    assert.equal(status, 404);
  });
});

// ── Audit Log ────────────────────────────────────────────────────────────────

describe('Audit Log', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Audit Tests' });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('GET /audit-log returns JSON with default limit', async () => {
    const { status, data } = await req('GET', `/projects/${pid}/audit-log`);
    assert.equal(status, 200);
    assert(Array.isArray(data));
    assert(data.length <= 500, 'should respect default limit of 500');
  });

  it('GET /audit-log?limit=N respects the limit parameter', async () => {
    const { data } = await req('GET', `/projects/${pid}/audit-log?limit=1`);
    assert(data.length <= 1, 'should return at most 1 row');
  });

  it('creating a project inserts an audit_log row', async () => {
    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND action=? AND entity=?',
      [pid, 'create', 'project'],
    );
    assert(
      rows.length >= 1,
      'should have at least one create project audit row',
    );
    assert.equal(rows[0].entity_id, 'Audit Tests');
  });

  it('updating a device records before/after in audit detail', async () => {
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Device',
      area: 1,
      line: 1,
    });
    await req('PUT', `/projects/${pid}/devices/${dev.id}`, {
      comment: 'hello world',
    });

    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND action=? AND entity=? ORDER BY id DESC',
      [pid, 'update', 'device'],
    );
    assert(rows.length >= 1);
    const detail = rows[0].detail;
    assert(
      detail.includes('comment'),
      `detail should mention changed field, got: ${detail}`,
    );
    assert(
      detail.includes('hello world'),
      `detail should include new value, got: ${detail}`,
    );
    assert(
      detail.includes('""'),
      `detail should show empty old value, got: ${detail}`,
    );
  });

  it('updating param_values records the diff in audit detail', async () => {
    const devRow = db.get(
      'SELECT id FROM devices WHERE project_id=? AND individual_address=?',
      [pid, '1.1.1'],
    );
    await req('PATCH', `/projects/${pid}/devices/${devRow.id}/param-values`, {
      'ref-1': 42,
    });
    await req('PATCH', `/projects/${pid}/devices/${devRow.id}/param-values`, {
      'ref-1': 99,
    });

    const rows = db.all(
      'SELECT * FROM audit_log WHERE project_id=? AND entity=? ORDER BY id DESC',
      [pid, 'param_values'],
    );
    assert(rows.length >= 2);
    const latest = rows[0].detail;
    assert(latest.includes('42'), `should show old value 42, got: ${latest}`);
    assert(latest.includes('99'), `should show new value 99, got: ${latest}`);
  });

  it('CSV endpoint returns all audit columns', async () => {
    const { status, headers, data } = await req(
      'GET',
      `/projects/${pid}/audit-log/csv`,
    );
    assert.equal(status, 200);
    assert(headers.get('content-type').includes('text/csv'));
    const lines = data.split('\n');
    assert.equal(lines[0], 'timestamp,action,entity,entity_id,detail');
    assert(lines.length > 1, 'should have data rows');
  });
});

// ── Telegrams ────────────────────────────────────────────────────────────────

describe('Telegrams', () => {
  let pid;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Telegram Tests' });
    pid = data.id;
    db.run(
      'INSERT INTO bus_telegrams (project_id, src, dst, type, raw_value) VALUES (?,?,?,?,?)',
      [pid, '1.1.1', '1/0/1', 'GroupValue_Write', '01'],
    );
    db.run(
      'INSERT INTO bus_telegrams (project_id, src, dst, type, raw_value) VALUES (?,?,?,?,?)',
      [pid, '1.1.1', '1/0/2', 'GroupValue_Write', '00'],
    );
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('GET /telegrams returns limited rows with default limit', async () => {
    const { status, data } = await req('GET', `/projects/${pid}/telegrams`);
    assert.equal(status, 200);
    assert(Array.isArray(data));
    assert(data.length <= 200, 'should respect default limit of 200');
  });

  it('GET /telegrams?limit=N respects the limit parameter', async () => {
    const { data } = await req('GET', `/projects/${pid}/telegrams?limit=1`);
    assert(data.length <= 1);
  });

  it('DELETE /telegrams clears all telegrams for project', async () => {
    const countBefore = db.get(
      'SELECT count(*) as c FROM bus_telegrams WHERE project_id=?',
      [pid],
    ).c;
    assert(countBefore >= 2);
    const { status } = await req('DELETE', `/projects/${pid}/telegrams`);
    assert.equal(status, 200);
    const countAfter = db.get(
      'SELECT count(*) as c FROM bus_telegrams WHERE project_id=?',
      [pid],
    ).c;
    assert.equal(countAfter, 0);
  });
});

// ── Parameter Model ─────────────────────────────────────────────────────────

describe('Parameter Model', () => {
  let pid, devId;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Param Model Tests',
    });
    pid = data.id;
    const { data: dev } = await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Device',
      area: 1,
      line: 1,
    });
    devId = dev.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('GET /devices/:did/param-model returns 404 for nonexistent device', async () => {
    const { status } = await req(
      'GET',
      `/projects/${pid}/devices/99999/param-model`,
    );
    assert.equal(status, 404);
  });

  it('GET /devices/:did/param-model returns no_model when device has no app_ref', async () => {
    const { status, data } = await req(
      'GET',
      `/projects/${pid}/devices/${devId}/param-model`,
    );
    assert.equal(status, 404);
    assert.equal(data.error, 'no_model');
  });
});

// ── Health ───────────────────────────────────────────────────────────────────

// ── Catalog ─────────────────────────────────────────────────────────────────

describe('Catalog', () => {
  let pid: number;

  before(async () => {
    const { data } = await req('POST', '/projects', { name: 'Catalog Tests' });
    pid = data.id;
    // Insert test catalog data directly
    db.run(
      'INSERT INTO catalog_sections (id, project_id, name, number, parent_id, mfr_id, manufacturer) VALUES (?,?,?,?,?,?,?)',
      ['SEC-1', pid, 'Actuators', 'ACT', null, 'M-0001', 'Test Mfr'],
    );
    db.run(
      'INSERT INTO catalog_sections (id, project_id, name, number, parent_id, mfr_id, manufacturer) VALUES (?,?,?,?,?,?,?)',
      [
        'SEC-2',
        pid,
        'Switch Actuators',
        'SWACT',
        'SEC-1',
        'M-0001',
        'Test Mfr',
      ],
    );
    db.run(
      'INSERT INTO catalog_items (id, project_id, name, number, section_id, product_ref, order_number, manufacturer, mfr_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [
        'ITEM-1',
        pid,
        'Switch 4x',
        'SW4',
        'SEC-2',
        'PROD-1',
        'ORD-001',
        'Test Mfr',
        'M-0001',
      ],
    );
    db.run(
      'INSERT INTO catalog_items (id, project_id, name, number, section_id, product_ref, order_number, manufacturer, mfr_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [
        'ITEM-2',
        pid,
        'Switch 8x',
        'SW8',
        'SEC-2',
        'PROD-2',
        'ORD-002',
        'Test Mfr',
        'M-0001',
      ],
    );
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('GET /catalog returns sections and items', async () => {
    const { status, data } = await req('GET', `/projects/${pid}/catalog`);
    assert.equal(status, 200);
    assert(Array.isArray(data.sections));
    assert(Array.isArray(data.items));
    assert.equal(data.sections.length, 2);
    assert.equal(data.items.length, 2);
  });

  it('GET /catalog items have in_use flag', async () => {
    const { data } = await req('GET', `/projects/${pid}/catalog`);
    for (const item of data.items) {
      assert('in_use' in item, `item ${item.name} should have in_use flag`);
    }
  });

  it('GET /catalog marks items as in_use when device has matching product_ref', async () => {
    // Create a device with PROD-1
    await req('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.1',
      name: 'Test Dev',
      area: 1,
      line: 1,
    });
    // Set product_ref directly (not exposed via API)
    const dev = db.get(
      "SELECT id FROM devices WHERE project_id=? AND individual_address='1.1.1'",
      [pid],
    );
    db.run('UPDATE devices SET product_ref=? WHERE id=?', ['PROD-1', dev.id]);

    const { data } = await req('GET', `/projects/${pid}/catalog`);
    const sw4 = data.items.find(
      (i: Record<string, unknown>) => i.name === 'Switch 4x',
    );
    const sw8 = data.items.find(
      (i: Record<string, unknown>) => i.name === 'Switch 8x',
    );
    assert.equal(sw4.in_use, true, 'Switch 4x should be in_use');
    assert.equal(sw8.in_use, false, 'Switch 8x should not be in_use');
  });

  it('POST /catalog/import returns 400 with no file', async () => {
    const form = new FormData();
    const res = await fetch(`${baseUrl}/projects/${pid}/catalog/import`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
  });

  it('POST /catalog/import returns 400 with wrong extension', async () => {
    const form = new FormData();
    form.append('file', new Blob(['test']), 'readme.txt');
    const res = await fetch(`${baseUrl}/projects/${pid}/catalog/import`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
  });

  it('POST /catalog/import returns 404 for nonexistent project', async () => {
    const form = new FormData();
    form.append('file', new Blob(['test']), 'test.knxprod');
    const res = await fetch(`${baseUrl}/projects/99999/catalog/import`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 404);
  });
});

// ── Catalog .knxprod import ─────────────────────────────────────────────────

describe('Catalog .knxprod import', () => {
  const KNXPROD = KNXPROD_LSTOUCH;
  let pid: number;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Knxprod Import Test',
    });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  if (!fs.existsSync(KNXPROD)) {
    it('skipped — 4295-LS-Touch-v5.1.knxprod not found', () => {});
  } else {
    it('imports a .knxprod and returns sections + items', async () => {
      const buf = fs.readFileSync(KNXPROD);
      const form = new FormData();
      form.append('file', new Blob([buf]), '4295-LS-Touch-v5.1.knxprod');
      const res = await fetch(`${baseUrl}/projects/${pid}/catalog/import`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      assert.equal(res.status, 200);
      assert.equal(data.ok, true);
      assert(Array.isArray(data.sections));
      assert(Array.isArray(data.items));
      assert.equal(data.sections.length, 1);
      assert.equal(data.items.length, 1);
    });

    it('imported section has correct data', async () => {
      const { data } = await req('GET', `/projects/${pid}/catalog`);
      const sec = data.sections.find(
        (s: Record<string, unknown>) => s.number === 'DI',
      );
      assert(sec, 'Display device section should exist');
      assert.equal(sec.name, 'Display device');
      assert.equal(sec.manufacturer, 'Albrecht Jung');
      assert.equal(sec.mfr_id, 'M-0004');
    });

    it('imported item has correct name, manufacturer, and bus current', async () => {
      const { data } = await req('GET', `/projects/${pid}/catalog`);
      assert.equal(data.items.length, 1);
      const item = data.items[0];
      assert.equal(item.name, 'LS-Touch');
      assert.equal(item.manufacturer, 'Albrecht Jung');
      assert.equal(item.order_number, '..459D1S..');
      assert.equal(item.bus_current, 60);
    });

    it('imported item has correct product_ref and h2p_ref', async () => {
      const { data } = await req('GET', `/projects/${pid}/catalog`);
      const item = data.items[0];
      assert(item.product_ref, 'should have product_ref');
      assert(
        item.product_ref.includes('M-0004'),
        'product_ref should contain manufacturer ID',
      );
    });

    it('importing again replaces existing catalog data (idempotent)', async () => {
      const buf = fs.readFileSync(KNXPROD);
      const form = new FormData();
      form.append('file', new Blob([buf]), '4295-LS-Touch-v5.1.knxprod');
      const res = await fetch(`${baseUrl}/projects/${pid}/catalog/import`, {
        method: 'POST',
        body: form,
      });
      assert.equal(res.status, 200);
      // Should still be 1 section and 1 item, not doubled
      const { data } = await req('GET', `/projects/${pid}/catalog`);
      assert.equal(data.sections.length, 1);
      assert.equal(data.items.length, 1);
    });
  }
});

describe('Health', () => {
  it('GET /health returns ok with timestamp', async () => {
    const { status, data } = await req('GET', '/health');
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert(data.ts, 'should include timestamp');
  });
});

// ── Master XML lookup routes ────────────────────────────────────────────────

describe('Master XML lookups', () => {
  it('GET /dpt-info returns an object (empty without project)', async () => {
    const { status, data } = await req('GET', '/dpt-info');
    assert.equal(status, 200);
    assert(typeof data === 'object');
  });

  it('GET /dpt-info?projectId=999 returns empty for nonexistent project', async () => {
    const { status, data } = await req('GET', '/dpt-info?projectId=999');
    assert.equal(status, 200);
    assert(typeof data === 'object');
  });

  it('GET /space-usages returns an array', async () => {
    const { status, data } = await req('GET', '/space-usages');
    assert.equal(status, 200);
    assert(Array.isArray(data));
  });

  it('GET /translations returns languages and translations', async () => {
    const { status, data } = await req('GET', '/translations');
    assert.equal(status, 200);
    assert(Array.isArray(data.languages));
    assert(typeof data.translations === 'object');
  });

  it('GET /medium-types returns an object', async () => {
    const { status, data } = await req('GET', '/medium-types');
    assert.equal(status, 200);
    assert(typeof data === 'object');
  });

  it('GET /mask-versions returns an object', async () => {
    const { status, data } = await req('GET', '/mask-versions');
    assert.equal(status, 200);
    assert(typeof data === 'object');
  });
});

// ── RTF to HTML ─────────────────────────────────────────────────────────────

describe('RTF to HTML', () => {
  it('POST /rtf-to-html returns 200 with html field', async () => {
    const rtf =
      '{\\rtf1\\ansi{\\fonttbl{\\f0 Times New Roman;}}\\pard Hello World}';
    const res = await fetch(`${baseUrl}/rtf-to-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: rtf,
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert(typeof data.html === 'string');
  });

  it('POST /rtf-to-html strips active markup but retains formatting', async () => {
    const rtf = String.raw`{\rtf1\ansi hello \b bold\b0 <img src="data:," onerror="AUDIT_MARKER"><script>AUDIT_MARKER</script><span style="background-image:url(data:,x)">safe</span>\par}`;
    const res = await fetch(`${baseUrl}/rtf-to-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: rtf,
    });
    assert.equal(res.status, 200);
    const { html } = (await res.json()) as { html: string };
    assert.match(html, /<strong>bold<\/strong>/);
    assert.doesNotMatch(
      html,
      /<img|<script|onerror|AUDIT_MARKER|background-image/i,
    );
  });

  it('POST /rtf-to-html returns 400 for empty body', async () => {
    const res = await fetch(`${baseUrl}/rtf-to-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '',
    });
    assert.equal(res.status, 400);
  });
});

// ── Topology/Space validation edge cases ────────────────────────────────────

describe('Topology validation', () => {
  let pid: number;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Topo Validation',
    });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('POST rejects area > 15', async () => {
    const { status } = await req('POST', `/projects/${pid}/topology`, {
      area: 16,
    });
    assert.equal(status, 400);
  });

  it('POST rejects negative area', async () => {
    const { status } = await req('POST', `/projects/${pid}/topology`, {
      area: -1,
    });
    assert.equal(status, 400);
  });

  it('POST rejects line > 15', async () => {
    const { status } = await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      line: 16,
    });
    assert.equal(status, 400);
  });

  it('PUT returns 400 with no valid fields', async () => {
    const { data: topo } = await req('POST', `/projects/${pid}/topology`, {
      area: 1,
      name: 'Test',
    });
    const { status } = await req(
      'PUT',
      `/projects/${pid}/topology/${topo.id}`,
      {},
    );
    assert.equal(status, 400);
  });
});

describe('Space validation', () => {
  let pid: number;

  before(async () => {
    const { data } = await req('POST', '/projects', {
      name: 'Space Validation',
    });
    pid = data.id;
  });

  after(async () => {
    await req('DELETE', `/projects/${pid}`);
  });

  it('PUT returns 400 with no valid fields', async () => {
    const { data: space } = await req('POST', `/projects/${pid}/spaces`, {
      name: 'Test Room',
    });
    const { status } = await req(
      'PUT',
      `/projects/${pid}/spaces/${space.id}`,
      {},
    );
    assert.equal(status, 400);
  });
});
