"use server"

import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { COOKIE_CASA, obterSessao } from "@/lib/sessao"

// Troca a casa do topo e abre o Início dela
export async function abrirCasa(id: string) {
  const s = await obterSessao()
  if (!s.casas.some((c) => c.id === id)) redirect("/grupo")
  ;(await cookies()).set(COOKIE_CASA, id, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 })
  revalidatePath("/", "layout")
  redirect("/inicio")
}
