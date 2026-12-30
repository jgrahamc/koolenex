import {
  matchesSearch,
  normalizeSearch,
  gaSearchFields,
} from '../searchMatch.ts';
import { useState, useEffect, useMemo } from 'react';
import { useDpt } from '../contexts.ts';
import { localizedModel } from '../dpt.ts';
import {
  Btn,
  TH,
  TD,
  SearchBox,
  SectionHeader,
  Empty,
  PinAddr,
  coGAs,
} from '../primitives.tsx';
import { useColumns, ColumnPicker, dlCSV } from '../columns.tsx';
import { DeviceTypeIcon } from '../icons.tsx';
import type { ComObjectWithDevice } from '../../../shared/types.ts';
import styles from './ComObjectsView.module.css';
import { GroupAddressBinding } from '../GroupAddressBinding.tsx';
import {
  displayObjectName,
  objectChannel,
  groupObjectsByChannel,
} from '../groupObjectLayout.ts';
import { useGroupObjectHighlight } from '../useGroupObjectHighlight.ts';

import type { ProjectFull } from '../../../shared/types.ts';

interface ComObjectsViewProps {
  data: ProjectFull | null;
}

export function ComObjectsView({ data }: ComObjectsViewProps) {
  const dpt = useDpt();
  const rowHighlight = useGroupObjectHighlight(
    String(data?.comObjects[0]?.project_id ?? ''),
  );
  const [search, setSearch] = useState(
    () => localStorage.getItem('knx-co-search') || '',
  );
  const [filterDevice, setFilterDevice] = useState(
    () => localStorage.getItem('knx-co-filter-device') || 'all',
  );
  useEffect(() => {
    try {
      localStorage.setItem('knx-co-search', search);
    } catch {}
  }, [search]);
  useEffect(() => {
    try {
      localStorage.setItem('knx-co-filter-device', filterDevice);
    } catch {}
  }, [filterDevice]);
  const { comObjects = [], devices = [], gas = [] } = data || {};
  const gaMap = Object.fromEntries(gas.map((g) => [g.address, g]));

  const CO_COLS = useMemo(
    () => [
      { id: 'object_number', label: '#', visible: true },
      { id: 'ga_address', label: 'GA / Binding', visible: true },
      { id: 'name', label: 'Name', visible: true },
      { id: 'channel', label: 'Channel', visible: true },
      { id: 'dpt', label: 'DPT', visible: true },
      { id: 'object_size', label: 'Size', visible: true },
      { id: 'flags', label: 'Flags', visible: true },
      { id: 'direction', label: 'Dir', visible: true },
      { id: 'device_name', label: 'Device Name', visible: false },
      { id: 'function_text', label: 'Object Function', visible: true },
    ],
    [],
  );
  const [coCols, saveCoCols] = useColumns('comobjects-bindings', CO_COLS);
  const [compact, setCompact] = useState(
    () => localStorage.getItem('knx-co-compact') !== 'false',
  );
  const visibleCols = compact
    ? CO_COLS.filter((c) =>
        ['object_number', 'ga_address', 'name'].includes(c.id),
      )
    : coCols.filter((c) => c.visible !== false);
  const toggleCompact = () => {
    setCompact(!compact);
    localStorage.setItem('knx-co-compact', String(!compact));
  };

  const searchText = normalizeSearch(search);
  const filtered = comObjects.filter((co) => {
    if (filterDevice !== 'all' && co.device_address !== filterDevice)
      return false;
    const common = [
      co.name,
      co.channel,
      objectChannel(co),
      displayObjectName(co.name),
      co.function_text,
      co.dpt,
      co.device_address,
      co.device_name,
      co.object_number,
    ];
    if (matchesSearch(searchText, ...common)) return true;
    // Keep each candidate binding together: do not satisfy different search
    // words with two otherwise unrelated group addresses on the same object.
    return coGAs(co).some((address) =>
      matchesSearch(
        searchText,
        ...common,
        address,
        ...gaSearchFields(gaMap[address]),
      ),
    );
  });

  const groupedCOs = useMemo(() => {
    const groups: Record<string, ComObjectWithDevice[]> = {};
    const order: string[] = [];
    for (const co of filtered) {
      if (!groups[co.device_address]) {
        groups[co.device_address] = [];
        order.push(co.device_address);
      }
      groups[co.device_address]!.push(co);
    }
    return order.map((addr) => ({ addr, cos: groups[addr]! }));
  }, [filtered]);
  const devMap2 = useMemo(
    () => Object.fromEntries(devices.map((d) => [d.individual_address, d])),
    [devices],
  );
  const [collapsedDevs, setCollapsedDevs] = useState<Record<string, boolean>>(
    {},
  );

  const exportCOCSV = () =>
    dlCSV(
      'koolenex-comobjects.csv',
      visibleCols,
      filtered,
      (id: string, co: ComObjectWithDevice) =>
        (
          ({
            device_address: co.device_address,
            object_number: co.object_number,
            channel: co.channel,
            name: co.name || '',
            dpt: co.dpt,
            object_size: co.object_size,
            ga_address: coGAs(co).join('; '),
            flags: co.flags,
            direction: co.direction,
            device_name: co.device_name,
            function_text: co.function_text,
          }) as Record<string, unknown>
        )[id] ?? '',
    );

  const flagColor = (f: string) =>
    f === 'T'
      ? 'var(--green)'
      : f === 'W'
        ? 'var(--accent)'
        : f === 'R'
          ? 'var(--amber)'
          : 'var(--muted)';

  return (
    <div className={styles.root}>
      <SectionHeader
        title="Group Objects"
        count={filtered.length}
        actions={[
          <SearchBox
            key="s"
            value={search}
            onChange={setSearch}
            placeholder="Search objects…"
          />,
          <select
            key="dev"
            value={filterDevice}
            onChange={(e) => setFilterDevice(e.target.value)}
            className={styles.filterSelect}
          >
            <option value="all">All Devices</option>
            {devices.map((d) => (
              <option key={d.id} value={d.individual_address}>
                {d.individual_address} — {d.name}
              </option>
            ))}
          </select>,
          <Btn
            key="compact"
            onClick={toggleCompact}
            color="var(--muted)"
            bg="var(--surface)"
          >
            {compact ? '▸ Details' : '▾ Compact'}
          </Btn>,
          ...(!compact
            ? [<ColumnPicker key="cp" cols={coCols} onChange={saveCoCols} />]
            : []),
          <Btn
            key="csv"
            onClick={exportCOCSV}
            color="var(--muted)"
            bg="var(--surface)"
          >
            ↓ CSV
          </Btn>,
        ]}
      />
      <div className={styles.scrollArea}>
        {groupedCOs.map(({ addr, cos }) => {
          const dev = devMap2[addr];
          const isCollapsed = !!collapsedDevs[addr];
          return (
            <div key={`dev-${addr}`}>
              <div className={styles.devGroupHeader} data-device-address={addr}>
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    setCollapsedDevs((p) => ({ ...p, [addr]: !p[addr] }));
                  }}
                  className={styles.chevron}
                >
                  {isCollapsed ? '▸' : '▾'}
                </span>
                <PinAddr
                  address={addr}
                  wtype="device"
                  className={styles.accentPinAddr}
                />
                {dev && (
                  <>
                    <DeviceTypeIcon
                      type={dev.device_type}
                      size={12}
                      style={{ color: 'var(--muted)' }}
                    />
                    <span className={styles.devName} title={dev.name}>
                      {dev.name}
                    </span>
                    {dev.manufacturer && (
                      <PinAddr
                        address={dev.manufacturer}
                        wtype="manufacturer"
                        className={styles.amberPinAddr}
                      >
                        {dev.manufacturer}
                      </PinAddr>
                    )}
                    {dev.model && (
                      <PinAddr
                        address={dev.model}
                        wtype="model"
                        className={styles.modelPinAddr}
                      >
                        {localizedModel(dev)}
                      </PinAddr>
                    )}
                  </>
                )}
                <span className={styles.count}>· {cos.length}</span>
              </div>
              {!isCollapsed && (
                <table className={styles.table}>
                  <thead>
                    <tr>
                      {visibleCols.map((col) => (
                        <TH
                          key={col.id}
                          className={
                            col.id === 'object_number'
                              ? styles.thObjNum
                              : col.id === 'channel'
                                ? styles.thChannel
                                : col.id === 'dpt'
                                  ? styles.thDpt
                                  : col.id === 'object_size'
                                    ? styles.thSizeNoWrap
                                    : col.id === 'ga_address'
                                      ? styles.thGaAddr
                                      : col.id === 'flags'
                                        ? styles.thFlags
                                        : col.id === 'direction'
                                          ? styles.thDirection
                                          : undefined
                          }
                        >
                          {col.label.toUpperCase().replace('GAS', 'GAs')}
                        </TH>
                      ))}
                    </tr>
                  </thead>
                  {groupObjectsByChannel(cos).map(({ channel, objects }) => (
                    <tbody key={channel}>
                      {visibleCols.length > 0 && (
                        <tr className={styles.channelSeparator}>
                          <th colSpan={visibleCols.length} scope="rowgroup">
                            {channel || 'No channel'}
                            <span className={styles.channelCount}>
                              {objects.length}{' '}
                              {objects.length === 1 ? 'object' : 'objects'}
                            </span>
                          </th>
                        </tr>
                      )}
                      {objects.map((co) => (
                        <tr key={co.id} {...rowHighlight(co)}>
                          {visibleCols.map((col) => {
                            switch (col.id) {
                              case 'object_number':
                                return (
                                  <TD key={col.id}>
                                    <span className={styles.textDim}>
                                      {co.object_number}
                                    </span>
                                  </TD>
                                );
                              case 'channel':
                                return (
                                  <TD key={col.id}>
                                    <span className={styles.channelMono}>
                                      {objectChannel(co) || '—'}
                                    </span>
                                  </TD>
                                );
                              case 'name':
                                return (
                                  <TD
                                    key={col.id}
                                    className={styles.objectNameCell}
                                  >
                                    <span title={co.function_text || undefined}>
                                      {displayObjectName(co.name) || '—'}
                                    </span>
                                  </TD>
                                );
                              case 'dpt':
                                return (
                                  <TD key={col.id}>
                                    <span
                                      className={styles.dptMono}
                                      title={dpt.hover(
                                        co.dpt ||
                                          coGAs(co)
                                            .map((a: string) => gaMap[a]?.dpt)
                                            .find(Boolean),
                                      )}
                                    >
                                      {dpt.display(
                                        co.dpt ||
                                          coGAs(co)
                                            .map((a: string) => gaMap[a]?.dpt)
                                            .find(Boolean),
                                      )}
                                    </span>
                                  </TD>
                                );
                              case 'object_size':
                                return (
                                  <TD key={col.id}>
                                    <span className={styles.sizeSmall}>
                                      {co.object_size || '—'}
                                    </span>
                                  </TD>
                                );
                              case 'ga_address':
                                return (
                                  <TD
                                    key={col.id}
                                    className={styles.bindingCell}
                                  >
                                    {coGAs(co).length ? (
                                      <span className={styles.gaCol}>
                                        {coGAs(co).map((ga: string) => (
                                          <span
                                            key={ga}
                                            className={styles.gaRow}
                                          >
                                            <PinAddr
                                              address={ga}
                                              wtype="ga"
                                              className={styles.gaPinAddr}
                                            />
                                            <GroupAddressBinding
                                              ga={gaMap[ga]}
                                            />
                                          </span>
                                        ))}
                                      </span>
                                    ) : (
                                      <span className={styles.textDim}>—</span>
                                    )}
                                  </TD>
                                );
                              case 'flags':
                                return (
                                  <TD key={col.id}>
                                    <span className={styles.flagsMono}>
                                      {(co.flags || '')
                                        .split('')
                                        .map((f: string, fi: number) => (
                                          <span
                                            key={fi}
                                            style={{ color: flagColor(f) }}
                                          >
                                            {f}
                                          </span>
                                        ))}
                                    </span>
                                  </TD>
                                );
                              case 'direction':
                                return (
                                  <TD key={col.id}>
                                    <span
                                      className={
                                        co.direction === 'output'
                                          ? styles.dirOutput
                                          : co.direction === 'input'
                                            ? styles.dirInput
                                            : styles.dirBoth
                                      }
                                    >
                                      {co.direction === 'output'
                                        ? '↑ Out'
                                        : co.direction === 'input'
                                          ? '↓ In'
                                          : '⇅ Both'}
                                    </span>
                                  </TD>
                                );
                              case 'device_name':
                                return (
                                  <TD key={col.id}>
                                    <span className={styles.dimSmall}>
                                      {co.device_name || '—'}
                                    </span>
                                  </TD>
                                );
                              case 'function_text':
                                return (
                                  <TD key={col.id}>
                                    <span className={styles.dimSmall}>
                                      {displayObjectName(co.function_text) ||
                                        '—'}
                                    </span>
                                  </TD>
                                );
                              default:
                                return null;
                            }
                          })}
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && <Empty icon="⇅" msg="No group objects" />}
      </div>
      <div className={styles.footer}>
        Flags:{' '}
        <span className={styles.footerMuted}>
          C=Communication · R=Read · W=Write · T=Transmit · U=Update
        </span>
      </div>
    </div>
  );
}
