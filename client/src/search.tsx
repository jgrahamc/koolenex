import {
  matchesSearch,
  normalizeSearch,
  gaSearchFields,
  searchFieldRank,
} from './searchMatch.ts';
import { useState, useEffect, useRef, useMemo } from 'react';
import type { ProjectFull } from '../../shared/types.ts';
import styles from './search.module.css';

interface SearchResult {
  type: 'device' | 'ga' | 'space';
  wtype: string;
  address: string;
  primary: string;
  secondary: string;
  tertiary: string;
  score: number;
}

interface GlobalSearchProps {
  projectData: ProjectFull | null;
  onPin: (wtype: string, address: string) => void;
}

export function GlobalSearch({ projectData, onPin }: GlobalSearchProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hilite, setHilite] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Cmd+K / Ctrl+K to focus; Escape to dismiss
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setQuery('');
        setOpen(false);
        inputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Click outside to close
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const results = useMemo(() => {
    const q = normalizeSearch(query);
    if (!q || !projectData) return [];
    const { devices = [], gas = [], spaces = [] } = projectData;
    const r: SearchResult[] = [];
    // A precise KNX address or hardware identifier wins; otherwise prioritize
    // names/phrases over metadata-only matches, without omitting any match.
    const rank = (
      name: string,
      address: string,
      ...other: (string | null | undefined)[]
    ) => {
      const exactAddress = searchFieldRank(q, address);
      return (
        (exactAddress === 4 ? 1000 : exactAddress * 20) +
        searchFieldRank(q, name) * 50 +
        Math.max(0, ...other.map((field) => searchFieldRank(q, field) * 10))
      );
    };
    for (const d of devices) {
      const meta = [
        d.manufacturer,
        d.order_number,
        d.serial_number,
        d.model,
        d.description,
        d.device_type,
        d.status,
      ];
      if (matchesSearch(q, d.individual_address, d.name, ...meta)) {
        r.push({
          type: 'device',
          wtype: 'device',
          address: d.individual_address,
          primary: d.individual_address,
          secondary: d.name,
          tertiary: [d.manufacturer, d.order_number]
            .filter(Boolean)
            .join(' · '),
          score:
            rank(d.name, d.individual_address, ...meta) +
            ([d.order_number, d.serial_number, d.model].some(
              (v) => searchFieldRank(q, v) === 4,
            )
              ? 250
              : 0),
        });
      }
    }
    for (const g of gas) {
      if (matchesSearch(q, ...gaSearchFields(g))) {
        r.push({
          type: 'ga',
          wtype: 'ga',
          address: g.address,
          primary: g.address,
          secondary: g.name,
          tertiary: g.dpt || '',
          score: rank(
            g.name,
            g.address,
            g.dpt,
            g.description,
            g.comment,
            g.main_group_name,
            g.middle_group_name,
          ),
        });
      }
    }
    for (const s of spaces) {
      if (matchesSearch(q, s.name, s.type)) {
        r.push({
          type: 'space',
          wtype: 'space',
          address: String(s.id),
          primary: s.name,
          secondary: s.type,
          tertiary: '',
          score: rank(s.name, ''),
        });
      }
    }
    r.sort(
      (a, b) =>
        b.score - a.score ||
        a.secondary.localeCompare(b.secondary, undefined, { numeric: true }) ||
        a.primary.localeCompare(b.primary, undefined, { numeric: true }),
    );
    return r;
  }, [query, projectData]);

  // Reset highlight when results change; keep keyboard selection visible.
  useEffect(() => {
    setHilite(0);
  }, [results]);
  useEffect(() => {
    if (open)
      containerRef.current
        ?.querySelector('[data-search-active="true"]')
        ?.scrollIntoView({ block: 'nearest' });
  }, [hilite, open, results]);

  const handleSelect = (r: SearchResult) => {
    onPin(r.wtype, r.address);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHilite((h) => Math.min(h + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHilite((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[hilite]) handleSelect(results[hilite]);
    }
  };

  const TYPE_COLOR: Record<string, string> = {
    device: 'var(--accent)',
    ga: 'var(--purple)',
    space: 'var(--green)',
  };
  const TYPE_LABEL: Record<string, string> = {
    device: 'DEV',
    ga: 'GA',
    space: 'LOC',
  };

  return (
    <div ref={containerRef} className={styles.container}>
      <div
        className={`${styles.inputWrap} ${focused ? styles.inputWrapFocused : styles.inputWrapBlurred}`}
      >
        <span className={styles.searchIcon}>○</span>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setFocused(true);
            if (query) setOpen(true);
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={handleInputKey}
          placeholder="Search  ⌘K"
          className={styles.input}
        />
        {query && (
          <span
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery('');
              setOpen(false);
            }}
            className={styles.clearBtn}
          >
            ×
          </span>
        )}
      </div>
      {open && results.length > 0 && (
        <div className={styles.dropdown}>
          {results.map((r, i) => (
            <div
              key={`${r.type}:${r.address}`}
              data-search-active={i === hilite ? 'true' : undefined}
              data-search-type={r.type}
              data-search-address={r.address}
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelect(r);
              }}
              onMouseEnter={() => setHilite(i)}
              className={`${styles.resultRow} ${i < results.length - 1 ? styles.resultRowBorder : ''} ${i === hilite ? styles.resultRowHilite : ''}`}
            >
              <span
                className={styles.resultBadge}
                style={{
                  background: `color-mix(in srgb, ${TYPE_COLOR[r.type]} 12%, transparent)`,
                  color: TYPE_COLOR[r.type],
                }}
              >
                {TYPE_LABEL[r.type]}
              </span>
              <span
                className={styles.resultAddr}
                style={{ color: TYPE_COLOR[r.type] }}
              >
                {r.primary}
              </span>
              <span className={styles.resultName} title={r.secondary}>
                {r.secondary}
              </span>
              {r.tertiary && (
                <span className={styles.resultTertiary}>{r.tertiary}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
