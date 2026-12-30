import { matchesSearch, normalizeSearch } from '../searchMatch.ts';
import { useState, useEffect, useMemo, useRef, useContext } from 'react';
import type { CatalogSection, CatalogItem } from '../../../shared/types.ts';
import { useLocation } from 'react-router-dom';
import {
  Btn,
  Spinner,
  SearchBox,
  SectionHeader,
  Empty,
} from '../primitives.tsx';
import { api } from '../api.ts';
import { AddDeviceModal } from '../AddDeviceModal.tsx';
import type { DeviceDefaults } from '../AddDeviceModal.tsx';
import { useAppData, useProjectActions, PinContext } from '../contexts.ts';
import styles from './CatalogView.module.css';

/** What GET /projects/:id/catalog returns. */
/** A catalog section with its child sections and items. */
interface CatalogNode extends CatalogSection {
  children: CatalogNode[];
  items: (CatalogItem & { in_use: boolean })[];
  totalItems?: number;
}

interface CatalogData {
  sections: CatalogSection[];
  items: (CatalogItem & { in_use: boolean })[];
}

export function CatalogView() {
  const { activeProjectId, projectData: data } = useAppData();
  const { addDevice: onAddDevice } = useProjectActions();
  const onPin = useContext(PinContext);
  const location = useLocation();
  const locState = location.state as { jumpTo?: string } | null;
  const jumpTo = locState?.jumpTo
    ? { manufacturer: locState.jumpTo, ts: Date.now() }
    : undefined;
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedSections, setExpandedSections] = useState<
    Record<string, boolean>
  >({});
  const [importing, setImporting] = useState(false);
  const [addDefaults, setAddDefaults] = useState<DeviceDefaults | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    if (!activeProjectId) return;
    setLoading(true);
    api
      .getCatalog(activeProjectId)
      .then(setCatalog)
      .catch(() => setCatalog(null))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [activeProjectId]);

  useEffect(() => {
    if (!jumpTo?.manufacturer || !catalog) return;
    const { sections = [] } = catalog;
    const newExpanded: Record<string, boolean> = {};
    for (const sec of sections) {
      if (!sec.parent_id && sec.manufacturer === jumpTo.manufacturer) {
        newExpanded[sec.id] = true;
      }
    }
    setExpandedSections(newExpanded);
    setSearch('');
  }, [jumpTo, catalog]);

  const handleImportKnxprod = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file || !activeProjectId) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const result = await api.importKnxprod(activeProjectId, fd);
      setCatalog({ sections: result.sections, items: result.items });
    } catch (err) {
      console.error('knxprod import error:', err);
    }
    setImporting(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleAddFromCatalog = (item: CatalogItem) => {
    setAddDefaults({
      manufacturer: item.manufacturer,
      model: item.model || item.name,
      catalogItem: item,
    });
  };

  const toggleSection = (id: string) =>
    setExpandedSections((prev) => ({ ...prev, [id]: !prev[id] }));

  const sq = normalizeSearch(search);

  const { mfrGroups, filteredItemCount } = useMemo(() => {
    if (!catalog)
      return {
        mfrGroups: [] as [string, CatalogNode[]][],
        filteredItemCount: 0,
      };
    const { sections = [], items = [] } = catalog;

    const filteredItems = sq
      ? items.filter((i) =>
          matchesSearch(
            sq,
            i.name,
            i.order_number,
            i.manufacturer,
            i.description,
            'app_ref' in i && typeof i.app_ref === 'string' ? i.app_ref : '',
          ),
        )
      : items;

    const sectionMap: Record<string, CatalogNode> = {};
    for (const s of sections)
      sectionMap[s.id] = { ...s, children: [], items: [] };

    for (const item of filteredItems)
      sectionMap[item.section_id]?.items.push(item);

    const roots: CatalogNode[] = [];
    for (const s of sections) {
      const node = sectionMap[s.id]!;
      const parent = s.parent_id ? sectionMap[s.parent_id] : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }

    const countItems = (node: CatalogNode): number => {
      let c = node.items.length;
      for (const child of node.children) c += countItems(child);
      node.totalItems = c;
      return c;
    };
    roots.forEach(countItems);

    const prune = (nodes: CatalogNode[]): CatalogNode[] =>
      nodes
        .filter((n) => (n.totalItems ?? 0) > 0)
        .map((n) => ({ ...n, children: prune(n.children) }));
    const prunedRoots = sq ? prune(roots) : roots;

    const byMfr: Record<string, CatalogNode[]> = {};
    for (const r of prunedRoots) {
      const mfr = r.manufacturer || 'Unknown';
      if (!byMfr[mfr]) byMfr[mfr] = [];
      byMfr[mfr]!.push(r);
    }
    const mfrGroups = Object.entries(byMfr).sort(([a], [b]) =>
      a.localeCompare(b),
    );

    return { mfrGroups, filteredItemCount: filteredItems.length };
  }, [catalog, sq]);

  if (!activeProjectId) return <Empty icon="◈" msg="No project selected" />;

  const renderSection = (node: CatalogNode, depth: number): React.ReactNode => {
    const isOpen = sq || expandedSections[node.id];
    const hasContent = node.children.length > 0 || node.items.length > 0;
    return (
      <div key={node.id}>
        <div
          onClick={() => hasContent && toggleSection(node.id)}
          className={`${styles.sectionRow} ${depth === 0 ? styles.sectionRowRoot : ''} ${hasContent ? styles.sectionRowClickable : ''}`}
          data-depth={depth}
          style={{ paddingLeft: 14 + depth * 16 }}
        >
          {hasContent ? (
            <span className={styles.chevron}>{isOpen ? '▾' : '▸'}</span>
          ) : (
            <span className={styles.spacer} />
          )}
          <span
            className={
              depth === 0
                ? styles.sectionNameRoot
                : depth === 1
                  ? styles.sectionNameChild
                  : styles.sectionNameDeep
            }
          >
            {node.number ? `${node.number} ` : ''}
            {node.name}
          </span>
          <span className={styles.sectionCount}>{node.totalItems}</span>
        </div>
        {isOpen && (
          <>
            {node.items.length > 0 && (
              <div>
                {node.items.map((item) => (
                  <div
                    key={item.id}
                    className={styles.itemRow}
                    style={{ paddingLeft: 14 + (depth + 1) * 16 }}
                  >
                    {item.in_use ? (
                      <span
                        onClick={
                          onPin
                            ? () => onPin('model', item.model || item.name)
                            : undefined
                        }
                        className={`bg ${onPin ? styles.dotInUseClickable : styles.dotInUse}`}
                        title="View devices of this type"
                      >
                        ●
                      </span>
                    ) : (
                      <span className={styles.dotUnused}>○</span>
                    )}
                    <span
                      onClick={
                        item.in_use && onPin
                          ? () => onPin('model', item.model || item.name)
                          : undefined
                      }
                      className={`${item.in_use && onPin ? styles.itemNameClickable : styles.itemName} ${item.in_use && onPin ? 'bg' : ''}`}
                    >
                      {item.name}
                    </span>
                    {item.order_number && (
                      <span
                        onClick={
                          onPin
                            ? () => onPin('order_number', item.order_number)
                            : undefined
                        }
                        className={`${onPin ? styles.orderNumClickable : styles.orderNum} ${onPin ? 'bg' : ''}`}
                      >
                        {item.order_number}
                      </span>
                    )}
                    {item.app_ref && (
                      <span className={styles.orderNum} title={item.app_ref}>
                        {item.app_ref}
                      </span>
                    )}
                    <span
                      onClick={() => handleAddFromCatalog(item)}
                      className={`bg ${styles.addBadge}`}
                    >
                      + Add
                    </span>
                  </div>
                ))}
              </div>
            )}
            {node.children.map((child) => renderSection(child, depth + 1))}
          </>
        )}
      </div>
    );
  };

  return (
    <div className={styles.root}>
      <SectionHeader
        title="Product Catalog"
        count={filteredItemCount}
        actions={[
          <SearchBox
            key="s"
            value={search}
            onChange={setSearch}
            placeholder="Search products…"
          />,
          <Btn
            key="imp"
            onClick={() => fileRef.current?.click()}
            color="var(--accent)"
            bg="var(--surface)"
            disabled={importing}
          >
            {importing ? (
              <>
                <Spinner /> Importing…
              </>
            ) : (
              '+ Import .knxprod'
            )}
          </Btn>,
        ]}
      />
      <input
        ref={fileRef}
        type="file"
        accept=".knxprod"
        onChange={handleImportKnxprod}
        className={styles.hidden}
      />

      <div className={styles.scrollArea}>
        {loading && (
          <div className={styles.loadingWrap}>
            <Spinner /> Loading catalog…
          </div>
        )}
        {!loading && catalog && filteredItemCount === 0 && (
          <Empty
            icon="◈"
            msg={
              sq
                ? 'No products match search'
                : 'No catalog data — reimport your .knxproj or import a .knxprod file'
            }
          />
        )}
        {!loading &&
          catalog &&
          mfrGroups.map(([mfr, sections]) => (
            <div key={mfr}>
              <div className={styles.mfrHeader}>
                <span
                  onClick={onPin ? () => onPin('manufacturer', mfr) : undefined}
                  className={`${onPin ? styles.mfrNameClickable : styles.mfrName} ${onPin ? 'bg' : ''}`}
                >
                  {mfr}
                </span>
                <span className={styles.mfrCount}>
                  ·{' '}
                  {sections.reduce(
                    (s: number, n) => s + (n.totalItems ?? 0),
                    0,
                  )}{' '}
                  products
                </span>
              </div>
              {sections.map((sec) => renderSection(sec, 0))}
            </div>
          ))}
      </div>
      {addDefaults && onAddDevice && (
        <AddDeviceModal
          data={data}
          defaults={addDefaults}
          onAdd={async (body) => {
            const device = await onAddDevice(body);
            if (device) load();
            return device;
          }}
          onClose={() => setAddDefaults(null)}
        />
      )}
    </div>
  );
}
