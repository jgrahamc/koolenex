import { useEffect, useId, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { ComObjectWithDevice } from '../../shared/types.ts';

export function useGroupObjectHighlight(context: string, focusKey?: string) {
  const scope = useId();
  const [selected, setSelected] = useState<string | null>(focusKey ?? null);

  useEffect(() => {
    setSelected(focusKey ?? null);
  }, [context, focusKey]);

  useEffect(() => {
    const clearOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (
        event.target
          .closest('tr[data-co-scope]')
          ?.getAttribute('data-co-scope') !== scope
      ) {
        setSelected(null);
      }
    };
    document.addEventListener('pointerdown', clearOutside, true);
    return () =>
      document.removeEventListener('pointerdown', clearOutside, true);
  }, [scope]);

  return (object: ComObjectWithDevice) => {
    const key = `${object.project_id}:${object.id}`;
    const highlighted = selected === key;
    const toggle = () =>
      setSelected((previous) => (previous === key ? null : key));
    return {
      className: 'rh group-object-row',
      'data-co-scope': scope,
      'data-co-id': object.id,
      'data-highlighted': highlighted ? 'true' : undefined,
      'aria-current': highlighted ? true : undefined,
      tabIndex: 0,
      onClick: (event: MouseEvent<HTMLTableRowElement>) => {
        if (event.defaultPrevented || !(event.target instanceof Element))
          return;
        // Don't toggle when following a pin, editing flags or changing a binding.
        if (
          event.target.closest(
            'a,button,input,select,textarea,label,[data-pin],[data-co-control]',
          )
        )
          return;
        if (document.getSelection()?.isCollapsed === false) return;
        toggle();
      },
      onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Escape') setSelected(null);
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggle();
        }
      },
    };
  };
}
