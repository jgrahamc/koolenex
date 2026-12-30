import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  displayObjectName,
  objectChannel,
  groupObjectsByChannel,
} from '../client/src/groupObjectLayout.ts';
import type { ComObjectWithDevice } from '../shared/types.ts';

it('explicit object ports override misleading imported group labels', () => {
  const make = (id: number, channel: string, name: string) =>
    ({ id, channel, name, function_text: '' }) as ComObjectWithDevice;
  const objects = [
    make(1, 'Shutter Actuator C+D', 'Channel C - Switch'),
    make(2, 'Wrong', 'Channel D - Switch'),
    make(3, 'Generic', 'Channel D - Status'),
  ];
  assert.equal(objectChannel(objects[0]!), 'Channel 3C');
  assert.equal(displayObjectName(objects[1]!.name), 'Channel 4D - Switch');
  assert.equal(displayObjectName('Channel 4D - Switch'), 'Channel 4D - Switch');
  assert.deepEqual(
    groupObjectsByChannel(objects).map((g) => [g.channel, g.objects.length]),
    [
      ['Channel 3C', 1],
      ['Channel 4D', 2],
    ],
  );
});
