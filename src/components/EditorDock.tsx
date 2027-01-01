import type { ReactNode } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, BringToFront, Check, ClipboardPaste, Copy, Italic, SendToBack, Trash2,
  Underline, X,
} from 'lucide-react';
import { useT } from '../hooks';
import {
  FONT_SIZE_PRESETS, HIGHLIGHTER_PRESETS, INK_PRESETS, PEN_STYLES, STICKY_COLORS,
} from '../constants';
import { FONT_LABEL, PEN_LABEL, type TFunc } from '../i18n';
import type { EngineStyle, TextStyleOptions } from '../editor/engine';
import type { StickyEl, TextAlign, TextEl, TextFont, ToolId } from '../types';

const FILL_PRESETS = ['#dbe4f5', '#ffd6d6', '#d3f9d8', '#fff3bf', '#e5dbff', '#c5f6fa'];

interface DockActions {
  deleteSel: () => void;
  duplicateSel: () => void;
  copySel: () => void;
  paste: () => void;
  front: () => void;
  back: () => void;
  deselect: () => void;
  commitEdit: () => void;
}

export interface DockProps {
  tool: ToolId;
  style: EngineStyle;
  onStyle: (patch: Partial<EngineStyle>) => void;
  onTextStyle: (patch: Partial<TextStyleOptions>) => void;
  editingEl: TextEl | StickyEl | null;
  onEditPatch: (patch: Partial<TextEl> & Partial<StickyEl>) => void;
  selectionCount: number;
  canPaste: boolean;
  actions: DockActions;
}

function ColorRow({ colors, value, onChange, label, allowCustom = true }: {
  colors: string[]; value: string; onChange: (c: string) => void; label: string; allowCustom?: boolean;
}) {
  const current = (value || '').toLowerCase();
  return (
    <div className="dock-colors" role="group" aria-label={label}>
      {colors.map(c => (
        <button key={c} type="button" className={`color-dot ${current === c.toLowerCase() ? 'is-active' : ''}`} style={{ background: c }} onClick={() => onChange(c)}
          aria-label={`${label} ${c}`} aria-pressed={current === c.toLowerCase()} title={c} />
      ))}
      {allowCustom && (
        <label className="color-custom" title={label}>
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(value || '') ? value : '#000000'} onChange={e => onChange(e.target.value)} aria-label={label} />
        </label>
      )}
    </div>
  );
}

function RangeField({ label, value, min, max, step, suffix = '', width = 92, onChange }: {
  label: string; value: number; min: number; max: number; step: number; suffix?: string; width?: number; onChange: (v: number) => void;
}) {
  const shown = step < 1 ? Math.round(value * 10) / 10 : Math.round(value);
  return (
    <label className="dock-range" title={`${label}: ${shown}${suffix}`}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} style={{ width }} onChange={e => onChange(Number(e.target.value))} aria-label={label} />
      <em>{shown}{suffix}</em>
    </label>
  );
}

function TextControls({ value, onChange, onDone }: {
  value: Pick<TextStyleOptions, 'font' | 'fontSize' | 'bold' | 'italic' | 'underline' | 'align' | 'color'>;
  onChange: (patch: Partial<TextStyleOptions>) => void;
  onDone?: () => void;
}) {
  const t = useT();
  const fonts: TextFont[] = ['sans', 'serif', 'hand', 'arabic', 'mono'];
  const sizes = FONT_SIZE_PRESETS.includes(value.fontSize) ? FONT_SIZE_PRESETS : [...FONT_SIZE_PRESETS, value.fontSize].sort((a, b) => a - b);
  const aligns: { id: TextAlign; icon: ReactNode; label: string }[] = [
    { id: 'left', icon: <AlignLeft size={16} />, label: t('alignLeft') },
    { id: 'center', icon: <AlignCenter size={16} />, label: t('alignCenter') },
    { id: 'right', icon: <AlignRight size={16} />, label: t('alignRight') },
  ];
  return (
    <>
      <select className="dock-select" value={value.font} onChange={e => onChange({ font: e.target.value as TextFont })} aria-label={t('font')} title={t('font')}>
        {fonts.map(f => <option key={f} value={f}>{t(FONT_LABEL[f])}</option>)}
      </select>
      <select className="dock-select" value={value.fontSize} onChange={e => onChange({ fontSize: Number(e.target.value) })} aria-label={t('fontSize')} title={t('fontSize')}>
        {sizes.map(s => <option key={s} value={s}>{s}px</option>)}
      </select>
      <span className="dock-sep" />
      <button type="button" className={`dock-toggle ${value.bold ? 'is-active' : ''}`} onClick={() => onChange({ bold: !value.bold })} aria-label={t('bold')} aria-pressed={value.bold} title={t('bold')}><Bold size={16} /></button>
      <button type="button" className={`dock-toggle ${value.italic ? 'is-active' : ''}`} onClick={() => onChange({ italic: !value.italic })} aria-label={t('italic')} aria-pressed={value.italic} title={t('italic')}><Italic size={16} /></button>
      <button type="button" className={`dock-toggle ${value.underline ? 'is-active' : ''}`} onClick={() => onChange({ underline: !value.underline })} aria-label={t('underline')} aria-pressed={value.underline} title={t('underline')}><Underline size={16} /></button>
      {aligns.map(a => (
        <button key={a.id} type="button" className={`dock-toggle ${value.align === a.id ? 'is-active' : ''}`} onClick={() => onChange({ align: a.id })} aria-label={a.label} aria-pressed={value.align === a.id} title={a.label}>{a.icon}</button>
      ))}
      <span className="dock-sep" />
      <ColorRow colors={INK_PRESETS} value={value.color} onChange={c => onChange({ color: c })} label={t('color')} />
      {onDone && (
        <>
          <span className="dock-sep" />
          <button type="button" className="btn btn-primary btn-sm" onClick={onDone} data-testid="edit-done"><Check size={15} />{t('done')}</button>
        </>
      )}
    </>
  );
}

export function EditorDock({ tool, style, onStyle, onTextStyle, editingEl, onEditPatch, selectionCount, canPaste, actions }: DockProps) {
  const t = useT();
  let content: ReactNode;

  if (editingEl) {
    if (editingEl.kind === 'sticky') {
      content = (
        <>
          <span className="dock-label">{t('color')}</span>
          <ColorRow colors={STICKY_COLORS} value={editingEl.fill} onChange={c => onEditPatch({ fill: c })} label={t('color')} allowCustom={false} />
          <span className="dock-sep" />
          <button type="button" className="btn btn-primary btn-sm" onClick={actions.commitEdit} data-testid="edit-done"><Check size={15} />{t('done')}</button>
        </>
      );
    } else {
      content = (
        <TextControls
          value={{ font: editingEl.font, fontSize: editingEl.fontSize, bold: editingEl.bold, italic: editingEl.italic, underline: editingEl.underline, align: editingEl.align, color: editingEl.color }}
          onChange={p => onEditPatch(p)}
          onDone={actions.commitEdit}
        />
      );
    }
  } else if (tool === 'pen') {
    content = (
      <>
        <select className="dock-select" value={style.penStyle} onChange={e => onStyle({ penStyle: e.target.value as EngineStyle['penStyle'] })} aria-label={t('penStyle')} title={t('penStyle')} data-testid="pen-style">
          {PEN_STYLES.map(p => <option key={p} value={p}>{t(PEN_LABEL[p])}</option>)}
        </select>
        <span className="dock-sep" />
        <ColorRow colors={INK_PRESETS} value={style.color} onChange={c => onStyle({ color: c })} label={t('color')} />
        <span className="dock-sep" />
        <RangeField label={t('size')} value={style.size} min={0.6} max={14} step={0.2} onChange={v => onStyle({ size: v })} />
        <RangeField label={t('opacity')} value={style.opacityPct} min={10} max={100} step={5} suffix="%" width={70} onChange={v => onStyle({ opacityPct: v })} />
        <button type="button" className={`toggle-chip ${style.pressure ? 'is-active' : ''}`} onClick={() => onStyle({ pressure: !style.pressure })} aria-pressed={style.pressure} title={t('pressure')}>{t('pressure')}</button>
        <RangeField label={t('smoothing')} value={style.smoothing} min={0} max={10} step={1} width={64} onChange={v => onStyle({ smoothing: v })} />
      </>
    );
  } else if (tool === 'highlighter') {
    content = (
      <>
        <ColorRow colors={HIGHLIGHTER_PRESETS} value={style.hiColor} onChange={c => onStyle({ hiColor: c })} label={t('highlighterSettings')} />
        <span className="dock-sep" />
        <RangeField label={t('size')} value={style.hiSize} min={4} max={24} step={0.5} onChange={v => onStyle({ hiSize: v })} />
        <RangeField label={t('opacity')} value={style.hiOpacityPct} min={15} max={70} step={5} suffix="%" width={70} onChange={v => onStyle({ hiOpacityPct: v })} />
      </>
    );
  } else if (tool === 'eraser') {
    content = (
      <>
        <div className="seg seg-sm" role="group" aria-label={t('eraserSettings')}>
          <button type="button" className={`seg-btn ${style.eraserMode === 'stroke' ? 'is-active' : ''}`} onClick={() => onStyle({ eraserMode: 'stroke' })} aria-pressed={style.eraserMode === 'stroke'} data-testid="eraser-stroke">{t('eraserStroke')}</button>
          <button type="button" className={`seg-btn ${style.eraserMode === 'partial' ? 'is-active' : ''}`} onClick={() => onStyle({ eraserMode: 'partial' })} aria-pressed={style.eraserMode === 'partial'} data-testid="eraser-partial">{t('eraserPartial')}</button>
        </div>
        <span className="dock-sep" />
        <RangeField label={t('size')} value={style.eraserSize} min={4} max={48} step={1} onChange={v => onStyle({ eraserSize: v })} />
      </>
    );
  } else if (tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse' || tool === 'triangle' || tool === 'diamond') {
    const canFill = tool !== 'line' && tool !== 'arrow';
    content = (
      <>
        <ColorRow colors={INK_PRESETS} value={style.shapeColor} onChange={c => onStyle({ shapeColor: c })} label={t('color')} />
        <span className="dock-sep" />
        <RangeField label={t('thickness')} value={style.shapeSize} min={0.6} max={14} step={0.2} onChange={v => onStyle({ shapeSize: v })} />
        {canFill && (
          <>
            <button type="button" className={`toggle-chip ${style.shapeFill ? 'is-active' : ''}`} onClick={() => onStyle({ shapeFill: !style.shapeFill })} aria-pressed={style.shapeFill} title={t('fill')}>{t('fill')}</button>
            {style.shapeFill && <ColorRow colors={FILL_PRESETS} value={style.shapeFillColor} onChange={c => onStyle({ shapeFillColor: c })} label={t('fillColor')} allowCustom={false} />}
          </>
        )}
      </>
    );
  } else if (tool === 'measure') {
    content = (
      <>
        <ColorRow colors={INK_PRESETS} value={style.measureColor} onChange={c => onStyle({ measureColor: c })} label={t('color')} />
        <span className="dock-sep" />
        <div className="seg seg-sm" role="group" aria-label={t('unit')}>
          <button type="button" className={`seg-btn ${style.measureUnit === 'cm' ? 'is-active' : ''}`} onClick={() => onStyle({ measureUnit: 'cm' })} aria-pressed={style.measureUnit === 'cm'}>{t('unitCm')}</button>
          <button type="button" className={`seg-btn ${style.measureUnit === 'in' ? 'is-active' : ''}`} onClick={() => onStyle({ measureUnit: 'in' })} aria-pressed={style.measureUnit === 'in'}>{t('unitInch')}</button>
        </div>
        <span className="dock-hint">{t('measureHint')}</span>
      </>
    );
  } else if (tool === 'lasso') {
    content = selectionCount > 0 ? (
      <>
        <span className="dock-count" data-testid="sel-count">{t('selSelected', { count: selectionCount })}</span>
        <span className="dock-sep" />
        <button type="button" className="dock-act" onClick={actions.duplicateSel} title={t('selDuplicate')}><Copy size={15} /><span>{t('selDuplicate')}</span></button>
        <button type="button" className="dock-act" onClick={actions.copySel} title={t('selCopy')}><Copy size={15} /><span>{t('selCopy')}</span></button>
        <button type="button" className="dock-act" onClick={actions.paste} disabled={!canPaste} title={t('selPaste')}><ClipboardPaste size={15} /><span>{t('selPaste')}</span></button>
        <span className="dock-sep" />
        <button type="button" className="dock-act" onClick={actions.front} title={t('selFront')}><BringToFront size={15} /><span>{t('selFront')}</span></button>
        <button type="button" className="dock-act" onClick={actions.back} title={t('selBack')}><SendToBack size={15} /><span>{t('selBack')}</span></button>
        <span className="dock-sep" />
        <button type="button" className="dock-act danger" onClick={actions.deleteSel} title={t('selDelete')} data-testid="sel-delete"><Trash2 size={15} /><span>{t('selDelete')}</span></button>
        <button type="button" className="dock-act" onClick={actions.deselect} title={t('selDeselect')}><X size={15} /><span>{t('selDeselect')}</span></button>
      </>
    ) : (
      <>
        <span className="dock-hint">{t('lassoHint')}</span>
        {canPaste && (
          <>
            <span className="dock-sep" />
            <button type="button" className="dock-act" onClick={actions.paste}><ClipboardPaste size={15} /><span>{t('selPaste')}</span></button>
          </>
        )}
      </>
    );
  } else if (tool === 'text') {
    content = <TextControls value={style.text} onChange={onTextStyle} />;
  } else if (tool === 'sticky') {
    content = (
      <>
        <span className="dock-label">{t('color')}</span>
        <ColorRow colors={STICKY_COLORS} value={style.stickyColor} onChange={c => onStyle({ stickyColor: c })} label={t('color')} allowCustom={false} />
        <span className="dock-sep" />
        <span className="dock-hint">{t('stickyHint')}</span>
      </>
    );
  } else if (tool === 'laser') {
    content = <span className="dock-hint">{t('laserHint')}</span>;
  } else if (tool === 'hand') {
    content = <span className="dock-hint">{t('handHint')}</span>;
  } else {
    content = <span className="dock-hint">{t('selectToolHint')}</span>;
  }

  return (
    <div className="ed-dock" data-keep-edit>
      <div className="dock-inner" data-testid="dock" data-tool={tool}>{content}</div>
    </div>
  );
}

export type { TFunc };
