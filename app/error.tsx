"use client"

import { TelaErro } from "@/components/tela-erro"

export default function Erro(p: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="px-4"><TelaErro {...p} /></main>
}
