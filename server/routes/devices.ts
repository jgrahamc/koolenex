import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { z } from 'zod';
import * as db from '../db.ts';
import { validateBody, paramId } from '../validate.ts';
import {
  DATA_DIR,
  APPS_DIR,
  makeUpdateBuilder,
  MAX_UPLOAD_BYTES,
  markDeviceModifiedIfProgrammed,
  clearPendingChanges,
  getPendingChangesFull,
} from './shared.ts';
import type { PendingChangeInput } from './shared.ts';
import type {
  CatalogItem,
  ComObjectWithDevice,
  Device,
} from '../../shared/types.ts';
import { inferType } from '../ets-parser.ts';
import { parseIA, formatIA } from '../../shared/address.ts';
import type { CatalogDefaultObject } from '../ets-app.ts';

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

// ── Devices ───────────────────────────────────────────────────────────────────
router.get('/projects/:id/devices', (req: Request, res: Response): void => {
  res.json(db.getDevices(paramId(req, 'id')));
});

router.post('/projects/:id/devices', (req: Request, res: Response): void => {
  const b = validateBody(
    req,
    z.object({
      individual_address: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/, 'Must be in X.Y.Z format'),
      name: z.string().optional(),
      description: z.string().optional(),
      comment: z.string().optional(),
      manufacturer: z.string().optional(),
      model: z.string().optional(),
      order_number: z.string().optional(),
      serial_number: z.string().optional(),
      product_ref: z.string().optional(),
      catalog_item_id: z.string().min(1).optional(),
      area: z.number().int().min(0).max(15).optional(),
      line: z.number().int().min(0).max(15).optional(),
      device_type: z.string().optional(),
      space_id: z.number().nullable().optional(),
      medium: z.string().optional(),
      area_name: z.string().optional(),
      line_name: z.string().optional(),
    }),
  );
  const pid = paramId(req, 'id');
  // The chosen catalog row carries an exact product and application revision.
  // Never look up by model/name, or accept an arbitrary app_ref from a client.
  const item = b.catalog_item_id
    ? db.get<CatalogItem>(
        'SELECT * FROM catalog_items WHERE project_id=? AND id=?',
        [pid, b.catalog_item_id],
      )
    : null;
  if (b.catalog_item_id && !item) {
    res.status(404).json({ error: 'Catalog item not found in this project' });
    return;
  }
  if (
    db.get(
      'SELECT id FROM devices WHERE project_id=? AND individual_address=?',
      [pid, b.individual_address],
    )
  ) {
    res.status(409).json({ error: 'Individual address already exists' });
    return;
  }
  const ia = parseIA(b.individual_address);
  if (
    item &&
    (!ia ||
      formatIA(ia) !== b.individual_address ||
      (b.area != null && b.area !== ia.area) ||
      (b.line != null && b.line !== ia.line))
  ) {
    res
      .status(400)
      .json({ error: 'Invalid or inconsistent individual address' });
    return;
  }

  const appRef = item?.app_ref || '';
  let defaults: CatalogDefaultObject[] = [];
  if (item) {
    if (item.h2p_ref && !appRef && !item.is_power_supply) {
      res.status(409).json({
        error:
          'Catalog item has no unambiguous declared application program. Import the original .knxprod again; multiple application programs require explicit selection in ETS.',
      });
      return;
    }
    if (appRef) {
      // Only a model matching the exact declared app ID is eligible. Old
      // cached models without a default object snapshot require re-import.
      try {
        if (!/^[a-zA-Z0-9_-]+$/.test(appRef)) throw Error('invalid app id');
        const parsed = JSON.parse(
          fs.readFileSync(path.join(APPS_DIR, appRef + '.json'), 'utf8'),
        );
        const snapshot = z
          .array(
            z.object({
              object_number: z.number().int().nonnegative(),
              channel: z.string(),
              name: z.string(),
              function_text: z.string(),
              dpt: z.string(),
              object_size: z.string(),
              flags: z.string(),
              direction: z.enum(['input', 'output', 'both']),
              read_on_init: z.number().int().min(0).max(1),
              priority: z.enum(['low', 'alarm', 'high', 'system']),
              read: z.number().int().min(0).max(1),
              write: z.number().int().min(0).max(1),
              comm: z.number().int().min(0).max(1),
              tx: z.number().int().min(0).max(1),
              upd: z.number().int().min(0).max(1),
            }),
          )
          .parse(parsed.catalogDefaults);
        if (
          parsed.appId !== appRef ||
          new Set(snapshot.map((o) => o.object_number)).size !== snapshot.length
        )
          throw Error('app or object identity mismatch');
        defaults = snapshot;
      } catch {
        res.status(409).json({
          error:
            'The exact application model or its default objects are unavailable. Import the matching .knxprod again.',
        });
        return;
      }
    }
  }
  const name = b.name || item?.name || b.individual_address;
  const model = item ? item.model || item.name : b.model || '';
  const manufacturer = item ? item.manufacturer : b.manufacturer || '';
  const productRef = item ? item.product_ref : b.product_ref || '';
  const deviceType = item
    ? inferType(name, productRef, model, { isCoupler: !!item.is_coupler })
    : b.device_type || 'generic';
  const lastInsertRowid = db.transaction(({ run }) => {
    const { lastInsertRowid: did } = run(
      `
      INSERT INTO devices
      (project_id,individual_address,name,description,comment,manufacturer,model,order_number,serial_number,product_ref,area,line,device_type,status,last_modified,last_download,app_number,app_version,space_id,medium,area_name,line_name,app_ref,catalog_item_id,bus_current,width_mm,is_power_supply,is_coupler,is_rail_mounted)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        pid,
        b.individual_address,
        name,
        b.description || '',
        b.comment || '',
        manufacturer,
        model,
        item ? item.order_number : b.order_number || '',
        item ? '' : b.serial_number || '',
        productRef,
        item ? ia!.area : (b.area ?? 1),
        item ? ia!.line : (b.line ?? 1),
        deviceType,
        'unassigned',
        '',
        '',
        '',
        '',
        b.space_id || null,
        b.medium || 'TP',
        b.area_name || '',
        b.line_name || '',
        appRef,
        item?.id || '',
        item?.bus_current || 0,
        item?.width_mm || 0,
        item?.is_power_supply || 0,
        item?.is_coupler || 0,
        item?.is_rail_mounted || 0,
      ],
    );
    for (const co of defaults) {
      run(
        `INSERT INTO com_objects
        (project_id,device_id,object_number,channel,name,function_text,dpt,object_size,flags,direction,ga_address,ga_send,ga_receive,read_on_init,priority,read,write,comm,tx,upd)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          pid,
          did,
          co.object_number,
          co.channel,
          co.name,
          co.function_text,
          co.dpt,
          co.object_size,
          co.flags,
          co.direction,
          '',
          '',
          '',
          co.read_on_init,
          co.priority,
          co.read,
          co.write,
          co.comm,
          co.tx,
          co.upd,
        ],
      );
    }
    return did;
  });
  db.audit(
    pid,
    'create',
    'device',
    b.individual_address,
    `Created device "${b.name || b.individual_address}"`,
  );
  db.scheduleSave();
  const device = db.get<Device>('SELECT * FROM devices WHERE id=?', [
    lastInsertRowid,
  ]);
  const comObjects = item
    ? db.all<ComObjectWithDevice>(
        'SELECT co.*, d.individual_address AS device_address, d.name AS device_name FROM com_objects co JOIN devices d ON co.device_id=d.id WHERE co.device_id=? ORDER BY co.object_number',
        [lastInsertRowid],
      )
    : undefined;
  res.json(comObjects ? { ...device, comObjects } : device);
});

router.put(
  '/projects/:pid/devices/:did',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    const b = validateBody(
      req,
      z.object({
        name: z.string().min(1).optional(),
        device_type: z.string().optional(),
        description: z.string().optional(),
        comment: z.string().optional(),
        installation_hints: z.string().optional(),
        floor_x: z.number().optional(),
        floor_y: z.number().optional(),
        // Set by a device-addressing write (AddressDeviceModal) to record
        // the physical serial actually written at this address.
        serial_number: z.string().optional(),
        // Assigns a real project address to a device imported with none
        // (has_address=0, see ets-parser.ts's synthetic-address handling).
        // Always also sets has_address=1.
        individual_address: z
          .string()
          .regex(/^\d+\.\d+\.\d+$/, 'Must be in X.Y.Z format')
          .optional(),
      }),
    );
    const old = db.get<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    if (!old) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const { track, sets, vals, diffs } = makeUpdateBuilder(old);
    if (b.name !== undefined) track('name', b.name.trim());
    if (b.device_type !== undefined)
      track('device_type', b.device_type || 'generic');
    if (b.description !== undefined) track('description', b.description);
    if (b.comment !== undefined) track('comment', b.comment);
    if (b.installation_hints !== undefined)
      track('installation_hints', b.installation_hints);
    // Clear last_verify_match/last_verify_at only on a genuine change vs.
    // the OLD value - callers can resend serial_number unchanged alongside
    // an unrelated field, which must not invalidate a still-accurate verify.
    let verifyInvalidated = false;
    if (b.serial_number !== undefined) {
      const trimmed = b.serial_number.trim();
      track('serial_number', trimmed);
      if (trimmed !== (old.serial_number ?? '')) verifyInvalidated = true;
    }
    if (
      b.individual_address !== undefined &&
      b.individual_address !== old.individual_address
    ) {
      verifyInvalidated = true;
      track('individual_address', b.individual_address);
      sets.push('has_address=1');
      // A stale serial from a prior address must not make the new address
      // look physically confirmed (has_address + non-empty serial_number,
      // see DeviceAddr). Only clear on a genuine reassignment (old.has_address
      // true) - not on a device's first-ever address from the synthetic
      // placeholder, where a just-entered serial is still valid. track()
      // (not a raw sets/vals push) keeps the clear visible in the audit diff.
      if (!b.serial_number && old.has_address) {
        track('serial_number', '');
      }
    }
    if (b.floor_x !== undefined) {
      sets.push('floor_x=?');
      vals.push(b.floor_x);
    }
    if (b.floor_y !== undefined) {
      sets.push('floor_y=?');
      vals.push(b.floor_y);
    }
    if (verifyInvalidated) {
      sets.push('last_verify_match=NULL', 'last_verify_at=NULL');
    }
    if (!sets.length) {
      res.status(400).json({ error: 'No fields to update' });
      return;
    }
    vals.push(did);
    try {
      db.run(`UPDATE devices SET ${sets.join(', ')} WHERE id=?`, vals);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('UNIQUE constraint')) {
        res.status(409).json({
          error: 'address_in_use',
          message: `Address ${b.individual_address} is already used by another device in this project.`,
        });
        return;
      }
      throw e;
    }
    db.audit(
      pid,
      'update',
      'device',
      (old.individual_address as string) || String(did),
      diffs.join('; ') || 'Updated position',
    );
    db.scheduleSave();
    res.json(db.get('SELECT * FROM devices WHERE id=?', [did]));
  },
);

// Reverts a device's project address back to "unassigned" - the
// address-assign route above only ever sets has_address=1, never back to 0.
// Refuses to touch a device with a non-empty serial_number (physically
// confirmed) - unassigning that would silently orphan real commissioning data.
router.patch(
  '/projects/:pid/devices/:did/unassign',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    const dev = db.get<Device>(
      'SELECT * FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    if (!dev) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (!dev.has_address) {
      res.status(400).json({
        error: 'not_assigned',
        message: 'This device has no project address to unassign.',
      });
      return;
    }
    if (dev.serial_number) {
      res.status(409).json({
        error: 'already_written',
        message:
          'This device has a physically-confirmed serial at this address - unassigning would orphan real commissioning data. Not supported here.',
      });
      return;
    }
    // Synthetic placeholder, same convention as ets-parser.ts: device number
    // starts at 256, past the real 0-255 KNX range, so it can't collide.
    // Reuses the device's current area/line; picks the first free number.
    const used = new Set(
      db
        .all<{
          individual_address: string;
        }>(
          'SELECT individual_address FROM devices WHERE project_id=? AND area=? AND line=? AND id!=?',
          [pid, dev.area, dev.line, did],
        )
        .map((r) => r.individual_address),
    );
    let n = 256;
    while (used.has(`${dev.area}.${dev.line}.${n}`)) n++;
    const placeholder = `${dev.area}.${dev.line}.${n}`;

    // Verify result was about an address this device no longer occupies.
    db.run(
      'UPDATE devices SET has_address=0, individual_address=?, status=?, last_verify_match=NULL, last_verify_at=NULL WHERE id=?',
      [placeholder, 'unassigned', did],
    );
    // Nothing left to program against, so no pending edits either.
    clearPendingChanges(did);
    db.audit(
      pid,
      'update',
      'device',
      dev.individual_address,
      `unassigned (was "${dev.individual_address}") on "${dev.name || did}"`,
    );
    db.scheduleSave();
    res.json(db.get('SELECT * FROM devices WHERE id=?', [did]));
  },
);

router.post(
  '/projects/:pid/floor-plan/:spaceId',
  upload.single('file'),
  (req: Request, res: Response): void => {
    if (!req.file) {
      res.status(400).json({ error: 'No file' });
      return;
    }
    const pid = paramId(req, 'pid');
    const spaceId = paramId(req, 'spaceId');
    const dir = path.join(DATA_DIR, 'floorplans');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(req.file.originalname) || '.png';
    const fname = `${pid}_${spaceId}${ext}`;
    fs.writeFileSync(path.join(dir, fname), req.file.buffer);
    res.json({ ok: true, fileName: fname });
  },
);

router.get(
  '/projects/:pid/floor-plan/:spaceId',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const spaceId = paramId(req, 'spaceId');
    const dir = path.join(DATA_DIR, 'floorplans');
    if (!fs.existsSync(dir)) {
      res.status(404).json({ error: 'No floor plan' });
      return;
    }
    const files = fs
      .readdirSync(dir)
      .filter((f: string) => f.startsWith(`${pid}_${spaceId}.`));
    if (!files.length) {
      res.status(404).json({ error: 'No floor plan' });
      return;
    }
    const filePath = path.join(dir, files[0]!);
    res.sendFile(filePath);
  },
);

router.delete(
  '/projects/:pid/floor-plan/:spaceId',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const spaceId = paramId(req, 'spaceId');
    const dir = path.join(DATA_DIR, 'floorplans');
    if (fs.existsSync(dir)) {
      for (const f of fs
        .readdirSync(dir)
        .filter((f: string) => f.startsWith(`${pid}_${spaceId}.`))) {
        fs.unlinkSync(path.join(dir, f));
      }
    }
    res.json({ ok: true });
  },
);

router.patch(
  '/projects/:pid/devices/:did/status',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    const b = validateBody(
      req,
      z.object({
        status: z.string(),
      }),
    );
    // Scoped to :pid, see the DELETE route below.
    const devS = db.get<Record<string, unknown>>(
      'SELECT individual_address, name, status FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    if (!devS) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    db.run('UPDATE devices SET status=? WHERE id=?', [b.status, did]);
    db.audit(
      pid,
      'update',
      'device',
      (devS?.individual_address as string) || String(did),
      `status: "${(devS?.status as string) ?? ''}" → "${b.status}" on "${(devS?.name as string) || String(did)}"`,
    );
    db.scheduleSave();
    res.json(db.get('SELECT * FROM devices WHERE id=?', [did]));
  },
);

router.delete(
  '/projects/:pid/devices/:did',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    // Scoped to :pid, not just :did, so a device id belonging to another
    // project can't be deleted (or audited) via this URL.
    const devD = db.get<Record<string, unknown>>(
      'SELECT individual_address, name FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    // Idempotent: not found in this project stays a 200.
    if (!devD) {
      res.json({ ok: true });
      return;
    }
    db.transaction(({ run }) => {
      run('DELETE FROM com_objects WHERE device_id=?', [did]);
      run('DELETE FROM devices WHERE id=?', [did]);
    });
    db.audit(
      pid,
      'delete',
      'device',
      (devD?.individual_address as string) || String(did),
      `Deleted device "${(devD?.name as string) || String(did)}"`,
    );
    db.scheduleSave();
    res.json({ ok: true });
  },
);

router.get(
  '/projects/:pid/devices/:did/param-model',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    const dev = db.get<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (!dev.app_ref) {
      res.status(404).json({
        error: 'no_model',
        message:
          'No param model available. Re-import the project to enable editing.',
      });
      return;
    }
    const safe = (dev.app_ref as string).replace(/[^a-zA-Z0-9_-]/g, '_');
    const modelPath = path.join(APPS_DIR, safe + '.json');
    if (!fs.existsSync(modelPath)) {
      res.status(404).json({
        error: 'no_model',
        message: 'Param model file not found. Re-import the project.',
      });
      return;
    }
    let model: unknown;
    try {
      model = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
    } catch (_e) {
      res.status(500).json({ error: 'Failed to read param model' });
      return;
    }
    let currentValues: Record<string, unknown> = {};
    try {
      currentValues = JSON.parse(
        (dev.param_values as string) || '{}',
      ) as Record<string, unknown>;
    } catch (_) {
      /* ignore */
    }
    res.json({ ...(model as Record<string, unknown>), currentValues });
  },
);

// The Programming page's "Modified" badge popover's own data source - what
// changed since this device's last download, resolved to a real label
// where that's cheap (ga_link/group_object_flag, one join against this
// project's own com_objects). param_value's `key` is a composite param
// reference (`<appId>_P-<id>_R-<ref>`) that only means something once
// matched against that app's own param-model tree (paramUI.ts's own
// instanceKey convention) - left unresolved here and returned raw; the
// client already has the machinery to resolve it (getParamModel +
// buildParamUI) and only needs to when there are few enough changes to
// actually display them (see the route's own doc note on the client side).
router.get(
  '/projects/:pid/devices/:did/pending-changes',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    const dev = db.get<{ id: number }>(
      'SELECT id FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const rows = getPendingChangesFull(did);
    const coRows = db.all<{
      object_number: number;
      name: string;
      channel: string;
    }>(
      'SELECT object_number, name, channel FROM com_objects WHERE device_id=?',
      [did],
    );
    const coByNumber = new Map(coRows.map((c) => [String(c.object_number), c]));
    const parseJson = (s: string | null): unknown => {
      if (!s) return null;
      try {
        return JSON.parse(s);
      } catch {
        return s;
      }
    };
    // group_object_flag's before/after are a composite object (see
    // gas.ts's own comment on why it's tracked as one unit, not one row
    // per field) - reduce it to just the field(s) that actually differ,
    // same spirit as the audit-log line gas.ts already writes for this
    // same edit.
    const FLAG_LABELS: Record<string, string> = {
      read: 'Read',
      write: 'Write',
      comm: 'Communication',
      tx: 'Transmit',
      upd: 'Update',
      read_on_init: 'Read On Init',
      priority: 'Priority',
    };
    const diffFlags = (
      oldVal: unknown,
      newVal: unknown,
    ): Array<{ field: string; from: string; to: string }> => {
      if (
        !oldVal ||
        !newVal ||
        typeof oldVal !== 'object' ||
        typeof newVal !== 'object'
      )
        return [];
      const out: Array<{ field: string; from: string; to: string }> = [];
      const ov = oldVal as Record<string, unknown>;
      const nv = newVal as Record<string, unknown>;
      for (const k of Object.keys(FLAG_LABELS)) {
        if (JSON.stringify(ov[k]) !== JSON.stringify(nv[k])) {
          const fmt = (v: unknown): string =>
            typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v ?? '');
          out.push({
            field: FLAG_LABELS[k]!,
            from: fmt(ov[k]),
            to: fmt(nv[k]),
          });
        }
      }
      return out;
    };
    const changes = rows.map((r) => {
      const co = coByNumber.get(r.key);
      const label = co
        ? co.name || co.channel || `Object ${r.key}`
        : `Object ${r.key}`;
      const oldVal = parseJson(r.baseline_value);
      const newVal = parseJson(r.current_value);
      return {
        kind: r.kind,
        key: r.key,
        updatedAt: r.updated_at,
        ...(r.kind === 'ga_link'
          ? {
              label: `GA link — ${label}`,
              from: String(oldVal ?? ''),
              to: String(newVal ?? ''),
            }
          : r.kind === 'group_object_flag'
            ? {
                label: `Flags — ${label}`,
                flagDiffs: diffFlags(oldVal, newVal),
              }
            : { label: null, from: oldVal, to: newVal }),
      };
    });
    res.json({ count: changes.length, changes });
  },
);

router.patch(
  '/projects/:pid/devices/:did/param-values',
  (req: Request, res: Response): void => {
    const pid = paramId(req, 'pid');
    const did = paramId(req, 'did');
    const devPV = db.get<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id=? AND project_id=?',
      [did, pid],
    );
    if (!devPV) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    let oldVals: Record<string, unknown> = {};
    try {
      oldVals = JSON.parse((devPV.param_values as string) || '{}') as Record<
        string,
        unknown
      >;
    } catch (_) {
      /* ignore */
    }
    const newVals = validateBody(req, z.record(z.string(), z.unknown()));
    const diffs: string[] = [];
    const pendingChanges: PendingChangeInput[] = [];
    for (const k of Object.keys(newVals)) {
      const ov = oldVals[k];
      const nv = newVals[k];
      if (JSON.stringify(ov) !== JSON.stringify(nv)) {
        diffs.push(`${k}: "${ov ?? ''}" → "${nv}"`);
        pendingChanges.push({
          kind: 'param_value',
          key: k,
          oldVal: ov,
          newVal: nv,
        });
      }
    }
    // Merge rather than replace, so a partial-key caller can't silently wipe
    // other parameters. A key dropped from a full resend (e.g. deactivated
    // under a Dynamic condition) is left in the JSON blob, unused but harmless.
    const mergedVals = { ...oldVals, ...newVals };
    db.run('UPDATE devices SET param_values=? WHERE id=?', [
      JSON.stringify(mergedVals),
      did,
    ]);
    db.audit(
      pid,
      'update',
      'param_values',
      (devPV.individual_address as string) || String(did),
      diffs.join('; ') ||
        `Updated parameters on "${(devPV.name as string) || String(did)}"`,
    );
    let deviceStatus: string | null = null;
    let verifyCleared = false;
    if (diffs.length) {
      ({ status: deviceStatus, verifyCleared } = markDeviceModifiedIfProgrammed(
        pid,
        did,
        pendingChanges,
      ));
    }
    db.scheduleSave();
    res.json({
      ok: true,
      ...(deviceStatus ? { device_status: deviceStatus } : {}),
      ...(verifyCleared
        ? { last_verify_match: null, last_verify_at: null }
        : {}),
    });
  },
);

export { router };
