import {
  matchesSearch,
  normalizeSearch,
  gaSearchFields,
} from '../searchMatch.ts';
import { useState, useEffect, useMemo, useContext } from 'react';
import type { EnrichedGA } from '../../../shared/types.ts';
import { useLocation } from 'react-router-dom';
import {
  useDpt,
  useProjectActions,
  useAppData,
  PinContext,
} from '../contexts.ts';
import {
  Btn,
  Badge,
  Chip,
  Spinner,
  TH,
  TD,
  SearchBox,
  SectionHeader,
  Empty,
  ConfirmModal,
  PinAddr,
} from '../primitives.tsx';
import { useColumns, ColumnPicker, dlCSV } from '../columns.tsx';
import { RtfText } from '../rtf.tsx';
import { errMessage } from '../api.ts';
import { usePersistedState } from '../hooks/usePersistedState.ts';
import styles from './GroupAddressesView.module.css';

export function GroupAddressesView() {
  const { projectData: data } = useAppData();
  const {
    createGA: onCreateGA,
    deleteGA: onDeleteGA,
    updateGA: onUpdateGA,
    renameGAGroup: onRenameGAGroup,
  } = useProjectActions();
  const onPin = useContext(PinContext);
  const location = useLocation();
  const locState = location.state as {
    jumpTo?: { main_g: number; middle_g: number | null };
  } | null;
  const jumpTo = locState?.jumpTo
    ? {
        main_g: locState.jumpTo.main_g,
        middle_g: locState.jumpTo.middle_g,
        ts: Date.now(),
      }
    : undefined;
  const dpt = useDpt();
  const [search, setSearch] = useState('');
  const [orphansOnly, setOrphansOnly] = useState(false);
  const [viewMode, setViewMode] = useState(
    () => localStorage.getItem('knx-ga-mode') || 'tree',
  );
  useEffect(() => {
    localStorage.setItem('knx-ga-mode', viewMode);
  }, [viewMode]);
  const [expand, setExpand] = usePersistedState<Record<string, boolean>>(
    'knx-ga-expand',
    {},
  );
  const [creating, setCreating] = useState(false);
  const [newAddr, setNewAddr] = useState('');
  const [newName, setNewName] = useState('');
  const [newDpt, setNewDpt] = useState('');
  const [newSaving, setNewSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<EnrichedGA | null>(null);
  const [deleteInProgress, setDeleteInProgress] = useState(false);
  const [actionError, setActionError] = useState('');
  // mid=null creates at main-group level
  const [inlineCreate, setInlineCreate] = useState<{
    main: number;
    mid: number | null;
  } | null>(null);
  const [inlineAddr, setInlineAddr] = useState('');
  const [inlineName, setInlineName] = useState('');
  const [inlineDpt, setInlineDpt] = useState('');
  const [inlineSaving, setInlineSaving] = useState(false);
  // middle=null edits the main group itself
  const [editGroup, setEditGroup] = useState<{
    main: number;
    middle: number | null;
  } | null>(null);
  const [editGAId, setEditGAId] = useState<number | null>(null);
  const { gas = [], devices = [], gaDeviceMap = {} } = data || {};

  const GA_COLS = useMemo(
    () => [
      { id: 'address', label: 'Address', visible: true },
      { id: 'name', label: 'Name', visible: true },
      { id: 'dpt', label: 'DPT', visible: true },
      { id: 'devices', label: 'Devices', visible: true },
      { id: 'main_group', label: 'Main Group', visible: false },
      { id: 'middle_group', label: 'Middle Group', visible: false },
      { id: 'description', label: 'Description', visible: false },
      { id: 'comment', label: 'Comment', visible: false },
    ],
    [],
  );
  const [gaCols, saveGaCols] = useColumns('groups', GA_COLS);
  const gcv = (id: string) =>
    gaCols.find((c) => c.id === id)?.visible !== false;

  const exportGACSV = () =>
    dlCSV(
      'koolenex-group-addresses.csv',
      gaCols,
      filtered,
      (id: string, g: EnrichedGA) =>
        ({
          address: g.address,
          name: g.name,
          dpt: g.dpt,
          devices: (gaDeviceMap[g.address] || []).length,
          main_group: `${g.main_g}${g.main_group_name ? ' — ' + g.main_group_name : ''}`,
          middle_group: `${g.middle_g}${g.middle_group_name ? ' — ' + g.middle_group_name : ''}`,
          description: g.description || '',
          comment: g.comment || '',
        })[id] ?? '',
    );

  useEffect(() => {
    if (!jumpTo) return;
    const { main_g, middle_g } = jumpTo;
    const newExpand: Record<string, boolean> = {};
    for (const g of gas) {
      newExpand[g.main_g] = g.main_g === main_g;
      newExpand[`${g.main_g}/${g.middle_g}`] =
        g.main_g === main_g && middle_g !== null && g.middle_g === middle_g;
    }
    setViewMode('tree');
    setSearch('');
    setOrphansOnly(false);
    setExpand(newExpand);
  }, [jumpTo]);

  const handleCreate = async () => {
    if (!newAddr.trim() || !newName.trim() || !onCreateGA) return;
    setNewSaving(true);
    setActionError('');
    try {
      await onCreateGA({
        address: newAddr.trim(),
        name: newName.trim(),
        dpt: newDpt.trim(),
      });
      setNewAddr('');
      setNewName('');
      setNewDpt('');
      setCreating(false);
    } catch (e) {
      setActionError(errMessage(e));
    }
    setNewSaving(false);
  };

  const nextAddrForMain = (main: number) => {
    const mids = gas.filter((g) => g.main_g === main).map((g) => g.middle_g);
    const maxMid = mids.length ? Math.max(...mids) : -1;
    return `${main}/${maxMid + 1}`;
  };

  const nextAddrForMid = (main: number, mid: number) => {
    const subs = gas
      .filter((g) => g.main_g === main && g.middle_g === mid && g.sub_g != null)
      .map((g) => g.sub_g);
    const maxSub = subs.length ? Math.max(...subs) : -1;
    return `${main}/${mid}/${maxSub + 1}`;
  };

  const openInlineCreate = (
    e: React.MouseEvent,
    main: number,
    mid: number | null = null,
  ) => {
    e.stopPropagation();
    const addr =
      mid === null ? nextAddrForMain(main) : nextAddrForMid(main, mid);
    setInlineCreate({ main, mid });
    setInlineAddr(addr);
    setInlineName('');
    setInlineDpt('');
  };

  const handleInlineCreate = async () => {
    if (!inlineAddr.trim() || !inlineName.trim() || !onCreateGA) return;
    setInlineSaving(true);
    setActionError('');
    try {
      await onCreateGA({
        address: inlineAddr.trim(),
        name: inlineName.trim(),
        dpt: inlineDpt.trim(),
      });
      setInlineCreate(null);
    } catch (_) {}
    setInlineSaving(false);
  };

  const startEditGroup = (
    e: React.MouseEvent,
    main: number,
    middle: number | null,
  ) => {
    e.stopPropagation();
    setEditGroup({ main, middle });
  };

  const startEditGA = (e: React.MouseEvent, ga: EnrichedGA) => {
    e.stopPropagation();
    setEditGAId(ga.id);
  };

  useEffect(() => {
    try {
      localStorage.setItem('knx-ga-expand', JSON.stringify(expand));
    } catch {}
  }, [expand]);

  const searchText = normalizeSearch(search);
  // A GA is an orphan only when no communication object links to it,
  // regardless of the object's direction or communication flags.
  const isOrphan = (g: EnrichedGA) =>
    (gaDeviceMap[g.address]?.length ?? 0) === 0;
  const orphanCount = gas.filter(isOrphan).length;
  const filtered = gas.filter(
    (g) =>
      (!orphansOnly || isOrphan(g)) &&
      matchesSearch(searchText, ...gaSearchFields(g)),
  );
  const mains: number[] = [...new Set(filtered.map((g) => g.main_g))].sort(
    (a, b) => a - b,
  );

  const toggleMain = (m: number) =>
    setExpand((p) => ({ ...p, [m]: !(p[m] ?? true) }));
  const toggleMid = (m: number, mi: number) =>
    setExpand((p) => ({
      ...p,
      [`${m}/${mi}`]: !(p[`${m}/${mi}`] ?? false),
    }));

  const GARow = ({ g, indent = 0 }: { g: EnrichedGA; indent?: number }) => {
    const [hovered, setHovered] = useState(false);
    return (
      <tr
        className={`rh ${styles.gaRow}`}
        onClick={() => onPin?.('ga', g.address)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {gcv('address') && (
          <TD style={{ paddingLeft: 12 + indent }}>
            <div className={styles.gaRowAddrWrap}>
              <PinAddr
                address={g.address}
                wtype="ga"
                className={styles.pinAddr}
              />
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleteConfirm(g);
                }}
                title="Delete GA"
                className={styles.deleteX}
                style={{ opacity: hovered ? 0.7 : 0 }}
              >
                ✕
              </span>
            </div>
          </TD>
        )}
        {gcv('name') && (
          <TD>
            {editGAId === g.id ? (
              <InlineEdit
                initial={g.name}
                fontSize={11}
                onSave={async (v) => {
                  await onUpdateGA!(g.id, { name: v });
                  setEditGAId(null);
                }}
                onCancel={() => setEditGAId(null)}
              />
            ) : (
              <span
                onClick={(e) => startEditGA(e, g)}
                className={styles.cursorText}
                title="Click to rename"
              >
                {g.name}
              </span>
            )}
          </TD>
        )}
        {gcv('dpt') && (
          <TD>
            <span className={styles.textMuted} title={dpt.hover(g.dpt)}>
              {dpt.display(g.dpt)}
            </span>
          </TD>
        )}
        {gcv('devices') && (
          <TD>
            <span className={styles.textDim}>
              {(gaDeviceMap[g.address] || []).length}
            </span>
          </TD>
        )}
        {gcv('main_group') && (
          <TD>
            <span className={styles.textDimSmall}>
              {g.main_g}
              {g.main_group_name ? ` — ${g.main_group_name}` : ''}
            </span>
          </TD>
        )}
        {gcv('middle_group') && (
          <TD>
            <span className={styles.textDimSmall}>
              {g.middle_g}
              {g.middle_group_name ? ` — ${g.middle_group_name}` : ''}
            </span>
          </TD>
        )}
        {gcv('description') && (
          <TD>
            <span className={styles.textDimSmall}>{g.description || ''}</span>
          </TD>
        )}
        {gcv('comment') && (
          <TD>
            <span className={styles.textDimSmall}>
              <RtfText value={g.comment} />
            </span>
          </TD>
        )}
      </tr>
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm || !onDeleteGA) return;
    setDeleteInProgress(true);
    setActionError('');
    try {
      await onDeleteGA(deleteConfirm.id);
      setDeleteConfirm(null);
    } catch (e) {
      setActionError(errMessage(e));
      setDeleteConfirm(null);
    }
    setDeleteInProgress(false);
  };

  const assocDevices = deleteConfirm
    ? gaDeviceMap[deleteConfirm.address] || []
    : [];

  return (
    <div className={styles.root}>
      {deleteConfirm && (
        <ConfirmModal
          title={`Delete ${deleteConfirm.address} — ${deleteConfirm.name}?`}
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteConfirm(null)}
          confirmLabel={
            assocDevices.length
              ? 'Unlink first'
              : deleteInProgress
                ? 'Deleting…'
                : 'Yes, Delete'
          }
          confirmDisabled={deleteInProgress || assocDevices.length > 0}
        >
          {assocDevices.length > 0 ? (
            <>
              <div className={styles.confirmMb}>
                Unlink this address from its{' '}
                <strong>{assocDevices.length}</strong> device association
                {assocDevices.length !== 1 ? 's' : ''}:
              </div>
              <ul className={styles.assocList}>
                {assocDevices.map((addr) => {
                  const dev = devices.find(
                    (d) => d.individual_address === addr,
                  );
                  return (
                    <li key={addr} className={styles.assocItem}>
                      {addr}
                      {dev?.name ? ` — ${dev.name}` : ''}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <div>
              This group address has no device associations. It will be
              permanently deleted.
            </div>
          )}
        </ConfirmModal>
      )}
      <div className={styles.main}>
        {actionError && (
          <div
            role="alert"
            style={{ padding: '8px 14px', color: 'var(--red)' }}
          >
            {actionError}{' '}
            <button type="button" onClick={() => setActionError('')}>
              Dismiss
            </button>
          </div>
        )}
        <SectionHeader
          title="Group Addresses"
          count={filtered.length}
          actions={[
            <SearchBox
              key="s"
              value={search}
              onChange={setSearch}
              placeholder="Search GAs…"
            />,
            <Badge
              key="orphans"
              label={`Orphans (${orphanCount})`}
              color="var(--amber)"
              title="Show group addresses with no linked group objects"
              active={orphansOnly}
              onClick={() => setOrphansOnly((p) => !p)}
            />,
            <Chip
              key="tree"
              active={viewMode === 'tree'}
              onClick={() => setViewMode('tree')}
            >
              Tree
            </Chip>,
            <Chip
              key="flat"
              active={viewMode === 'flat'}
              onClick={() => setViewMode('flat')}
            >
              Flat
            </Chip>,
            <Btn
              key="new"
              onClick={() => setCreating((p) => !p)}
              color="var(--green)"
            >
              + New GA
            </Btn>,
            <ColumnPicker key="cp" cols={gaCols} onChange={saveGaCols} />,
            <Btn
              key="csv"
              onClick={exportGACSV}
              color="var(--muted)"
              bg="var(--surface)"
            >
              ↓ CSV
            </Btn>,
          ]}
        />
        {creating && (
          <div className={styles.createBar}>
            <input
              value={newAddr}
              onChange={(e) => setNewAddr(e.target.value)}
              placeholder="1/2/3"
              className={styles.addrInput}
            />
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Name"
              className={styles.nameInput}
            />
            <input
              value={newDpt}
              onChange={(e) => setNewDpt(e.target.value)}
              placeholder="DPT (optional)"
              className={styles.dptInput}
            />
            <Btn
              onClick={handleCreate}
              disabled={newSaving || !newAddr.trim() || !newName.trim()}
              color="var(--green)"
            >
              {newSaving ? <Spinner /> : 'Create'}
            </Btn>
            <Btn onClick={() => setCreating(false)} color="var(--dim)">
              Cancel
            </Btn>
          </div>
        )}
        <div className={styles.scrollArea}>
          {viewMode === 'flat' ? (
            <table className={styles.table}>
              <thead>
                <tr>
                  {gaCols
                    .filter((c) => c.visible !== false)
                    .map((col) => (
                      <TH
                        key={col.id}
                        className={
                          col.id === 'address'
                            ? styles.thAddr
                            : col.id === 'devices'
                              ? styles.thDevices
                              : col.id === 'dpt'
                                ? styles.thDpt
                                : undefined
                        }
                      >
                        {col.label.toUpperCase().replace('GAS', 'GAs')}
                      </TH>
                    ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((g) => (
                  <GARow key={g.id} g={g} />
                ))}
              </tbody>
            </table>
          ) : (
            mains.map((main) => {
              const mainGAs = filtered.filter((g) => g.main_g === main);
              const middles: number[] = [
                ...new Set(mainGAs.map((g) => g.middle_g)),
              ].sort((a, b) => a - b);
              const mainExpanded =
                searchText || orphansOnly ? true : expand[main] !== false;
              const mainName = mainGAs[0]?.main_group_name;
              return (
                <div key={`m${main}`}>
                  <div
                    onClick={() => toggleMain(main)}
                    className={styles.mainGroupHeader}
                  >
                    <span className={styles.chevron}>
                      {mainExpanded ? '▾' : '▸'}
                    </span>
                    {editGroup?.main === main && editGroup?.middle === null ? (
                      <InlineEdit
                        prefix={`${main} —`}
                        initial={mainName || ''}
                        fontSize={11}
                        onSave={async (v) => {
                          await onRenameGAGroup!(main, null, v);
                          setEditGroup(null);
                        }}
                        onCancel={() => setEditGroup(null)}
                      />
                    ) : (
                      <>
                        <span className={styles.mainGroupLabel}>{main}</span>
                        {mainName ? (
                          <span
                            onClick={(e) => startEditGroup(e, main, null)}
                            className={`${styles.mainGroupLabel} ${styles.cursorText}`}
                            title="Click to rename"
                          >
                            — {mainName}
                          </span>
                        ) : (
                          <span
                            onClick={(e) => startEditGroup(e, main, null)}
                            className={styles.nameAddLink}
                          >
                            + name
                          </span>
                        )}
                      </>
                    )}
                    <span className={styles.countLabel}>
                      · {mainGAs.length}
                    </span>
                    <span
                      onClick={(e) => openInlineCreate(e, main, null)}
                      title="Add GA under this group"
                      className={styles.addIcon}
                    >
                      +
                    </span>
                  </div>
                  {inlineCreate?.main === main && inlineCreate.mid === null && (
                    <div className={styles.inlineCreateBar}>
                      <input
                        value={inlineAddr}
                        onChange={(e) => setInlineAddr(e.target.value)}
                        placeholder="m/mi"
                        className={styles.addrInput}
                      />
                      <input
                        value={inlineName}
                        onChange={(e) => setInlineName(e.target.value)}
                        placeholder="Group name"
                        autoFocus
                        className={styles.nameInput}
                      />
                      <Btn
                        onClick={handleInlineCreate}
                        disabled={
                          inlineSaving ||
                          !inlineAddr.trim() ||
                          !inlineName.trim()
                        }
                        color="var(--green)"
                      >
                        {inlineSaving ? <Spinner /> : 'Create'}
                      </Btn>
                      <Btn
                        onClick={() => setInlineCreate(null)}
                        color="var(--dim)"
                      >
                        Cancel
                      </Btn>
                    </div>
                  )}
                  {mainExpanded &&
                    middles.map((mid) => {
                      const allInGroup = filtered.filter(
                        (g) => g.main_g === main && g.middle_g === mid,
                      );
                      const placeholder2 = allInGroup.find(
                        (g) => g.sub_g === null,
                      );
                      // Include stored two-level addresses while filtering, so the
                      // orphan rows agree with the flat view and CSV export.
                      const subs = allInGroup.filter(
                        (g) => orphansOnly || g.sub_g !== null,
                      );
                      const midKey = `${main}/${mid}`;
                      const midExpanded =
                        searchText || orphansOnly
                          ? true
                          : expand[midKey] === true;
                      const midName =
                        allInGroup.find((g) => g.middle_group_name)
                          ?.middle_group_name ||
                        placeholder2?.name ||
                        undefined;
                      return (
                        <div key={`m${main}mi${mid}`}>
                          <div
                            onClick={() => toggleMid(main, mid)}
                            className={styles.midGroupHeader}
                          >
                            <span className={styles.chevron}>
                              {midExpanded ? '▾' : '▸'}
                            </span>
                            {editGroup?.main === main &&
                            editGroup?.middle === mid ? (
                              <InlineEdit
                                prefix={`${main}/${mid} —`}
                                initial={midName || ''}
                                fontSize={10}
                                onSave={async (v) => {
                                  await onRenameGAGroup!(main, mid, v);
                                  setEditGroup(null);
                                }}
                                onCancel={() => setEditGroup(null)}
                              />
                            ) : (
                              <>
                                <span className={styles.midGroupLabel}>
                                  {main}/{mid}
                                </span>
                                {midName ? (
                                  <span
                                    onClick={(e) =>
                                      startEditGroup(e, main, mid)
                                    }
                                    className={`${styles.midGroupLabel} ${styles.cursorText}`}
                                    title="Click to rename"
                                  >
                                    — {midName}
                                  </span>
                                ) : (
                                  <span
                                    onClick={(e) =>
                                      startEditGroup(e, main, mid)
                                    }
                                    className={styles.nameAddLinkSmall}
                                  >
                                    + name
                                  </span>
                                )}
                              </>
                            )}
                            <span className={styles.countLabel}>
                              · {subs.length}
                            </span>
                            <span
                              onClick={(e) => openInlineCreate(e, main, mid)}
                              title="Add GA under this group"
                              className={styles.addIcon}
                            >
                              +
                            </span>
                          </div>
                          {inlineCreate?.main === main &&
                            inlineCreate.mid === mid && (
                              <div className={styles.inlineCreateBarIndent}>
                                <input
                                  value={inlineAddr}
                                  onChange={(e) =>
                                    setInlineAddr(e.target.value)
                                  }
                                  placeholder="m/mi/s"
                                  className={styles.addrInput}
                                />
                                <input
                                  value={inlineName}
                                  onChange={(e) =>
                                    setInlineName(e.target.value)
                                  }
                                  placeholder="Name"
                                  autoFocus
                                  className={styles.nameInput}
                                />
                                <input
                                  value={inlineDpt}
                                  onChange={(e) => setInlineDpt(e.target.value)}
                                  placeholder="DPT (optional)"
                                  className={styles.dptInput}
                                />
                                <Btn
                                  onClick={handleInlineCreate}
                                  disabled={
                                    inlineSaving ||
                                    !inlineAddr.trim() ||
                                    !inlineName.trim()
                                  }
                                  color="var(--green)"
                                >
                                  {inlineSaving ? <Spinner /> : 'Create'}
                                </Btn>
                                <Btn
                                  onClick={() => setInlineCreate(null)}
                                  color="var(--dim)"
                                >
                                  Cancel
                                </Btn>
                              </div>
                            )}
                          {midExpanded && (
                            <table className={styles.midTable}>
                              <thead>
                                <tr>
                                  {gaCols
                                    .filter((c) => c.visible !== false)
                                    .map((col) => (
                                      <TH
                                        key={col.id}
                                        className={
                                          col.id === 'address'
                                            ? styles.thAddrIndent
                                            : col.id === 'devices'
                                              ? styles.thDevices
                                              : col.id === 'dpt'
                                                ? styles.thDpt
                                                : undefined
                                        }
                                      >
                                        {col.label
                                          .toUpperCase()
                                          .replace('GAS', 'GAs')}
                                      </TH>
                                    ))}
                                </tr>
                              </thead>
                              <tbody>
                                {subs.map((g) => (
                                  <GARow key={g.id} g={g} indent={30} />
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })
          )}
          {filtered.length === 0 && (
            <Empty
              icon="◆"
              msg={
                orphansOnly
                  ? 'No matching orphan group addresses'
                  : 'No group addresses'
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Self-contained inline edit — owns its own input state so parent re-renders don't reset cursor. */
function InlineEdit({
  initial,
  prefix,
  fontSize = 11,
  onSave,
  onCancel,
}: {
  initial: string;
  prefix?: string;
  fontSize?: number;
  onSave: (v: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!value.trim()) return;
    setSaving(true);
    try {
      await onSave(value.trim());
    } catch (_) {}
    setSaving(false);
  };
  return (
    <div onClick={(e) => e.stopPropagation()} className={styles.inlineEditWrap}>
      {prefix && (
        <span className={styles.inlineEditPrefix} style={{ fontSize }}>
          {prefix}
        </span>
      )}
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') onCancel();
        }}
        className={styles.inlineEditInput}
        style={{ fontSize }}
      />
      <Btn
        onClick={save}
        disabled={saving || !value.trim()}
        color="var(--green)"
      >
        {saving ? <Spinner /> : 'Save'}
      </Btn>
      <Btn onClick={onCancel} color="var(--dim)">
        Cancel
      </Btn>
    </div>
  );
}
