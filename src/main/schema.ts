export const VALUE_TYPES = new Set(['boolean', 'number', 'string', 'select', 'color']);
export const LAYOUT_TYPES = new Set(['header', 'note', 'action']);

export interface Choice { value: string | number | boolean; label: string; tooltip?: string }
export interface Option {
  type: string;
  key?: string;
  label?: string;
  tooltip?: string;
  description?: string;
  placeholder?: string;
  unit?: string;
  confirm?: string;
  min?: number;
  max?: number;
  step?: number;
  restart?: true;
  multiline?: true;
  slider?: true;
  integer?: true;
  danger?: true;
  choices?: Choice[];
  default?: unknown;
}
export interface Schema { title: string; description: string; options: Option[] }

function typeDefault(opt: Option): unknown {
  switch (opt.type) {
    case 'boolean': return false;
    case 'number': return opt.min != null ? opt.min : 0;
    case 'select': return opt.choices && opt.choices.length ? opt.choices[0].value : null;
    case 'color': return '#ffffff';
    default: return '';
  }
}

export function coerceOption(opt: Option, v: unknown): unknown {
  const fallback = 'default' in opt ? opt.default : typeDefault(opt);
  switch (opt.type) {
    case 'boolean':
      return typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : fallback;
    case 'number': {
      let n = typeof v === 'number' ? v : parseFloat(String(v));
      if (!Number.isFinite(n)) return fallback;
      if (opt.integer) n = Math.round(n);
      if (opt.min != null) n = Math.max(opt.min, n);
      if (opt.max != null) n = Math.min(opt.max, n);
      return n;
    }
    case 'select': {
      const c = (opt.choices || []).find(ch => String(ch.value) === String(v));
      return c ? c.value : fallback;
    }
    case 'color':
      return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;
    case 'string':
      return v == null ? fallback : String(v);
    default:
      return v;
  }
}

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b));
}

// Accepts either an array of options or { title, description, options }. Anything
// malformed is dropped rather than thrown, so one bad option cannot hide a mod's tab.
export function normalizeSchema(raw: unknown, fallbackTitle: string): Schema | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const list: unknown[] = Array.isArray(raw) ? raw : Array.isArray(r.options) ? r.options : [];
  const options: Option[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, any>;
    const type = typeof o.type === 'string' ? o.type
      : typeof o.default === 'boolean' ? 'boolean'
      : typeof o.default === 'number' ? 'number'
      : 'string';
    if (!VALUE_TYPES.has(type) && !LAYOUT_TYPES.has(type)) continue;
    const keyed = VALUE_TYPES.has(type) || type === 'action';
    if (keyed && (typeof o.key !== 'string' || !o.key || seen.has(o.key))) continue;
    if (keyed) seen.add(o.key);
    const out: Option = { type };
    for (const f of ['key', 'label', 'tooltip', 'description', 'placeholder', 'unit', 'confirm'] as const) {
      if (typeof o[f] === 'string') out[f] = o[f];
    }
    for (const f of ['min', 'max', 'step'] as const) if (typeof o[f] === 'number' && Number.isFinite(o[f])) out[f] = o[f];
    for (const f of ['restart', 'multiline', 'slider', 'integer', 'danger'] as const) if (o[f] === true) out[f] = true;
    if (type === 'select') {
      out.choices = (Array.isArray(o.choices) ? o.choices : [])
        .map((c: any): Choice => (c && typeof c === 'object'
          ? { value: c.value, label: String(c.label != null ? c.label : c.value), ...(typeof c.tooltip === 'string' ? { tooltip: c.tooltip } : {}) }
          : { value: c, label: String(c) }))
        .filter((c: Choice) => ['string', 'number', 'boolean'].includes(typeof c.value));
    }
    if (VALUE_TYPES.has(type)) out.default = coerceOption(out, o.default);
    options.push(out);
  }
  return {
    title: typeof r.title === 'string' && r.title ? r.title : fallbackTitle,
    description: typeof r.description === 'string' ? r.description : '',
    options,
  };
}
