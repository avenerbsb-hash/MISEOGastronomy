"use client"

import { useEffect, useState } from "react"

// Defeito do React/Next (parecido com vercel/next.js#86055): às vezes a resposta do servidor chega e a tela
// continua parada, em "Salvando…" ou sem trocar de página. Qualquer atualização faz o React retomar o que ficou
// para trás. Depois de cada interação, alguns toques cada vez mais espaçados (nada muda na tela).
const TOQUES = [600, 1500, 2500, 4000, 6000, 9000, 14000, 20000, 30000, 45000]

export function DestravarTela() {
  const [, tocar] = useState(0)
  useEffect(() => {
    let espera: number[] = []
    const armar = () => {
      espera.forEach(clearTimeout)
      espera = TOQUES.map((ms) => window.setTimeout(() => tocar((n) => n + 1), ms))
    }
    const eventos = ["click", "submit", "change", "popstate"] as const
    eventos.forEach((e) => window.addEventListener(e, armar, true))
    return () => {
      eventos.forEach((e) => window.removeEventListener(e, armar, true))
      espera.forEach(clearTimeout)
    }
  }, [])
  return null
}
