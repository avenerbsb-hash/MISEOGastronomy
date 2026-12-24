import Link from "next/link"
import { buttonVariants } from "@/components/ui/button"

export default function NaoEncontrada() {
  return (
    <main className="mx-4 my-10 grid max-w-md gap-3 sm:mx-auto rounded-xl border bg-card p-6 text-sm">
      <h1 className="text-lg font-semibold">Página não encontrada</h1>
      <p className="text-muted-foreground">O endereço mudou, o item foi removido ou ele não é da casa escolhida no topo.</p>
      <Link href="/" className={buttonVariants({ className: "h-11 w-fit px-5" })}>Ir para o início</Link>
    </main>
  )
}
