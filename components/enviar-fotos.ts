// Envia arquivos direto do aparelho ao armazenamento (URLs assinadas criadas no servidor).
// Devolve os envios que deram certo; os que falharam podem ser refeitos na tela do registro.
// Cada envio aponta (indice) para o arquivo que leva.
export async function enviarParaArmazenamento<T extends { url: string; indice: number }>(envios: T[], arquivos: File[]): Promise<{ ok: T[]; falhas: number }> {
  const ok: T[] = []
  let falhas = 0
  for (const e of envios) {
    const f = arquivos[e.indice]
    if (!f) continue
    const corpo = new FormData()
    corpo.append("cacheControl", "3600")
    corpo.append("", f)
    try {
      const r = await fetch(e.url, { method: "PUT", body: corpo, headers: { "x-upsert": "false" } })
      if (r.ok) ok.push(e)
      else falhas++
    } catch {
      falhas++
    }
  }
  falhas += Math.max(0, arquivos.length - envios.length)
  return { ok, falhas }
}
