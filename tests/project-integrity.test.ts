import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { persistDatabaseFile } from '../server/db.ts';
import { csvCell } from '../shared/csv.ts';

it('atomically replaces a database image and cleans up after failed rename', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koolenex-atomic-'));
  try {
    const file = path.join(dir, 'project.db');
    fs.writeFileSync(file, 'old');
    persistDatabaseFile(file, Buffer.from('new'));
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
    const blocked = path.join(dir, 'blocked.db');
    fs.mkdirSync(blocked);
    assert.throws(() =>
      persistDatabaseFile(blocked, Buffer.from('not installed')),
    );
    assert.deepEqual(fs.readdirSync(dir).sort(), ['blocked.db', 'project.db']);
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('sql.js persistence does not silently disable foreign keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koolenex-fk-'));
  const moduleUrl = new URL('../server/db.ts', import.meta.url).href;
  try {
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import * as db from ${JSON.stringify(moduleUrl)};
       await db.init();
       if (db.get('PRAGMA foreign_keys').foreign_keys !== 1) process.exit(2);
       db.save();
       if (db.get('PRAGMA foreign_keys').foreign_keys !== 1) process.exit(3);`,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(child.status, 0, child.stderr + child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('quoted CSV text cannot be interpreted as a spreadsheet formula', () => {
  assert.equal(csvCell('=1+1'), `"'=1+1"`);
  assert.equal(csvCell('  @SUM(1)'), `"'  @SUM(1)"`);
  assert.equal(csvCell(-12), '"-12"');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});
