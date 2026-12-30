import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createTestServer,
  req,
  KNXPROD_LSTOUCH,
  KNXPROD_MDT_RAIN,
  type TestServer,
} from './helpers.ts';
import { parseHardware, parseCatalog } from '../server/ets-hardware.ts';
import type { ZipEntry } from '../server/ets-zip.ts';
import type {
  Device,
  CatalogItem,
  ComObjectWithDevice,
} from '../shared/types.ts';
import {
  runProgramDevice,
  runVerifyDevice,
  _buildDeviceProgramming,
  loadProgrammableDevice,
} from '../server/routes/bus.ts';
import type { KnxBusManager } from '../server/knx-bus.ts';

const entry = (entryName: string, raw: string): ZipEntry => ({
  entryName,
  getData: () => Buffer.from(raw),
  release: () => {},
});
const mfr = 'M-0083';
const hardware =
  '<KNX><ManufacturerData><Manufacturer RefId="M-0083"><Hardware><Hardware Id="H"><Products><Product Id="P" Text="Same name" /></Products><Hardware2Programs><Hardware2Program Id="H2P-one"><ApplicationProgramRef RefId="EXACT-ONE"/></Hardware2Program><Hardware2Program Id="H2P-many"><ApplicationProgramRef RefId="EXACT-ONE"/><ApplicationProgramRef RefId="EXACT-TWO"/></Hardware2Program></Hardware2Programs></Hardware></Hardware></Manufacturer></ManufacturerData></KNX>';
const catalog =
  '<KNX><ManufacturerData><Manufacturer RefId="M-0083"><Catalog><CatalogSection Id="S"><CatalogItem Id="I1" Name="Same name" ProductRefId="P" Hardware2ProgramRefId="H2P-one"/><CatalogItem Id="I2" Name="Same name" ProductRefId="P" Hardware2ProgramRefId="H2P-many"/></CatalogSection></Catalog></Manufacturer></ManufacturerData></KNX>';

describe('exact catalog product and application selection', () => {
  it('uses the XML reference rather than deriving an application ID from a name or H2P string', () => {
    const maps = parseHardware([entry(mfr + '/Hardware.xml', hardware)], {});
    const { catalogItems } = parseCatalog(
      [entry(mfr + '/Catalog.xml', catalog)],
      {},
      maps.hwByProd,
      maps.hwByH2P,
      maps.appRefsByH2P,
    );
    assert.equal(catalogItems[0]!.app_ref, 'EXACT-ONE');
    assert.equal(
      catalogItems[1]!.app_ref,
      '',
      'ambiguous variant must not pick the first program',
    );
  });
});

describe('catalog draft integration (no bus)', () => {
  let h: TestServer, pid: number, other: number;
  const call = (method: string, path: string, body?: unknown) =>
    req(h.baseUrl, method, path, body);
  const items = async () =>
    (
      (await call('GET', `/projects/${pid}/catalog`)).data as {
        items: CatalogItem[];
      }
    ).items;
  const upload = async (file: string) => {
    const fd = new FormData();
    fd.append(
      'file',
      new Blob([fs.readFileSync(file)]),
      file.split('/').pop()!,
    );
    const r = await req(
      h.baseUrl,
      'POST',
      `/projects/${pid}/catalog/import`,
      fd,
      true,
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
  };
  const create = (id: string, address: string, extra = {}) =>
    call('POST', `/projects/${pid}/devices`, {
      catalog_item_id: id,
      individual_address: address,
      name: 'Catalog test',
      ...extra,
    });
  before(async () => {
    h = await createTestServer();
    pid = (
      (await call('POST', '/projects', { name: 'Catalog fixture' })).data as {
        id: number;
      }
    ).id;
    other = (
      (await call('POST', '/projects', { name: 'Separate project' })).data as {
        id: number;
      }
    ).id;
    await upload(KNXPROD_LSTOUCH);
    await upload(KNXPROD_MDT_RAIN);
  });
  after(() => h?.close());

  for (const [appRef, coCount, address] of [
    ['M-0004_A-5017-51-218F', 19, '1.1.1'],
    ['M-0083_A-004F-11-8F33', 3, '1.1.2'],
  ] as const) {
    it('imports and instantiates ' + appRef, async () => {
      const item = (await items()).find((i) => i.app_ref === appRef)!;
      assert.ok(item);
      const r = await create(item.id, address, {
        manufacturer: 'Wrong manufacturer',
        model: 'Wrong model',
        product_ref: 'WRONG',
        app_ref: 'WRONG',
        serial_number: 'FAKE',
      });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const d = r.data as Device & { comObjects: ComObjectWithDevice[] };
      assert.equal(d.app_ref, appRef);
      assert.equal(d.catalog_item_id, item.id);
      assert.equal(d.product_ref, item.product_ref);
      assert.equal(d.order_number, item.order_number);
      assert.equal(d.manufacturer, item.manufacturer);
      assert.equal(d.model, item.model);
      assert.equal(d.bus_current, item.bus_current);
      assert.equal(d.serial_number, '');
      assert.equal(d.status, 'unassigned');
      assert.deepEqual(JSON.parse(d.param_values), {});
      assert.equal(d.comObjects.length, coCount);
      assert.equal(
        new Set(d.comObjects.map((c) => c.object_number)).size,
        coCount,
      );
      assert.ok(
        d.comObjects.every(
          (c) =>
            c.device_id === d.id &&
            c.device_address === address &&
            !c.ga_address &&
            !c.ga_send &&
            !c.ga_receive,
        ),
      );
      const p = await call(
        'GET',
        `/projects/${pid}/devices/${d.id}/param-model`,
      );
      assert.equal(p.status, 200, JSON.stringify(p.data));
      const pm = p.data as {
        appId: string;
        params: Record<string, unknown>;
        currentValues: Record<string, unknown>;
      };
      assert.equal(pm.appId, appRef);
      assert.ok(Object.keys(pm.params).length > 0);
      assert.deepEqual(pm.currentValues, {});
      const all = (await call('GET', `/projects/${pid}/comobjects`))
        .data as ComObjectWithDevice[];
      assert.deepEqual(
        all.filter((c) => c.device_id === d.id),
        d.comObjects,
      );
      // Build the expected image offline to exercise the exact reference.
      // These derived bytes are NOT evidence of physical device compatibility.
      const built = _buildDeviceProgramming(d);
      assert.ok(built.ok, JSON.stringify(built));
      if (built.ok) assert.equal(built.appId, appRef);
      const refused = loadProgrammableDevice({
        deviceAddress: address,
        projectId: pid,
        deviceId: d.id,
      });
      assert.equal(refused.ok, false);
      if (!refused.ok) assert.equal(refused.body.error, 'catalog_draft');
      // A proxy throws if either operation even touches the bus manager.
      const neverBus = new Proxy(
        {},
        {
          get: () => {
            throw Error('BUS MUST NOT BE TOUCHED');
          },
        },
      ) as KnxBusManager;
      const prog = await runProgramDevice(
        neverBus,
        d,
        { deviceAddress: address, mode: 'full' },
        () => false,
      );
      const verify = await runVerifyDevice(neverBus, d, address);
      for (const result of [prog, verify]) {
        assert.equal(result?.status, 409);
        assert.equal(
          (result?.body as { error: string }).error,
          'catalog_draft',
        );
      }
    });
  }
  it('rejects duplicate address without replacing the existing device or links', async () => {
    const item = (await items())[0]!;
    const before = (await call('GET', `/projects/${pid}`)).data;
    assert.equal((await create(item.id, '1.1.1')).status, 409);
    assert.deepEqual((await call('GET', `/projects/${pid}`)).data, before);
  });
  it('rejects a catalog item from another project', async () => {
    const item = (await items())[0]!;
    assert.equal(
      (
        await call('POST', `/projects/${other}/devices`, {
          individual_address: '1.1.1',
          catalog_item_id: item.id,
        })
      ).status,
      404,
    );
  });
  it('rejects out-of-range/contradictory addresses', async () => {
    const item = (await items())[0]!;
    assert.equal((await create(item.id, '1.1.256')).status, 400);
    assert.equal((await create(item.id, '1.1.9', { line: 2 })).status, 400);
  });
  it('does not silently select a sibling product for an ambiguous or missing model', async () => {
    const item = (await items())[0]!;
    h.db.run('UPDATE catalog_items SET app_ref=? WHERE project_id=? AND id=?', [
      '',
      pid,
      item.id,
    ]);
    assert.equal((await create(item.id, '1.1.11')).status, 409);
    h.db.run('UPDATE catalog_items SET app_ref=? WHERE project_id=? AND id=?', [
      'M-FFFF_A-FFFF-FF-NOT_FOUND',
      pid,
      item.id,
    ]);
    assert.equal((await create(item.id, '1.1.11')).status, 409);
    h.db.run('UPDATE catalog_items SET app_ref=? WHERE project_id=? AND id=?', [
      item.app_ref,
      pid,
      item.id,
    ]);
    assert.equal((await call('GET', `/projects/${pid}/devices`)).status, 200);
  });
  it('retains the old metadata-only create path without accepting a forged app reference', async () => {
    const r = await call('POST', `/projects/${pid}/devices`, {
      individual_address: '1.1.12',
      name: 'Manual',
      app_ref: 'FORGED',
    });
    assert.equal(r.status, 200);
    assert.equal((r.data as Device).app_ref, '');
    assert.equal((r.data as Device).catalog_item_id, '');
  });
});
