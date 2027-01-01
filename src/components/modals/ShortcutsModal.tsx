import { Keyboard } from 'lucide-react';
import { Modal } from '../Modal';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import type { TKey } from '../../i18n';

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘' : 'Ctrl';

const GROUPS: { keys: string[][]; label: TKey }[] = [
  { keys: [['P']], label: 'shortcutPen' },
  { keys: [['H']], label: 'shortcutHighlighter' },
  { keys: [['E']], label: 'shortcutEraser' },
  { keys: [['L']], label: 'shortcutLasso' },
  { keys: [['T']], label: 'shortcutText' },
  { keys: [['N']], label: 'shortcutSticky' },
  { keys: [['G']], label: 'shortcutHand' },
  { keys: [['X']], label: 'shortcutLaser' },
  { keys: [['M']], label: 'shortcutMeasure' },
  { keys: [['R']], label: 'shortcutRuler' },
  { keys: [['F']], label: 'shortcutPresent' },
  { keys: [['Space'], ['drag']], label: 'shortcutSpacePan' },
  { keys: [[MOD, 'Z']], label: 'shortcutUndo' },
  { keys: [[MOD, 'Shift', 'Z']], label: 'shortcutRedo' },
  { keys: [[MOD, 'C']], label: 'shortcutCopy' },
  { keys: [[MOD, 'V']], label: 'shortcutPaste' },
  { keys: [[MOD, 'D']], label: 'shortcutDuplicate' },
  { keys: [['Del']], label: 'shortcutDelete' },
  { keys: [[MOD, 'S']], label: 'shortcutSave' },
  { keys: [['+'], ['−']], label: 'shortcutZoomIn' },
  { keys: [['0']], label: 'shortcutFit' },
  { keys: [['PgDn'], ['PgUp']], label: 'shortcutNextPage' },
  { keys: [['Esc']], label: 'shortcutDeselect' },
  { keys: [['?']], label: 'shortcutHelp' },
];

export function ShortcutsModal() {
  const t = useT();
  const setModal = useStore(s => s.setModal);
  return (
    <Modal title={t('shortcutsTitle')} icon={<Keyboard size={18} />} onClose={() => setModal(null)} size="md">
      <p className="hint">{t('shortcutsHelp')}</p>
      <ul className="shortcut-list">
        {GROUPS.map(g => (
          <li key={g.label}>
            <span>{t(g.label)}</span>
            <span className="keys">{g.keys.map((combo, i) => (
              <span key={i} className="combo">
                {combo.map((k, j) => (
                  <span key={j}>
                    {j > 0 && <span className="plus">+</span>}
                    <kbd>{k}</kbd>
                  </span>
                ))}
                {i < g.keys.length - 1 && <span className="or">/</span>}
              </span>
            ))}</span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
