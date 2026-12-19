/**
 * Sugestão de transferência de bebidas entre casas (só sugere: o pedido de compra não muda).
 * Recreio, Alma, Giuli e Malibu dividem estoque; a Mercearia fica de fora.
 *
 * Regras:
 * - Sobra = (estoque + bar) − mínimo; falta = mínimo − (estoque + bar). Item em branco não entra.
 * - Quem manda nunca fica abaixo do próprio mínimo.
 * - Só casas com contagem de até 2 dias: contagem velha pode sugerir algo que já acabou.
 * A chave combina insumo, fator e unidade.
 * - Uma sobra é dividida entre as casas que precisam, sem contar duas vezes:
 *   primeiro quem está zerado, depois quem precisa de mais.
 */
import { calc, CONTAGEM_VELHA_DIAS, diasDesde, type PurchaseItem, type PurchaseStock } from './compras';

export const FORA_DA_TRANSFERENCIA = ['mercearia'];

export interface CasaT { id: string; name: string; short: string; theme: string; countedAt: string | null }
export interface Transferencia {
  key: string; from: string; to: string; qty: number;
  fromName: string; toName: string; cat: string; sobra: number; falta: number; zerado: boolean; price: number | null;
}
export interface CasaFora { id: string; short: string; motivo: string }

export function sugerirTransferencias(casas: CasaT[], items: PurchaseItem[], stock: Map<string, PurchaseStock>, hoje = new Date()) {
  const fora: CasaFora[] = [];
  const ativas = new Set<string>();
  casas.forEach((c) => {
    if (!['alma','giuli','malibu','recreio'].includes(c.theme)) return;
    const d = diasDesde(c.countedAt, hoje);
    if (d == null) fora.push({ id: c.id, short: c.short, motivo: 'sem data de contagem' });
    else if (d > CONTAGEM_VELHA_DIAS) fora.push({ id: c.id, short: c.short, motivo: `contagem de ${d} dias atrás` });
    else ativas.add(c.id);
  });

  type Lado = { unit: string; it: PurchaseItem; q: number; zerado: boolean };
  const porChave = new Map<string, { doa: Lado[]; recebe: Lado[] }>();
  items.forEach((it) => {
    if (!it.active || it.grp !== 'bebidas' || !ativas.has(it.unit_id)) return;
    const c = calc(it, stock.get(it.id));
    if (c.naoContado || c.mn <= 0) return;
    const k = it.legacy_key;
    if (!k) return;
    const g = porChave.get(k) ?? { doa: [], recebe: [] };
    if (c.tot > c.mn) g.doa.push({ unit: it.unit_id, it, q: c.tot - c.mn, zerado: false });
    else if (c.falta > 0) g.recebe.push({ unit: it.unit_id, it, q: c.falta, zerado: c.crit });
    porChave.set(k, g);
  });

  const out: Transferencia[] = [];
  porChave.forEach((g, key) => {
    if (!g.doa.length || !g.recebe.length) return;
    g.doa.sort((a, b) => b.q - a.q);
    g.recebe.sort((a, b) => Number(b.zerado) - Number(a.zerado) || b.q - a.q);
    const sobra = new Map(g.doa.map((d) => [d, d.q]));
    for (const r of g.recebe) {
      let falta = r.q;
      for (const d of g.doa) {
        if (falta <= 0) break;
        if (d.unit === r.unit) continue;
        const tem = sobra.get(d)!;
        if (tem <= 0) continue;
        const qty = Math.min(tem, falta);
        sobra.set(d, tem - qty); falta -= qty;
        out.push({ key, from: d.unit, to: r.unit, qty, fromName: d.it.name, toName: r.it.name, cat: r.it.category,
          sobra: d.q, falta: r.q, zerado: r.zerado, price: r.it.price ?? d.it.price ?? null });
      }
    }
  });
  out.sort((a, b) => a.cat.localeCompare(b.cat) || a.toName.localeCompare(b.toName));
  return { sugestoes: out, fora };
}

/** Texto para o WhatsApp, agrupado por "de → para" */
export function transferenciasText(t: Transferencia[], nome: (id: string) => string, when = new Date()) {
  const d = when.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  let s = `*TRANSFERÊNCIAS SUGERIDAS ENTRE CASAS*\n${d}\n`;
  const grupos = new Map<string, Transferencia[]>();
  t.forEach((x) => { const k = x.from + '>' + x.to; grupos.set(k, [...(grupos.get(k) ?? []), x]); });
  grupos.forEach((ls) => {
    s += `\n*${nome(ls[0].from)} → ${nome(ls[0].to)}*\n`;
    ls.forEach((x) => { s += `• ${x.toName} — ${x.qty} un\n`; });
  });
  if (!t.length) s += '\nNenhuma transferência sugerida.';
  return s.trim();
}
