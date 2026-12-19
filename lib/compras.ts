/**
 * Central de Compras (bebidas, copos e CEASA) — regras de cálculo, texto do WhatsApp e leitura de texto colado.
 * Regra do pedido (igual à central antiga): pedido = mínimo − (estoque + bar), em unidades.
 * Item com estoque e bar em branco = não contado e não entra no pedido.
 * CEASA/mercearia: a quantidade a pedir é digitada direto (q).
 */
export type PGroup = 'bebidas' | 'copos' | 'ceasa';

export interface PurchaseItem {
  id: string; unit_id: string; grp: PGroup; category: string; name: string; unit_label: string; pack: number;
  min_qty: number; price: number | null; uso: string | null; legacy_key: string | null; sort: number; active: boolean;
}
export interface PurchaseStock { item_id: string; e: number | null; b: number | null; q: number | null; updated_at: string }
export interface PurchaseMeta { unit_id: string; counted_at: string | null; note: string | null; updated_at: string }
export interface PLine { g: PGroup; cat: string; n: string; q: string; un: number; p: number | null; crit?: boolean; e?: number; b?: number; tot?: number; mn?: number }
export interface PurchaseOrder {
  id: string; unit_id: string; created_at: string; created_by: string | null; created_by_name: string | null;
  total: number; text: string | null; lines: PLine[];
}

export const GROUPS: { k: PGroup; n: string; short: string; direct: boolean }[] = [
  { k: 'bebidas', n: 'Bebidas', short: 'BEBIDAS', direct: false },
  { k: 'copos', n: 'Copos e taças', short: 'COPOS E TAÇAS', direct: false },
  { k: 'ceasa', n: 'CEASA, mercearia e folhagens', short: 'CEASA / MERCEARIA', direct: true },
];

export const n0 = (v: number | null | undefined) => (v == null || Number.isNaN(+v) ? 0 : +v);
export const nf = (v: number) => (+v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
export const norm = (s: string) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export interface Calc { e: number; b: number; tot: number; mn: number; falta: number; crit: boolean; over: boolean; naoContado: boolean }
export function calc(it: PurchaseItem, s: PurchaseStock | undefined): Calc {
  const mn = n0(it.min_qty);
  const e = n0(s?.e), b = n0(s?.b), tot = +(e + b).toFixed(2);
  if (s?.e == null && s?.b == null) return { e, b, tot, mn, falta: 0, crit: false, over: false, naoContado: true };
  const falta = Math.max(0, +(mn - tot).toFixed(2));
  return { e, b, tot, mn, falta, crit: mn > 0 && tot === 0, over: mn > 0 && tot >= mn * 3 && +(tot - mn).toFixed(2) >= 4, naoContado: false };
}

/** Conversão só informativa: o pedido é sempre em unidades */
export function conv(un: number, pack: number, unitLabel: string) {
  if (!pack || pack <= 1 || !un) return '';
  const L = unitLabel === 'pct' ? 'pct' : 'cx';
  const cx = Math.floor(un / pack), r = un % pack;
  if (!cx) return `menos de 1 ${L}`;
  return `${cx} ${L}${r ? ` + ${r} un` : ''}`;
}

export function grouped(items: PurchaseItem[]) {
  return GROUPS.map((g) => {
    const secs: { cat: string; items: PurchaseItem[] }[] = [];
    items.filter((i) => i.grp === g.k).sort((a, b) => a.sort - b.sort).forEach((it) => {
      let sec = secs.find((s) => norm(s.cat) === norm(it.category));
      if (!sec) { sec = { cat: it.category, items: [] }; secs.push(sec); }
      sec.items.push(it);
    });
    return { ...g, secs };
  }).filter((g) => g.secs.length);
}

export function pedidoLoja(items: PurchaseItem[], stock: Map<string, PurchaseStock>): PLine[] {
  const lines: PLine[] = [];
  grouped(items).forEach((g) => g.secs.forEach((sec) => sec.items.forEach((it) => {
    const s = stock.get(it.id);
    if (g.direct) {
      const q = n0(s?.q);
      if (q > 0) lines.push({ g: g.k, cat: sec.cat, n: it.name, q: `${nf(q)} ${it.unit_label || ''}`.trim(), un: q, p: null });
      return;
    }
    const c = calc(it, s);
    if (c.falta > 0) {
      const cv = conv(c.falta, it.pack, it.unit_label);
      lines.push({ g: g.k, cat: sec.cat, n: it.name, q: `${nf(c.falta)} un${cv ? ` (${cv})` : ''}`, un: c.falta, p: it.price,
        crit: c.crit, e: c.e, b: c.b, tot: c.tot, mn: c.mn });
    }
  })));
  return lines;
}

/**
 * Bebidas com estoque e bar em branco e mínimo > 0. Enquanto houver alguma, o pedido fica bloqueado:
 * em branco não é zero, então um item zerado e não preenchido sumiria do pedido.
 * Itens com mínimo 0 nunca seriam pedidos, então não entram. Copos e CEASA também não.
 */
export interface NaoContado { id: string; cat: string; n: string; mn: number }
export function naoContados(items: PurchaseItem[], stock: Map<string, PurchaseStock>): NaoContado[] {
  const out: NaoContado[] = [];
  grouped(items).filter((g) => g.k === 'bebidas').forEach((g) => g.secs.forEach((sec) => sec.items.forEach((it) => {
    if (n0(it.min_qty) > 0 && calc(it, stock.get(it.id)).naoContado) out.push({ id: it.id, cat: sec.cat, n: it.name, mn: n0(it.min_qty) });
  })));
  return out;
}

/** Bebidas contadas com 3× o mínimo ou mais: pode ser erro de digitação (240 em vez de 24). Só avisa. */
export interface Excesso { id: string; cat: string; n: string; tot: number; mn: number }
export function excessos(items: PurchaseItem[], stock: Map<string, PurchaseStock>): Excesso[] {
  const out: Excesso[] = [];
  grouped(items).filter((g) => g.k === 'bebidas').forEach((g) => g.secs.forEach((sec) => sec.items.forEach((it) => {
    const c = calc(it, stock.get(it.id));
    if (c.over) out.push({ id: it.id, cat: sec.cat, n: it.name, tot: c.tot, mn: c.mn });
  })));
  return out;
}

/** Dias inteiros (no fuso de Brasília) entre a contagem e hoje; null se a data não é conhecida */
export function diasDesde(iso: string | null | undefined, hoje = new Date()): number | null {
  if (!iso) return null;
  const d = new Date(iso); if (Number.isNaN(+d)) return null;
  const dia = (x: Date) => Date.parse(x.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
  return Math.max(0, Math.round((dia(hoje) - dia(d)) / 86_400_000));
}
/**
 * Data real da contagem. Quando veio do Notion, a anotação traz a data de cada página
 * ("Contagem do Notion: Destilados 05/12/2026 · Mercearia/CEASA 29/11/2026"), que vale mais
 * que a hora em que foi puxada. bebidas = usa a página de destilados; senão, a mais antiga.
 */
export function dataContagem(meta: Pick<PurchaseMeta, 'counted_at' | 'note'> | null | undefined, so?: 'bebidas'): string | null {
  if (!meta) return null;
  const ds = Array.from((meta.note ?? '').matchAll(/([^·:]*?)\s(\d{2})\/(\d{2})\/(\d{4})/g))
    .map((m) => ({ tipo: norm(m[1]), iso: `${m[4]}-${m[3]}-${m[2]}T12:00:00-03:00` }));
  if (!ds.length) return meta.counted_at;
  const alvo = so === 'bebidas' ? ds.filter((d) => /destilad|bebida|bar/.test(d.tipo)) : [];
  return (alvo.length ? alvo : ds).map((d) => d.iso).sort()[0];
}

/** Contagem com mais de 2 dias: o pedido ainda sai, mas com aviso */
export const CONTAGEM_VELHA_DIAS = 2;
export function avisoContagemVelha(iso: string | null | undefined, hoje = new Date()): string {
  const n = diasDesde(iso, hoje);
  if (n == null) return 'Data da contagem não informada';
  if (n <= CONTAGEM_VELHA_DIAS) return '';
  const d = new Date(iso!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  return `Contagem de ${d}, há ${n} dias`;
}

export function stats(items: PurchaseItem[], stock: Map<string, PurchaseStock>) {
  let pedir = 0, crit = 0, val = 0, priced = 0, priceable = 0, over = 0, contados = 0, contaveis = 0;
  items.forEach((it) => {
    const s = stock.get(it.id);
    if (it.grp === 'ceasa') { if (n0(s?.q) > 0) pedir++; return; }
    contaveis++;
    const c = calc(it, s);
    if (!c.naoContado) contados++;
    if (c.falta > 0) { pedir++; priceable++; if (it.price) { val += it.price * c.falta; priced++; } }
    if (c.crit) crit++;
    if (c.over) over++;
  });
  return { pedir, crit, val, priced, priceable, over, contados, contaveis };
}

export const linesTotal = (lines: PLine[]) => lines.reduce((a, l) => a + (l.p ? l.p * l.un : 0), 0);

export function countSource(meta: PurchaseMeta | null | undefined) {
  if (meta?.note) return meta.note;
  if (meta?.counted_at) return 'Contagem lançada em ' + new Date(meta.counted_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return 'Data da contagem não informada';
}

/** alerta: bloco opcional impresso logo depois do cabeçalho (ex.: itens não contados) */
export function listaText(unitName: string, lines: PLine[], source: string, when = new Date(), alerta = '') {
  const d = when.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  let t = `*PEDIDO DE COMPRA — ${unitName.toUpperCase()}*\n${d}\n_${source}_\n`;
  if (alerta) t += `\n${alerta.trim()}\n`;
  let lastG: string | null = null, lastC: string | null = null;
  lines.forEach((l) => {
    if (l.g !== lastG) { t += `\n*${GROUPS.find((g) => g.k === l.g)?.short ?? l.g}*\n`; lastG = l.g; lastC = null; }
    if (l.cat !== lastC) { t += `_${l.cat}_\n`; lastC = l.cat; }
    t += `• ${l.n} — ${l.q}\n`;
  });
  if (!lines.length) t += '\nNada a pedir.';
  return t.trim();
}

export function csvOf(unitName: string, lines: PLine[]) {
  const rows: (string | number)[][] = [['Casa', 'Grupo', 'Categoria', 'Item', 'Pedido', 'Unidades', 'Preço unit. (R$)', 'Total estimado (R$)']];
  lines.forEach((l) => rows.push([unitName, l.g, l.cat, l.n, l.q, l.un, l.p ?? '', l.p ? (l.p * l.un).toFixed(2).replace('.', ',') : '']));
  return '﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
}

// ------------------------------------------------------------ Colar contagem (Notion, Excel, texto)
function bigr(s: string) { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const b = s.slice(i, i + 2); m.set(b, (m.get(b) || 0) + 1); } return m; }
function dice(a: string, b: string) {
  if (a === b) return 1;
  const A = bigr(a), B = bigr(b); let inter = 0, tot = 0;
  A.forEach((v, k) => { tot += v; if (B.has(k)) inter += Math.min(v, B.get(k)!); });
  B.forEach((v) => { tot += v; });
  return tot ? (2 * inter) / tot : 0;
}
function simil(a: string, b: string) {
  let sc = dice(a, b);
  const [x, y] = a.length < b.length ? [a, b] : [b, a];
  if (x.length >= 6 && (' ' + y + ' ').includes(' ' + x + ' ')) sc = Math.max(sc, 0.86);
  return sc;
}
function pnum(c: string | null | undefined): number | null {
  if (c == null) return null;
  const t = String(c).trim().toLowerCase(); if (!t) return null;
  if (/^(ok|okay|-|—)$/.test(t)) return 0;
  const m = t.replace(/\s/g, '').match(/^\d+(?:[.,]\d{1,2})?$/);
  return m ? Math.max(0, +m[0].replace(',', '.')) : null;
}
export interface PasteRow { raw: string; id: string; score: number; st: 'ok' | 'rev' | 'nao'; v: { e?: number; b?: number; q?: number; min?: number }; dup?: boolean; sug?: string }

/** Nome só parecido ("para conferir") começa sem item escolhido: o palpite fica em sug e a pessoa confirma */
export function semPalpite(rows: PasteRow[]): PasteRow[] {
  return rows.map((r) => (r.st === 'rev' && r.id ? { ...r, sug: r.id, id: '' } : r));
}
/** Itens escolhidos em mais de uma linha: bloqueiam o lançamento até a pessoa resolver */
export function repetidos(rows: PasteRow[]): Set<string> {
  const seen = new Set<string>(), dup = new Set<string>();
  rows.forEach((r) => { if (!r.id) return; if (seen.has(r.id)) dup.add(r.id); else seen.add(r.id); });
  return dup;
}

export function parsePaste(items: PurchaseItem[], text: string): PasteRow[] {
  const cats = Array.from(new Set(items.map((i) => i.grp + '|' + norm(i.category))));
  let hint: string | null = null;
  let cmap: (string | null)[] | null = null;
  const rows: PasteRow[] = [];
  const colOf = (c: string) => {
    c = norm(c); if (!c) return null;
    if (/ideal|minimo|\bmin\b/.test(c)) return 'min';
    if (/contagem|atual/.test(c) || /^estoque/.test(c)) return 'e';
    if (/^bar\b/.test(c)) return 'b';
    if (/pedido/.test(c)) return 'q';
    return null;
  };
  text.split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    if (/(?:^|\s)-\d/.test(line)) { rows.push({raw:line,id:'',score:0,st:'nao',v:{}}); return; }
    let name: string; let nums: (number | null)[];
    const tab = line.includes('\t');
    if (tab) {
      const cells = line.split('\t'); name = cells[0].trim(); nums = cells.slice(1).map(pnum);
      while (nums.length && nums[nums.length - 1] === null) nums.pop();
    } else {
      const m = line.match(/^(.*?)[\s:;=|\-–—]+((?:\d+(?:[.,]\d+)?|ok)(?:[\s;|/\-–]+(?:\d+(?:[.,]\d+)?|ok))*)\s*$/i);
      if (m) { name = m[1].trim(); nums = m[2].split(/[\s;|/\-–]+/).filter(Boolean).map(pnum); } else { name = line.trim(); nums = []; }
    }
    name = name.replace(/^[•*\-–\s]+/, '').replace(/[*_]/g, '').trim();
    const nn = norm(name); if (!nn) return;
    const hasNum = nums.some((v) => v !== null);
    if (!hasNum && tab) { const m = line.split('\t').slice(1).map(colOf); if (m.some(Boolean)) cmap = m; }
    if (!hasNum) { // título de categoria
      const cands = cats.filter((c) => { const n = c.split('|')[1]; return n && (nn === n || nn.startsWith(n + ' ') || n.startsWith(nn)); });
      const sh = cands.find((c) => c.split('|')[1] === nn) || cands.sort((p, q) => q.length - p.length)[0];
      if (sh || /\b(estoque|bar|pedido)\b/i.test(line)) { hint = sh ?? hint; return; }
    }
    const inHint = (it: PurchaseItem) => hint !== null && it.grp + '|' + norm(it.category) === hint;
    let best: PurchaseItem | null = null, bs = 0;
    const exact = items.filter(inHint).find((x) => norm(x.name) === nn) || items.find((x) => norm(x.name) === nn);
    if (exact) { best = exact; bs = 1; }
    else items.forEach((x) => { let sc = simil(nn, norm(x.name)); if (inHint(x)) sc += 0.04; if (sc > bs) { bs = sc; best = x; } });
    const st: PasteRow['st'] = exact ? 'ok' : bs >= 0.55 ? 'rev' : 'nao';
    const v: PasteRow['v'] = {};
    const b0 = best as PurchaseItem | null;
    if (tab && cmap) { const cm = cmap as (string | null)[]; nums.forEach((x, i) => { const f = cm[i] as keyof PasteRow['v'] | null; if (f && x !== null && v[f] === undefined) v[f] = x; }); }
    else if (b0 && b0.grp === 'copos' && nums.filter((x) => x !== null).length >= 2 && !tab) { v.min = nums[0] ?? undefined; v.e = nums[1] ?? undefined; }
    else { if (nums[0] != null) { v.e = nums[0]; v.q = nums[0]; } if (nums[1] != null) v.b = nums[1]; }
    if (v.q === undefined && v.e !== undefined) v.q = v.e;
    rows.push({ raw: line.trim(), id: st === 'nao' || !b0 ? '' : b0.id, score: bs, st, v });
  });
  const seen: Record<string, PasteRow> = {};
  rows.forEach((r) => { if (!r.id) return; if (seen[r.id]) { seen[r.id].dup = true; r.dup = true; } else seen[r.id] = r; });
  return rows;
}
