"use client"

import { useTransition } from "react"
import { trocarCasa } from "@/app/(app)/actions"
import { classeCampo } from "@/components/campos"
import { cn } from "@/lib/utils"

const NOME_PAPEL = { admin: "Admin", gestor: "Proprietário", gerente: "Gerência", producao: "Produção", estoquista: "Estoque", contagem: "Contagem", setor: "Setor" } as const

export function SeletorCasa({
  casas, atual, escuro = false,
}: { casas: { id: string; nome: string; papel: keyof typeof NOME_PAPEL }[]; atual: string; escuro?: boolean }) {
  const [pendente, iniciar] = useTransition()
  return (
    <label className={cn("flex min-w-0 items-center gap-2", escuro && "w-full")}>
      <span className="sr-only">Casa</span>
      <select
        aria-label="Casa"
        className={cn(classeCampo, "h-11 min-w-0 font-medium",
          escuro
            ? "w-full rounded-xl border-white/10 bg-painel-2 text-white focus-visible:border-laranja/60 focus-visible:ring-laranja/30 [&>option]:bg-painel-2 [&>option]:text-white"
            : "max-w-[60vw] sm:max-w-xs",
          pendente && "opacity-60")}
        defaultValue={atual}
        onChange={(e) => {
          const fd = new FormData()
          fd.set("casa", e.target.value)
          iniciar(() => trocarCasa(fd))
        }}
      >
        {casas.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome} · {NOME_PAPEL[c.papel]}
          </option>
        ))}
      </select>
    </label>
  )
}
