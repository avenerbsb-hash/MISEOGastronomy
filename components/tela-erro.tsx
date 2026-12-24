"use client"

import { useEffect } from "react"
import Link from "next/link"
import { Button, buttonVariants } from "@/components/ui/button"

// Falha ao carregar: diz que falhou (não confundir com "sem dados") e deixa tentar de novo
export function TelaErro({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error) }, [error])
  return (
    <div role="alert" className="mx-4 my-10 grid max-w-md gap-3 sm:mx-auto rounded-xl border bg-card p-6 text-sm">
      <h1 className="text-lg font-semibold">Não foi possível carregar</h1>
      <p className="text-muted-foreground">
        O sistema não conseguiu ler os dados agora. Nada foi apagado. Confira a internet e tente de novo; se continuar, avise o administrador.
      </p>
      {error.digest ? <p className="text-xs text-muted-foreground">Código para o suporte: {error.digest}</p> : null}
      <div className="flex flex-wrap gap-2">
        {/* recarrega do servidor: só o reset repetiria a mesma resposta com erro */}
        <Button className="h-11 px-5" onClick={() => { reset(); window.location.reload() }}>Tentar de novo</Button>
        <Link href="/" className={buttonVariants({ variant: "outline", className: "h-11 px-5" })}>Ir para o início</Link>
      </div>
    </div>
  )
}
