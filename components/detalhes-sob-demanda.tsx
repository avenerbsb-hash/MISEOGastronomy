"use client"

import { useEffect, useRef, useState } from "react"

// <details> que só monta o conteúdo quando ele aparece na tela (fechado = não aparece).
// Para listas longas em que cada linha tem um formulário com muitas opções.
export function DetalhesSobDemanda({ resumo, aberto = false, className, conteudo }: {
  resumo: string; aberto?: boolean; className?: string; conteudo: () => React.ReactNode
}) {
  const [montado, setMontado] = useState(false)
  const alvo = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (montado || !alvo.current) return
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setMontado(true) }, { rootMargin: "300px 0px" })
    o.observe(alvo.current)
    return () => o.disconnect()
  }, [montado])
  return (
    <details className={className} open={aberto}>
      <summary className="cursor-pointer py-3 text-muted-foreground hover:underline md:py-0">{resumo}</summary>
      <div ref={alvo} className="mt-1 min-h-8">{montado ? conteudo() : null}</div>
    </details>
  )
}
