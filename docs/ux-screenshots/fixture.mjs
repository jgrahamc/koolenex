// Fabricated KNX data for documentation screenshots. No installation or
// project data was copied. The addresses are examples, not live devices.
const project = {
  id: 1,
  name: 'Koolenex UX demo',
  file_name: 'synthetic-demo.knxproj',
  created_at: '2026-12-30T00:00:00Z',
  updated_at: '2026-12-30T00:00:00Z',
  thumbnail: '',
  project_info: '{}',
};
function device(id, address, name, model, type, space) {
  return {
    id,
    project_id: 1,
    individual_address: address,
    name,
    model,
    manufacturer: 'Example Controls',
    device_type: type,
    order_number: 'DEMO-' + id,
    serial_number: '',
    description: '',
    comment: '',
    product_ref: '',
    area: 1,
    line: 1,
    area_name: 'Demo area',
    line_name: 'Demo TP line',
    medium: 'TP',
    status: 'programmed',
    last_modified: '',
    last_download: '',
    app_number: '',
    app_version: '',
    app_ref: '',
    parameters: '[]',
    param_values: '{}',
    space_id: space,
    model_translations: '{}',
    bus_current: 10,
    width_mm: 72,
    is_power_supply: 0,
    is_coupler: 0,
    is_rail_mounted: type === 'actuator' ? 1 : 0,
    installation_hints: '',
    floor_x: 0,
    floor_y: 0,
    has_address: 1,
    apdu_length: '',
    unconfirmed_writes_count: 0,
    unconfirmed_writes_detail: '[]',
    last_verify_match: null,
    last_verify_at: null,
    restart_withheld: 0,
    restart_withheld_at: null,
    restart_withheld_reason: null,
  };
}
const devices = [
  device(
    1,
    '1.1.10',
    'Switch actuator · cabinet A',
    'Switch actuator 8-fold',
    'actuator',
    4,
  ),
  device(
    2,
    '1.1.20',
    'Wall push button · boiler room',
    'Push button 4-fold',
    'sensor',
    3,
  ),
  device(
    3,
    '1.1.30',
    'Room controller · workshop',
    'Room controller',
    'sensor',
    5,
  ),
  device(
    4,
    '1.1.40',
    'Heating actuator · cabinet A',
    'Heating actuator 6-fold',
    'actuator',
    4,
  ),
];
const spaces = [
  {
    id: 1,
    project_id: 1,
    name: 'Demo building',
    type: 'Building',
    parent_id: null,
    sort_order: 0,
    usage_id: '',
  },
  {
    id: 2,
    project_id: 1,
    name: 'Ground floor',
    type: 'Floor',
    parent_id: 1,
    sort_order: 0,
    usage_id: '',
  },
  {
    id: 3,
    project_id: 1,
    name: 'Boiler room',
    type: 'Room',
    parent_id: 2,
    sort_order: 0,
    usage_id: '',
  },
  {
    id: 4,
    project_id: 1,
    name: 'Cabinet A',
    type: 'DistributionBoard',
    parent_id: 2,
    sort_order: 1,
    usage_id: '',
  },
  {
    id: 5,
    project_id: 1,
    name: 'Workshop',
    type: 'Room',
    parent_id: 2,
    sort_order: 2,
    usage_id: '',
  },
];
const gas = [],
  comObjects = [];
function ga(address, name, description, dpt = '1.001') {
  const [main_g, middle_g, sub_g] = address.split('/').map(Number);
  const existing = gas.find((g) => g.address === address);
  if (existing) return existing.address;
  gas.push({
    id: gas.length + 1,
    project_id: 1,
    address,
    name,
    description,
    dpt,
    main_g,
    middle_g,
    sub_g: sub_g ?? null,
    comment: '',
    main_group_name: main_g === 1 ? 'Lighting' : 'Heating',
    middle_group_name:
      middle_g === 1 ? 'Boiler room' : middle_g === 2 ? 'Workshop' : 'General',
    devices: [],
  });
  return address;
}
function object(
  d,
  number,
  name,
  channel,
  addresses,
  direction = 'input',
  fn = '',
  dpt = '1.001',
) {
  comObjects.push({
    id: comObjects.length + 1,
    project_id: 1,
    device_id: d.id,
    object_number: number,
    channel,
    name,
    function_text: fn,
    dpt,
    object_size: dpt.startsWith('9.') ? '2 bytes' : '1 bit',
    flags:
      direction === 'output' ? 'CRT' : direction === 'both' ? 'CRWT' : 'CW',
    direction,
    ga_address: addresses.join(' '),
    ga_send:
      direction === 'output' || direction === 'both' ? addresses[0] || '' : '',
    ga_receive:
      direction === 'input' || direction === 'both' ? addresses.join(' ') : '',
    read_on_init: 0,
    priority: 'low',
    read: direction !== 'input' ? 1 : 0,
    write: direction !== 'output' ? 1 : 0,
    comm: 1,
    tx: direction !== 'input' ? 1 : 0,
    upd: 0,
    device_address: d.individual_address,
    device_name: d.name,
  });
}
const loadNames = [
  ['kazanhaz mennyezet', 'Boiler room ceiling light'],
  ['kazanhaz falikar', 'Boiler room wall light'],
  ['kazanhaz pult', 'Boiler room counter light'],
  ['kazanhaz ajto', 'Boiler room door light'],
  ['workshop ceiling', 'Workshop ceiling light'],
  ['workshop bench', 'Workshop bench light'],
  ['corridor ceiling', 'Corridor ceiling light'],
  ['utility outlet', 'Utility outlet'],
];
for (let channel = 0; channel < 8; channel++) {
  const port = String.fromCharCode(65 + channel),
    [name, desc] = loadNames[channel];
  const base = channel * 4 + 1,
    mid = channel < 4 ? 1 : 2;
  const sw = ga(
    '1/' + mid + '/' + base,
    name + ' sw',
    desc + ' — switch command',
  );
  const fb = ga(
    '1/' + mid + '/' + (base + 1),
    name + ' fb',
    desc + ' — output state feedback',
  );
  const lock = ga(
    '1/' + mid + '/' + (base + 2),
    name + ' lock',
    desc + ' — inhibit output',
  );
  const timed = ga(
    '1/' + mid + '/' + (base + 3),
    name + ' timer',
    desc + ' — timed output',
  );
  object(
    devices[0],
    channel * 4,
    'Channel ' + port + ' - Switch',
    'Switch Actuator ' + port,
    [sw],
    'input',
    'On/off control',
  );
  object(
    devices[0],
    channel * 4 + 1,
    'Channel ' + port + ' - Status',
    'Switch Actuator ' + port,
    [fb],
    'output',
    'Feedback',
  );
  object(
    devices[0],
    channel * 4 + 2,
    'Channel ' + port + ' - Lock',
    'Switch Actuator ' + port,
    [lock],
    'input',
    'Lock',
  );
  object(
    devices[0],
    channel * 4 + 3,
    'Channel ' + port + ' - Timer',
    'Switch Actuator ' + port,
    [timed],
    'input',
    'Timed switch',
  );
}
object(
  devices[1],
  0,
  'Channel A - Switch',
  'Push button A',
  ['1/1/1'],
  'output',
  'Short press',
);
object(
  devices[1],
  1,
  'Channel A - LED status',
  'Push button A',
  ['1/1/2'],
  'input',
  'Feedback LED',
);
object(
  devices[1],
  2,
  'Channel B - Switch',
  'Push button B',
  ['1/1/1'],
  'output',
  'Second button, same GA',
);
object(
  devices[1],
  3,
  'Channel B - LED status',
  'Push button B',
  ['1/1/2'],
  'input',
  'Feedback LED',
);
object(
  devices[1],
  4,
  'Channel C - Switch',
  'Push button C',
  ['1/1/5'],
  'output',
);
object(
  devices[1],
  5,
  'Channel D - Switch',
  'Push button D',
  ['1/1/9'],
  'output',
);
object(
  devices[2],
  0,
  'Room temperature',
  'Temperature',
  [ga('2/1/1', 'workshop temperature', 'Measured room temperature', '9.001')],
  'output',
  'Temperature',
  '9.001',
);
object(
  devices[2],
  1,
  'Setpoint',
  'Temperature',
  [ga('2/1/2', 'workshop setpoint', 'Room temperature setpoint', '9.001')],
  'output',
  'Setpoint',
  '9.001',
);
object(devices[2], 2, 'Lighting override', 'Lighting', ['1/1/1'], 'output');
object(
  devices[3],
  0,
  'Channel A - Setpoint',
  'Heating A',
  ['2/1/2'],
  'input',
  'Temperature setpoint',
  '9.001',
);
object(
  devices[3],
  1,
  'Channel A - Temperature',
  'Heating A',
  ['2/1/1'],
  'input',
  'Room temperature',
  '9.001',
);
// Unassigned addresses in several groups, including a stored two-level GA.
ga('1/1/100', 'kazanhaz reserve', 'Reserved lighting control');
ga('1/2/100', 'workshop reserve', 'Unused lighting control');
ga('2/3', 'Heating reserve', 'Unassigned two-level address');
const deviceGAMap = {},
  gaDeviceMap = {};
for (const d of devices) deviceGAMap[d.individual_address] = [];
for (const g of gas) gaDeviceMap[g.address] = [];
for (const co of comObjects)
  for (const address of co.ga_address.split(' ').filter(Boolean)) {
    if (!deviceGAMap[co.device_address].includes(address))
      deviceGAMap[co.device_address].push(address);
    if (!gaDeviceMap[address].includes(co.device_address))
      gaDeviceMap[address].push(co.device_address);
  }
for (const g of gas) g.devices = gaDeviceMap[g.address];
export const data = {
  project,
  devices,
  gas,
  comObjects,
  spaces,
  deviceGAMap,
  gaDeviceMap,
  topology: [
    {
      id: 1,
      project_id: 1,
      area: 1,
      line: null,
      name: 'Demo area',
      medium: 'TP',
    },
    {
      id: 2,
      project_id: 1,
      area: 1,
      line: 1,
      name: 'Demo TP line',
      medium: 'TP',
    },
  ],
};
