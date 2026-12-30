import type { GroupAddress } from '../../shared/types.ts';
import styles from './GroupAddressBinding.module.css';

/** Keep descriptive ETS metadata beside its address, never clipped or hidden by a tooltip. */
export function GroupAddressBinding({ ga }: { ga?: GroupAddress }) {
  if (!ga) return null;
  const name = ga.name?.trim().replace(/\s+/g, ' ') || '';
  const description = ga.description?.trim().replace(/\s+/g, ' ') || '';
  return (
    <span
      className={styles.label}
      title={[ga.name, ga.description].filter(Boolean).join('\n')}
    >
      {name && <span className={styles.name}>{name}</span>}
      {description && description !== name && (
        <span className={styles.description}>
          {name && ' · '}
          {description}
        </span>
      )}
    </span>
  );
}
