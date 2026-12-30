import {
  matchesSearch,
  normalizeSearch,
  gaSearchFields,
} from '../searchMatch.ts';
import { useState, useEffect, useContext, useRef } from 'react';
import type { FeedTelegram } from './PinTelegramFeed.tsx';
import type { PinFn } from '../contexts.ts';
import type { ProjectFull } from '../../../shared/types.ts';
import type { ProjectActions } from '../contexts.ts';
import type {
  Device,
  ComObjectWithDevice,
  EnrichedGA,
  Space,
} from '../../../shared/types.ts';
import { PinContext, useDpt } from '../contexts.ts';
import { localizedModel } from '../dpt.ts';
import {
  Badge,
  Btn,
  Spinner,
  TabBar,
  TH,
  TD,
  PinAddr,
  SpacePath,
  coGAs,
} from '../primitives.tsx';
import { STATUS_COLOR, MaskCtx } from '../theme.ts';
import { DeviceTypeIcon } from '../icons.tsx';
import { DeviceNetworkDiagram } from '../diagram.tsx';
import { DeviceParameters } from './DeviceParameters.tsx';
import { PinTelegramFeed } from './PinTelegramFeed.tsx';
import { api } from '../api.ts';
import { EditableRtfField } from '../rtf.tsx';
import styles from './DevicePinPanel.module.css';
import { GroupAddressBinding } from '../GroupAddressBinding.tsx';
import {
  displayObjectName,
  objectChannel,
  groupObjectsByChannel,
} from '../groupObjectLayout.ts';
import { useGroupObjectHighlight } from '../useGroupObjectHighlight.ts';

interface DevicePinPanelProps {
  focusCOId?: number;
  focusGA?: string;
  COLMAP: Record<string, string>;
  dev: Device;
  devCOs: ComObjectWithDevice[];
  linkedGAs: EnrichedGA[];
  spacePath: (id: number) => string;
  gaMap: Record<string, EnrichedGA>;
  devMap: Record<string, Device>;
  spaces: Space[];
  allDevices: Device[];
  gaDeviceMap: Record<string, string[]>;
  allCOs: ComObjectWithDevice[];
  busConnected: boolean;
  devTelegrams: FeedTelegram[];
  onUpdateDevice: ProjectActions['updateDevice'] | null;
  onAddDevice: ProjectActions['addDevice'] | null;
  onUpdateComObjectGAs: ProjectActions['updateComObjectGAs'] | null;
  onUpdateComObjectFlags?: ProjectActions['updateComObjectFlags'];
  activeProjectId: number | null;
}

export function DevicePinPanel({
  focusCOId,
  focusGA,
  COLMAP,
  dev,
  devCOs,
  linkedGAs,
  spacePath: _spacePath,
  gaMap,
  devMap,
  spaces,
  allDevices,
  gaDeviceMap,
  allCOs,
  busConnected,
  devTelegrams,
  onUpdateDevice,
  onAddDevice,
  onUpdateComObjectGAs,
  onUpdateComObjectFlags,
  activeProjectId,
}: DevicePinPanelProps) {
  const pin = useContext(PinContext);
  const dpt = useDpt();
  const maskVersions = useContext(MaskCtx);
  const [reachability, setReachability] = useState<string | null>(null);
  const [identifying, setIdentifying] = useState(false);
  const [busInfo, setBusInfo] = useState<BusDeviceInfo | null>(null);
  const [readingInfo, setReadingInfo] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showDuplicate, setShowDuplicate] = useState(false);
  const [editName, setEditName] = useState(dev.name);
  const [editType, setEditType] = useState(dev.device_type || 'generic');
  const [saving, setSaving] = useState(false);

  // A diagram link asks for one exact database object, not just its ETS number.
  // Scope it to the current device and confirm the referenced binding still exists.
  const focusedCO =
    focusCOId === undefined
      ? undefined
      : devCOs.find(
          (co) =>
            co.id === focusCOId &&
            co.device_id === dev.id &&
            (!focusGA || coGAs(co).includes(focusGA)),
        );
  const targetId = focusedCO?.id;
  const [devTab, setDevTab] = useState(() =>
    focusCOId !== undefined
      ? 'comobjects'
      : localStorage.getItem('knx-pin-tab-device') || 'overview',
  );
  const objectTableRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusCOId !== undefined) setDevTab('comobjects');
  }, [focusCOId, focusGA, dev.id]);
  useEffect(() => {
    if (targetId === undefined || devTab !== 'comobjects') return;
    const frame = requestAnimationFrame(() => {
      const row = objectTableRef.current?.querySelector<HTMLTableRowElement>(
        `tr[data-co-id="${targetId}"]`,
      );
      row?.scrollIntoView({ block: 'center', inline: 'nearest' });
      row?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [targetId, focusGA, devTab]);
  const handleDevTab = (t: string) => {
    setDevTab(t);
    localStorage.setItem('knx-pin-tab-device', t);
  };

  const [compactObjects, setCompactObjects] = useState(
    () => localStorage.getItem('knx-device-objects-compact') !== 'false',
  );
  const toggleObjectDetails = () => {
    const next = !compactObjects;
    setCompactObjects(next);
    localStorage.setItem('knx-device-objects-compact', String(next));
  };
  const channelGroups = groupObjectsByChannel(devCOs);
  const rowHighlight = useGroupObjectHighlight(
    `${activeProjectId}:${dev.id}:${devTab}:${focusGA || ''}`,
    focusedCO && devTab === 'comobjects'
      ? `${focusedCO.project_id}:${focusedCO.id}`
      : undefined,
  );

  const devAddr = dev.individual_address;
  useEffect(() => {
    setReachability(null);
    setIdentifying(false);
    setEditing(false);
    setBusInfo(null);
    setReadingInfo(false);
  }, [devAddr]);

  const handleSave = async () => {
    if (!editName.trim() || !onUpdateDevice) return;
    setSaving(true);
    try {
      await onUpdateDevice(dev.id, {
        name: editName.trim(),
        device_type: editType,
      });
      setEditing(false);
    } catch (e) {
      console.error(e);
    }
    setSaving(false);
  };

  const handlePing = async () => {
    setReachability('checking');
    try {
      const gaAddresses = linkedGAs.map((g) => g.address);
      const result = (await api.busPing(gaAddresses, devAddr)) as {
        reachable: boolean;
      };
      setReachability(result.reachable ? 'reachable' : 'unreachable');
    } catch (_) {
      setReachability('unreachable');
    }
  };

  const handleIdentify = async () => {
    setIdentifying(true);
    try {
      await api.busIdentify(devAddr);
    } catch (_) {}
    setIdentifying(false);
  };

  const handleReadInfo = async () => {
    setReadingInfo(true);
    try {
      const info = await api.busDeviceInfo(devAddr);
      setBusInfo(info);
    } catch (e) {
      console.error(e);
      setBusInfo({ error: 'Failed to read device info' });
    }
    setReadingInfo(false);
  };

  const reachColor =
    reachability === 'reachable'
      ? 'var(--green)'
      : reachability === 'unreachable'
        ? 'var(--red)'
        : 'var(--dim)';

  return (
    <div className={styles.panel}>
      <div className={styles.inner}>
        {/* Header */}
        <div className={styles.header}>
          <DeviceTypeIcon
            type={editing ? editType : dev.device_type}
            size={28}
            style={{
              color:
                COLMAP[editing ? editType : dev.device_type] || 'var(--muted)',
            }}
          />
          <div className={styles.headerFlex}>
            <div
              onClick={
                dev.has_address && pin
                  ? () => pin('device', dev.individual_address)
                  : undefined
              }
              className={
                dev.has_address && pin
                  ? styles.devAddressClickable
                  : styles.devAddress
              }
              style={!dev.has_address ? { color: 'var(--amber)' } : undefined}
              title={
                !dev.has_address
                  ? 'No individual address assigned in the project yet'
                  : undefined
              }
            >
              {dev.has_address ? dev.individual_address : '-.-.-'}
            </div>
            {editing ? (
              <div className={styles.editRow}>
                <input
                  value={editName}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setEditName(e.target.value)
                  }
                  autoFocus
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Enter') handleSave();
                    if (e.key === 'Escape') setEditing(false);
                  }}
                  className={styles.editNameInput}
                />
                <select
                  value={editType}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    setEditType(e.target.value as Device['device_type'])
                  }
                  className={styles.editTypeSelect}
                >
                  {['generic', 'actuator', 'sensor', 'router'].map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <Btn
                  onClick={handleSave}
                  disabled={saving || !editName.trim()}
                  color="var(--green)"
                >
                  {saving ? <Spinner /> : 'Save'}
                </Btn>
                <Btn onClick={() => setEditing(false)} color="var(--dim)">
                  Cancel
                </Btn>
              </div>
            ) : (
              <div
                onClick={
                  onUpdateDevice
                    ? () => {
                        setEditName(dev.name);
                        setEditType(dev.device_type || 'generic');
                        setEditing(true);
                      }
                    : undefined
                }
                className={
                  onUpdateDevice ? styles.devNameClickable : styles.devName
                }
                title={onUpdateDevice ? 'Click to edit' : undefined}
              >
                {dev.name}
              </div>
            )}
            {dev.space_id && (
              <div className={styles.spaceRow}>
                <SpacePath
                  spaceId={dev.space_id}
                  spaces={spaces}
                  className={styles.spacePathDim}
                />
              </div>
            )}
          </div>
          <div className={styles.badgeWrap}>
            <Badge
              label={dev.status?.toUpperCase()}
              color={STATUS_COLOR[dev.status] || 'var(--dim)'}
            />
            {busConnected && (
              <>
                {reachability !== null && (
                  <Badge
                    label={
                      reachability === 'checking'
                        ? 'PINGING…'
                        : reachability === 'reachable'
                          ? 'REACHABLE'
                          : 'NO RESPONSE'
                    }
                    color={reachColor}
                  />
                )}
                <span
                  onClick={reachability !== 'checking' ? handlePing : undefined}
                  title="Ping device"
                  className={`bg ${reachability !== 'checking' ? styles.pingBtnActive : styles.pingBtnDisabled}`}
                >
                  PING
                </span>
                <span
                  onClick={!identifying ? handleIdentify : undefined}
                  title="Flash device LED"
                  className={`bg ${!identifying ? styles.identifyBtnActive : styles.identifyBtnDisabled}`}
                >
                  {identifying ? (
                    <>
                      <span className={styles.identifyDotActive} />
                      IDENTIFYING&hellip;
                    </>
                  ) : (
                    <>
                      <span className={styles.identifyDotIdle} />
                      IDENTIFY
                    </>
                  )}
                </span>
                <span
                  onClick={!readingInfo ? handleReadInfo : undefined}
                  title="Read device properties from bus"
                  className={`bg ${!readingInfo ? styles.scanBtnActive : styles.scanBtnDisabled}`}
                >
                  {readingInfo ? 'SCANNING…' : 'SCAN'}
                </span>
              </>
            )}
            {onAddDevice && (
              <span
                onClick={() => setShowDuplicate(true)}
                title="Duplicate this device"
                className={`bg ${styles.duplicateBtn}`}
              >
                DUPLICATE
              </span>
            )}
          </div>
        </div>
        {showDuplicate && onAddDevice && (
          <DuplicateDeviceModal
            dev={dev}
            data={{ devices: allDevices, spaces }}
            onAdd={onAddDevice}
            onClose={() => setShowDuplicate(false)}
          />
        )}

        {/* Tab bar */}
        <TabBar
          active={devTab}
          onChange={handleDevTab}
          tabs={[
            { id: 'overview', label: 'OVERVIEW' },
            ...(linkedGAs.length
              ? [{ id: 'gas', label: `GROUP ADDRESSES (${linkedGAs.length})` }]
              : []),
            ...(devCOs.length
              ? [
                  {
                    id: 'comobjects',
                    label: `GROUP OBJECTS (${devCOs.length})`,
                  },
                ]
              : []),
            ...(dev.app_ref ? [{ id: 'parameters', label: 'PARAMETERS' }] : []),
            { id: 'telegrams', label: 'MONITOR' },
          ]}
        />

        {/* Overview tab */}
        {devTab === 'overview' && (
          <>
            {busInfo && !busInfo.error && (
              <div className={styles.busInfoSection}>
                <div className={styles.busInfoLabel}>BUS INFO (LIVE)</div>
                <div className={styles.busInfoCard}>
                  {(() => {
                    const maskKey = busInfo.descriptor
                      ?.slice(0, 4)
                      ?.toLowerCase();
                    const mask = maskKey && maskVersions[maskKey];
                    return (
                      [
                        [
                          'Mask Version',
                          mask
                            ? `${mask.name} (0x${busInfo.descriptor})`
                            : busInfo.descriptor,
                        ],
                        ['Serial Number', busInfo.serialNumber],
                        [
                          'Manufacturer ID',
                          busInfo.manufacturerId != null
                            ? `0x${busInfo.manufacturerId.toString(16).padStart(4, '0').toUpperCase()} (${busInfo.manufacturerId})`
                            : null,
                        ],
                        [
                          'Firmware Revision',
                          busInfo.firmwareRevision != null
                            ? `${busInfo.firmwareRevision}`
                            : null,
                        ],
                        ['Order Info', busInfo.orderInfo],
                        ['Hardware Type', busInfo.hardwareType],
                        [
                          'Program Version',
                          busInfo.programVersion
                            ? `MfrID=${busInfo.programVersion.manufacturerId} DevType=${busInfo.programVersion.deviceType} AppVer=${busInfo.programVersion.appVersion}`
                            : null,
                        ],
                        mask
                          ? ['Management Model', mask.managementModel]
                          : null,
                      ] as ([string, string | number | null] | null)[]
                    )
                      .filter(Boolean)
                      .filter(
                        (entry): entry is [string, string | number] =>
                          entry != null && entry[1] != null,
                      )
                      .map(([label, value]) => (
                        <div key={label} className={styles.busInfoRow}>
                          <span className={styles.busInfoKey}>{label}</span>
                          <span className={styles.busInfoValue}>{value}</span>
                        </div>
                      ));
                  })()}
                </div>
              </div>
            )}
            {busInfo?.error && (
              <div className={styles.busInfoError}>{busInfo.error}</div>
            )}
            <div className={styles.overviewGrid}>
              {(
                [
                  [
                    'Manufacturer',
                    dev.manufacturer,
                    'manufacturer',
                    dev.manufacturer,
                  ],
                  ['Model', dev.model, 'model', localizedModel(dev)],
                  [
                    'Order #',
                    dev.order_number,
                    'order_number',
                    dev.order_number,
                  ],
                  ['Serial', dev.serial_number, null, dev.serial_number],
                  [
                    'Last Modified',
                    dev.last_modified?.slice(0, 10),
                    null,
                    dev.last_modified?.slice(0, 10),
                  ],
                  [
                    'Last Download',
                    dev.last_download?.slice(0, 10),
                    null,
                    dev.last_download?.slice(0, 10),
                  ],
                  dev.bus_current
                    ? [
                        'Bus Current',
                        dev.bus_current + ' mA',
                        null,
                        dev.bus_current + ' mA',
                      ]
                    : null,
                  dev.width_mm
                    ? [
                        'Width',
                        dev.width_mm + ' mm',
                        null,
                        dev.width_mm + ' mm',
                      ]
                    : null,
                ] as ([string, ValueCell, string | null, ValueCell] | null)[]
              )
                .filter(
                  (
                    entry,
                  ): entry is [string, ValueCell, string | null, ValueCell] =>
                    entry != null,
                )
                .filter(([, v]) => v)
                .map(([k, v, wt, display]) => (
                  <div
                    key={k}
                    className={`${wt && pin ? `bg ${styles.infoCardClickable}` : styles.infoCard}`}
                    onClick={wt && pin ? () => pin(wt, String(v)) : undefined}
                  >
                    <div className={styles.infoCardLabel}>{k}</div>
                    <div
                      className={
                        wt ? styles.infoCardValueLink : styles.infoCardValue
                      }
                    >
                      {display}
                    </div>
                  </div>
                ))}
            </div>
            <EditableRtfField
              label="DESCRIPTION"
              value={
                dev.description && dev.description !== dev.name
                  ? dev.description
                  : ''
              }
              onSave={
                onUpdateDevice
                  ? (v: string) => onUpdateDevice(dev.id, { description: v })
                  : undefined
              }
            />
            <EditableRtfField
              label="COMMENT"
              value={dev.comment || ''}
              onSave={
                onUpdateDevice
                  ? (v: string) => onUpdateDevice(dev.id, { comment: v })
                  : undefined
              }
            />
            <EditableRtfField
              label="INSTALLATION HINTS"
              value={dev.installation_hints || ''}
              onSave={
                onUpdateDevice
                  ? (v: string) =>
                      onUpdateDevice(dev.id, { installation_hints: v })
                  : undefined
              }
            />
            <SameDeviceSection
              dev={dev}
              allDevices={allDevices}
              spaces={spaces}
              pin={pin}
            />
          </>
        )}

        {/* Group Addresses tab */}
        {devTab === 'gas' && (
          <>
            {linkedGAs.length === 0 ? (
              <div className={styles.emptyTab}>No linked group addresses</div>
            ) : (
              <>
                <table className={styles.gaTable}>
                  <thead>
                    <tr>
                      <TH className={styles.thGaAddr}>ADDRESS</TH>
                      <TH>NAME</TH>
                      <TH className={styles.thGaDpt}>DPT</TH>
                    </tr>
                  </thead>
                  <tbody>
                    {linkedGAs.map((g) => (
                      <tr key={g.id} className="rh">
                        <TD>
                          <PinAddr
                            address={g.address}
                            wtype="ga"
                            className={styles.gaAddrCell}
                          />
                        </TD>
                        <TD>
                          <GroupAddressBinding ga={g} />
                        </TD>
                        <TD>
                          <span
                            className={styles.dimText}
                            title={dpt.hover(g.dpt)}
                          >
                            {dpt.display(g.dpt)}
                          </span>
                        </TD>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {gaDeviceMap && (
                  <DeviceNetworkDiagram
                    dev={dev}
                    linkedGAs={linkedGAs}
                    devCOs={devCOs}
                    gaDeviceMap={gaDeviceMap}
                    allCOs={allCOs}
                    devMap={devMap}
                    devTelegrams={devTelegrams}
                  />
                )}
              </>
            )}
          </>
        )}

        {/* Group Objects tab */}
        {devTab === 'comobjects' && (
          <>
            {devCOs.length === 0 ? (
              <div className={styles.emptyTab}>No group objects</div>
            ) : (
              <>
                <div className={styles.objectTableToolbar}>
                  <button
                    type="button"
                    className={styles.detailsToggle}
                    aria-expanded={!compactObjects}
                    onClick={toggleObjectDetails}
                  >
                    {compactObjects ? '▸ Details' : '▾ Compact'}
                  </button>
                </div>
                {focusCOId !== undefined && !focusedCO && (
                  <div className={styles.focusMissing} role="status">
                    The linked group object is no longer available for this
                    device.
                  </div>
                )}
                <div className={styles.coTableScroll} ref={objectTableRef}>
                  <table className={styles.coTable}>
                    <thead>
                      <tr>
                        <TH className={styles.thCoNum}>#</TH>
                        <TH className={styles.thBinding}>GA / BINDING</TH>
                        <TH>NAME</TH>
                        {!compactObjects && (
                          <>
                            <TH className={styles.thCoChannel}>CHANNEL</TH>
                            <TH>OBJECT FUNCTION</TH>
                            <TH className={styles.thCoDpt}>DPT</TH>
                            <TH className={styles.thCoSizeNoWrap}>SIZE</TH>
                            <TH className={styles.thCoFlags}>FLAGS</TH>
                          </>
                        )}
                      </tr>
                    </thead>
                    {channelGroups.map(({ channel, objects }) => (
                      <tbody key={channel}>
                        <tr className={styles.channelSeparator}>
                          <th colSpan={compactObjects ? 3 : 8} scope="rowgroup">
                            {channel || 'No channel'}
                            <span className={styles.channelCount}>
                              {objects.length}{' '}
                              {objects.length === 1 ? 'object' : 'objects'}
                            </span>
                          </th>
                        </tr>
                        {objects.map((co) => (
                          <tr key={co.id} {...rowHighlight(co)}>
                            <TD>
                              <span className={styles.dimText}>
                                {co.object_number}
                              </span>
                            </TD>
                            <TD className={styles.bindingCell}>
                              <span className={styles.gaCellWrap}>
                                {coGAs(co).map((ga: string, idx: number) => (
                                  <span
                                    key={ga}
                                    className={`${styles.gaRow}${co.id === targetId && ga === focusGA ? ' ' + styles.focusBinding : ''}`}
                                    data-focused-ga={
                                      co.id === targetId && ga === focusGA
                                        ? ga
                                        : undefined
                                    }
                                  >
                                    {onUpdateComObjectGAs &&
                                      coGAs(co).length > 1 && (
                                        <span className={styles.reorderCol}>
                                          {idx > 0 && (
                                            <span
                                              onClick={() =>
                                                onUpdateComObjectGAs(co.id, {
                                                  reorder: ga,
                                                  position: idx - 1,
                                                })
                                              }
                                              data-co-control=""
                                              className={styles.reorderArrow}
                                              title="Move up"
                                            >
                                              &#9650;
                                            </span>
                                          )}
                                          {idx < coGAs(co).length - 1 && (
                                            <span
                                              onClick={() =>
                                                onUpdateComObjectGAs(co.id, {
                                                  reorder: ga,
                                                  position: idx + 1,
                                                })
                                              }
                                              data-co-control=""
                                              className={styles.reorderArrow}
                                              title="Move down"
                                            >
                                              &#9660;
                                            </span>
                                          )}
                                        </span>
                                      )}
                                    <PinAddr
                                      address={ga}
                                      wtype="ga"
                                      className={styles.gaPinAddr}
                                    >
                                      {ga}
                                    </PinAddr>
                                    <GroupAddressBinding ga={gaMap[ga]} />
                                    {onUpdateComObjectGAs && (
                                      <span
                                        onClick={() =>
                                          onUpdateComObjectGAs(co.id, {
                                            remove: ga,
                                          })
                                        }
                                        title="Remove GA"
                                        data-co-control=""
                                        className={styles.gaRemoveBtn}
                                      >
                                        &#10005;
                                      </span>
                                    )}
                                  </span>
                                ))}
                                {onUpdateComObjectGAs && (
                                  <ComObjectGAAdder
                                    co={co}
                                    gaMap={gaMap}
                                    onAdd={(ga: string) =>
                                      onUpdateComObjectGAs(co.id, { add: ga })
                                    }
                                  />
                                )}
                              </span>
                            </TD>
                            <TD className={styles.objectNameCell}>
                              <span
                                className={styles.normalText}
                                title={co.function_text || undefined}
                              >
                                {displayObjectName(co.name) || '—'}
                              </span>
                            </TD>
                            {!compactObjects && (
                              <>
                                <TD>
                                  <span className={styles.mutedText}>
                                    {objectChannel(co)}
                                  </span>
                                </TD>
                                <TD>
                                  <span className={styles.mutedText}>
                                    {displayObjectName(co.function_text) || '—'}
                                  </span>
                                </TD>
                                <TD>
                                  <span
                                    className={styles.dimMono}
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
                                <TD>
                                  <span className={styles.dimNoWrap}>
                                    {co.object_size}
                                  </span>
                                </TD>
                                <TD>
                                  <ComObjectFlagsCell
                                    co={co}
                                    onUpdateComObjectFlags={
                                      onUpdateComObjectFlags
                                    }
                                  />
                                </TD>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    ))}
                  </table>
                </div>
              </>
            )}
          </>
        )}

        {/* Parameters tab */}
        {devTab === 'parameters' && (
          <DeviceParameters dev={dev} projectId={activeProjectId} />
        )}

        {/* Telegrams tab */}
        {devTab === 'telegrams' && (
          <PinTelegramFeed
            telegrams={devTelegrams}
            gaMap={gaMap}
            devMap={devMap}
            spaces={spaces}
          />
        )}
      </div>
    </div>
  );
}

// Inline GA adder for a com object
interface ComObjectGAAdderProps {
  co: ComObjectWithDevice;
  gaMap: Record<string, EnrichedGA>;
  onAdd: (ga: string) => void;
}

function ComObjectGAAdder({ co, gaMap, onAdd }: ComObjectGAAdderProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  if (!open) {
    return (
      <span
        onClick={() => setOpen(true)}
        data-co-control=""
        className={styles.gaLinkBtn}
        title="Link group address"
      >
        + link GA
      </span>
    );
  }

  const existing = new Set(coGAs(co));
  const allGAs = Object.values(gaMap);
  const sq = normalizeSearch(search);
  const availableGAs = allGAs.filter(
    (g) => !existing.has(g.address) && matchesSearch(sq, ...gaSearchFields(g)),
  );
  // Limit only the empty-query suggestions, never hide matching search results.
  const filtered = sq ? availableGAs : availableGAs.slice(0, 15);

  return (
    <div data-co-control="" className={styles.gaAdderWrap}>
      <div className={styles.gaAdderRow}>
        <input
          value={search}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setSearch(e.target.value)
          }
          autoFocus
          placeholder="Search GA..."
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) =>
            e.key === 'Escape' && setOpen(false)
          }
          className={styles.gaAdderInput}
        />
        <span onClick={() => setOpen(false)} className={styles.gaAdderCancel}>
          cancel
        </span>
      </div>
      {filtered.length > 0 && (
        <div className={styles.gaAdderDropdown}>
          {filtered.map((g) => (
            <div
              key={g.address}
              onClick={() => {
                onAdd(g.address);
                setOpen(false);
                setSearch('');
              }}
              className={`rh ${styles.gaAdderItem}`}
            >
              <span className={styles.gaAdderAddr}>{g.address}</span>
              <span className={styles.gaAdderName}>{g.name}</span>
            </div>
          ))}
        </div>
      )}
      {filtered.length === 0 && search && (
        <div className={styles.gaAdderEmpty}>No matching GAs</div>
      )}
    </div>
  );
}

// Object 3 (Group Object Table) flags/priority editing - a click on the
// FLAGS cell opens the checkboxes + priority editor. Every change saves
// immediately (no separate Save button), matching this panel's existing
// GA-link editing convention (ComObjectGAAdder above). These are the same
// raw columns bus.ts's buildDeviceProgramming() reads when constructing a
// real Object 3 write - see server/routes/gas.ts's flags-route comment -
// so an edit here takes effect on the device on the next Program/Verify,
// same as a parameter or GA-link edit.
const CO_FLAG_FIELDS: {
  key: 'comm' | 'read' | 'write' | 'tx' | 'upd';
  label: string;
}[] = [
  { key: 'comm', label: 'Communication' },
  { key: 'read', label: 'Read' },
  { key: 'write', label: 'Write' },
  { key: 'tx', label: 'Transmit' },
  { key: 'upd', label: 'Update' },
];
const CO_PRIORITIES = ['low', 'alarm', 'high', 'system'] as const;

interface ComObjectFlagsCellProps {
  co: ComObjectWithDevice;
  onUpdateComObjectFlags?: (
    coId: number,
    body: Record<string, unknown>,
  ) => void;
}

// The composite `flags` string (buildFlags(), ets-parser.ts) only ever
// encodes the 5 boolean C/R/W/T/U flags - it never carried Read-On-Init or
// Priority, so a cell showing just `co.flags` gave no visible sign that
// either had changed, even though the popover's own checkboxes updated
// correctly the instant you clicked: Read-On-Init checked in the popover,
// closed popover, cell still just said "CRT" - not a stale-data bug, a
// missing display. Appends a compact "·RI" when Read-On-Init is on and "·<initial>"
// for a non-default Priority (ETS's own default is Low, so that one stays
// silent) - same abbreviations DeviceCompareResults.tsx's FlagChips uses,
// just condensed for this column's narrow width instead of one chip each.
function flagsCellDisplay(co: ComObjectWithDevice): string {
  let s = co.flags || '';
  if (co.read_on_init) s += '·RI';
  if (co.priority && co.priority !== 'low') {
    s += '·' + co.priority[0]!.toUpperCase();
  }
  return s;
}

function ComObjectFlagsCell({
  co,
  onUpdateComObjectFlags,
}: ComObjectFlagsCellProps) {
  const [open, setOpen] = useState(false);

  if (!onUpdateComObjectFlags) {
    return <span className={styles.dimMono}>{flagsCellDisplay(co)}</span>;
  }

  return (
    <span data-co-control="" className={styles.flagsCellWrap}>
      <span
        onClick={() => setOpen((o) => !o)}
        className={styles.flagsCellClickable}
        title="Click to edit flags, priority and Read-On-Init"
      >
        {flagsCellDisplay(co)}
      </span>
      {open && (
        <>
          <div
            className={styles.flagsPopoverOverlay}
            onClick={() => setOpen(false)}
          />
          <div className={styles.flagsPopover}>
            <div className={styles.flagsPopoverLabel}>FLAGS</div>
            <div className={styles.flagsPopoverGrid}>
              {CO_FLAG_FIELDS.map(({ key, label }) => (
                <label key={key} className={styles.flagsCheckRow}>
                  <input
                    type="checkbox"
                    checked={!!co[key]}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      onUpdateComObjectFlags(co.id, {
                        [key]: e.target.checked,
                      })
                    }
                    className={styles.flagsCheckbox}
                  />
                  {label}
                </label>
              ))}
            </div>
            <label className={styles.flagsCheckRow}>
              <input
                type="checkbox"
                checked={!!co.read_on_init}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  onUpdateComObjectFlags(co.id, {
                    read_on_init: e.target.checked,
                  })
                }
                className={styles.flagsCheckbox}
              />
              Read On Init
            </label>
            <div className={styles.flagsPopoverDivider} />
            <div className={styles.flagsPopoverLabel}>PRIORITY</div>
            <select
              value={co.priority || 'low'}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                onUpdateComObjectFlags(co.id, { priority: e.target.value })
              }
              className={styles.flagsPrioritySelect}
            >
              {CO_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p[0]!.toUpperCase() + p.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </span>
  );
}

/** A space with its children, flattened into the location dropdown. */
/** What POST /bus/device-info reports back for a device. */
/** One value in the two-column overview grid. */
type ValueCell = string | number | null | undefined;

interface BusDeviceInfo {
  descriptor?: string;
  error?: string;
  manufacturerId?: number;
  address?: string;
  serialNumber?: string | null;
  programVersion?: {
    manufacturerId?: string;
    deviceType?: string;
    appVersion?: string;
  } | null;
  [key: string]: unknown;
}

interface SpaceOption extends Space {
  children: SpaceOption[];
}

/** One row of the flattened location dropdown. */
interface FlatSpace {
  id: number;
  name: string;
  type: Space['type'];
  depth: number;
}

interface DuplicateDeviceModalProps {
  dev: Device;
  data: Pick<ProjectFull, 'devices' | 'spaces'> | null;
  onAdd: ProjectActions['addDevice'];
  onClose: () => void;
}

function DuplicateDeviceModal({
  dev,
  data,
  onAdd,
  onClose,
}: DuplicateDeviceModalProps) {
  const { devices = [], spaces = [] } = data || {};
  const [name, setName] = useState(dev.name + ' (copy)');
  const [area, setArea] = useState(dev.area);
  const [line, setLine] = useState(dev.line);
  const [devNum, setDevNum] = useState(() => {
    const used = new Set(
      devices
        .filter((d) => d.area === dev.area && d.line === dev.line)
        .map((d) => parseInt(d.individual_address.split('.')[2] ?? '')),
    );
    for (let i = 1; i <= 255; i++) {
      if (!used.has(i)) return i;
    }
    return 1;
  });
  const [spaceId, setSpaceId] = useState<number | string>(dev.space_id || '');
  const [error, setError] = useState('');

  const recomputeDevNum = (a: number, l: number) => {
    const used = new Set(
      devices
        .filter((d) => d.area === a && d.line === l)
        .map((d) => parseInt(d.individual_address.split('.')[2] ?? '')),
    );
    for (let i = 1; i <= 255; i++) {
      if (!used.has(i)) return i;
    }
    return 1;
  };

  const address = `${area}.${line}.${devNum}`;
  const addressExists = devices.some((d) => d.individual_address === address);

  // Flatten spaces for dropdown
  const flatSpaces = (() => {
    const nodeMap: Record<number, SpaceOption> = {};
    for (const s of spaces) nodeMap[s.id] = { ...s, children: [] };
    const roots: SpaceOption[] = [];
    for (const s of spaces) {
      const node = nodeMap[s.id]!;
      const parent = s.parent_id ? nodeMap[s.parent_id] : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    const result: FlatSpace[] = [];
    const walk = (nodes: SpaceOption[], depth: number) => {
      for (const n of nodes.sort(
        (a, b) =>
          (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
          a.name.localeCompare(b.name),
      )) {
        result.push({ id: n.id, name: n.name, type: n.type, depth });
        walk(n.children, depth + 1);
      }
    };
    walk(roots, 0);
    return result;
  })();

  const handleSubmit = async () => {
    if (addressExists) {
      setError('Address already exists');
      return;
    }
    if (!name.trim()) {
      setError('Name is required');
      return;
    }
    setError('');

    const body = {
      individual_address: address,
      name: name.trim(),
      area,
      line,
      manufacturer: dev.manufacturer || '',
      model: dev.model || '',
      device_type: dev.device_type || 'generic',
      order_number: dev.order_number || '',
      medium: dev.medium || 'TP',
      product_ref: dev.product_ref || '',
      description: dev.description || '',
      space_id: spaceId || null,
    };

    const newDev = await onAdd(body);
    if (newDev && dev.param_values && dev.param_values !== '{}') {
      try {
        const pv =
          typeof dev.param_values === 'string'
            ? JSON.parse(dev.param_values)
            : dev.param_values;
        if (Object.keys(pv).length > 0) {
          await api.saveParamValues(
            (newDev as Device).project_id,
            (newDev as Device).id,
            pv,
          );
        }
      } catch (_) {}
    }
    if (newDev) onClose();
  };

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div
        className={styles.modalBox}
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className={styles.modalTitle}>Duplicate Device</div>
        <div className={styles.modalSubtitle}>
          Copy {dev.has_address ? dev.individual_address : '-.-.-'} (
          {dev.manufacturer} {dev.model}) with parameters. Group addresses and
          channel assignments are not copied.
        </div>

        {/* Name */}
        <div className={styles.fieldLabel}>NAME</div>
        <input
          value={name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setName(e.target.value)
          }
          autoFocus
          className={styles.nameInput}
        />

        {/* Address */}
        <div className={styles.fieldLabel}>
          INDIVIDUAL ADDRESS
          {addressExists && (
            <span className={styles.addrConflict}>already exists</span>
          )}
        </div>
        <div className={styles.addressWrap}>
          <input
            type="number"
            min={1}
            max={15}
            value={area}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              const a = +e.target.value;
              setArea(a);
              setDevNum(recomputeDevNum(a, line));
            }}
            className={styles.addrInput}
          />
          <span className={styles.addrDot}>.</span>
          <input
            type="number"
            min={0}
            max={15}
            value={line}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              const l = +e.target.value;
              setLine(l);
              setDevNum(recomputeDevNum(area, l));
            }}
            className={styles.addrInput}
          />
          <span className={styles.addrDot}>.</span>
          <input
            type="number"
            min={1}
            max={255}
            value={devNum}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setDevNum(+e.target.value)
            }
            className={styles.addrInputWide}
          />
        </div>

        {/* Location */}
        <div className={styles.fieldLabel}>LOCATION</div>
        <select
          value={spaceId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
            setSpaceId(+e.target.value || '')
          }
          className={styles.selectField}
        >
          <option value="">&mdash; None &mdash;</option>
          {flatSpaces.map((s) => (
            <option key={s.id} value={s.id}>
              {'  '.repeat(s.depth)}
              {s.name} ({s.type})
            </option>
          ))}
        </select>

        {error && <div className={styles.error}>{error}</div>}

        <div className={styles.actions}>
          <Btn onClick={onClose} color="var(--dim)">
            Cancel
          </Btn>
          <Btn
            onClick={handleSubmit}
            color="var(--green)"
            disabled={addressExists}
          >
            Duplicate
          </Btn>
        </div>
      </div>
    </div>
  );
}

interface SameDeviceSectionProps {
  dev: Device;
  allDevices: Device[];
  spaces: Space[];
  pin: PinFn;
}

function SameDeviceSection({
  dev,
  allDevices,
  spaces,
  pin,
}: SameDeviceSectionProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const key = dev.order_number || dev.model;
  if (!key || !allDevices) return null;
  const similar = allDevices.filter(
    (d) =>
      d.individual_address !== dev.individual_address &&
      (dev.order_number
        ? d.order_number === dev.order_number
        : d.model === dev.model),
  );
  if (!similar.length) return null;
  const toggleSelect = (addr: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(addr)) n.delete(addr);
      else n.add(addr);
      return n;
    });
  const compareSelected = () => {
    if (selected.size < 1 || !pin) return;
    pin('multicompare', [dev.individual_address, ...selected].join('|'));
  };
  return (
    <div className={styles.sameDevSection}>
      <div className={styles.sameDevHeader}>
        <span className={styles.sameDevLabel}>
          SAME DEVICE TYPE ({similar.length}) &mdash; {key}
        </span>
        {selected.size >= 1 && pin && (
          <Btn
            onClick={compareSelected}
            color="var(--accent)"
            className={styles.compareBtnSmall}
          >
            Compare {selected.size + 1} Devices
          </Btn>
        )}
      </div>
      <div className={styles.sameDevList}>
        {similar.map((d) => (
          <div
            key={d.individual_address}
            className={
              selected.has(d.individual_address)
                ? styles.sameDevRowSelected
                : styles.sameDevRowDefault
            }
          >
            {pin && (
              <input
                type="checkbox"
                checked={selected.has(d.individual_address)}
                onChange={() => toggleSelect(d.individual_address)}
                className={styles.selectCheck}
              />
            )}
            <PinAddr
              address={d.individual_address}
              wtype="device"
              className={styles.sameDevAddr}
            />
            <span className={styles.sameDevName}>{d.name}</span>
            {d.space_id && (
              <SpacePath
                spaceId={d.space_id}
                spaces={spaces}
                className={styles.spacePathSmall}
              />
            )}
            <Badge
              label={d.status?.toUpperCase()}
              color={STATUS_COLOR[d.status] || 'var(--dim)'}
            />
            <span
              onClick={() =>
                pin &&
                pin(
                  'compare',
                  `${dev.individual_address}|${d.individual_address}`,
                )
              }
              className={`bg ${styles.compareBtn}`}
            >
              COMPARE
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
