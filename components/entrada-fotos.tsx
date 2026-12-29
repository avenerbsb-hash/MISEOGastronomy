"use client"

import { useEffect, useRef, useState } from "react"
import { Camera } from "lucide-react"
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

// Campo de fotos (câmera do celular ou galeria), já reduzidas para o envio.
// obrigatoria: a etapa não avança sem foto (com a mensagem dada).
export function EntradaFotos({ name = "fotos", rotulo = "Fotos (opcional)", obrigatoria }: {
  name?: string; rotulo?: string; obrigatoria?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [info, setInfo] = useState("")
  const [miniaturas, setMiniaturas] = useState<string[]>([])
  useEffect(() => () => miniaturas.forEach((u) => URL.revokeObjectURL(u)), [miniaturas])
  async function aoEscolher() {
    const entrada = ref.current
    entrada?.setCustomValidity("")
    if (!entrada?.files?.length) { setInfo(""); setMiniaturas([]); return }
    setInfo("Preparando fotos…")
    const reduzidas = await Promise.all([...entrada.files].slice(0, 6).map(reduzir))
    const dt = new DataTransfer()
    reduzidas.forEach((f) => dt.items.add(f))
    entrada.files = dt.files
    setMiniaturas(reduzidas.map((f) => URL.createObjectURL(f)))
    setInfo(reduzidas.length === 1 ? "1 foto pronta para enviar." : `${reduzidas.length} fotos prontas para enviar.`)
  }
  const tem = miniaturas.length > 0
  return (
    <label className={cn("grid gap-1.5 text-sm", obrigatoria && !tem && "rounded-xl border border-dashed border-laranja p-3")}>
      <span className="flex items-center gap-1.5 font-medium">
        {obrigatoria ? <Camera className="size-4 text-laranja" aria-hidden /> : null}
        {rotulo}
      </span>
      <input ref={ref} type="file" name={name} accept="image/jpeg,image/png,image/webp" multiple required={!!obrigatoria}
        onInvalid={(e) => e.currentTarget.setCustomValidity(obrigatoria ?? "")}
        onChange={aoEscolher} className={cn(classeCampo, "h-auto py-2")} />
      {tem ? (
        <span className="flex flex-wrap gap-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {miniaturas.map((u) => <img key={u} src={u} alt="" className="size-14 rounded-md border object-cover" />)}
        </span>
      ) : null}
      <span className={cn("text-xs", tem ? "text-queda" : "text-muted-foreground")}>{info || "Até 6 fotos por envio."}</span>
    </label>
  )
}
