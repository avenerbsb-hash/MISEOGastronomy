"use client"

import { useRef, useState } from "react"
import { classeCampo } from "@/components/campos"
import { cn } from "@/lib/utils"

const LADO_MAXIMO = 1600

// Reduz a foto (lado maior 1600 px, JPEG) para caber no envio; se não conseguir, mantém a original
async function reduzir(f: File): Promise<File> {
  if (!f.type.startsWith("image/")) return f
  try {
    const img = await createImageBitmap(f)
    const escala = Math.min(1, LADO_MAXIMO / Math.max(img.width, img.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(img.width * escala)
    canvas.height = Math.round(img.height * escala)
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82))
    if (!blob || blob.size >= f.size) return f
    return new File([blob], f.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" })
  } catch {
    return f
  }
}

// Campo de fotos (câmera do celular ou galeria), já reduzidas para o envio
export function EntradaFotos({ name = "fotos", rotulo = "Fotos (opcional)" }: { name?: string; rotulo?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  const [info, setInfo] = useState("")
  async function aoEscolher() {
    const entrada = ref.current
    if (!entrada?.files?.length) { setInfo(""); return }
    setInfo("Preparando fotos…")
    const reduzidas = await Promise.all([...entrada.files].slice(0, 6).map(reduzir))
    const dt = new DataTransfer()
    reduzidas.forEach((f) => dt.items.add(f))
    entrada.files = dt.files
    setInfo(`${reduzidas.length} foto(s) pronta(s) para enviar.`)
  }
  return (
    <label className="grid gap-1.5 text-sm">
      {rotulo}
      <input ref={ref} type="file" name={name} accept="image/jpeg,image/png,image/webp" multiple
        onChange={aoEscolher} className={cn(classeCampo, "h-auto py-2")} />
      <span className="text-xs text-muted-foreground">{info || "Até 6 fotos por envio."}</span>
    </label>
  )
}
